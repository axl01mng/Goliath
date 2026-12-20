/**
 * Raccourcis clavier, selon les conventions de chaque système (Ctrl sous Windows, Cmd sous
 * macOS). La même table sert au clavier et à la fenêtre d'aide.
 */
import { t, type MessageKey } from "../../i18n";
import { isMac } from "../../lib/platform";
import { usePrefs } from "../../state/prefs";
import { activeTab, useApp } from "../../state/store";
import { duplicateSelection, nudgeSelection } from "../annotations/actions";
import { useCompare } from "../compare/session";
import { cancelGesture } from "../geometry/gestures";
import { closeInstruments } from "../geometry/store";
import { stopQuiz, useQuiz } from "../revision/quiz";
import { setPresenterMode, usePresenter } from "../viewer/presenter";
import { isTextInput, runCommand } from "./commands";

export type ShortcutGroup = "files" | "edit" | "view" | "tools" | "pages" | "window";

export interface Shortcut {
  id: string;
  /** Combinaisons acceptées, ex. "Mod+Shift+S". `Mod` = Cmd (macOS) ou Ctrl. */
  keys: string[];
  group: ShortcutGroup;
  label: MessageKey;
  /** Fonctionne même quand un champ de saisie a le focus. */
  global?: boolean;
}

const pick = (mac: string, other: string) => (isMac ? mac : other);

