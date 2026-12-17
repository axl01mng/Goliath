/**
 * Options d'impression (pages, annotations, mise à l'échelle) avant la boîte de dialogue
 * d'impression du système.
 */
import { Printer } from "lucide-react";
import { useState } from "react";
import { useT } from "../../i18n";
import { useActiveTab, useApp } from "../../state/store";
import { Button, cx, Dialog } from "../../components/ui";
import { parsePageRanges } from "../pages/pageRanges";
import { isPoster, SHEET_LAYOUTS, sheetCount, type SheetLayout } from "./sheets";
import { DEFAULT_PRINT_OPTIONS, printTab, type PrintOptions } from "./print";

type PageChoice = "all" | "current" | "range";

/** Derniers réglages, proposés à la prochaine impression. */
let last: { choice: PageChoice; range: string; content: PrintOptions["content"]; scale: PrintOptions["scale"]; layout: SheetLayout } = {
  choice: "all",
  range: "",
  content: DEFAULT_PRINT_OPTIONS.content,
  scale: DEFAULT_PRINT_OPTIONS.scale,
  layout: DEFAULT_PRINT_OPTIONS.layout,
};

/** Petit dessin de la feuille : pages numérotées, pli du livret ou morceaux d'affiche. */
function LayoutIcon({ layout }: { layout: SheetLayout }) {
  const cells: [number, number, number, number, string?][] =
    layout === "two"
      ? [[4, 8, 14, 20, "1"], [20, 8, 14, 20, "2"]]
      : layout === "four"
        ? [[9, 4, 9, 13, "1"], [20, 4, 9, 13, "2"], [9, 19, 9, 13, "3"], [20, 19, 9, 13, "4"]]
        : layout === "booklet"
          ? [[4, 8, 15, 20, "8"], [19, 8, 15, 20, "1"]]
          : [[10, 5, 18, 26, isPoster(layout) ? "" : "1"]];
  const wide = layout === "two" || layout === "booklet";
  return (
    <svg viewBox="0 0 38 36" className="mx-auto mb-1 h-10" fill="none" stroke="currentColor" aria-hidden="true">
      {!isPoster(layout) && layout !== "single" && <rect x={wide ? 2 : 6} y={wide ? 5 : 1} width={wide ? 34 : 26} height={wide ? 26 : 34} rx="1" strokeWidth="1" opacity="0.5" />}
      {cells.map(([x, y, w, h, n], i) => (
        <g key={i}>
          <rect x={x} y={y} width={w} height={h} strokeWidth="1.2" />
          <text x={x + w / 2} y={y + h / 2 + 3} textAnchor="middle" fontSize="8.5" fill="currentColor" stroke="none">
            {n}
          </text>
        </g>
      ))}
      {layout === "booklet" && <path d="M19 6v24" strokeDasharray="2 2" strokeWidth="1.4" />}
      {layout === "poster2" && <path d="M8 18h22" strokeDasharray="2.5 2" strokeWidth="1.2" />}
      {layout === "poster4" && <path d="M8 18h22M19 3v30" strokeDasharray="2.5 2" strokeWidth="1.2" />}
      {layout === "poster9" && <path d="M8 13.7h22M8 22.3h22M16 3v30M22 3v30" strokeDasharray="2.5 2" strokeWidth="1.2" />}
    </svg>
  );
}

