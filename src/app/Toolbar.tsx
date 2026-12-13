import {
  ChevronDown,
  ChevronUp,
  Circle,
  Ellipsis,
  FolderOpen,
  Highlighter,
  ImagePlus,
  MousePointer2,
  MoveUpRight,
  PanelLeft,
  PanelRight,
  PenLine,
  Presentation,
  Printer,
  Redo2,
  Save,
  Search,
  Signature,
  Square,
  StickyNote,
  Strikethrough,
  TextCursorInput,
  Type,
  Underline,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT, type MessageKey } from "../i18n";
import { usePrefs } from "../state/prefs";
import { isDirty, useActiveTab, useApp } from "../state/store";
import type { Tool } from "../state/types";
import { cx, IconButton, Separator } from "../components/ui";
import { runCommand } from "../features/system/commands";
import { shortcutLabel } from "../features/system/shortcuts";
import { goToPage, onFocusRequest } from "../features/viewer/viewerEvents";
import { ZOOM_STEPS } from "../features/viewer/layout";

const TOOLS: { tool: Tool; command: string; label: MessageKey; icon: ReactNode }[] = [
  { tool: "select", command: "tool_select", label: "tool.select", icon: <MousePointer2 size={17} /> },
  { tool: "highlight", command: "tool_highlight", label: "tool.highlight", icon: <Highlighter size={17} /> },
  { tool: "underline", command: "tool_underline", label: "tool.underline", icon: <Underline size={17} /> },
  { tool: "strikeout", command: "tool_strikeout", label: "tool.strikeout", icon: <Strikethrough size={17} /> },
  { tool: "note", command: "tool_note", label: "tool.note", icon: <StickyNote size={17} /> },
  { tool: "ink", command: "tool_ink", label: "tool.ink", icon: <PenLine size={17} /> },
  { tool: "rect", command: "tool_rect", label: "tool.rect", icon: <Square size={17} /> },
  { tool: "ellipse", command: "tool_ellipse", label: "tool.ellipse", icon: <Circle size={17} /> },
  { tool: "arrow", command: "tool_arrow", label: "tool.arrow", icon: <MoveUpRight size={17} /> },
  { tool: "text", command: "tool_text", label: "tool.text", icon: <Type size={17} /> },
  { tool: "editText", command: "tool_edit_text", label: "tool.editText", icon: <TextCursorInput size={17} /> },
];

function PageInput({ page, count, tabId }: { page: number; count: number; tabId: string }) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(String(page + 1));
  useEffect(() => setValue(String(page + 1)), [page]);
  useEffect(
    () =>
      onFocusRequest((id) => {
        if (id === "page-input") {
          ref.current?.focus();
          ref.current?.select();
        }
      }),
    [],
  );
  const submit = () => {
    const n = Number.parseInt(value, 10);
    if (Number.isFinite(n) && n >= 1 && n <= count) goToPage({ tabId, page: n - 1 });
    else setValue(String(page + 1));
  };
  return (
    <div className="flex items-center gap-1 text-[12.5px] text-[var(--text-muted)]">
      <label className="sr-only" htmlFor="goliath-page-input">
        {t("pages.goTo")}
      </label>
      <input
        id="goliath-page-input"
        ref={ref}
        inputMode="numeric"
        value={value}
        title={`${t("pages.goTo")} (${shortcutLabel("go_to_page")})`}
        onChange={(e) => setValue(e.target.value.replace(/[^0-9]/g, ""))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            submit();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            setValue(String(page + 1));
            (e.target as HTMLInputElement).blur();
          }
        }}
        onBlur={submit}
        className="h-7 w-11 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] text-center text-[var(--text)] tabular-nums"
      />
      <span className="whitespace-nowrap tabular-nums">{t("toolbar.pageOf", { n: count })}</span>
    </div>
  );
}

