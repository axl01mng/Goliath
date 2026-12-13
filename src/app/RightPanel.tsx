/** Panneau de droite : propriétés de l'outil ou de la sélection, ou liste des commentaires. */
import { useT } from "../i18n";
import { usePrefs, type RightPanelPref } from "../state/prefs";
import type { Tab } from "../state/types";
import { cx } from "../components/ui";
import { PropertiesPanel } from "../features/annotations/PropertiesPanel";
import { CommentsPanel, isComment } from "../features/comments/CommentsPanel";

export function RightPanel({ tab }: { tab: Tab }) {
  const t = useT();
  const panel = usePrefs((s) => s.rightPanel);
  const count = tab.model.annotations.filter(isComment).length;
  const tabs: { id: RightPanelPref; label: string }[] = [
    { id: "properties", label: t("props.title") },
    { id: "comments", label: count ? `${t("comments.title")} (${count})` : t("comments.title") },
  ];
  return (
    <aside aria-label={panel === "properties" ? t("props.title") : t("comments.title")} className="flex w-[260px] shrink-0 flex-col border-l border-[var(--panel-border)] bg-[var(--panel-bg)]">
      <div role="tablist" aria-label={t("panel.right")} className="flex shrink-0 border-b border-[var(--panel-border)]">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={panel === x.id}
            onClick={() => usePrefs.getState().set({ rightPanel: x.id })}
            className={cx(
              "flex-1 border-b-2 px-2 py-2.5 text-[12px] font-semibold tracking-wide uppercase transition-colors",
              panel === x.id ? "border-accent-600 text-[var(--text)]" : "border-transparent text-[var(--text-muted)] hover:text-[var(--text)]",
            )}
          >
            {x.label}
          </button>
        ))}
      </div>
      {panel === "properties" ? <PropertiesPanel tab={tab} /> : <CommentsPanel tab={tab} />}
    </aside>
  );
}