export const SHORTCUTS: Shortcut[] = [
  { id: "open", keys: ["Mod+O"], group: "files", label: "toolbar.open", global: true },
  { id: "save", keys: ["Mod+S"], group: "files", label: "toolbar.save", global: true },
  { id: "save_as", keys: ["Mod+Shift+S"], group: "files", label: "toolbar.saveAs", global: true },
  { id: "print", keys: ["Mod+P"], group: "files", label: "toolbar.print", global: true },
  { id: "close_tab", keys: ["Mod+W"], group: "files", label: "shortcuts.closeTab", global: true },
  { id: "new_document", keys: ["Mod+N"], group: "files", label: "newDoc.title", global: true },
  { id: "new_window", keys: ["Mod+Shift+N"], group: "window", label: "toolbar.newWindow", global: true },
  { id: "undo", keys: ["Mod+Z"], group: "edit", label: "toolbar.undo" },
  { id: "redo", keys: isMac ? ["Mod+Shift+Z"] : ["Mod+Y", "Mod+Shift+Z"], group: "edit", label: "toolbar.redo" },
  { id: "find", keys: ["Mod+F"], group: "edit", label: "toolbar.search", global: true },
  { id: "find_next", keys: [pick("Mod+G", "F3")], group: "edit", label: "search.next", global: true },
  { id: "find_prev", keys: [pick("Mod+Shift+G", "Shift+F3")], group: "edit", label: "search.prev", global: true },
  { id: "delete_selection", keys: ["Delete", "Backspace"], group: "edit", label: "shortcuts.delete" },
  { id: "duplicate_annotation", keys: ["Mod+D"], group: "edit", label: "props.duplicate" },
  { id: "preferences", keys: ["Mod+,"], group: "edit", label: "prefs.title", global: true },
  { id: "zoom_in", keys: ["Mod+="], group: "view", label: "toolbar.zoomIn", global: true },
  { id: "zoom_out", keys: ["Mod+-"], group: "view", label: "toolbar.zoomOut", global: true },
  { id: "zoom_reset", keys: ["Mod+0"], group: "view", label: "toolbar.zoomReset", global: true },
  { id: "fit_width", keys: ["Mod+1"], group: "view", label: "toolbar.fitWidth" },
  { id: "fit_page", keys: ["Mod+2"], group: "view", label: "toolbar.fitPage" },
  { id: "go_to_page", keys: ["Mod+Alt+G"], group: "view", label: "pages.goTo" },
  { id: "toggle_sidebar", keys: ["Mod+Alt+1"], group: "view", label: "toolbar.sidebar" },
  { id: "toggle_properties", keys: ["Mod+Alt+2"], group: "view", label: "toolbar.properties" },
  { id: "toggle_comments", keys: ["Mod+Alt+3"], group: "view", label: "toolbar.comments" },
  { id: "toggle_grading", keys: ["Mod+Alt+4"], group: "view", label: "grading.menu" },
  { id: "class_next", keys: ["Mod+Enter"], group: "view", label: "class.nextHint", global: true },
  { id: "class_prev", keys: ["Mod+Shift+Enter"], group: "view", label: "class.prev", global: true },
  { id: "next_page", keys: ["ArrowRight", "Mod+PageDown"], group: "view", label: "toolbar.nextPage" },
  { id: "prev_page", keys: ["ArrowLeft", "Mod+PageUp"], group: "view", label: "toolbar.prevPage" },
  { id: "first_page", keys: ["Home"], group: "view", label: "view.firstPage" },
  { id: "last_page", keys: ["End"], group: "view", label: "view.lastPage" },
  { id: "nav_back", keys: [pick("Mod+[", "Alt+ArrowLeft")], group: "view", label: "view.navBack", global: true },
  { id: "nav_forward", keys: [pick("Mod+]", "Alt+ArrowRight")], group: "view", label: "view.navForward", global: true },
  { id: "read_mode", keys: [pick("Mod+Ctrl+H", "Mod+H")], group: "view", label: "view.readMode", global: true },
  { id: "easy_read", keys: ["Mod+Alt+L"], group: "view", label: "easy.title" },
  { id: "reading_ruler", keys: ["Mod+Alt+R"], group: "view", label: "ruler.title" },
  { id: "ruler_up", keys: ["Alt+ArrowUp"], group: "view", label: "ruler.up" },
  { id: "ruler_down", keys: ["Alt+ArrowDown"], group: "view", label: "ruler.down" },
  { id: "auto_scroll", keys: ["Mod+Shift+H"], group: "view", label: "view.autoScroll" },
  { id: "read_page", keys: ["Mod+Shift+V"], group: "view", label: "speech.readPage" },
  { id: "read_document", keys: ["Mod+Shift+B"], group: "view", label: "speech.readDocument" },
  { id: "read_pause", keys: ["Mod+Shift+C"], group: "view", label: "speech.pause" },
  { id: "read_stop", keys: ["Mod+Shift+E"], group: "view", label: "speech.stop" },
  { id: "presentation", keys: [pick("Mod+Shift+F", "F5")], group: "view", label: "toolbar.presentation", global: true },
  { id: "tool_select", keys: ["V"], group: "tools", label: "tool.select" },
  { id: "tool_hand", keys: ["G"], group: "tools", label: "tool.hand" },
  { id: "tool_zoom_area", keys: ["Z"], group: "tools", label: "tool.zoomArea" },
  { id: "tool_highlight", keys: ["H"], group: "tools", label: "tool.highlight" },
  { id: "tool_underline", keys: ["U"], group: "tools", label: "tool.underline" },
  { id: "tool_strikeout", keys: ["K"], group: "tools", label: "tool.strikeout" },
  { id: "tool_note", keys: ["N"], group: "tools", label: "tool.note" },
  { id: "tool_ink", keys: ["P"], group: "tools", label: "tool.ink" },
  { id: "tool_rect", keys: ["R"], group: "tools", label: "tool.rect" },
  { id: "tool_ellipse", keys: ["O"], group: "tools", label: "tool.ellipse" },
  { id: "tool_arrow", keys: ["A"], group: "tools", label: "tool.arrow" },
  { id: "tool_line", keys: ["L"], group: "tools", label: "tool.line" },
  { id: "tool_text", keys: ["T"], group: "tools", label: "tool.text" },
  { id: "tool_textbox", keys: ["X"], group: "tools", label: "tool.textbox" },
  { id: "add_math", keys: ["Q"], group: "tools", label: "math.menu" },
  { id: "tool_stamp", keys: ["S"], group: "tools", label: "tool.stamp" },
  { id: "tool_eraser", keys: ["Shift+E"], group: "tools", label: "tool.eraser" },
  { id: "tool_measure_distance", keys: ["M"], group: "tools", label: "tool.measureDistance" },
  { id: "tool_edit_text", keys: ["E"], group: "tools", label: "tool.editText" },
  { id: "escape", keys: ["Escape"], group: "tools", label: "shortcuts.escape" },
  { id: "nudge", keys: ["↑ ↓ ← →"], group: "tools", label: "shortcuts.nudge" },
  { id: "rotate_cw", keys: ["Mod+R"], group: "pages", label: "sidebar.rotateRight" },
  { id: "add_bookmark", keys: ["Mod+B"], group: "pages", label: "outline.add" },
  { id: "rotate_ccw", keys: ["Mod+L"], group: "pages", label: "sidebar.rotateLeft" },
  { id: "next_tab", keys: ["Ctrl+Tab"], group: "window", label: "tabs.next", global: true },
  { id: "prev_tab", keys: ["Ctrl+Shift+Tab"], group: "window", label: "tabs.prev", global: true },
  { id: "shortcuts", keys: ["F1"], group: "window", label: "shortcuts.title", global: true },
  { id: "command_palette", keys: ["Mod+K"], group: "window", label: "palette.title", global: true },
];