function ZoomSelect({ zoom, fit }: { zoom: number; fit: "width" | "page" | null }) {
  const t = useT();
  const value = fit ?? "custom";
  return (
    <select
      aria-label={t("toolbar.zoom")}
      title={t("toolbar.zoom")}
      value={value}
      onChange={(e) => {
        const v = e.target.value;
        if (v === "width") runCommand("fit_width");
        else if (v === "page") runCommand("fit_page");
        else if (v !== "custom") {
          const tab = useApp.getState().tabs.find((x) => x.id === useApp.getState().activeTabId);
          if (tab) useApp.getState().updateTab(tab.id, (x) => ({ view: { ...x.view, zoom: Number(v), fit: null } }));
        }
      }}
      className="h-7 w-[158px] rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-1 text-[12.5px] tabular-nums"
    >
      <option value="custom">{Math.round(zoom * 100)} %</option>
      <option value="width">{t("toolbar.fitWidth")}</option>
      <option value="page">{t("toolbar.fitPage")}</option>
      {ZOOM_STEPS.map((z) => (
        <option key={z} value={z}>
          {Math.round(z * 100)} %
        </option>
      ))}
    </select>
  );
}

/** Commandes du menu « Plus » précédées d'un séparateur. */
const SEPARATED = new Set(["rotate_ccw", "merge", "save_as"]);

