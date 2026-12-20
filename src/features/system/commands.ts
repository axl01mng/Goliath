/**
 * Commandes de l'application. Le menu natif, les raccourcis clavier et les boutons de
 * l'interface passent tous par `runCommand`, avec les mêmes identifiants que le menu Rust.
 */
import { t } from "../../i18n";
import { imageAssetFromBytes } from "../../lib/image";
import { usePrefs, type RightPanelPref } from "../../state/prefs";
import { activeTab, getTab, setToolStyle, toast, useApp } from "../../state/store";
import { VIEW_TOOLS, type Tab, type Tool } from "../../state/types";
import { deleteSelection, insertImage } from "../annotations/actions";
import { CUSTOM_STAMP } from "../annotations/stamps";
import { closeCompare, useCompare } from "../compare/session";
import { moveRuler } from "../easyread/ruler";
import { DEFAULT_EASY_READ, nextSize } from "../easyread/style";
import { isFormTool } from "../forms/fields";
import { toggleInstrument } from "../geometry/store";
import { openClass, stepCopy } from "../grading/classActions";
import type { InstrumentKind } from "../geometry/instruments";
import { openMath } from "../math/actions";
import { openOcr } from "../ocr/open";
import { addBookmark } from "../outline/actions";
import { deletePages, duplicatePages, insertBlankPage, rotatePages } from "../pages/pageOps";
import { openPhotos } from "../photos/open";
import { toggleQuiz } from "../revision/quiz";
import { nextZoom } from "../viewer/layout";
import { stepSearch } from "../viewer/search";
import { goToPage, navigateHistory, requestFocus, setAutoScroll, stepPages } from "../viewer/viewerEvents";
import { saveAsText } from "../viewer/textExport";
import { readAloud, stopReading, togglePauseReading } from "../viewer/readAloud";
import { ensure } from "../security/access";
import { detachTab } from "./autosave";
import { backend } from "./backend";
import { closeTab, openWithDialog } from "./documents";
import { saveTab } from "./save";
import { checkForUpdates } from "./updater";
import { isMac } from "../../lib/platform";

export const TOOL_COMMANDS: Record<string, Tool> = {
  tool_select: "select",
  tool_hand: "hand",
  tool_zoom_area: "zoomArea",
  tool_snapshot: "snapshot",
  tool_highlight: "highlight",
  tool_underline: "underline",
  tool_strikeout: "strikeout",
  tool_note: "note",
  tool_ink: "ink",
  tool_rect: "rect",
  tool_ellipse: "ellipse",
  tool_arrow: "arrow",
  tool_line: "line",
  tool_polygon: "polygon",
  tool_polyline: "polyline",
  tool_cloud: "cloud",
  tool_text: "text",
  tool_textbox: "textbox",
  tool_callout: "callout",
  tool_edit_text: "editText",
  tool_stamp: "stamp",
  tool_fill_blank: "fillBlank",
  tool_check: "check",
  tool_cross: "cross",
  tool_dot: "dot",
  tool_caret: "caret",
  tool_replace: "replace",
  tool_eraser: "eraser",
  tool_measure_distance: "measureDistance",
  tool_measure_perimeter: "measurePerimeter",
  tool_measure_area: "measureArea",
  tool_redact: "redact",
  tool_form_edit: "formEdit",
  tool_form_text: "formText",
  tool_form_check: "formCheck",
  tool_form_radio: "formRadio",
  tool_form_combo: "formCombo",
  tool_form_list: "formList",
};

/** Choisit un modèle de tampon et active l'outil Tampon. */
export function chooseStamp(preset: string) {
  if (!editable()) return;
  setToolStyle("stamp", { stampPreset: preset });
  useApp.getState().setTool("stamp");
  // Le libellé d'un tampon personnalisé se saisit dans le panneau de propriétés.
  if (preset === CUSTOM_STAMP) usePrefs.getState().set({ propertiesOpen: true, rightPanel: "properties" });
}

/** Ouvre le panneau de droite sur un contenu, ou le ferme s'il l'affiche déjà. */
function toggleRightPanel(panel: RightPanelPref) {
  const prefs = usePrefs.getState();
  if (prefs.propertiesOpen && prefs.rightPanel === panel) prefs.set({ propertiesOpen: false });
  else prefs.set({ propertiesOpen: true, rightPanel: panel });
}

function ready(): Tab | undefined {
  const tab = activeTab();
  return tab && tab.status === "ready" ? tab : undefined;
}

function editable(): Tab | undefined {
  const tab = ready();
  return tab && ensure(tab, "modify") ? tab : undefined;
}

function geometry(kind: InstrumentKind) {
  const tab = editable();
  if (tab) toggleInstrument(tab.id, kind);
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

/** Lecture facile : le zoom règle la taille du texte (0 : taille d'origine). */
function resizeEasyText(direction: 1 | -1 | 0) {
  const { easyRead, set } = usePrefs.getState();
  set({ easyRead: { ...easyRead, size: direction ? nextSize(easyRead.size, direction) : DEFAULT_EASY_READ.size } });
}

function isTextInput(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement) return !["checkbox", "radio", "button", "range", "color", "submit"].includes(el.type);
  return el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable;
}

