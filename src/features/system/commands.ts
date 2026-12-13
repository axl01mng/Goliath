/**
 * Commandes de l'application. Le menu natif, les raccourcis clavier et les boutons de
 * l'interface passent tous par `runCommand`, avec les mêmes identifiants que le menu Rust.
 */
import { t } from "../../i18n";
import { imageAssetFromBytes } from "../../lib/image";
import { usePrefs } from "../../state/prefs";
import { activeTab, getTab, toast, useApp } from "../../state/store";
import type { Tab, Tool } from "../../state/types";
import { deleteSelection, insertImage } from "../annotations/actions";
import { printTab } from "../export/print";
import { deletePages, duplicatePages, insertBlankPage, rotatePages } from "../pages/pageOps";
import { nextZoom } from "../viewer/layout";
import { stepSearch } from "../viewer/search";
import { goToPage, requestFocus } from "../viewer/viewerEvents";
import { detachTab } from "./autosave";
import { backend } from "./backend";
import { closeTab, openWithDialog } from "./documents";
import { saveTab } from "./save";
import { checkForUpdates } from "./updater";
import { isMac } from "../../lib/platform";

export const TOOL_COMMANDS: Record<string, Tool> = {
  tool_select: "select",
  tool_highlight: "highlight",
  tool_underline: "underline",
  tool_strikeout: "strikeout",
  tool_note: "note",
  tool_ink: "ink",
  tool_rect: "rect",
  tool_ellipse: "ellipse",
  tool_arrow: "arrow",
  tool_text: "text",
  tool_edit_text: "editText",
};

function ready(): Tab | undefined {
  const tab = activeTab();
  return tab && tab.status === "ready" ? tab : undefined;
}

function editable(): Tab | undefined {
  const tab = ready();
  if (tab?.encrypted) {
    toast("info", t("tool.editLocked"));
    return undefined;
  }
  return tab;
}

/** Pages visées par une commande : la sélection des miniatures, sinon la page courante. */
export function targetPages(tab: Tab): string[] {
  if (tab.selectedPages.length) return tab.selectedPages.filter((id) => tab.model.pages.some((p) => p.id === id));
  const page = tab.model.pages[tab.view.page];
  return page ? [page.id] : [];
}

function setZoom(tab: Tab, zoom: number | null, fit: "width" | "page" | null = null) {
  useApp.getState().updateTab(tab.id, (x) => ({ view: { ...x.view, fit, zoom: zoom ?? x.view.zoom } }));
}

function isTextInput(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement) return !["checkbox", "radio", "button", "range", "color", "submit"].includes(el.type);
  return el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable;
}

export function rotate(tabId: string, delta: number) {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || tab.encrypted) return;
  const ids = targetPages(tab);
  useApp.getState().edit(tabId, (m) => rotatePages(m, ids, delta));
}

export function removePages(tabId: string, ids?: string[]) {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || tab.encrypted) return;
  const target = ids ?? targetPages(tab);
  if (target.length >= tab.model.pages.length) {
    toast("error", t("sidebar.cannotDeleteAll"));
    return;
  }
  useApp.getState().edit(tabId, (m) => deletePages(m, target));
  useApp.getState().updateTab(tabId, { selectedPages: [] });
  toast("info", t("sidebar.pagesDeleted", { n: target.length }), {
    action: { label: t("toolbar.undo"), run: () => useApp.getState().undo(tabId) },
  });
}

export function duplicate(tabId: string, ids?: string[]) {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || tab.encrypted) return;
  const target = ids ?? targetPages(tab);
  let created: string[] = [];
  useApp.getState().edit(tabId, (m) => {
    const r = duplicatePages(m, target);
    created = r.created;
    return r.model;
  });
  if (created.length) useApp.getState().updateTab(tabId, { selectedPages: created });
}

export function insertBlank(tabId: string, at?: number) {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || tab.encrypted) return;
  const position = at ?? tab.view.page + 1;
  let created = "";
  useApp.getState().edit(tabId, (m) => {
    const r = insertBlankPage(m, position);
    created = r.created;
    return r.model;
  });
  useApp.getState().updateTab(tabId, { selectedPages: [created] });
  setTimeout(() => goToPage({ tabId, page: position }), 30);
}

export async function addImageFromDialog(signature = false) {
  const tab = editable();
  if (!tab) return;
  try {
    const path = await backend.pickImageDialog(t("tool.image"));
    if (!path) return;
    const asset = await imageAssetFromBytes(await backend.readImage(path));
    insertImage(tab.id, asset, signature);
    toast("info", t(signature ? "signature.inserted" : "image.inserted"));
  } catch (err) {
    console.warn(err);
    toast("error", t("image.failed"));
  }
}

function cycleTab(direction: 1 | -1) {
  const { tabs, activeTabId, setActiveTab } = useApp.getState();
  if (tabs.length < 2) return;
  const index = tabs.findIndex((tab) => tab.id === activeTabId);
  setActiveTab(tabs[(index + direction + tabs.length) % tabs.length].id);
}

export async function togglePresentation(force?: boolean) {
  const on = force ?? !useApp.getState().presentation;
  if (on && !ready()) return;
  useApp.setState({ presentation: on });
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setFullscreen(on);
  } catch {
    if (on) await document.documentElement.requestFullscreen?.().catch(() => undefined);
    else if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
  }
}

