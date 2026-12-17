/** Réduire la taille du PDF : niveau au choix, taille obtenue, aperçu avant / après, puis copie réduite. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT, type MessageKey } from "../../i18n";
import { stripPdfExtension } from "../../lib/bytes";
import { formatBytes } from "../../lib/format";
import { CSS_UNITS } from "../../lib/geometry";
import { usePrefs } from "../../state/prefs";
import { getPdfPage } from "../../state/registry";
import { activeTab, isDirty, toast, useApp } from "../../state/store";
import type { Tab } from "../../state/types";
import { Button, cx, Dialog } from "../../components/ui";
import { compressDocument } from "../export/client";
import type { CompressResult } from "../export/jobs";
import { backend } from "../system/backend";
import { openPath, samePath, suggestedName } from "../system/documents";
import { defaultDir, exportInputFor } from "../system/save";
import { loadPdf, type PDFPageProxy } from "../viewer/pdfjs";
import { codecAvailable } from "./codec";
import { COMPRESS_LEVELS, type CompressSpot, type LevelId } from "./compress";

const LEVELS: LevelId[] = ["small", "medium", "high"];
const PREVIEW = { w: 268, h: 168, zoom: 1.5 };

/** Dessine la portion de page entourant `spot`. */
async function drawAround(canvas: HTMLCanvasElement, page: PDFPageProxy, spot: CompressSpot, turn: number) {
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  const viewport = page.getViewport({ scale: PREVIEW.zoom * CSS_UNITS * ratio, rotation: (page.rotate + turn) % 360 });
  const [w, h] = [PREVIEW.w * ratio, PREVIEW.h * ratio];
  const [x, y] = viewport.convertToViewportPoint(spot.x, spot.y);
  const shift = (at: number, size: number, limit: number) => -Math.min(Math.max(0, at - size / 2), Math.max(0, limit - size));
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, w, h);
  await page.render({ canvas: null, canvasContext: context, viewport, transform: [1, 0, 0, 1, shift(x, w, viewport.width), shift(y, h, viewport.height)] }).promise;
}

/** Même endroit de la page, avant et après la réduction. */
function Preview({ tab, result }: { tab: Tab; result: CompressResult }) {
  const t = useT();
  const before = useRef<HTMLCanvasElement>(null);
  const after = useRef<HTMLCanvasElement>(null);
  const spot = result.spot!;

  useEffect(() => {
    let pdf: Awaited<ReturnType<typeof loadPdf>> | null = null;
    let stopped = false;
    const page = tab.model.pages[spot.page];
    void (async () => {
      const original = await getPdfPage(tab.id, page.source!, page.index);
      if (before.current) await drawAround(before.current, original, spot, page.rotation);
      pdf = await loadPdf(result.bytes);
      const reduced = await pdf.getPage(spot.page + 1);
      if (!stopped && after.current) await drawAround(after.current, reduced, spot, 0);
    })()
      .catch((err) => console.warn("Aperçu impossible", err))
      .finally(() => void (stopped && pdf?.loadingTask.destroy()));
    return () => {
      stopped = true;
      void pdf?.loadingTask.destroy();
    };
  }, [tab, spot, result]);

  const frame = (label: string, ref: React.RefObject<HTMLCanvasElement | null>): ReactNode => (
    <figure className="min-w-0">
      <canvas ref={ref} role="img" aria-label={t("compress.previewLabel", { name: label, n: spot.page + 1 })} style={{ width: PREVIEW.w, height: PREVIEW.h }} className="max-w-full rounded border border-[var(--panel-border)] bg-white" />
      <figcaption className="mt-1 text-center text-[12px] text-[var(--text-muted)]">{label}</figcaption>
    </figure>
  );
  return (
    <div className="mt-3 flex justify-between gap-3">
      {frame(t("compress.before"), before)}
      {frame(t("compress.after"), after)}
    </div>
  );
}