export function PrintOptionsDialog() {
  const t = useT();
  const tab = useActiveTab();
  const [choice, setChoice] = useState<PageChoice>(last.choice === "current" ? "all" : last.choice);
  const [range, setRange] = useState(last.range);
  const [content, setContent] = useState(last.content);
  const [scale, setScale] = useState(last.scale);
  const [wanted, setLayout] = useState(last.layout);
  if (!tab) return null;
  // Protection non prise en charge : le fichier s'imprime tel quel, page par page.
  const layout = tab.locked && tab.restrictions === null ? "single" : wanted;
  const count = tab.model.pages.length;
  const parsed = choice === "range" ? parsePageRanges(range, count) : null;
  const rangeError = parsed && !parsed.ok ? (parsed.token ? t("print.rangeInvalid", { token: parsed.token }) : t("print.rangeEmpty")) : null;
  const pages = choice === "all" ? null : choice === "current" ? [tab.view.page] : parsed?.ok ? parsed.groups.flat() : [];
  const close = () => useApp.getState().closeDialog();
  const sheets = sheetCount(pages?.length ?? count, layout);

  const submit = () => {
    if (rangeError || (pages && pages.length === 0)) return;
    last = { choice, range, content, scale, layout };
    close();
    void printTab(tab.id, { pages, content, scale, layout });
  };

  const radio = (name: string, checked: boolean, onChange: () => void, label: string, extra?: React.ReactNode) => (
    <label className="flex items-center gap-2">
      <input type="radio" name={name} className="accent-accent-600" checked={checked} onChange={onChange} />
      {label}
      {extra}
    </label>
  );

  return (
    <Dialog
      title={t("print.title")}
      onClose={close}
      width="w-[560px]"
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" type="submit" form="print-options-form" disabled={!!rangeError}>
            <Printer size={14} aria-hidden="true" /> {t("print.continue")}
          </Button>
        </>
      }
    >
      <form
        id="print-options-form"
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 font-semibold">{t("print.pages")}</legend>
          {radio("print-pages", choice === "all", () => setChoice("all"), t("print.pagesAll", { n: count }))}
          {radio("print-pages", choice === "current", () => setChoice("current"), t("print.pagesCurrent", { n: tab.view.page + 1 }))}
          {radio(
            "print-pages",
            choice === "range",
            () => setChoice("range"),
            t("print.pagesRange"),
            <input
              aria-label={t("print.pagesRange")}
              className="ml-1 h-7 w-40 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2"
              placeholder="1-3, 8"
              value={range}
              onFocus={() => setChoice("range")}
              onChange={(e) => {
                setRange(e.target.value);
                setChoice("range");
              }}
              aria-invalid={!!rangeError || undefined}
              aria-describedby={rangeError ? "print-range-error" : undefined}
            />,
          )}
          {rangeError && (
            <p id="print-range-error" role="alert" className="text-[12px] text-red-600 dark:text-red-400">
              {rangeError}
            </p>
          )}
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 font-semibold">{t("print.content")}</legend>
          {radio("print-content", content === "all", () => setContent("all"), t("print.contentAll"))}
          {radio("print-content", content === "document", () => setContent("document"), t("print.contentDocument"))}
        </fieldset>
        <fieldset disabled={layout !== wanted}>
          <legend className="mb-1.5 font-semibold">{t("print.layout")}</legend>
          <div className="grid grid-cols-4 gap-2">
            {SHEET_LAYOUTS.map((l) => (
              <label
                key={l}
                className={cx(
                  "cursor-pointer rounded-lg border px-1 py-1.5 text-center text-[11.5px] leading-tight has-[:disabled]:opacity-40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500",
                  layout === l ? "border-accent-600 bg-accent-600/10 text-accent-700 dark:text-accent-300" : "border-[var(--panel-border)]",
                )}
              >
                <input type="radio" name="print-layout" value={l} checked={layout === l} onChange={() => setLayout(l)} className="sr-only" />
                <LayoutIcon layout={l} />
                {t(`print.layout.${l}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {layout === "single" ? (
          <fieldset className="space-y-1.5">
            <legend className="mb-1.5 font-semibold">{t("print.scale")}</legend>
            {radio("print-scale", scale === "fit", () => setScale("fit"), t("print.scaleFit"))}
            {radio("print-scale", scale === "actual", () => setScale("actual"), t("print.scaleActual"))}
          </fieldset>
        ) : (
          <p className="rounded-md bg-[var(--app-bg)] px-3 py-2 text-[12.5px] leading-snug" role="status">
            {!rangeError && <strong>{t(layout === "booklet" ? "print.sheetsDuplex" : "print.sheets", { n: sheets })} </strong>}
            {layout === "booklet" ? t("print.bookletNote") : isPoster(layout) ? t("print.posterNote") : ""}
          </p>
        )}
        <p className="text-[12px] text-[var(--text-muted)]">{t("print.systemNote")}</p>
      </form>
    </Dialog>
  );
}