interface Combo {
  mod: boolean;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

function parse(spec: string): Combo | null {
  if (spec.includes(" ")) return null;
  const parts = spec.split("+");
  // « Mod+= » ou « Mod+- » : la touche est le dernier élément (non vide).
  const key = parts.pop() || "+";
  return {
    mod: parts.includes("Mod"),
    ctrl: parts.includes("Ctrl"),
    shift: parts.includes("Shift"),
    alt: parts.includes("Alt"),
    key: key.toLowerCase(),
  };
}

const CODE_KEYS: Record<string, string[]> = {
  "=": ["Equal", "NumpadAdd"],
  "-": ["Minus", "NumpadSubtract", "Digit6"],
  "0": ["Digit0", "Numpad0"],
  "1": ["Digit1", "Numpad1"],
  "2": ["Digit2", "Numpad2"],
  "3": ["Digit3", "Numpad3"],
  "4": ["Digit4", "Numpad4"],
  ",": ["Comma"],
};

function keyMatches(combo: Combo, e: KeyboardEvent): boolean {
  const key = e.key.toLowerCase();
  if (combo.key === key) return true;
  if (combo.key === "=" && key === "+") return true;
  if (combo.key === "delete" && key === "del") return true;
  const codes = CODE_KEYS[combo.key];
  if (codes?.includes(e.code)) return combo.key !== "-" || e.code !== "Digit6" || !isMac;
  return false;
}

function matches(combo: Combo, e: KeyboardEvent): boolean {
  const modPressed = isMac ? e.metaKey : e.ctrlKey;
  const wantsCtrl = combo.ctrl || (!isMac && combo.mod);
  const wantsMeta = isMac && combo.mod;
  if (wantsCtrl !== e.ctrlKey || wantsMeta !== e.metaKey) return false;
  if (combo.mod && !modPressed) return false;
  if (combo.alt !== e.altKey) return false;
  // Maj est tolérée pour « + » (souvent sur une touche majuscule).
  if (combo.shift !== e.shiftKey && !(combo.key === "=" && e.shiftKey)) return false;
  return keyMatches(combo, e);
}

/** Touches fléchées qui tournent les pages (sauf pour déplacer une sélection ou défiler). */
const ARROW_PAGING = new Set(["next_page", "prev_page"]);

function arrowPagingAllowed(): boolean {
  const tab = activeTab();
  if (!tab || tab.selection.length) return false;
  const viewer = document.querySelector<HTMLElement>(".viewer");
  // Page plus large que la fenêtre : les flèches gardent leur rôle de défilement.
  return !viewer || viewer.scrollWidth <= viewer.clientWidth + 1;
}

const parsed = SHORTCUTS.flatMap((s) => s.keys.map((k) => ({ shortcut: s, combo: parse(k) }))).filter(
  (x): x is { shortcut: Shortcut; combo: Combo } => x.combo !== null,
);

/** Raccourcis du navigateur intégré à neutraliser (rechargement, recherche, impression…). */
function isBrowserAccelerator(e: KeyboardEvent): boolean {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (["F3", "F5", "F7", "F12"].includes(e.key) && !e.ctrlKey) return true;
  if (!mod) return false;
  return ["r", "p", "f", "s", "o", "g", "u", "j", "h", "=", "+", "-", "0", "n", "w"].includes(e.key.toLowerCase());
}

/** Libellé d'un raccourci pour l'affichage. */
export function formatKeys(spec: string): string {
  if (spec.includes(" ")) return spec;
  const parts = spec.split("+");
  const key = parts.pop() || "+";
  const fr = usePrefs.getState().language === "fr";
  const names: Record<string, string> = isMac
    ? { Mod: "⌘", Shift: "⇧", Alt: "⌥", Ctrl: "⌃" }
    : { Mod: "Ctrl", Shift: fr ? "Maj" : "Shift", Alt: "Alt", Ctrl: "Ctrl" };
  const arrows = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };
  const keyNames: Record<string, string> = fr
    ? { ...arrows, Escape: "Échap", Delete: "Suppr", Backspace: "⌫", Tab: "Tab", Home: "Début", End: "Fin", PageUp: "Pg préc", PageDown: "Pg suiv", Wheel: isMac ? " molette" : "molette" }
    : { ...arrows, Escape: "Esc", Delete: "Del", Backspace: "⌫", Tab: "Tab", Home: "Home", End: "End", PageUp: "PgUp", PageDown: "PgDn", Wheel: isMac ? " wheel" : "wheel" };
  const label = [...parts.map((p) => names[p] ?? p), keyNames[key] ?? key];
  return isMac ? label.join("") : label.join("+");
}