export function CompressDialog() {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const close = useApp((s) => s.closeDialog);
  // Le document tel qu'il était à l'ouverture de la fenêtre.
  const [tab] = useState(activeTab);
  const [level, setLevel] = useState<LevelId>("medium");
  const [results, setResults] = useState<Partial<Record<LevelId, CompressResult>>>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const result = results[level];

  // Document enregistré, sans modification : on compare à la taille du fichier.
  const [fileSize, setFileSize] = useState<number | null>(null);
  useEffect(() => {
    if (!tab?.filePath || isDirty(tab)) return;
    backend.fileInfo(tab.filePath).then((info) => setFileSize(info.size || null), () => undefined);
  }, [tab]);

  useEffect(() => {
    if (!tab || result || !codecAvailable()) return;
    setProgress(null);
    setFailed(false);
    const job = compressDocument(exportInputFor(tab), COMPRESS_LEVELS[level], (done, total) => setProgress({ done, total }));
    let live = true;
    job.result.then(
      (r) => live && setResults((all) => ({ ...all, [level]: r })),
      (err) => {
        if (!live) return;
        console.warn("Réduction impossible", err);
        setFailed(true);
      },
    );
    return () => {
      live = false;
      job.cancel();
    };
  }, [tab, level, result]);

  if (!tab) return null;

  const before = result && (fileSize ?? result.before);
  const gain = result && before ? 1 - result.bytes.length / before : 0;
  const useless = !!result && gain < 0.03;
  const preview = result?.spot && tab.model.pages[result.spot.page]?.kind === "pdf";

  const save = async () => {
    if (!result) return;
    const name = `${stripPdfExtension(suggestedName(tab))}${t("compress.suffix")}.pdf`;
    const path = await backend.savePdfDialog(name, defaultDir(tab), t("compress.save"));
    if (!path) return;
    if (tab.filePath && samePath(path, tab.filePath)) {
      toast("error", t("compress.sameFile"), { timeout: 8000 });
      return;
    }
    setSaving(true);
    try {
      const info = await backend.savePdf(path, result.bytes);
      close();
      toast("success", t("compress.saved", { name: info.name, size: formatBytes(result.bytes.length, lang) }), { timeout: 8000, action: { label: t("compress.open"), run: () => void openPath(info.path) } });
      if (result.warnings.includes("chars")) toast("info", t("annot.unsupportedChars"));
    } catch (err) {
      toast("error", t("save.failed", { message: err instanceof Error ? err.message : String(err) }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={t("compress.title")}
      onClose={close}
      width="w-[600px]"
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!result || useless || saving} onClick={() => void save()}>
            {t("compress.save")}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[var(--text-muted)]">{t("compress.description")}</p>
      <div role="radiogroup" aria-label={t("compress.level")} className="grid grid-cols-3 gap-2">
        {LEVELS.map((id) => (
          <label
            key={id}
            className={cx(
              "cursor-pointer rounded-lg border p-2.5 has-focus-visible:ring-2 has-focus-visible:ring-accent-500",
              level === id ? "border-accent-600 bg-accent-50 dark:bg-accent-900/30" : "border-[var(--panel-border)] hover:bg-black/[0.03] dark:hover:bg-white/5",
            )}
          >
            <span className="flex items-center gap-1.5 font-semibold">
              <input type="radio" name="compress-level" className="accent-accent-600" checked={level === id} disabled={saving} onChange={() => setLevel(id)} />
              {t(`compress.${id}` as MessageKey)}
            </span>
            <span className="mt-1 block text-[12px] leading-snug text-[var(--text-muted)]">{t(`compress.${id}Hint` as MessageKey)}</span>
            {results[id] && <span className="mt-1 block text-[12px] font-medium tabular-nums">{formatBytes(results[id]!.bytes.length, lang)}</span>}
          </label>
        ))}
      </div>
      <div aria-live="polite" className="mt-4 min-h-10">
        {!codecAvailable() ? (
          <p>{t("compress.unsupported")}</p>
        ) : failed ? (
          <p className="text-red-600 dark:text-red-400">{t("compress.failed")}</p>
        ) : !result ? (
          <>
            <p className="mb-1.5 text-[var(--text-muted)]">{progress?.total ? t("compress.working", { n: progress.done, total: progress.total }) : t("compress.preparing")}</p>
            <div className="h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/15">
              <div className="h-full rounded-full bg-accent-600 transition-[width]" style={{ width: `${progress?.total ? (progress.done / progress.total) * 100 : 4}%` }} />
            </div>
          </>
        ) : useless ? (
          <p>{t(result.images ? "compress.useless" : "compress.noImages", { size: formatBytes(before!, lang) })}</p>
        ) : (
          <p className="text-[15px]">
            {formatBytes(before!, lang)} → <strong>{formatBytes(result.bytes.length, lang)}</strong>{" "}
            <span className="text-emerald-700 dark:text-emerald-400">{t("compress.gain", { percent: Math.round(gain * 100) })}</span>
          </p>
        )}
      </div>
      {result && !useless && preview && <Preview key={level} tab={tab} result={result} />}
    </Dialog>
  );
}
