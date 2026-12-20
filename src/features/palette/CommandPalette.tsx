/**
 * Palette de commandes (Ctrl+K) : un champ de recherche au-dessus de la fenêtre. On tape quelques
 * lettres (« fusion », « mot de passe », « qcm »), on choisit avec les flèches et Entrée.
 */
import { AppWindow, Clock, FileText, Search, Terminal } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { t as translateNow, useT, type MessageKey } from "../../i18n";
import { dirname } from "../../lib/bytes";
import { isMac } from "../../lib/platform";
import { usePrefs } from "../../state/prefs";
import { useApp } from "../../state/store";
import { cx } from "../../components/ui";
import { backend } from "../system/backend";
import { runCommand } from "../system/commands";
import { openPath } from "../system/documents";
import { useRecent } from "../system/integration";
import { formatKeys, shortcutLabel, SHORTCUTS } from "../system/shortcuts";
import { commandItems, fromAccelerator, remember, searchItems, type CatalogEntry, type PaletteItem } from "./palette";

/** Liste du menu, par langue (elle ne change qu'avec la langue). */
const catalogs = new Map<string, Promise<CatalogEntry[]>>();

/** Dans un navigateur (développement), la liste vient des raccourcis de l'interface. */
function fallbackCatalog(): CatalogEntry[] {
  return SHORTCUTS.filter((s) => !["escape", "nudge", "duplicate_annotation", "command_palette"].includes(s.id)).map((s) => ({
    id: s.id,
    label: translateNow(s.label),
    path: [translateNow(`shortcuts.${s.group}` as MessageKey)],
    accelerator: null,
  }));
}

function loadCatalog(lang: string): Promise<CatalogEntry[]> {
  let list = catalogs.get(lang);
  if (!list) {
    list = backend
      .menuCatalog()
      .then((entries) => entries ?? fallbackCatalog())
      .catch((err) => {
        console.warn("Liste des commandes indisponible", err);
        catalogs.delete(lang);
        return fallbackCatalog();
      });
    catalogs.set(lang, list);
  }
  return list;
}

function keysFor(entry: CatalogEntry): string | undefined {
  // Le raccourci de l'interface (une lettre pour les outils) passe avant celui du menu.
  return shortcutLabel(entry.id) ?? (entry.accelerator ? formatKeys(fromAccelerator(entry.accelerator, isMac)) : undefined);
}

const ICONS = { command: Terminal, tab: AppWindow, recent: FileText };