/** Gestionnaire global des touches. */
export function handleKeyDown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing) return;
  const target = e.target as Element | null;
  const typing = isTextInput(target) || target instanceof HTMLSelectElement;
  const app = useApp.getState();
  const dialogOpen = app.dialog !== null;
  // La comparaison gère ses propres touches ; le document caché dessous ne doit rien recevoir.
  if (useCompare.getState().session && !dialogOpen) {
    if (isBrowserAccelerator(e)) e.preventDefault();
    return;
  }

  // Un instrument de géométrie qui a le focus se déplace, tourne et se range au clavier.
  if (!e.altKey && /^(Arrow|Delete$|Backspace$|Enter$)/.test(e.key) && target?.closest("[data-instrument]")) return;
  // Une liste qui gère elle-même ces touches (signets) : flèches, Suppr, Entrée, F2 lui reviennent.
  if (/^(Arrow|Delete$|Backspace$|Enter$|F2$)/.test(e.key) && target?.closest("[data-own-keys]")) return;

  for (const { shortcut, combo } of parsed) {
    if (!matches(combo, e)) continue;
    if ((typing || dialogOpen) && !shortcut.global) break;
    if ((shortcut.id === "ruler_up" || shortcut.id === "ruler_down") && !usePrefs.getState().readingRuler) continue;
    if (ARROW_PAGING.has(shortcut.id) && e.key.startsWith("Arrow") && !arrowPagingAllowed()) continue;
    // En présentation, seules la sortie et la navigation (gérée par la présentation) comptent.
    if (app.presentation && !["escape", "presentation", "undo", "redo"].includes(shortcut.id)) break;
    // Ctrl+K referme la palette ouverte ; l'aide s'ouvre par-dessus n'importe quelle boîte.
    if (dialogOpen && !(shortcut.id === "shortcuts" || (shortcut.id === "command_palette" && app.dialog?.type === "palette"))) break;
    e.preventDefault();
    if (shortcut.id === "escape") {
      onEscape();
      return;
    }
    if (shortcut.id === "duplicate_annotation") {
      const tab = activeTab();
      if (tab) duplicateSelection(tab.id);
      return;
    }
    runCommand(shortcut.id, "key");
    return;
  }

  if (!typing && !dialogOpen && !app.presentation && e.key.startsWith("Arrow") && !e.altKey && !(isMac ? e.metaKey : e.ctrlKey)) {
    const tab = activeTab();
    if (tab?.selection.length) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key] ?? [0, 0];
      nudgeSelection(tab.id, d[0], d[1]);
      return;
    }
  }

  if (isBrowserAccelerator(e)) e.preventDefault();
}

function onEscape() {
  if (cancelGesture()) return;
  const app = useApp.getState();
  if (app.presentation) {
    // Échap repose d'abord l'outil, puis quitte la présentation.
    if (usePresenter.getState().mode !== "none") setPresenterMode("none");
    else runCommand("presentation", "ui");
    return;
  }
  if (app.readMode) {
    useApp.setState({ readMode: false });
    return;
  }
  if (app.editingId) {
    useApp.setState({ editingId: null });
    return;
  }
  if (useQuiz.getState().quiz?.tabId === app.activeTabId && !app.search.open) {
    stopQuiz();
    return;
  }
  if (app.easyRead && !app.search.open) {
    useApp.setState({ easyRead: false });
    return;
  }
  const tab = activeTab();
  if (tab?.selection.length) {
    app.updateTab(tab.id, { selection: [] });
    return;
  }
  if (app.tool !== "select") {
    app.setTool("select");
    return;
  }
  if (app.search.open) {
    app.setSearch({ open: false });
    return;
  }
  // Échap pose le stylo, puis range les instruments de géométrie.
  if (closeInstruments(app.activeTabId)) return;
  if (tab?.selectedPages.length) app.updateTab(tab.id, { selectedPages: [] });
}

export function shortcutLabel(id: string): string | undefined {
  const s = SHORTCUTS.find((x) => x.id === id);
  return s ? formatKeys(s.keys[0]) : undefined;
}

/** Libellé lisible d'un groupe (fenêtre d'aide). */
export function groupLabel(group: ShortcutGroup): string {
  return t(`shortcuts.${group}` as MessageKey);
}

