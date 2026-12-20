/**
 * Correction d'un paquet de QCM numérisés ou photographiés : Goliath lit les cases, montre ce qui est
 * à vérifier, puis crée une copie corrigée par élève et ouvre la classe.
 */
import { ArrowLeft, ChevronLeft, ChevronRight, CircleCheck, KeyRound, TriangleAlert, Users } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useT } from "../../i18n";
import { stripPdfExtension } from "../../lib/bytes";
import { usePrefs } from "../../state/prefs";
import { activeTab, toast, useApp } from "../../state/store";
import { Button, cx, Dialog, IconButton, inputClass } from "../../components/ui";
import { missingNames, nameCopies, parseNames, sameName } from "../grading/stack";
import { formatPoints, gradingTotals } from "../grading/grading";
import { KeyGrid } from "./KeyGrid";
import { createCorrected } from "./gradeActions";
import { answersOf } from "./read";
import { readPage, releaseRead, type ReadPage } from "./readPages";
import type { IdReading } from "./read";
import { saveMcq, ScoreFields } from "./QcmDialog";
import { lettersOf, mcqGrading, resizeKey, sameSheet, type Mcq } from "./score";
import { BOX, boxAt } from "./sheet";

interface ReviewProps {
  sheet: ReadPage;
  mcq: Mcq;
  marks: number[][];
  doubts: boolean[];
  onToggle: (q: number, c: number) => void;
}

