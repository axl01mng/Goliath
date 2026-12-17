/** Réglage des numéros de page, de l'en-tête, du pied de page et du filigrane, avec aperçu. */
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT, type MessageKey } from "../../i18n";
import { PALETTE } from "../../lib/color";
import { rotatedSize } from "../../lib/geometry";
import { usePrefs } from "../../state/prefs";
import { getPdfPage } from "../../state/registry";
import { activeTab, useApp } from "../../state/store";
import type { PageModel, Tab } from "../../state/types";
import { Button, ColorPicker, cx, Dialog, IconButton, inputClass } from "../../components/ui";
import { DecorSvg } from "./DecorLayer";
import { DECOR_SIZE, emptyDecor, isBlankDecor, normalizeDecor, SLOTS, type PageDecor, type Row, type Slot } from "./decor";

const PREVIEW = { w: 232, h: 320 };
const FORMATS: MessageKey[] = ["decor.format.n", "decor.format.page", "decor.format.of", "decor.format.pageOf", "decor.format.dash"];
const MARKS: MessageKey[] = ["decor.mark.corrected", "decor.mark.draft", "decor.mark.model", "decor.mark.confidential", "decor.mark.specimen"];
const SIZES = [8, 9, 10, 11, 12, 14];
const INK = PALETTE.filter((c) => c !== "#ffffff");

function PagePreview({ tab, page }: { tab: Tab; page: PageModel }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    let stopped = false;
    void (async () => {
      const size = rotatedSize(page.width, page.height, page.rotation);
      const scale = Math.min(PREVIEW.w / size.w, PREVIEW.h / size.h) * Math.max(1, window.devicePixelRatio || 1);
      canvas.width = Math.round(size.w * scale);
      canvas.height = Math.round(size.h * scale);
      const context = canvas.getContext("2d");
      if (!context) return;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      if (page.kind !== "pdf" || !page.source) return;
      const pdfPage = await getPdfPage(tab.id, page.source, page.index);
      if (stopped) return;
      const viewport = pdfPage.getViewport({ scale, rotation: (pdfPage.rotate + page.rotation) % 360 });
      task = pdfPage.render({ canvas: null, canvasContext: context, viewport });
      await task.promise;
    })().catch(() => undefined);
    return () => {
      stopped = true;
      task?.cancel();
    };
  }, [tab.id, page]);
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" aria-hidden="true" />;
}

