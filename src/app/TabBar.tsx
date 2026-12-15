import { ExternalLink, FileText, LoaderCircle, Lock, Plus, X } from "lucide-react";
import { useRef } from "react";
import { useT } from "../i18n";
import { isDirty, useApp } from "../state/store";
import { cx, IconButton } from "../components/ui";
import { detachTab } from "../features/system/autosave";
import { closeTab, openWithDialog } from "../features/system/documents";
import { shortcutLabel } from "../features/system/shortcuts";

/**
 * Onglets des documents ouverts. Glisser un onglet le déplace ; le glisser vers le bas (hors de
 * la barre) le détache dans une nouvelle fenêtre.
 */
export function TabBar() {
  const t = useT();
  const tabs = useApp((s) => s.tabs);
  const activeId = useApp((s) => s.activeTabId);
  const setActive = useApp((s) => s.setActiveTab);
  const moveTab = useApp((s) => s.moveTab);
  const barRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);

  const onPointerDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button[data-close]")) return;
    drag.current = { id, x: e.clientX, y: e.clientY, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
    d.moved = true;
    const bar = barRef.current;
    if (!bar) return;
    const items = [...bar.querySelectorAll<HTMLElement>("[data-tab-id]")];
    const from = items.findIndex((el) => el.dataset.tabId === d.id);
    const to = items.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX < r.right;
    });
    if (from >= 0 && to >= 0 && from !== to) moveTab(from, to);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const bar = barRef.current?.getBoundingClientRect();
    if (d.moved && bar && e.clientY > bar.bottom + 80) void detachTab(d.id);
  };

  return (
    <div className="flex h-9 shrink-0 items-end gap-1 border-b border-[var(--panel-border)] bg-[var(--app-bg)] px-2 pt-1">
      <div ref={barRef} role="tablist" aria-label={t("tabs.label")} className="scroll-thin flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          const dirty = tab.status === "ready" && isDirty(tab);
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              title={tab.filePath ?? tab.title}
              onClick={() => setActive(tab.id)}
              onAuxClick={(e) => {
                if (e.button === 1) void closeTab(tab.id);
              }}
              onKeyDown={(e) => {
                const index = tabs.findIndex((x) => x.id === tab.id);
                if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                  const next = tabs[(index + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
                  setActive(next.id);
                  setTimeout(() => barRef.current?.querySelector<HTMLElement>(`[data-tab-id="${next.id}"]`)?.focus(), 0);
                } else if (e.key === "Delete") {
                  void closeTab(tab.id);
                }
              }}
              onPointerDown={(e) => onPointerDown(e, tab.id)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              className={cx(
                "group flex h-8 max-w-[240px] min-w-[120px] shrink-0 cursor-default items-center gap-1.5 rounded-t-lg border border-b-0 pr-1 pl-2.5 select-none",
                active
                  ? "border-[var(--panel-border)] bg-[var(--panel-bg)] text-[var(--text)]"
                  : "border-transparent text-[var(--text-muted)] hover:bg-black/5 dark:hover:bg-white/5",
              )}
            >
              {tab.status === "loading" ? (
                <LoaderCircle size={14} className="shrink-0 animate-spin" aria-label={t("tabs.loading")} />
              ) : tab.locked || tab.model.security || tab.status === "password" ? (
                <Lock size={14} className="shrink-0" aria-hidden="true" />
              ) : (
                <FileText size={14} className="shrink-0" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1 truncate text-[12.5px]">{tab.title}</span>
              {dirty && (
                <span className="h-2 w-2 shrink-0 rounded-full bg-accent-600 group-hover:hidden" role="img" aria-label={t("tabs.unsaved")} title={t("tabs.unsaved")} />
              )}
              <button
                type="button"
                data-close
                aria-label={t("tabs.close", { name: tab.title })}
                title={t("tabs.close", { name: tab.title })}
                onClick={(e) => {
                  e.stopPropagation();
                  void closeTab(tab.id);
                }}
                className={cx("shrink-0 rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/15", dirty ? "hidden group-hover:block" : active ? "" : "opacity-0 group-hover:opacity-100 focus:opacity-100")}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      </div>
      <IconButton label={t("tabs.new")} shortcut={shortcutLabel("open")} onClick={() => void openWithDialog()} className="mb-0.5 h-7 min-w-7">
        <Plus size={15} />
      </IconButton>
      {activeId && tabs.length > 0 && (
        <IconButton label={t("tabs.detach")} onClick={() => activeId && void detachTab(activeId)} className="mb-0.5 h-7 min-w-7">
          <ExternalLink size={14} />
        </IconButton>
      )}
    </div>
  );
}