/** Image de la feuille et cases lues, à corriger d'un clic. */
function Review({ sheet, mcq, marks, doubts, onToggle }: ReviewProps) {
  const t = useT();
  const corner = (x: number, y: number) => {
    const p = sheet.at({ x, y });
    return `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
  };
  const frame = (x: number, y: number, w: number, h: number) => [corner(x, y), corner(x + w, y), corner(x + w, y + h), corner(x, y + h)].join(" ");
  return (
    <div className="relative mx-auto w-full max-w-[640px] overflow-hidden rounded bg-white ring-1 ring-black/10">
      <img src={sheet.image} alt="" className="w-full" />
      <svg viewBox={`0 0 ${sheet.size.w} ${sheet.size.h}`} className="absolute inset-0 h-full w-full">
        {mcq.key.map((key, q) => {
          const first = boxAt(mcq, q, 0);
          const last = boxAt(mcq, q, mcq.choices - 1);
          return (
            <g key={q}>
              {doubts[q] && (
                <polygon points={frame(first.x - 8, first.y - 1.6, last.x + BOX - first.x + 9.6, BOX + 3.2)} fill="rgba(245,158,11,.16)" stroke="#f59e0b" strokeWidth="1.4" strokeDasharray="4 3" />
              )}
              {Array.from({ length: mcq.choices }, (_, c) => {
                const { x, y } = boxAt(mcq, q, c);
                const on = marks[q]?.includes(c) ?? false;
                const right = key.includes(c);
                return (
                  <polygon
                    key={c}
                    role="checkbox"
                    tabIndex={0}
                    aria-checked={on}
                    aria-label={t("qcm.keyOf", { q: q + 1, letter: lettersOf([c]) })}
                    points={frame(x - 0.6, y - 0.6, BOX + 1.2, BOX + 1.2)}
                    fill={!on ? "transparent" : right ? "rgba(22,163,74,.35)" : key.length ? "rgba(220,38,38,.35)" : "rgba(59,130,246,.35)"}
                    stroke={right ? "#15803d" : on ? "#dc2626" : "transparent"}
                    strokeWidth="1.5"
                    className="cursor-pointer hover:stroke-blue-600 focus-visible:stroke-blue-600"
                    style={{ pointerEvents: "all" }}
                    onClick={() => onToggle(q, c)}
                    onKeyDown={(e) => {
                      if (e.key !== " " && e.key !== "Enter") return;
                      e.preventDefault();
                      onToggle(q, c);
                    }}
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Numéro noirci par l'élève, à côté de son nom : d'où vient le nom, ou ce qui cloche. */
function NumberBadge({ id, fromNumber, count }: { id: IdReading | null; fromNumber: boolean; count: number }) {
  const t = useT();
  if (!id || (id.value === null && !id.doubt)) return <span className="w-12" />;
  const unknown = id.value !== null && id.value > count;
  const warn = id.doubt || unknown;
  const title = id.doubt ? t("qcm.numberDoubt") : unknown ? t("qcm.numberMissing", { n: id.value!, count }) : fromNumber ? t("qcm.fromNumber", { n: id.value! }) : undefined;
  return (
    <span title={title} className={cx("inline-flex w-12 shrink-0 items-center justify-center gap-0.5 rounded px-1 py-0.5 text-[11.5px] tabular-nums", warn ? "bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200" : "text-[var(--text-muted)]")}>
      {warn && <TriangleAlert size={11} aria-hidden="true" />}
      {id.value === null ? "?" : `n° ${id.value}`}
      {title && <span className="sr-only">{title}</span>}
    </span>
  );
}

export function QcmGradeDialog() {
  const t = useT();
  const ids = useId();
  const close = useApp((s) => s.closeDialog);
  const lang = usePrefs((s) => s.language);
  const saved = usePrefs((s) => s.mcqs);
  const savedList = usePrefs((s) => s.classList);
  const [tab] = useState(activeTab);
  const count = tab?.model.pages.length ?? 0;
  const [read, setRead] = useState<{ done: number; sheets: ReadPage[]; other: number[] }>({ done: 0, sheets: [], other: [] });
  /** Cases corrigées à la main, par page et question. */
  const [fixed, setFixed] = useState<Record<string, number[]>>({});
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  const [chosen, setChosen] = useState<Record<number, string>>({});
  const [keyPage, setKeyPage] = useState<number | null>(null);
  const [listText, setListText] = useState(() => savedList.join("\n"));
  const list = useMemo(() => parseNames(listText), [listText]);
  const [inOrder, setInOrder] = useState(false);
  const [editKey, setEditKey] = useState(false);
  const [viewed, setViewed] = useState<number | null>(null);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    if (!tab) return;
    let alive = true;
    const sheets: ReadPage[] = [];
    const other: number[] = [];
    void (async () => {
      for (const [index, page] of tab.model.pages.entries()) {
        const found = await readPage(tab.id, page, index).catch((err) => {
          console.warn("Page illisible", err);
          return null;
        });
        if (!alive) {
          if (found) releaseRead(found);
          return;
        }
        if (found) sheets.push(found);
        else other.push(index);
        setRead({ done: index + 1, sheets: [...sheets], other: [...other] });
      }
    })();
    return () => {
      alive = false;
      sheets.forEach(releaseRead);
    };
  }, [tab]);

  // Le QCM le plus fréquent du paquet ; les feuilles d'un autre sont laissées de côté.
  const spec = useMemo(() => {
    const votes = read.sheets.map((s) => ({ spec: s.spec, n: read.sheets.filter((x) => sameSheet(x.spec, s.spec)).length }));
    return votes.sort((a, b) => b.n - a.n)[0]?.spec ?? null;
  }, [read.sheets]);

  const mcq = useMemo((): Mcq | null => {
    if (!spec) return null;
    const known = saved.find((m) => sameSheet(m, spec));
    return known ?? { ...spec, title: stripPdfExtension(tab?.title ?? ""), key: resizeKey([], spec.questions, spec.choices), good: 1, bad: 0, partial: false, outOf: 20 };
  }, [spec, saved, tab]);

  const sheets = useMemo(() => read.sheets.filter((s) => spec && sameSheet(s.spec, spec)), [read.sheets, spec]);
  const pupils = useMemo(() => sheets.filter((s) => s.index !== keyPage), [sheets, keyPage]);
  /** Noms trouvés grâce au numéro noirci sur la feuille ; un nom choisi à la main l'emporte. */
  const numbered = useMemo(() => {
    const found: Record<number, string> = {};
    for (const s of pupils) {
      const n = s.id?.value;
      if (n && list[n - 1]) found[s.index] = list[n - 1];
    }
    return found;
  }, [pupils, list]);
  const names = useMemo(
    () => nameCopies(pupils.map((s) => ({ first: s.index, scanned: [s.index], pages: [s.index] })), list, { ...numbered, ...chosen }, inOrder),
    [pupils, list, numbered, chosen, inOrder],
  );

  if (!tab) return null;
  const reading = read.done < count;
  const patch = (p: Partial<Mcq>) => mcq && saveMcq({ ...mcq, ...p });
  const answersIn = (s: ReadPage) =>
    answersOf(s.ink, (q) => (mcq?.key[q]?.length ?? 0) > 1).map((a, q) => {
      const at = `${s.index}-${q}`;
      return fixed[at] ? { marks: fixed[at], doubt: false } : { marks: a.marks, doubt: a.doubt && !checked.has(at) };
    });
  const rows = !mcq
    ? []
    : pupils.map((sheet, i) => {
        const answers = answersIn(sheet);
        const marks = answers.map((a) => a.marks);
        const grading = mcqGrading(mcq, marks, (n) => t("grading.rowName", { n }), names[i]);
        return { sheet, name: names[i], marks, doubts: answers.map((a) => a.doubt), grading, totals: gradingTotals(grading) };
      });
  const answered = mcq?.key.filter((k) => k.length).length ?? 0;
  const toCheck = rows.filter((r) => r.doubts.some(Boolean)).length;
  const left = read.sheets.length - sheets.length;
  const missing = list.length ? missingNames(list, names) : [];
  const twice = (name: string, i: number) => !!name && names.some((n, k) => k !== i && sameName(n, name));
  const mean = rows.length && answered ? rows.reduce((sum, r) => sum + r.totals.grade, 0) / rows.length : null;
  const current = rows.find((r) => r.sheet.index === viewed) ?? null;
  const place = current ? rows.indexOf(current) : -1;
  const points = (n: number) => formatPoints(Math.round(n * 100) / 100, lang);

  const toggle = (s: ReadPage, marks: number[], q: number, c: number) =>
    setFixed((f) => ({ ...f, [`${s.index}-${q}`]: marks.includes(c) ? marks.filter((x) => x !== c) : [...marks, c].sort((a, b) => a - b) }));
  const accept = (s: ReadPage) => setChecked((set) => new Set([...set, ...Array.from({ length: s.spec.questions }, (_, q) => `${s.index}-${q}`)]));
  const useAsKey = (s: ReadPage) => {
    setKeyPage(s.index);
    patch({ key: answersIn(s).map((a) => a.marks) });
    setViewed(null);
  };

  const create = async () => {
    if (!mcq) return;
    usePrefs.getState().set({ classList: list });
    setBusy({ done: 0, total: rows.length });
    try {
      const sent = rows.map((r) => ({ index: r.sheet.index, page: r.sheet.page, at: r.sheet.at, marks: r.marks, name: r.name, grading: r.grading }));
      if (!(await createCorrected(tab, mcq, sent, (n) => setBusy({ done: n, total: rows.length })))) setBusy(null);
    } catch (err) {
      toast("error", t("save.failed", { message: err instanceof Error ? err.message : String(err) }));
      setBusy(null);
    }
  };

  const shortList = (items: (string | number)[], max: number) => items.slice(0, max).join(", ") + (items.length > max ? "…" : "");
  const summary = [
    t("qcm.sheets", { n: rows.length }),
    mean !== null && t("class.meanValue", { mean: points(mean), outOf: points(rows[0].totals.outOf) }),
    toCheck > 0 && t("qcm.toCheck", { n: toCheck }),
    missing.length > 0 && t("stack.missing", { n: missing.length, names: shortList(missing, 3) }),
    read.other.length > 0 && t("qcm.otherPages", { list: shortList(read.other.map((i) => i + 1), 6) }),
    left > 0 && t("qcm.otherMcq", { n: left }),
  ];
  const heading = "mb-1.5 block text-[12px] font-semibold";

  return (
    <Dialog
      title={mcq?.title ? `${t("qcm.gradeTitle")} : ${mcq.title}` : t("qcm.gradeTitle")}
      onClose={close}
      dismissable={!busy}
      width="w-[1040px]"
      footer={
        <>
          <p aria-live="polite" className="mr-auto self-center text-[12.5px] text-[var(--text-muted)]">
            {busy ? t("stack.working", { n: busy.done, total: busy.total }) : reading ? t("stack.reading", { n: read.done, total: count }) : summary.filter(Boolean).join(" · ")}
          </p>
          <Button disabled={!!busy} onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" disabled={!!busy || reading || !rows.length || !answered} onClick={() => void create()}>
            <Users size={15} aria-hidden="true" /> {t("qcm.createCorrected")}
          </Button>
        </>
      }
    >
      {!reading && !sheets.length ? (
        <p className="py-8 text-center leading-relaxed text-[var(--text-muted)]">{t("qcm.none")}</p>
      ) : (
        <div className="flex gap-5">
          <div className="w-64 shrink-0">
            {mcq && (
              <>
                <p className={heading}>
                  {t("qcm.key")} <span className="font-normal text-[var(--text-muted)]">· {t("qcm.keyCount", { n: answered, total: mcq.questions })}</span>
                </p>
                {answered > 0 && (
                  <p className="mb-2 max-h-24 overflow-y-auto font-mono text-[12px] leading-relaxed break-words">{mcq.key.map((k, q) => `${q + 1}${lettersOf(k) || "–"}`).join(" ")}</p>
                )}
                {!answered && !reading && (
                  <p className="mb-2 rounded-md bg-amber-50 px-2.5 py-2 text-[12px] leading-snug text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">{t("qcm.noKey")}</p>
                )}
                <Button
                  className="mb-4 w-full"
                  aria-expanded={editKey}
                  onClick={() => {
                    setEditKey(!editKey);
                    setViewed(null);
                  }}
                >
                  {t(editKey ? "qcm.keyDone" : "qcm.editKey")}
                </Button>
                <div className="mb-4">
                  <ScoreFields mcq={mcq} onChange={patch} />
                </div>
              </>
            )}
            <label className={heading} htmlFor={`${ids}-list`}>
              {t("stack.list")}
            </label>
            <textarea
              id={`${ids}-list`}
              value={listText}
              rows={7}
              spellCheck={false}
              placeholder={t("stack.listPlaceholder")}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => {
                setListText(e.target.value);
                setChosen({});
              }}
              className="scroll-thin w-full resize-y rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2 py-1.5 text-[12.5px] leading-snug"
            />
            <p className="mb-2 text-[11.5px] leading-snug text-[var(--text-muted)]">{list.length ? t("stack.listCount", { n: list.length }) : t("stack.listHint")}</p>
            {pupils.some((s) => s.id) && <p className="mb-2 text-[11.5px] leading-snug text-[var(--text-muted)]">{t("qcm.numberHint")}</p>}
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={inOrder} onChange={(e) => setInOrder(e.target.checked)} className="mt-0.5 accent-accent-600" />
              {t("stack.inOrder")}
            </label>
          </div>

          <div className="min-w-0 flex-1">
            {editKey && mcq ? (
              <KeyGrid mcq={mcq} onChange={(key) => patch({ key })} />
            ) : current && mcq ? (
              <>
                <div className="sticky -top-4 z-10 mb-2 flex items-center gap-2 bg-[var(--panel-bg)] py-1.5">
                  <Button variant="ghost" onClick={() => setViewed(null)}>
                    <ArrowLeft size={15} aria-hidden="true" /> {t("qcm.all")}
                  </Button>
                  <strong className="min-w-0 truncate">{current.name || t("stack.unnamed", { n: place + 1 })}</strong>
                  <span className="text-[var(--text-muted)] tabular-nums">
                    {points(current.totals.grade)} / {points(current.totals.outOf)}
                  </span>
                  <span className="flex-1" />
                  {current.doubts.some(Boolean) && (
                    <Button onClick={() => accept(current.sheet)}>
                      <CircleCheck size={15} aria-hidden="true" /> {t("qcm.accept")}
                    </Button>
                  )}
                  <IconButton label={t("qcm.previous")} disabled={place <= 0} onClick={() => setViewed(rows[place - 1].sheet.index)}>
                    <ChevronLeft size={17} />
                  </IconButton>
                  <IconButton label={t("qcm.next")} disabled={place >= rows.length - 1} onClick={() => setViewed(rows[place + 1].sheet.index)}>
                    <ChevronRight size={17} />
                  </IconButton>
                </div>
                <p className="mb-2 text-[12px] text-[var(--text-muted)]">{t("qcm.reviewHint")}</p>
                <Review sheet={current.sheet} mcq={mcq} marks={current.marks} doubts={current.doubts} onToggle={(q, c) => toggle(current.sheet, current.marks[q], q, c)} />
              </>
            ) : (
              <ol className="space-y-2">
                {rows.map((r, i) => {
                  const doubts = r.doubts.filter(Boolean).length;
                  const double = twice(r.name, i);
                  return (
                    <li key={r.sheet.index} className="flex items-center gap-3 rounded-lg border border-[var(--panel-border)] p-2">
                      <button type="button" onClick={() => setViewed(r.sheet.index)} aria-label={t("qcm.view", { n: i + 1 })} className="h-[50px] w-[330px] shrink-0 overflow-hidden rounded bg-white ring-1 ring-black/10">
                        <img src={r.sheet.strip} alt="" className="w-full" />
                      </button>
                      <input
                        list={`${ids}-names`}
                        data-name
                        aria-label={t("stack.student", { n: i + 1 })}
                        value={r.name}
                        placeholder={t("stack.unnamed", { n: i + 1 })}
                        maxLength={80}
                        aria-invalid={double}
                        title={double ? t("stack.twice") : undefined}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => setChosen((c) => ({ ...c, [r.sheet.index]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key !== "Enter") return;
                          e.preventDefault();
                          const all = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] [data-name]")];
                          all[all.indexOf(e.currentTarget) + 1]?.focus();
                        }}
                        className={cx(inputClass, "min-w-0 flex-1 px-2 font-medium", double && "border-amber-500")}
                      />
                      <NumberBadge id={r.sheet.id} fromNumber={numbered[r.sheet.index] !== undefined && chosen[r.sheet.index] === undefined} count={list.length} />
                      <span className={cx("w-20 text-right tabular-nums", answered ? "font-semibold" : "text-[var(--text-muted)]")}>{answered ? `${points(r.totals.grade)} / ${points(r.totals.outOf)}` : "–"}</span>
                      <div className="flex w-28 justify-end">
                        {!answered ? (
                          <Button className="h-7 px-2 text-[12px]" title={t("qcm.asKeyHint")} onClick={() => useAsKey(r.sheet)}>
                            <KeyRound size={13} aria-hidden="true" /> {t("qcm.asKey")}
                          </Button>
                        ) : doubts ? (
                          <Button className="h-7 border-amber-500 px-2 text-[12px] text-amber-800 dark:text-amber-300" onClick={() => setViewed(r.sheet.index)}>
                            <TriangleAlert size={13} aria-hidden="true" /> {t("qcm.check", { n: doubts })}
                          </Button>
                        ) : (
                          <Button variant="ghost" className="h-7 px-2 text-[12px]" onClick={() => setViewed(r.sheet.index)}>
                            {t("qcm.see")}
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
          <datalist id={`${ids}-names`}>
            {missing.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </div>
      )}
    </Dialog>
  );
}