function MoreMenu() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  const items: [string, MessageKey][] = [
    ["new_document", "newDoc.menu"],
    ["rotate_ccw", "sidebar.rotateLeft"],
    ["rotate_cw", "sidebar.rotateRight"],
    ["insert_blank", "sidebar.insertBlank"],
    ["duplicate_page", "sidebar.duplicate"],
    ["delete_page", "sidebar.delete"],
    ["merge", "merge.title"],
    ["split", "split.title"],
    ["extract", "extract.title"],
    ["save_as", "toolbar.saveAs"],
    ["detach_tab", "tabs.detach"],
    ["shortcuts", "shortcuts.title"],
    ["preferences", "prefs.title"],
    ["about", "about.title"],
  ];
  return (
    <div ref={ref} className="relative">
      <IconButton label={t("toolbar.more")} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Ellipsis size={17} />
      </IconButton>
      {open && (
        <div
          role="menu"
          className="fade-in absolute top-9 right-0 z-40 w-60 rounded-lg border border-[var(--panel-border)] bg-[var(--panel-bg)] py-1 shadow-xl"
          onKeyDown={(e) => {
            const list = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
            const index = list.indexOf(document.activeElement as HTMLElement);
            if (e.key === "ArrowDown") list[(index + 1) % list.length]?.focus();
            else if (e.key === "ArrowUp") list[(index - 1 + list.length) % list.length]?.focus();
            else if (e.key === "Escape") setOpen(false);
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {items.map(([command, label], i) => (
            <button
              key={command}
              type="button"
              role="menuitem"
              autoFocus={i === 0}
              className={cx("flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-black/5 focus:bg-black/5 focus:outline-none dark:hover:bg-white/10 dark:focus:bg-white/10", SEPARATED.has(command) && "mt-1 border-t border-[var(--panel-border)] pt-2")}
              onClick={() => {
                setOpen(false);
                runCommand(command);
              }}
            >
              <span>{t(label)}</span>
              <span className="text-[11px] text-[var(--text-muted)]">{shortcutLabel(command)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Toolbar() {
  const t = useT();
  const tab = useActiveTab();
  const tool = useApp((s) => s.tool);
  const searchOpen = useApp((s) => s.search.open);
  const sidebarOpen = usePrefs((s) => s.sidebarOpen);
  const propertiesOpen = usePrefs((s) => s.propertiesOpen);
  if (!tab) return null;
  const ready = tab.status === "ready";
  const locked = !ready || tab.encrypted;
  const count = tab.model.pages.length;

  return (
    <div role="toolbar" aria-label={t("toolbar.label")} className="flex h-11 shrink-0 items-center gap-0.5 border-b border-[var(--panel-border)] bg-[var(--panel-bg)] px-2">
      <IconButton label={t("toolbar.sidebar")} shortcut={shortcutLabel("toggle_sidebar")} active={sidebarOpen} onClick={() => runCommand("toggle_sidebar")} disabled={!ready}>
        <PanelLeft size={17} />
      </IconButton>
      <Separator />
      <IconButton label={t("toolbar.open")} shortcut={shortcutLabel("open")} onClick={() => runCommand("open")}>
        <FolderOpen size={17} />
      </IconButton>
      <IconButton label={t("toolbar.save")} shortcut={shortcutLabel("save")} onClick={() => runCommand("save")} disabled={locked} className={cx(ready && isDirty(tab) && "text-accent-700 dark:text-accent-300")}>
        <Save size={17} />
      </IconButton>
      <IconButton label={t("toolbar.print")} shortcut={shortcutLabel("print")} onClick={() => runCommand("print")} disabled={!ready}>
        <Printer size={17} />
      </IconButton>
      <Separator />
      <IconButton label={t("toolbar.undo")} shortcut={shortcutLabel("undo")} onClick={() => runCommand("undo")} disabled={locked || tab.past.length === 0}>
        <Undo2 size={17} />
      </IconButton>
      <IconButton label={t("toolbar.redo")} shortcut={shortcutLabel("redo")} onClick={() => runCommand("redo")} disabled={locked || tab.future.length === 0}>
        <Redo2 size={17} />
      </IconButton>
      <Separator />

      <div role="group" aria-label={t("toolbar.tools")} className="scroll-thin flex min-w-0 shrink items-center gap-0.5 overflow-x-auto">
        {TOOLS.map(({ tool: id, command, label, icon }) => (
          <IconButton
            key={id}
            label={t(label)}
            shortcut={shortcutLabel(command)}
            active={tool === id}
            disabled={id !== "select" && locked}
            onClick={() => runCommand(command)}
          >
            {icon}
          </IconButton>
        ))}
        <IconButton label={t("tool.image")} onClick={() => runCommand("add_image")} disabled={locked}>
          <ImagePlus size={17} />
        </IconButton>
        <IconButton label={t("tool.signature")} onClick={() => runCommand("add_signature")} disabled={locked}>
          <Signature size={17} />
        </IconButton>
      </div>

      <div className="flex-1" />

      {ready && count > 0 && (
        <>
          <IconButton label={t("toolbar.prevPage")} onClick={() => goToPage({ tabId: tab.id, page: Math.max(0, tab.view.page - 1) })} disabled={tab.view.page <= 0}>
            <ChevronUp size={17} />
          </IconButton>
          <PageInput page={Math.min(tab.view.page, count - 1)} count={count} tabId={tab.id} />
          <IconButton label={t("toolbar.nextPage")} onClick={() => goToPage({ tabId: tab.id, page: Math.min(count - 1, tab.view.page + 1) })} disabled={tab.view.page >= count - 1}>
            <ChevronDown size={17} />
          </IconButton>
          <Separator />
          <IconButton label={t("toolbar.zoomOut")} shortcut={shortcutLabel("zoom_out")} onClick={() => runCommand("zoom_out")}>
            <ZoomOut size={17} />
          </IconButton>
          <ZoomSelect zoom={tab.view.zoom} fit={tab.view.fit} />
          <IconButton label={t("toolbar.zoomIn")} shortcut={shortcutLabel("zoom_in")} onClick={() => runCommand("zoom_in")}>
            <ZoomIn size={17} />
          </IconButton>
          <Separator />
        </>
      )}
      <IconButton label={t("toolbar.search")} shortcut={shortcutLabel("find")} active={searchOpen} onClick={() => (searchOpen ? useApp.getState().setSearch({ open: false }) : runCommand("find"))} disabled={!ready}>
        <Search size={17} />
      </IconButton>
      <IconButton label={t("toolbar.presentation")} shortcut={shortcutLabel("presentation")} onClick={() => runCommand("presentation")} disabled={!ready}>
        <Presentation size={17} />
      </IconButton>
      <IconButton label={t("toolbar.properties")} shortcut={shortcutLabel("toggle_properties")} active={propertiesOpen} onClick={() => runCommand("toggle_properties")} disabled={!ready}>
        <PanelRight size={17} />
      </IconButton>
      <MoreMenu />
    </div>
  );
}
