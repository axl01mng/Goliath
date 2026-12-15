/** Boîtes de dialogue du caviardage : recherche de textes à marquer, application, bilan. */
import { Info, Search, ShieldCheck, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useT, type MessageKey } from "../../i18n";
import { toast, useActiveTab, useApp, type RedactReport } from "../../state/store";
import { Button, cx, Dialog } from "../../components/ui";
import { openOcr } from "../ocr/open";
import { goToPage } from "../viewer/viewerEvents";
import type { LocateHit } from "./locate";
import { PATTERN_IDS, type PatternId } from "./patterns";
import { modelToRedact, redactMarks } from "./marks";
import { applyRedaction, locate, markHits } from "./redact";

const close = () => useApp.getState().closeDialog();

/** Derniers critères, proposés à la prochaine recherche. */
let last = { terms: "", patterns: [] as PatternId[], matchCase: false, wholeWords: false };

export function RedactSearchDialog() {
  const t = useT();
  const tab = useActiveTab();
  const [terms, setTerms] = useState(last.terms);
  const [patterns, setPatterns] = useState(last.patterns);
  const [matchCase, setMatchCase] = useState(last.matchCase);
  const [wholeWords, setWholeWords] = useState(last.wholeWords);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ hits: LocateHit[]; withoutText: number } | null>(null);
  const [skipped, setSkipped] = useState<Set<number>>(new Set());
  if (!tab) return null;

  const list = terms.split("\n").map((s) => s.trim()).filter(Boolean);
  const canSearch = !busy && (list.length > 0 || patterns.length > 0);
  const chosen = found ? found.hits.filter((_, i) => !skipped.has(i)) : [];
  const reset = () => setFound(null);

  const search = async () => {
    if (!canSearch) return;
    last = { terms, patterns, matchCase, wholeWords };
    setBusy(true);
    try {
      const result = await locate(tab, { terms: list, patterns, matchCase, wholeWords });
      setFound({ hits: result.hits, withoutText: result.withoutText.length });
      setSkipped(new Set());
    } catch (err) {
      toast("error", t("redact.searchFailed", { message: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
    }
  };

  const mark = () => {
    const n = markHits(tab.id, chosen);
    close();
    if (chosen.length) goToPage({ tabId: tab.id, page: chosen[0].page });
    toast(n ? "success" : "info", n ? t("redact.marked", { n }) : t("redact.alreadyMarked"), {
      timeout: 8000,
      action: { label: t("redact.applyShort"), run: () => useApp.getState().openDialog({ type: "redactApply" }) },
    });
  };

  const option = (checked: boolean, onChange: (v: boolean) => void, label: string, key?: string) => (
    <label key={key} className="flex items-center gap-2">
      <input
        type="checkbox"
        className="accent-accent-600"
        checked={checked}
        onChange={(e) => {
          onChange(e.target.checked);
          reset();
        }}
      />
      {label}
    </label>
  );

  return (
    <Dialog
      title={t("redact.searchTitle")}
      onClose={close}
      width="w-[560px]"
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          {found && found.hits.length > 0 ? (
            <Button variant="primary" onClick={mark} disabled={!chosen.length}>
              {t("redact.markChosen", { n: chosen.length })}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => void search()} disabled={!canSearch}>
              <Search size={14} aria-hidden="true" /> {busy ? t("redact.searching") : t("redact.search")}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label htmlFor="redact-terms" className="mb-1.5 block font-semibold">
            {t("redact.terms")}
          </label>
          <textarea
            id="redact-terms"
            data-autofocus
            rows={3}
            value={terms}
            placeholder={t("redact.termsPlaceholder")}
            onChange={(e) => {
              setTerms(e.target.value);
              reset();
            }}
            className="w-full resize-y rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] p-2"
          />
          <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
            {option(wholeWords, setWholeWords, t("redact.wholeWords"))}
            {option(matchCase, setMatchCase, t("redact.matchCase"))}
          </div>
        </div>
        <fieldset>
          <legend className="mb-1.5 font-semibold">{t("redact.patterns")}</legend>
          <div className="grid grid-cols-2 gap-1.5">
            {PATTERN_IDS.map((id) =>
              option(patterns.includes(id), (v) => setPatterns((p) => (v ? [...p, id] : p.filter((x) => x !== id))), t(`redact.pattern.${id}` as MessageKey), id),
            )}
          </div>
        </fieldset>
        {found && (
          <section aria-live="polite">
            <h3 className="mb-1.5 font-semibold">{found.hits.length ? t("redact.found", { n: found.hits.length }) : t("redact.none")}</h3>
            {found.hits.length > 0 && (
              <ul className="scroll-thin max-h-56 overflow-y-auto rounded-md border border-[var(--panel-border)]">
                {found.hits.map((hit, i) => (
                  <li key={i} className="border-b border-[var(--panel-border)] last:border-b-0">
                    <label className="flex items-center gap-2 px-2.5 py-1.5">
                      <input
                        type="checkbox"
                        className="accent-accent-600"
                        checked={!skipped.has(i)}
                        onChange={(e) =>
                          setSkipped((s) => {
                            const next = new Set(s);
                            if (e.target.checked) next.delete(i);
                            else next.add(i);
                            return next;
                          })
                        }
                      />
                      <span className="min-w-0 flex-1 truncate">{hit.text}</span>
                      <span className="shrink-0 text-[12px] text-[var(--text-muted)]">
                        {hit.kind !== "term" && `${t(`redact.pattern.${hit.kind}` as MessageKey)} · `}
                        {t("redact.onPage", { n: hit.page + 1 })}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {found.withoutText > 0 && (
              <p className="mt-2 flex gap-2 text-[12.5px] text-amber-800 dark:text-amber-200">
                <TriangleAlert size={15} className="mt-px shrink-0" aria-hidden="true" />
                <span>
                  {t("redact.withoutText", { n: found.withoutText })}{" "}
                  <button type="button" onClick={openOcr} className="font-medium underline underline-offset-2">
                    {t("ocr.menu")}
                  </button>
                </span>
              </p>
            )}
          </section>
        )}
        <p className="text-[12px] text-[var(--text-muted)]">{t("redact.searchNote")}</p>
      </div>
    </Dialog>
  );
}

export function RedactApplyDialog() {
  const t = useT();
  const tab = useActiveTab();
  const [removeHidden, setRemoveHidden] = useState(true);
  if (!tab) return null;
  const marks = redactMarks(tab.model);
  const zones = marks.reduce((n, m) => n + m.rects.length, 0);
  const pages = new Set(marks.map((m) => m.pageId)).size;
  const { dropped } = modelToRedact(tab.model);
  const apply = () => {
    close();
    void applyRedaction(tab.id, removeHidden);
  };
  return (
    <Dialog
      title={t("redact.applyTitle")}
      onClose={close}
      width="w-[500px]"
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={apply} disabled={!zones} data-autofocus>
            {t("redact.createCopy")}
          </Button>
        </>
      }
    >
      {zones === 0 ? (
        <p className="leading-relaxed">{t("redact.noMarks")}</p>
      ) : (
        <div className="space-y-3 leading-relaxed">
          <p>{t("redact.applyIntro", { zones, pages })}</p>
          <p className="flex gap-2 rounded-md bg-[var(--app-bg)] p-2.5 text-[12.5px]">
            <ShieldCheck size={16} className="mt-0.5 shrink-0 text-green-600" aria-hidden="true" />
            {t("redact.applyCopy")}
          </p>
          {dropped > 0 && <p className="text-[12.5px] text-[var(--text-muted)]">{t("redact.dropped", { n: dropped })}</p>}
          <label className="flex gap-2">
            <input type="checkbox" className="mt-1 shrink-0 accent-accent-600" checked={removeHidden} onChange={(e) => setRemoveHidden(e.target.checked)} />
            <span>
              {t("redact.removeHidden")}
              <span className="block text-[12px] text-[var(--text-muted)]">{t("redact.removeHiddenHint")}</span>
            </span>
          </label>
        </div>
      )}
    </Dialog>
  );
}

export function RedactResultDialog({ report }: { report: RedactReport }) {
  const t = useT();
  const where = (w: RedactReport["leftovers"][number]["where"]) => (typeof w === "number" ? t("redact.onPage", { n: w }) : t(`redact.where.${w}` as MessageKey));
  return (
    <Dialog
      title={t("redact.resultTitle")}
      onClose={close}
      width="w-[500px]"
      footer={
        <Button variant="primary" onClick={close}>
          {t("common.close")}
        </Button>
      }
    >
      <div className="space-y-3 leading-relaxed">
        <p className="flex gap-2">
          <ShieldCheck size={18} className="mt-0.5 shrink-0 text-green-600" aria-hidden="true" />
          <span>{t("redact.resultDone", { zones: report.zones, name: report.name })}</span>
        </p>
        {report.imagePages.length > 0 && (
          <p className="flex gap-2 text-[12.5px]">
            <Info size={16} className="mt-0.5 shrink-0 text-accent-600" aria-hidden="true" />
            <span>{t("redact.resultImages", { pages: report.imagePages.join(", ") })}</span>
          </p>
        )}
        {report.leftovers.length > 0 && (
          <div className="rounded-md bg-amber-50 p-2.5 text-[12.5px] text-amber-900 dark:bg-amber-950/60 dark:text-amber-100">
            <p className="flex gap-2 font-semibold">
              <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              {t("redact.leftovers")}
            </p>
            <ul className={cx("mt-1.5 space-y-0.5 pl-6", report.leftovers.length > 8 && "scroll-thin max-h-40 overflow-y-auto")}>
              {report.leftovers.map((l, i) => (
                <li key={i}>
                  « {l.text} » — {where(l.where)}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-[12.5px] text-[var(--text-muted)]">{t("redact.resultOriginal")}</p>
      </div>
    </Dialog>
  );
}
