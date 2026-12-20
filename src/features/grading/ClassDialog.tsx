/** Classe ouverte : avancement, notes de chaque copie, statistiques, tableau et copies à rendre. */
import { FolderOpen, PenLine, Send, Sheet, TriangleAlert, Users } from "lucide-react";
import { useT } from "../../i18n";
import { usePrefs } from "../../state/prefs";
import { useApp } from "../../state/store";
import { Button, cx, Dialog, Spinner } from "../../components/ui";
import { runCommand } from "../system/commands";
import { openPath } from "../system/documents";
import { chooseClass, closeClass, exportGrades, nextToGrade, openCopy, readyCopies, returnCopies, updateOtherCopies } from "./classActions";
import { classStats, copyStatus, lostRows, otherScheme } from "./classGrades";
import { liveGrading, studentOf, useClass } from "./classStore";
import { formatPoints, gradingTotals } from "./grading";

const cell = "border-b border-[var(--panel-border)] px-2 py-1.5";

export function ClassDialog() {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const close = useApp((s) => s.closeDialog);
  const tabs = useApp((s) => s.tabs);
  const { title, copies, scheme, reading, busy } = useClass();
  const points = (n: number) => formatPoints(n, lang);
  const percent = (rate: number) => `${Math.round(rate * 100)} %`;

  const rows = copies.map((copy) => {
    const grading = liveGrading(copy, tabs);
    return { copy, grading, name: studentOf(copy, grading), status: copyStatus(grading), other: otherScheme(grading, scheme) };
  });
  const stats = classStats(rows.map((r) => r.grading), scheme);
  const others = rows.filter((r) => r.other);
  const lost = scheme ? others.filter((r) => lostRows(r.grading!, scheme).length).length : 0;
  const finished = rows.filter((r) => r.status === "done").length;
  const next = nextToGrade(tabs);
  const waiting = reading || !!busy;
  const splitOnlyCopy = async () => {
    close();
    const [copy] = copies;
    closeClass();
    await openPath(copy.path);
    runCommand("split_stack");
  };
  const open = (path: string) => {
    close();
    void openCopy(path);
  };

  const state = (r: (typeof rows)[number]) => {
    if (r.copy.state === "error") return t("class.unreadable");
    if (r.copy.state === "waiting") return "…";
    if (r.copy.state === "protected" && !r.grading) return t("class.protected");
    if (r.status === "todo") return t("class.todo");
    const totals = gradingTotals(r.grading!);
    if (r.status === "partial") return t("class.partial");
    return (
      <strong className="tabular-nums">
        {points(totals.grade)} / {points(totals.outOf)}
      </strong>
    );
  };

  return (
    <Dialog
      title={t("class.title", { name: title })}
      onClose={close}
      width="w-[900px]"
      footer={
        <>
          <Button variant="ghost" disabled={waiting} onClick={() => void chooseClass()} className="mr-auto">
            <FolderOpen size={15} aria-hidden="true" /> {t("class.change")}
          </Button>
          <Button disabled={waiting || !scheme || !finished} onClick={() => void exportGrades()} title={t("class.csvHint")}>
            <Sheet size={15} aria-hidden="true" /> {t("class.csv")}
          </Button>
          <Button disabled={waiting || !readyCopies(tabs).length} onClick={() => void returnCopies()} title={t("class.returnHint")}>
            <Send size={15} aria-hidden="true" /> {t("class.return")}
          </Button>
          <Button variant="primary" disabled={waiting || !next} data-autofocus onClick={() => next && open(next.path)}>
            <PenLine size={15} aria-hidden="true" /> {t(finished || rows.some((r) => r.status === "partial") ? "class.resume" : "class.start")}
          </Button>
        </>
      }
    >
      <div aria-live="polite">
        {reading ? (
          <p className="mb-3 text-[var(--text-muted)]">{t("class.reading", { n: copies.filter((c) => c.state !== "waiting").length, total: copies.length })}</p>
        ) : busy ? (
          <div className="mb-3">
            <Spinner label={t("class.working", { n: busy.done, total: busy.total })} />
          </div>
        ) : (
          <p className="mb-1">
            <Users size={15} className="mr-1.5 inline align-[-2px] text-accent-700 dark:text-accent-300" aria-hidden="true" />
            {t(finished > 1 ? "class.progress" : "class.progress1", { n: finished, total: copies.length })}
            {stats.mean !== null && (
              <span className="tabular-nums">
                {" · "}
                <strong>{t("class.meanValue", { mean: points(stats.mean), outOf: points(stats.outOf) })}</strong>
                {" · "}
                {t("class.range", { median: points(stats.median!), min: points(stats.min!), max: points(stats.max!) })}
              </span>
            )}
          </p>
        )}
      </div>
      {!waiting && stats.done > 1 && stats.hardest.length > 0 && (
        <p className="mb-1 text-[var(--text-muted)]">{t("class.hardest", { list: stats.hardest.map((r) => `${r.label} (${percent(r.rate!)})`).join(", ") })}</p>
      )}
      {!waiting && stats.skills.some((k) => k.rate !== null) && (
        <p className="mb-1 text-[var(--text-muted)]">
          {t("class.skills", { list: stats.skills.flatMap((k) => (k.rate === null ? [] : [`${k.label} (${percent(k.rate)})`])).join(", ") })}
        </p>
      )}
      {!waiting && !scheme && <p className="mb-1 text-[var(--text-muted)]">{t("class.noScheme")}</p>}
      {!waiting && copies.length === 1 && (
        <p className="mb-1 text-[var(--text-muted)]">
          {t("class.oneFile")}{" "}
          <button type="button" className="text-accent-700 underline dark:text-accent-300" onClick={() => void splitOnlyCopy()}>
            {t("stack.menu")}
          </button>
        </p>
      )}
      {!waiting && others.length > 0 && (
        <div className="my-3 flex items-center gap-3 rounded-md border border-amber-400/70 bg-amber-50 p-2.5 text-[12.5px] leading-snug text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          <TriangleAlert size={16} className="shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            {t(others.length > 1 ? "class.others" : "class.others1", { n: others.length })} {lost > 0 && t("class.othersLost", { n: lost })}
          </p>
          <Button onClick={() => void updateOtherCopies()}>{t("class.othersFix")}</Button>
        </div>
      )}
      <div className="scroll-thin mt-3 overflow-x-auto rounded-lg border border-[var(--panel-border)]">
        <table className="w-full border-collapse text-[12.5px]">
          <thead className="text-left text-[11.5px] text-[var(--text-muted)]">
            <tr>
              <th scope="col" className={cx(cell, "sticky left-0 bg-[var(--panel-bg)] font-semibold")}>
                {t("class.student")}
              </th>
              <th scope="col" className={cx(cell, "font-semibold")}>
                {t("grading.grade")}
              </th>
              {scheme?.rows.map((r) => (
                <th key={r.id} scope="col" title={r.label} className={cx(cell, "text-center font-semibold")}>
                  <span className="mx-auto block max-w-24 truncate">{r.label}</span>
                  {r.max > 0 && <span className="font-normal">/ {points(r.max)}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.copy.path} className="hover:bg-black/[0.03] dark:hover:bg-white/5">
                <th scope="row" className={cx(cell, "sticky left-0 max-w-72 bg-[var(--panel-bg)] text-left font-medium")}>
                  <button
                    type="button"
                    disabled={waiting || r.copy.state === "error"}
                    title={r.copy.folder ? `${r.copy.folder}/${r.copy.name}` : r.copy.name}
                    onClick={() => open(r.copy.path)}
                    className="block max-w-full truncate text-left text-accent-700 hover:underline disabled:text-[var(--text)] disabled:no-underline dark:text-accent-300"
                  >
                    {r.name}
                  </button>
                </th>
                <td className={cx(cell, "whitespace-nowrap", r.status !== "done" && "text-[var(--text-muted)]")}>
                  {state(r)}
                  {r.other && <TriangleAlert size={13} className="ml-1 inline align-[-2px] text-amber-600" aria-label={t("class.otherScheme")} />}
                </td>
                {scheme?.rows.map((q) => {
                  const value = r.other ? null : (r.grading?.rows.find((x) => x.id === q.id)?.points ?? null);
                  return (
                    <td key={q.id} className={cx(cell, "text-center tabular-nums", value === null && "text-[var(--text-muted)]")}>
                      {value === null ? "–" : points(value)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          {scheme && stats.done > 0 && (
            <tfoot>
              <tr>
                <th scope="row" className={cx(cell, "sticky left-0 border-b-0 bg-[var(--panel-bg)] text-left font-semibold")}>
                  {t("class.mean")}
                  <span className="block font-normal text-[var(--text-muted)]">{t("class.rate")}</span>
                </th>
                <td className={cx(cell, "border-b-0 align-top font-semibold tabular-nums")}>
                  {points(stats.mean!)} / {points(stats.outOf)}
                </td>
                {stats.rows.map((r) => (
                  <td key={r.id} className={cx(cell, "border-b-0 text-center font-semibold tabular-nums")}>
                    {r.mean === null ? "–" : points(r.mean)}
                    <span className="block font-normal text-[var(--text-muted)]">{r.rate === null ? "–" : percent(r.rate)}</span>
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-4 text-[12px] text-[var(--text-muted)]">
        <p>{t("class.stored")}</p>
        <button
          type="button"
          disabled={waiting}
          onClick={() => {
            closeClass();
            close();
          }}
          className="shrink-0 hover:text-[var(--text)] hover:underline disabled:opacity-40"
        >
          {t("class.close")}
        </button>
      </div>
    </Dialog>
  );
}