export function rotate(tabId: string, delta: number) {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || tab.locked) return;
  const ids = targetPages(tab);
  useApp.getState().edit(tabId, (m) => rotatePages(m, ids, delta));
}

export function removePages(tabId: string, ids?: string[]) {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || tab.locked) return;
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
  if (!tab || tab.status !== "ready" || tab.locked) return;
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
  if (!tab || tab.status !== "ready" || tab.locked) return;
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
  // Une boîte de dialogue ouverte resterait cachée derrière, et recevrait les touches.
  if (on && (!ready() || useApp.getState().dialog)) return;
  useApp.setState({ presentation: on });
  try {
    if (await backend.setPresenting(on)) return;
    if (on) await document.documentElement.requestFullscreen?.().catch(() => undefined);
    else if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
  } catch (err) {
    // La présentation reste utilisable dans la fenêtre.
    console.warn("Plein écran indisponible", err);
  }
}

const handlers: Record<string, () => void | Promise<void>> = {
  new_document: () => useApp.getState().openDialog({ type: "newDocument" }),
  photos: () => openPhotos(),
  open_class: () => openClass(),
  qcm_create: () => useApp.getState().openDialog({ type: "qcm" }),
  qcm_grade: async () => {
    if (!ready()) await openWithDialog();
    const tab = ready();
    if (tab && ensure(tab, "copy")) useApp.getState().openDialog({ type: "qcmGrade" });
  },
  split_stack: async () => {
    if (!ready()) await openWithDialog();
    const tab = ready();
    if (tab && ensure(tab, "copy")) useApp.getState().openDialog({ type: "stack" });
  },
  class_next: () => stepCopy(1),
  class_prev: () => stepCopy(-1),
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
    if (tab && ensure(tab, "print")) useApp.getState().openDialog({ type: "printOptions" });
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
    if (tab && useApp.getState().easyRead) resizeEasyText(1);
    else if (tab) setZoom(tab, nextZoom(tab.view.zoom, 1));
  },
  zoom_out: () => {
    const tab = ready();
    if (tab && useApp.getState().easyRead) resizeEasyText(-1);
    else if (tab) setZoom(tab, nextZoom(tab.view.zoom, -1));
  },
  zoom_reset: () => {
    const tab = ready();
    if (tab && useApp.getState().easyRead) resizeEasyText(0);
    else if (tab) setZoom(tab, 1);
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
  toggle_properties: () => toggleRightPanel("properties"),
  toggle_comments: () => {
    if (ready()) toggleRightPanel("comments");
  },
  toggle_grading: () => {
    if (ready()) toggleRightPanel("grading");
  },
  presentation: () => togglePresentation(),
  add_image: () => addImageFromDialog(false),
  add_math: () => {
    const tab = editable();
    if (tab) openMath(tab.id);
  },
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
    if (editable()) useApp.getState().openDialog({ type: "split" });
  },
  extract: () => {
    if (editable()) useApp.getState().openDialog({ type: "extract" });
  },
  compare: () => useApp.getState().openDialog({ type: "compare" }),
  redact_search: () => {
    if (editable()) useApp.getState().openDialog({ type: "redactSearch" });
  },
  redact_apply: () => {
    if (editable()) useApp.getState().openDialog({ type: "redactApply" });
  },
  next_tab: () => cycleTab(1),
  prev_tab: () => cycleTab(-1),
  detach_tab: () => {
    const tab = ready();
    if (tab) void detachTab(tab.id);
  },
  shortcuts: () => useApp.getState().openDialog({ type: "shortcuts" }),
  command_palette: () => {
    const { dialog, openDialog, closeDialog, presentation } = useApp.getState();
    if (dialog?.type === "palette") closeDialog();
    else if (!dialog && !presentation) openDialog({ type: "palette" });
  },
  add_bookmark: () => {
    // Ctrl+B dans un champ de saisie reste au champ (le menu natif reçoit la touche partout).
    const tab = editable();
    if (tab && !isTextInput(document.activeElement)) void addBookmark(tab.id);
  },
  toggle_outline: () => {
    if (!ready()) return;
    const prefs = usePrefs.getState();
    if (prefs.sidebarOpen && prefs.sidebarPanel === "outline") prefs.set({ sidebarOpen: false });
    else prefs.set({ sidebarOpen: true, sidebarPanel: "outline" });
  },
  check_updates: () => checkForUpdates(true),
  next_page: () => {
    const tab = ready();
    if (tab) stepPages(tab.id, 1);
  },
  prev_page: () => {
    const tab = ready();
    if (tab) stepPages(tab.id, -1);
  },
  first_page: () => {
    const tab = ready();
    if (tab) stepPages(tab.id, "first");
  },
  last_page: () => {
    const tab = ready();
    if (tab) stepPages(tab.id, "last");
  },
  nav_back: () => {
    const tab = ready();
    if (tab) navigateHistory(tab.id, -1);
  },
  nav_forward: () => {
    const tab = ready();
    if (tab) navigateHistory(tab.id, 1);
  },
  scroll_continuous: () => usePrefs.getState().set({ scrollMode: "continuous" }),
  scroll_page: () => usePrefs.getState().set({ scrollMode: "page" }),
  spread_none: () => usePrefs.getState().set({ spreadMode: "none" }),
  spread_pairs: () => usePrefs.getState().set({ spreadMode: "pairs" }),
  spread_cover: () => usePrefs.getState().set({ spreadMode: "cover" }),
  page_theme_normal: () => usePrefs.getState().set({ pageTheme: "normal" }),
  page_theme_sepia: () => usePrefs.getState().set({ pageTheme: "sepia" }),
  page_theme_night: () => usePrefs.getState().set({ pageTheme: "night" }),
  toggle_grid: () => usePrefs.getState().set({ showGrid: !usePrefs.getState().showGrid }),
  read_mode: () => {
    if (!useApp.getState().readMode && !ready()) return;
    useApp.setState((s) => ({ readMode: !s.readMode }));
  },
  easy_read: () => {
    const { easyRead } = useApp.getState();
    const tab = ready();
    if (!easyRead && !tab) return;
    if (!easyRead && tab) {
      useApp.getState().setTool("select");
      if (tab.selection.length) useApp.getState().updateTab(tab.id, { selection: [] });
    }
    useApp.setState({ easyRead: !easyRead, editingId: null });
  },
  reading_ruler: () => usePrefs.getState().set({ readingRuler: !usePrefs.getState().readingRuler }),
  ruler_up: () => moveRuler(-1),
  ruler_down: () => moveRuler(1),
  auto_scroll: () => {
    const tab = ready();
    if (!tab) return;
    setAutoScroll(tab.id, useApp.getState().autoScroll === tab.id ? 0 : 60);
  },
  doc_properties: () => {
    if (ready()) useApp.getState().openDialog({ type: "docProperties" });
  },
  save_text: () => {
    const tab = ready();
    if (tab && ensure(tab, "copy")) void saveAsText(tab.id);
  },
  ocr: () => openOcr(),
  decor: () => {
    if (editable()) useApp.getState().openDialog({ type: "decor" });
  },
  cards: () => useApp.getState().openDialog({ type: "cards" }),
  revision: () => {
    const tab = ready();
    if (tab && ensure(tab, "copy")) useApp.getState().openDialog({ type: "revision" });
  },
  quiz: () => {
    const tab = ready();
    if (tab) void toggleQuiz(tab.id);
  },
  geo_ruler: () => geometry("ruler"),
  geo_square: () => geometry("square"),
  geo_protractor: () => geometry("protractor"),
  geo_compass: () => geometry("compass"),
  compress: () => {
    if (editable()) useApp.getState().openDialog({ type: "compress" });
  },
  protect: () => {
    const tab = ready();
    if (!tab) return;
    // Changer la protection demande tous les droits, même si la modification est permise.
    if (tab.restrictions !== null) useApp.getState().openDialog({ type: "unlock", tabId: tab.id });
    else if (ensure(tab, "modify")) useApp.getState().openDialog({ type: "protect" });
  },
  read_page: () => {
    const tab = ready();
    if (tab) void readAloud(tab.id, "page");
  },
  read_document: () => {
    const tab = ready();
    if (tab) void readAloud(tab.id, "document");
  },
  read_pause: () => togglePauseReading(),
  read_stop: () => stopReading(),
  set_default: async () => {
    if (isMac || !(await backend.openDefaultAppsSettings())) useApp.getState().openDialog({ type: "prefs" });
  },
};

/** Commandes qui restent disponibles pendant une comparaison. */
const COMPARE_COMMANDS = new Set(["quit", "close_window", "new_window", "about", "shortcuts", "preferences", "check_updates", "set_default"]);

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
  // La comparaison recouvre la fenêtre : les commandes ne doivent pas agir sur le document caché.
  if (useCompare.getState().session && !COMPARE_COMMANDS.has(id)) {
    if (id === "close_tab") closeCompare();
    return;
  }
  const tool = TOOL_COMMANDS[id];
  if (tool) {
    if (tool === "snapshot") {
      const tab = ready();
      if (tab && !ensure(tab, "copy")) return;
    }
    if ((VIEW_TOOLS as readonly Tool[]).includes(tool) ? !ready() && tool !== "select" : !editable()) return;
    useApp.getState().setTool(tool);
    // Nom, règles de saisie et choix d'un champ se règlent dans le panneau de propriétés.
    if (isFormTool(tool)) usePrefs.getState().set({ propertiesOpen: true, rightPanel: "properties" });
    return;
  }
  // Ce qu'on ajoute se place sur la page : elle remplace la lecture facile.
  if (id === "add_image" || id === "add_signature" || id === "add_math") useApp.setState({ easyRead: false });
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
