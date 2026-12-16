/** Panneau de droite : propriétés de l'outil ou de la sélection, commentaires, ou correction de copies. */
import { GraduationCap, MessagesSquare, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "../i18n";
import { usePrefs, type RightPanelPref } from "../state/prefs";
import type { Tab } from "../state/types";
import { cx } from "../components/ui";
import { PropertiesPanel } from "../features/annotations/PropertiesPanel";
import { CommentsPanel, isComment } from "../features/comments/CommentsPanel";
import { GradingPanel } from "../features/grading/GradingPanel";

export function RightPanel({ tab }: { tab: Tab }) {
  const t = useT();
  const panel = usePrefs((s) => s.rightPanel);
  const count = tab.model.annotations.filter(isComment).length;
  const tabs: { id: RightPanelPref; label: string; icon: ReactNode; badge?: number }[] = [
    { id: "properties", label: t("props.title"), icon: <SlidersHorizontal size={15} aria-hidden="true" /> },
    { id: "comments", label: t("comments.title"), icon: <MessagesSquare size={15} aria-hidden="true" />, badge: count },
    { id: "grading", label: t("grading.title"), icon: <GraduationCap size={16} aria-hidden="true" /> },
  ];
  const current = tabs.find((x) => x.id === panel)!;
  return (
    <aside aria-label={current.label} className="flex w-[260px] shrink-0 flex-col border-l border-[var(--panel-border)] bg-[var(--panel-bg)]">
      <div role="tablist" aria-label={t("panel.right")} className="flex shrink-0 border-b border-[var(--panel-border)]">
        {tabs.map((x) => {
          const name = x.badge ? `${x.label} (${x.badge})` : x.label;
          const active = panel === x.id;
          return (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={name}
              title={name}
              onClick={() => usePrefs.getState().set({ rightPanel: x.id })}
              className={cx(
                "flex h-10 items-center justify-center gap-1.5 border-b-2 px-3 text-[12px] font-semibold tracking-wide uppercase transition-colors",
                active ? "min-w-0 flex-1 border-accent-600 text-[var(--text)]" : "shrink-0 border-transparent text-[var(--text-muted)] hover:text-[var(--text)]",
              )}
            >
              {/* Seul l'onglet ouvert montre son nom : les trois ne tiennent pas côte à côte. */}
              {!active && x.icon}
              {active && <span className="truncate">{x.label}</span>}
              {!!x.badge && <span className="rounded-full bg-black/8 px-1.5 text-[10.5px] tabular-nums dark:bg-white/15">{x.badge}</span>}
            </button>
          );
        })}
      </div>
      {panel === "properties" ? <PropertiesPanel tab={tab} /> : panel === "comments" ? <CommentsPanel tab={tab} /> : <GradingPanel tab={tab} />}
    </aside>
  );
}
