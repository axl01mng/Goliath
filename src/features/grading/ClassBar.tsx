/** En tête du panneau de correction : la classe ouverte, l'élève, et le passage à la copie suivante. */
import { ChevronLeft, ChevronRight, Scissors, TableProperties, TriangleAlert, Users } from "lucide-react";
import { useT } from "../../i18n";
import { usePrefs } from "../../state/prefs";
import { useApp } from "../../state/store";
import type { Tab } from "../../state/types";
import { Button, cx, IconButton, inputClass } from "../../components/ui";
import { runCommand } from "../system/commands";
import { shortcutLabel } from "../system/shortcuts";
import { followClass, leadClass, nameStudent, stepCopy } from "./classActions";
import { copyStatus, sameScheme } from "./classGrades";
import { copyAt, liveGrading, useClass } from "./classStore";

export function ClassBar({ tab }: { tab: Tab }) {
  const t = useT();
  const { title, folder, copies, scheme, moving } = useClass();
  const tabs = useApp((s) => s.tabs);
  const autoGrade = usePrefs((s) => s.classAutoGrade);
  const copy = folder ? copyAt(tab.filePath) : undefined;

  if (!folder || !copy) {
    return (
      <div className="mb-4 space-y-1.5">
        <Button className="w-full" onClick={() => runCommand("open_class")} title={t("class.menuHint")}>
          <Users size={15} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{folder ? t("class.back", { name: title }) : t("class.menu")}</span>
        </Button>
        {!folder && tab.model.pages.length > 1 && (
          <Button variant="ghost" className="w-full" onClick={() => runCommand("split_stack")} title={t("stack.menuHint")}>
            <Scissors size={15} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{t("stack.menu")}</span>
          </Button>
        )}
      </div>
    );
  }

  const index = copies.findIndex((c) => c.path === copy.path);
  const finished = copies.filter((c) => copyStatus(liveGrading(c, tabs)) === "done").length;
  const grading = tab.model.grading;
  const apart = !!scheme && !tab.locked && !(grading && sameScheme(grading, scheme));
  return (
    <section aria-label={t("class.title", { name: title })} className="mb-4 rounded-lg border border-[var(--panel-border)] p-2.5">
      <div className="mb-2 flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[12.5px] font-semibold" title={title}>
            {title}
          </h3>
          <p className="text-[11.5px] text-[var(--text-muted)]">
            {t("class.position", { n: index + 1, total: copies.length })} · {t(finished > 1 ? "class.finished" : "class.finished1", { n: finished })}
          </p>
        </div>
        <IconButton label={t("class.show")} onClick={() => runCommand("open_class")}>
          <TableProperties size={16} />
        </IconButton>
      </div>
      <input
        aria-label={t("class.student")}
        title={t("class.studentHint")}
        value={grading?.student ?? ""}
        placeholder={copy.student}
        maxLength={120}
        disabled={tab.locked}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
        onChange={(e) => nameStudent(tab.id, e.target.value)}
        className={cx(inputClass, "mb-2 w-full px-2 text-[13px] font-medium placeholder:text-[var(--text)]")}
      />
      {apart && (
        <div role="status" className="mb-2 rounded-md border border-amber-400/70 bg-amber-50 p-2 text-[12px] leading-snug text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="mb-1.5">
            <TriangleAlert size={13} className="mr-1 inline align-[-2px]" aria-hidden="true" />
            {t("class.apart")}
          </p>
          <Button className="mb-1 h-auto min-h-8 w-full py-1 whitespace-normal" onClick={() => followClass(tab.id)}>
            {t("class.follow")}
          </Button>
          {!!grading?.rows.length && (
            <Button className="h-auto min-h-8 w-full py-1 whitespace-normal" onClick={() => leadClass(tab.id)}>
              {t("class.lead")}
            </Button>
          )}
        </div>
      )}
      <div className="flex gap-1">
        <IconButton label={t("class.prev")} shortcut={shortcutLabel("class_prev")} disabled={moving || index === 0} onClick={() => void stepCopy(-1)} className="border border-[var(--panel-border)]">
          <ChevronLeft size={16} />
        </IconButton>
        <Button variant="primary" data-next-copy disabled={moving} onClick={() => void stepCopy(1)} title={`${t("class.nextHint")} (${shortcutLabel("class_next")})`} className="min-w-0 flex-1">
          <span className="truncate">{index === copies.length - 1 ? t("class.last") : t("class.next")}</span>
          <ChevronRight size={16} className="shrink-0" aria-hidden="true" />
        </Button>
      </div>
      <label className="mt-2 flex items-start gap-1.5 text-[12px] leading-snug" title={t("class.autoGradeHint")}>
        <input type="checkbox" checked={autoGrade} onChange={(e) => usePrefs.getState().set({ classAutoGrade: e.target.checked })} className="mt-0.5 accent-accent-600" />
        {t("class.autoGrade")}
      </label>
    </section>
  );
}