const handlers: Record<string, () => void | Promise<void>> = {
  new_document: () => useApp.getState().openDialog({ type: "newDocument" }),
  new_window: () => backend.newWindow(),
  open: () => openWithDialog(),
  save: () => {
    const tab = ready();
    if (tab) void saveTab(tab.id);
  },
  save_as: () => {
    const tab = ready();
    if (tab) void saveTab(tab.id, true);
  },
  print: () => {
    const tab = ready();
    if (tab) void printTab(tab.id);
  },
  close_tab: () => {
    const tab = activeTab();
    if (tab) void closeTab(tab.id);
    else void import("./integration").then((m) => m.requestCloseWindow());
  },
  close_window: () => import("./integration").then((m) => m.requestCloseWindow()),
  quit: () => backend.requestQuit(),
  undo: () => {
    if (isTextInput(document.activeElement)) {
      document.execCommand("undo");
      return;
    }
    const tab = ready();
    if (tab) useApp.getState().undo(tab.id);
  },
  redo: () => {
    if (isTextInput(document.activeElement)) {
      document.execCommand("redo");
      return;
    }
    const tab = ready();
    if (tab) useApp.getState().redo(tab.id);
  },
  find: () => {
    if (!ready()) return;
    useApp.getState().setSearch({ open: true });
    setTimeout(() => requestFocus("search-input"), 0);
  },
  find_next: () => stepSearch(1),
  find_prev: () => stepSearch(-1),
  delete_selection: () => {
    const tab = ready();
    if (!tab) return;
    if (tab.selection.length) deleteSelection(tab.id);
    else if (tab.selectedPages.length) removePages(tab.id);
  },
  preferences: () => useApp.getState().openDialog({ type: "prefs" }),
  about: () => useApp.getState().openDialog({ type: "about" }),
  zoom_in: () => {
    const tab = ready();
    if (tab) setZoom(tab, nextZoom(tab.view.zoom, 1));
  },
  zoom_out: () => {
    const tab = ready();
    if (tab) setZoom(tab, nextZoom(tab.view.zoom, -1));
  },
  zoom_reset: () => {
    const tab = ready();
    if (tab) setZoom(tab, 1);
  },
  fit_width: () => {
    const tab = ready();
    if (tab) setZoom(tab, null, "width");
  },
  fit_page: () => {
    const tab = ready();
    if (tab) setZoom(tab, null, "page");
  },
  go_to_page: () => requestFocus("page-input"),
  toggle_sidebar: () => usePrefs.getState().set({ sidebarOpen: !usePrefs.getState().sidebarOpen }),
  toggle_properties: () => usePrefs.getState().set({ propertiesOpen: !usePrefs.getState().propertiesOpen }),
  presentation: () => togglePresentation(),
  add_image: () => addImageFromDialog(false),
  add_signature: () => {
    if (editable()) useApp.getState().openDialog({ type: "signature" });
  },
  rotate_cw: () => {
    const tab = editable();
    if (tab) rotate(tab.id, 90);
  },
  rotate_ccw: () => {
    const tab = editable();
    if (tab) rotate(tab.id, -90);
  },
  duplicate_page: () => {
    const tab = editable();
    if (tab) duplicate(tab.id);
  },
  delete_page: () => {
    const tab = editable();
    if (tab) removePages(tab.id);
  },
  insert_blank: () => {
    const tab = editable();
    if (tab) insertBlank(tab.id);
  },
  merge: () => useApp.getState().openDialog({ type: "merge" }),
  split: () => {
    if (ready()) useApp.getState().openDialog({ type: "split" });
  },
  extract: () => {
    if (ready()) useApp.getState().openDialog({ type: "extract" });
  },
  next_tab: () => cycleTab(1),
  prev_tab: () => cycleTab(-1),
  detach_tab: () => {
    const tab = ready();
    if (tab) void detachTab(tab.id);
  },
  shortcuts: () => useApp.getState().openDialog({ type: "shortcuts" }),
  check_updates: () => checkForUpdates(true),
  set_default: async () => {
    if (isMac || !(await backend.openDefaultAppsSettings())) useApp.getState().openDialog({ type: "prefs" });
  },
};

const recent = new Map<string, { source: string; at: number }>();

/**
 * Exécute une commande. Un raccourci peut arriver deux fois (clavier puis menu natif) :
 * les doublons rapprochés sont ignorés.
 */
export function runCommand(id: string, source: "menu" | "key" | "ui" = "ui") {
  const now = performance.now();
  if (source !== "ui") {
    // Un même raccourci peut arriver deux fois : par le menu natif et par le clavier de la vue.
    // Seul le doublon venant de l'autre source est ignoré (les répétitions volontaires passent).
    const last = recent.get(id);
    if (last && last.source !== source && now - last.at < 300) return;
    recent.set(id, { source, at: now });
  }
  const tool = TOOL_COMMANDS[id];
  if (tool) {
    if (tool !== "select" && !editable()) return;
    useApp.getState().setTool(tool);
    return;
  }
  const handler = handlers[id];
  if (!handler) {
    console.warn("Commande inconnue", id);
    return;
  }
  try {
    const result = handler();
    if (result instanceof Promise) result.catch((err) => toast("error", t("error.generic", { message: String(err?.message ?? err) })));
  } catch (err) {
    toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
  }
}

export { isTextInput };
