/** Boîte de dialogue de la reconnaissance de texte : choix des pages et de la langue, avancement. */
import { ScanText, ShieldCheck } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useT } from "../../i18n";
import { usePrefs } from "../../state/prefs";
import { toast, useActiveTab, useApp } from "../../state/store";
import { Button, cx, Dialog } from "../../components/ui";
import { flattenGroups, formatPageRanges, parsePageRanges } from "../pages/pageRanges";
import type { OcrLang } from "./engine";
import { pagesWithoutText, recognizePages, removeRecognized, type OcrProgress } from "./recognize";

const close = () => useApp.getState().closeDialog();
const LANGS: { id: OcrLang; label: "ocr.lang.fra" | "ocr.lang.eng" | "ocr.lang.both" }[] = [
  { id: "fra", label: "ocr.lang.fra" },
  { id: "eng", label: "ocr.lang.eng" },
  { id: "fra+eng", label: "ocr.lang.both" },
];

export function OcrDialog() {
  const t = useT();
  const tab = useActiveTab();
  const rangeId = useId();
  const language = usePrefs((s) => s.language);
  const lang: OcrLang = usePrefs((s) => s.ocrLang) ?? (language === "fr" ? "fra" : "eng");
  const pages = tab?.model.pages ?? [];
  const [missing, setMissing] = useState<string[] | null>(null);
  const [scope, setScope] = useState<"missing" | "range">("missing");
  const [range, setRange] = useState(() => {
    const selected = pages.flatMap((p, i) => (tab?.selectedPages.includes(p.id) ? [i] : []));
    return formatPageRanges(selected.length ? selected : [tab?.view.page ?? 0]);
  });
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useRef<AbortController | null>(null);
  const tabId = tab?.id;

  // Repère les pages sans texte (numérisations) à l'ouverture.
  useEffect(() => {
    if (!tabId) return;
    const control = new AbortController();
    void pagesWithoutText(tabId, control.signal).then((ids) => {
      if (control.signal.aborted) return;
      setMissing(ids);
      if (!ids.length) setScope("range");
    });
    return () => control.abort();
  }, [tabId]);
  useEffect(() => () => job.current?.abort(), []);

  if (!tab) return null;

  const parsed = parsePageRanges(range, pages.length);
  const chosen = scope === "missing" ? (missing ?? []) : parsed.ok ? [...new Set(flattenGroups(parsed.groups))].filter((i) => pages[i]?.kind === "pdf").map((i) => pages[i].id) : [];
  const already = pages.filter((p) => p.ocr).length;

  const start = async () => {
    if (!chosen.length || job.current) return;
    const control = new AbortController();
    job.current = control;
    setError(null);
    setProgress({ done: 0, total: chosen.length, fraction: 0 });
    try {
      const result = await recognizePages(tab.id, chosen, lang, control.signal, setProgress);
      close();
      const lines = [];
      if (result.recognized) lines.push(t(result.stopped ? "ocr.stopped" : "ocr.done", { n: result.recognized }));
      else lines.push(t(result.stopped ? "ocr.cancelled" : "ocr.nothing"));
      if (result.recognized && result.empty) lines.push(t("ocr.empty", { n: result.empty }));
      if (result.failed) lines.push(t("ocr.failedPages", { n: result.failed }));
      toast(result.recognized ? "success" : "info", lines.join(" "), {
        timeout: 10000,
        ...(result.recognized ? { action: { label: t("toolbar.save"), run: () => void import("../system/save").then((m) => m.saveTab(tab.id)) } } : {}),
      });
    } catch (err) {
      console.error("Reconnaissance impossible", err);
      setError(t("ocr.failed", { message: err instanceof Error ? err.message : String(err) }));
      setProgress(null);
    } finally {
      job.current = null;
    }
  };

  if (progress) {
    const percent = Math.round(progress.fraction * 100);
    return (
      <Dialog
        title={t("ocr.title")}
        onClose={() => {}}
        dismissable={false}
        footer={
          <Button autoFocus onClick={() => job.current?.abort()}>
            {t("ocr.stop")}
          </Button>
        }
      >
        <div className="space-y-3 text-[13px]">
          <p aria-live="polite">{t("ocr.progress", { i: Math.min(progress.done + 1, progress.total), n: progress.total })}</p>
          <div role="progressbar" aria-label={t("ocr.title")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-[var(--app-bg)]">
            <div className="h-full rounded-full bg-accent-600 transition-[width] duration-300" style={{ width: `${Math.max(2, percent)}%` }} />
          </div>
          <p className="text-[12px] text-[var(--text-muted)]">{t("ocr.stopNote")}</p>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      title={t("ocr.title")}
      onClose={close}
      width="w-[500px]"
      footer={
        <>
          {already > 0 && (
            <Button
              className="mr-auto"
              onClick={() => {
                removeRecognized(tab.id);
                close();
                toast("info", t("ocr.removed"));
              }}
            >
              {t("ocr.remove")}
            </Button>
          )}
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" type="submit" form="ocr-form" disabled={!chosen.length}>
            <ScanText size={15} aria-hidden="true" />
            {t("ocr.start")}
          </Button>
        </>
      }
    >
      <form
        id="ocr-form"
        className="space-y-4 text-[13px]"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <p className="text-[var(--text-muted)]">{t("ocr.description")}</p>

        <fieldset className="space-y-2">
          <legend className="mb-1.5 font-semibold">{t("ocr.pages")}</legend>
          <label className={cx("flex items-center gap-2", missing && !missing.length && "opacity-60")}>
            <input type="radio" name="ocr-scope" className="accent-accent-600" checked={scope === "missing"} disabled={missing !== null && !missing.length} onChange={() => setScope("missing")} />
            <span aria-live="polite">{missing === null ? t("ocr.searching") : missing.length ? t("ocr.missing", { n: missing.length }) : t("ocr.noneMissing")}</span>
          </label>
          <div className="flex items-center gap-2">
            <input id={`${rangeId}-radio`} type="radio" name="ocr-scope" className="accent-accent-600" checked={scope === "range"} onChange={() => setScope("range")} />
            <label htmlFor={`${rangeId}-radio`}>{t("ocr.range")}</label>
            <input
              id={rangeId}
              value={range}
              aria-label={t("ocr.range")}
              onFocus={() => setScope("range")}
              onChange={(e) => setRange(e.target.value)}
              aria-invalid={scope === "range" && !parsed.ok}
              aria-describedby={`${rangeId}-note`}
              className="h-8 min-w-0 flex-1 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2"
            />
          </div>
          {scope === "range" && (
            <p id={`${rangeId}-note`} className={cx("pl-6 text-[12px]", parsed.ok ? "text-[var(--text-muted)]" : "text-red-600 dark:text-red-400")}>
              {parsed.ok ? t("ocr.rangeNote") : t("split.invalidRanges", { n: pages.length })}
            </p>
          )}
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 font-semibold">{t("ocr.language")}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {LANGS.map((x) => (
              <label key={x.id} className="flex items-center gap-2">
                <input type="radio" name="ocr-lang" className="accent-accent-600" checked={lang === x.id} onChange={() => usePrefs.getState().set({ ocrLang: x.id })} />
                {t(x.label)}
              </label>
            ))}
          </div>
        </fieldset>

        {error && (
          <p role="alert" className="text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <p className="flex gap-2 rounded-md bg-[var(--app-bg)] px-3 py-2 text-[12px] text-[var(--text-muted)]">
          <ShieldCheck size={15} className="mt-px shrink-0" aria-hidden="true" />
          {t("ocr.note")}
        </p>
      </form>
    </Dialog>
  );
}