export function CommandPalette() {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const recentUsed = usePrefs((s) => s.paletteRecent);
  const tabs = useApp((s) => s.tabs);
  const activeTabId = useApp((s) => s.activeTabId);
  const recentFiles = useRecent((s) => s.files);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  // Élément actif avant l'ouverture : il reprend le focus si l'on ferme sans rien lancer.
  const [previous] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    let alive = true;
    void loadCatalog(lang).then((list) => alive && setCatalog(list));
    return () => {
      alive = false;
    };
  }, [lang]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const hasDocument = tabs.some((tab) => tab.id === activeTabId && tab.status === "ready");
  const items = useMemo<PaletteItem[]>(() => {
    const commands = commandItems(catalog, { hasDocument, keysFor });
    const openTabs: PaletteItem[] =
      tabs.length > 1
        ? tabs.filter((tab) => tab.id !== activeTabId).map((tab) => ({ key: `tab:${tab.id}`, kind: "tab", label: tab.title, detail: t("palette.tab") }))
        : [];
    const open = new Set(tabs.map((tab) => tab.filePath?.toLowerCase()));
    const files: PaletteItem[] = recentFiles
      .filter((file) => file.exists && !open.has(file.path.toLowerCase()))
      .map((file) => ({ key: `file:${file.path}`, kind: "recent", label: file.name, detail: `${t("palette.recentFile")} — ${dirname(file.path)}` }));
    return [...openTabs, ...commands, ...files];
  }, [catalog, hasDocument, tabs, activeTabId, recentFiles, t]);

  const results = useMemo(() => searchItems(items, query, recentUsed), [items, query, recentUsed]);
  const selected = Math.min(current, Math.max(0, results.length - 1));

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const close = (restoreFocus = true) => {
    useApp.getState().closeDialog();
    if (restoreFocus) previous?.focus?.();
  };

  const run = (item: PaletteItem | undefined) => {
    if (!item) return;
    // La palette se ferme d'abord : la commande peut ouvrir une autre boîte de dialogue.
    close(false);
    previous?.focus?.();
    if (item.kind === "tab") {
      useApp.getState().setActiveTab(item.key.slice("tab:".length));
    } else if (item.kind === "recent") {
      void openPath(item.key.slice("file:".length));
    } else {
      usePrefs.getState().set({ paletteRecent: remember(usePrefs.getState().paletteRecent, item.key) });
      runCommand(item.key, "ui");
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const move = (delta: number) => {
      e.preventDefault();
      if (results.length) setCurrent((selected + delta + results.length) % results.length);
    };
    switch (e.key) {
      case "ArrowDown":
        return move(1);
      case "ArrowUp":
        return move(-1);
      case "PageDown":
        return move(8);
      case "PageUp":
        return move(-8);
      case "Enter":
        e.preventDefault();
        return run(results[selected]);
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        return close();
      case "Tab":
        // Le focus reste dans le champ : Tab passe d'un résultat à l'autre.
        return move(e.shiftKey ? -1 : 1);
    }
  };

  const optionId = (index: number) => `${listId}-${index}`;
  const showRecentHint = !query.trim() && recentUsed.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-center bg-black/25 px-4 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={t("palette.title")} className="fade-in flex max-h-[70vh] w-[620px] max-w-full flex-col self-start overflow-hidden rounded-xl border border-[var(--panel-border)] bg-[var(--panel-bg)] shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-[var(--panel-border)] px-4">
          <Search size={17} className="shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={results.length ? optionId(selected) : undefined}
            aria-label={t("palette.title")}
            className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--text-muted)]"
            placeholder={t("palette.placeholder")}
            value={query}
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setCurrent(0);
            }}
            onKeyDown={onKeyDown}
          />
        </div>
        <ul ref={listRef} id={listId} role="listbox" aria-label={t("palette.results")} className="min-h-0 flex-1 overflow-y-auto py-1.5">
          {results.map((item, index) => {
            const Icon = showRecentHint && recentUsed.includes(item.key) ? Clock : ICONS[item.kind];
            return (
              <li
                key={item.key}
                id={optionId(index)}
                data-index={index}
                role="option"
                aria-selected={index === selected}
                className={cx("mx-1.5 flex cursor-default items-center gap-3 rounded-md px-3 py-1.5", index === selected && "bg-accent-600 text-white")}
                onMouseMove={() => index !== selected && setCurrent(index)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => run(item)}
              >
                <Icon size={15} className={cx("shrink-0", index === selected ? "text-white/85" : "text-[var(--text-muted)]")} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px]">{item.label}</div>
                  {item.detail && <div className={cx("truncate text-[11.5px]", index === selected ? "text-white/80" : "text-[var(--text-muted)]")}>{item.detail}</div>}
                </div>
                {item.keys && (
                  <kbd className={cx("shrink-0 rounded border px-1.5 py-0.5 font-mono text-[11px]", index === selected ? "border-white/40 text-white" : "border-[var(--panel-border)] text-[var(--text-muted)]")}>{item.keys}</kbd>
                )}
              </li>
            );
          })}
          {results.length === 0 && <li className="px-4 py-6 text-center text-[13px] text-[var(--text-muted)]">{t("palette.empty", { query: query.trim() })}</li>}
        </ul>
        <div className="border-t border-[var(--panel-border)] px-4 py-1.5 text-[11.5px] text-[var(--text-muted)]">{t("palette.hint")}</div>
      </div>
    </div>
  );
}

export default CommandPalette;