export function DecorDialog() {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const close = useApp((s) => s.closeDialog);
  const [tab] = useState(activeTab);
  const [decor, setDecor] = useState<PageDecor>(() => tab?.model.decor ?? emptyDecor());
  const [shown, setShown] = useState(tab?.view.page ?? 0);
  /** Dernier champ de texte utilisé, où ajouter la date. */
  const last = useRef<{ edge: "header" | "footer"; i: number }>({ edge: "header", i: 2 });
  if (!tab) return null;

  const { pages } = tab.model;
  const page = pages[Math.min(shown, pages.length - 1)];
  const size = rotatedSize(page.width, page.height, page.rotation);
  const fit = Math.min(PREVIEW.w / size.w, PREVIEW.h / size.h);
  const set = (patch: Partial<PageDecor>) => setDecor((d) => ({ ...d, ...patch }));
  const { number, watermark } = decor;

  const setCell = (edge: "header" | "footer", i: number, text: string) => {
    const row = [...decor[edge]] as Row;
    row[i] = text;
    set({ [edge]: row });
  };
  const addDate = () => {
    const { edge, i } = last.current;
    const date = new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", { dateStyle: "long" }).format(new Date());
    setCell(edge, i, [decor[edge][i].trim(), date].filter(Boolean).join(" "));
  };

  const apply = (next: PageDecor | undefined) => {
    useApp.getState().edit(tab.id, (m) => {
      const { decor: _old, ...rest } = m;
      void _old;
      return next ? { ...rest, decor: next } : rest;
    });
    close();
  };

  const format = FORMATS.find((key) => t(key) === number?.text);
  const preset = MARKS.find((key) => t(key) === watermark?.text);
  const heading = "mb-2 flex items-center gap-2 font-semibold";
  const legend = "mb-1 block text-[12px] text-[var(--text-muted)]";

  return (
    <Dialog
      title={t("decor.title")}
      onClose={close}
      width="w-[780px]"
      footer={
        <>
          {tab.model.decor && (
            <Button className="mr-auto" onClick={() => apply(undefined)}>
              {t("decor.remove")}
            </Button>
          )}
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={isBlankDecor(decor) && !tab.model.decor} onClick={() => apply(normalizeDecor(decor))}>
            {t("decor.apply")}
          </Button>
        </>
      }
    >
      <div className="flex gap-6">
        <div className="min-w-0 flex-1 space-y-5">
          <section>
            <label className={heading}>
              <input
                type="checkbox"
                className="accent-accent-600"
                checked={!!number}
                onChange={(e) => set({ number: e.target.checked ? { at: "fc", text: t("decor.format.pageOf"), start: 1 } : null })}
              />
              {t("decor.numbers")}
            </label>
            {number && (
              <div className="grid grid-cols-[1fr_1fr_88px] gap-2.5 pl-6">
                <label>
                  <span className={legend}>{t("decor.format")}</span>
                  <select
                    className={cx(inputClass, "w-full")}
                    value={format ?? ""}
                    onChange={(e) => e.target.value && set({ number: { ...number, text: t(e.target.value as MessageKey) } })}
                  >
                    {!format && <option value="">{number.text}</option>}
                    {FORMATS.map((key) => (
                      <option key={key} value={key}>
                        {t(key).replace("{page}", "1").replace("{total}", String(pages.length))}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className={legend}>{t("decor.place")}</span>
                  <select className={cx(inputClass, "w-full")} value={number.at} onChange={(e) => set({ number: { ...number, at: e.target.value as Slot } })}>
                    {SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {t(`decor.slot.${slot}` as MessageKey)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className={legend}>{t("decor.start")}</span>
                  <input
                    type="number"
                    min={0}
                    max={99999}
                    className={cx(inputClass, "w-full")}
                    value={number.start}
                    onChange={(e) => set({ number: { ...number, start: Math.max(0, Math.min(99_999, Math.round(Number(e.target.value)) || 0)) } })}
                  />
                </label>
              </div>
            )}
          </section>

          <section>
            <div className={cx(heading, "justify-between")}>
              <h3>{t("decor.texts")}</h3>
              <button type="button" className="text-[12px] font-medium text-accent-700 hover:underline dark:text-accent-300" onClick={addDate}>
                {t("decor.addDate")}
              </button>
            </div>
            {(["header", "footer"] as const).map((edge) => (
              <fieldset key={edge} className="mb-2.5">
                <legend className={legend}>{t(`decor.${edge}`)}</legend>
                <div className="grid grid-cols-3 gap-1.5">
                  {decor[edge].map((text, i) => (
                    <input
                      key={i}
                      className={cx(inputClass, "min-w-0 px-2")}
                      aria-label={t(`decor.slot.${SLOTS[(edge === "header" ? 0 : 3) + i]}` as MessageKey)}
                      placeholder={t((["decor.left", "decor.center", "decor.right"] as const)[i])}
                      maxLength={200}
                      value={text}
                      onFocus={() => (last.current = { edge, i })}
                      onChange={(e) => setCell(edge, i, e.target.value)}
                    />
                  ))}
                </div>
              </fieldset>
            ))}
            <div className="flex items-center justify-between gap-4">
              <label className="flex items-center gap-2">
                <input type="checkbox" className="accent-accent-600" checked={decor.skipFirst} onChange={(e) => set({ skipFirst: e.target.checked })} />
                {t("decor.skipFirst")}
              </label>
              <label className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                {t("decor.size")}
                <select className={inputClass} value={decor.size} onChange={(e) => set({ size: Number(e.target.value) })}>
                  {[...new Set([...SIZES, decor.size])]
                    .filter((n) => n >= DECOR_SIZE.min && n <= DECOR_SIZE.max)
                    .sort((a, b) => a - b)
                    .map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          </section>

          <section>
            <label className={heading}>
              <input
                type="checkbox"
                className="accent-accent-600"
                checked={!!watermark}
                onChange={(e) => set({ watermark: e.target.checked ? { text: t("decor.mark.corrected"), color: "#dc2626", opacity: 0.2, slant: true } : null })}
              />
              {t("decor.watermark")}
            </label>
            {watermark && (
              <div className="space-y-2.5 pl-6">
                <div className="flex flex-wrap gap-1.5">
                  {MARKS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={preset === key}
                      onClick={() => set({ watermark: { ...watermark, text: t(key) } })}
                      className={cx(
                        "rounded-full border px-2.5 py-1 text-[11.5px] font-medium",
                        preset === key
                          ? "border-accent-600 bg-accent-50 text-accent-800 dark:bg-accent-900/40 dark:text-accent-100"
                          : "border-[var(--panel-border)] hover:bg-black/5 dark:hover:bg-white/10",
                      )}
                    >
                      {t(key)}
                    </button>
                  ))}
                </div>
                <input
                  className={cx(inputClass, "w-full px-2")}
                  aria-label={t("decor.watermarkText")}
                  placeholder={t("decor.watermarkText")}
                  maxLength={200}
                  value={watermark.text}
                  onChange={(e) => set({ watermark: { ...watermark, text: e.target.value } })}
                />
                <ColorPicker label={t("props.color")} value={watermark.color} colors={INK} onChange={(color) => color && set({ watermark: { ...watermark, color } })} />
                <div className="flex items-center justify-between gap-4">
                  <label className="flex items-center gap-2 text-[12px]">
                    {t("decor.opacity")}
                    <input
                      type="range"
                      min={5}
                      max={60}
                      step={5}
                      className="w-32 accent-accent-600"
                      value={Math.round(watermark.opacity * 100)}
                      onChange={(e) => set({ watermark: { ...watermark, opacity: Number(e.target.value) / 100 } })}
                    />
                  </label>
                  <label className="flex items-center gap-2 text-[12px]">
                    <input
                      type="checkbox"
                      className="accent-accent-600"
                      checked={watermark.slant}
                      onChange={(e) => set({ watermark: { ...watermark, slant: e.target.checked } })}
                    />
                    {t("decor.slant")}
                  </label>
                </div>
              </div>
            )}
          </section>
        </div>

        <div className="flex shrink-0 flex-col items-center" style={{ width: PREVIEW.w }}>
          <div className="flex items-center justify-center" style={{ height: PREVIEW.h }}>
            <div
              role="img"
              aria-label={t("decor.preview", { n: shown + 1 })}
              className="relative shadow ring-1 ring-black/15"
              style={{ width: size.w * fit, height: size.h * fit }}
            >
              <PagePreview tab={tab} page={page} />
              <DecorSvg decor={decor} page={{ width: size.w, height: size.h, index: shown, total: pages.length }} />
            </div>
          </div>
          <div className="mt-2 flex items-center gap-1 text-[12px] text-[var(--text-muted)] tabular-nums">
            <IconButton label={t("toolbar.prevPage")} disabled={shown <= 0} onClick={() => setShown(shown - 1)}>
              <ChevronLeft size={16} />
            </IconButton>
            {t("status.page", { i: shown + 1, n: pages.length })}
            <IconButton label={t("toolbar.nextPage")} disabled={shown >= pages.length - 1} onClick={() => setShown(shown + 1)}>
              <ChevronRight size={16} />
            </IconButton>
          </div>
          <p className="mt-2 text-center text-[12px] leading-snug text-[var(--text-muted)]">{t("decor.hint")}</p>
        </div>
      </div>
    </Dialog>
  );
}
