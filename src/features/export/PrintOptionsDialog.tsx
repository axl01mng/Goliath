/**
 * Options d'impression (pages, annotations, mise à l'échelle) avant la boîte de dialogue
 * d'impression du système.
 */
import { Printer } from "lucide-react";
import { useState } from "react";
import { useT } from "../../i18n";
import { useActiveTab, useApp } from "../../state/store";
import { Button, Dialog } from "../../components/ui";
import { parsePageRanges } from "../pages/pageRanges";
import { DEFAULT_PRINT_OPTIONS, printTab, type PrintOptions } from "./print";

type PageChoice = "all" | "current" | "range";

/** Derniers réglages, proposés à la prochaine impression. */
let last: { choice: PageChoice; range: string; content: PrintOptions["content"]; scale: PrintOptions["scale"] } = {
  choice: "all",
  range: "",
  content: DEFAULT_PRINT_OPTIONS.content,
  scale: DEFAULT_PRINT_OPTIONS.scale,
};

export function PrintOptionsDialog() {
  const t = useT();
  const tab = useActiveTab();
  const [choice, setChoice] = useState<PageChoice>(last.choice === "current" ? "all" : last.choice);
  const [range, setRange] = useState(last.range);
  const [content, setContent] = useState(last.content);
  const [scale, setScale] = useState(last.scale);
  if (!tab) return null;
  const count = tab.model.pages.length;
  const parsed = choice === "range" ? parsePageRanges(range, count) : null;
  const rangeError = parsed && !parsed.ok ? (parsed.token ? t("print.rangeInvalid", { token: parsed.token }) : t("print.rangeEmpty")) : null;
  const pages = choice === "all" ? null : choice === "current" ? [tab.view.page] : parsed?.ok ? parsed.groups.flat() : [];
  const close = () => useApp.getState().closeDialog();

  const submit = () => {
    if (rangeError || (pages && pages.length === 0)) return;
    last = { choice, range, content, scale };
    close();
    void printTab(tab.id, { pages, content, scale });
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
      width="w-[460px]"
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
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 font-semibold">{t("print.scale")}</legend>
          {radio("print-scale", scale === "fit", () => setScale("fit"), t("print.scaleFit"))}
          {radio("print-scale", scale === "actual", () => setScale("actual"), t("print.scaleActual"))}
        </fieldset>
        <p className="text-[12px] text-[var(--text-muted)]">{t("print.systemNote")}</p>
      </form>
    </Dialog>
  );
}
