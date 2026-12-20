import { create } from "zustand";
import { commit, redo as historyRedo, undo as historyUndo, type HistoryState } from "./history";
import type { Passage } from "../features/revision/collect";
import { sanitizeScale } from "../features/annotations/measure";
import { isFormTool } from "../features/forms/fields";
import { allows } from "../features/security/security";
import { usePrefs } from "./prefs";
import type { DocModel, Tab, Tool, ToolStyle } from "./types";

export const DEFAULT_TOOL_STYLE: ToolStyle = {
  color: "#dc2626",
  width: 2,
  opacity: 1,
  fill: null,
  font: "helvetica",
  size: 14,
  bold: false,
  italic: false,
};

const TOOL_DEFAULTS: Partial<Record<Tool, Partial<ToolStyle>>> = {
  highlight: { color: "#fde047", opacity: 0.45 },
  underline: { color: "#2563eb", opacity: 1, width: 1.5 },
  strikeout: { color: "#dc2626", opacity: 1, width: 1.5 },
  note: { color: "#facc15" },
  ink: { color: "#dc2626", width: 2 },
  rect: { color: "#dc2626", width: 2 },
  ellipse: { color: "#dc2626", width: 2 },
  arrow: { color: "#dc2626", width: 2 },
  line: { color: "#dc2626", width: 2 },
  polygon: { color: "#dc2626", width: 2 },
  polyline: { color: "#dc2626", width: 2 },
  cloud: { color: "#dc2626", width: 1.5 },
  text: { color: "#111827", size: 14 },
  textbox: { color: "#111827", size: 12, border: "#dc2626" },
  callout: { color: "#111827", size: 12, border: "#dc2626" },
  editText: { color: "#111827", size: 12 },
  stamp: { stampPreset: "approved", stampLabel: "", opacity: 1 },
  place: { color: "#dc2626", size: 12 },
  check: { color: "#111827", size: 12 },
  cross: { color: "#111827", size: 12 },
  dot: { color: "#111827", size: 8 },
  fillBlank: { color: "#1d4ed8", size: 13 },
  caret: { color: "#2563eb" },
  replace: { color: "#dc2626" },
  eraser: { width: 6 },
  measureDistance: { color: "#2563eb", width: 1 },
  measurePerimeter: { color: "#2563eb", width: 1 },
  measureArea: { color: "#2563eb", width: 1 },
  redact: { color: "#000000", label: "" },
};

const MEASURE_TOOLS: Tool[] = ["measureDistance", "measurePerimeter", "measureArea"];

export function toolStyle(tool: Tool): ToolStyle {
  const styles = usePrefs.getState().toolStyles;
  const style = { ...DEFAULT_TOOL_STYLE, ...TOOL_DEFAULTS[tool], ...styles[tool] };
  // Les trois outils de mesure partagent la même échelle.
  if (MEASURE_TOOLS.includes(tool)) style.scale = sanitizeScale(styles.measureDistance?.scale);
  return style;
}

export function setToolStyle(tool: Tool, patch: Partial<ToolStyle>) {
  const prefs = usePrefs.getState();
  const { scale, ...rest } = patch;
  const next = { ...prefs.toolStyles, [tool]: { ...prefs.toolStyles[tool], ...rest } };
  if (scale) next.measureDistance = { ...next.measureDistance, scale: sanitizeScale(scale) };
  prefs.set({ toolStyles: next });
}

/** Élément de correction à poser au prochain clic sur une page (outil « place »). */
export type Placing = { kind: "remark"; text: string } | { kind: "grade"; target: string };

export type DialogState =
  | { type: "prefs" }
  | { type: "newDocument" }
  | { type: "about" }
  | { type: "shortcuts" }
  | { type: "merge" }
  | { type: "split" }
  | { type: "extract" }
  | { type: "signature" }
  | { type: "recovery"; sessions: RecoverableSession[] }
  | { type: "closeTab"; tabId: string }
  | { type: "closeWindow"; quitting: boolean }
  | { type: "update"; version: string; notes?: string }
  | { type: "openLink"; url: string }
  | { type: "docProperties" }
  | { type: "printOptions" }
  | { type: "compare" }
  | { type: "redactSearch" }
  | { type: "redactApply" }
  | { type: "redactResult"; report: RedactReport }
  | { type: "ocr" }
  | { type: "photos"; paths?: string[] }
  | { type: "math"; tabId: string; annotationId?: string }
  | { type: "class" }
  | { type: "stack" }
  | { type: "qcm" }
  | { type: "qcmGrade" }
  | { type: "compress" }
  | { type: "revision" }
  | { type: "cards"; passages?: Passage[] }
  | { type: "decor" }
  | { type: "protect" }
  | { type: "unlock"; tabId: string }
  | { type: "palette" };

/** Mot de passe demandé pour un autre fichier, par-dessus la boîte de dialogue en cours. */
export interface PasswordRequest {
  name: string;
  /** Mot de passe des autorisations (sinon : mot de passe d'ouverture). */
  owner: boolean;
  /** Le précédent était incorrect. */
  retry: boolean;
  answer: (password: string | null) => void;
}

/** Bilan affiché après un caviardage. */
export interface RedactReport {
  name: string;
  zones: number;
  /** Pages converties en image (numéros à partir de 1). */
  imagePages: number[];
  leftovers: { text: string; where: number | "outline" | "info" | "form" | "comment" }[];
}

export interface RecoverableSession {
  id: string;
  modifiedMs: number;
  meta: Record<string, unknown>;
}

export interface Toast {
  id: number;
  kind: "info" | "success" | "error";
  message: string;
  action?: { label: string; run: () => void };
  timeout?: number;
}

export interface SearchMatch {
  /** Index de la page (dans model.pages). */
  page: number;
  /** Plage dans les éléments de texte de la page : [élément, décalage] de début et de fin (exclue). */
  start: [number, number];
  end: [number, number];
  /** Extrait du texte autour du résultat (liste des résultats). */
  snippet?: { before: string; text: string; after: string };
}

export interface SearchState {
  open: boolean;
  query: string;
  matchCase: boolean;
  /** Mots entiers uniquement. */
  wholeWords: boolean;
  /** Liste des résultats affichée sous la barre de recherche. */
  showResults: boolean;
  running: boolean;
  matches: SearchMatch[];
  /** Pages sans texte, où la recherche ne peut rien trouver. */
  withoutText: number;
  current: number;
  /** Incrémenté pour demander de faire défiler jusqu'au résultat courant. */
  revealToken: number;
}

interface AppState {
  tabs: Tab[];
  activeTabId: string | null;
  tool: Tool;
  placing: Placing | null;
  dialog: DialogState | null;
  /** Boîtes de dialogue recouvertes par la courante (ex. l'aide ouverte par-dessus la récupération). */
  dialogStack: DialogState[];
  passwordRequest: PasswordRequest | null;
  toasts: Toast[];
  search: SearchState;
  presentation: boolean;
  /** Annotation en cours d'édition (texte libre, note). */
  editingId: string | null;
  print: { done: number; total: number } | null;
  dragOver: boolean;
  /** Mode lecture : barres et panneaux masqués. */
  readMode: boolean;
  /** Incrémenté quand la visibilité des calques change (nouveau rendu des pages). */
  layersVersion: number;
  /** Onglet en défilement automatique (null : aucun). */
  autoScroll: string | null;
  /** Lecture facile : le texte en paragraphes remplace les pages. */
  easyRead: boolean;
  /** Lecture à voix haute en cours : page, puis paragraphe, phrase et mot prononcés. */
  reading: { tabId: string; page: number; paused: boolean; block?: number; from?: number; to?: number; word?: [number, number] | null } | null;

  addTab: (tab: Tab, activate?: boolean) => void;
  updateTab: (id: string, patch: Partial<Tab> | ((tab: Tab) => Partial<Tab>)) => void;
  removeTab: (id: string) => void;
  setActiveTab: (id: string | null) => void;
  moveTab: (from: number, to: number) => void;
  edit: (tabId: string, recipe: (model: DocModel) => DocModel, options?: { coalesceKey?: string; /** Saisie dans un champ, permise sur certains documents verrouillés. */ fill?: boolean }) => void;
  undo: (tabId: string) => void;
  redo: (tabId: string) => void;
  setTool: (tool: Tool) => void;
  openDialog: (dialog: DialogState) => void;
  closeDialog: () => void;
  pushToast: (toast: Omit<Toast, "id">) => number;
  dismissToast: (id: number) => void;
  setSearch: (patch: Partial<SearchState>) => void;
}

let toastId = 0;

export const initialSearch: SearchState = {
  open: false,
  query: "",
  matchCase: false,
  wholeWords: false,
  showResults: false,
  running: false,
  matches: [],
  withoutText: 0,
  current: -1,
  revealToken: 0,
};

function historyOf(tab: Tab): HistoryState<DocModel> {
  return { past: tab.past, present: tab.model, future: tab.future, lastEdit: tab.lastEdit };
}

function fromHistory(h: HistoryState<DocModel>): Pick<Tab, "past" | "model" | "future" | "lastEdit"> {
  return { past: h.past, model: h.present, future: h.future, lastEdit: h.lastEdit };
}

export const useApp = create<AppState>((set, get) => ({
  tabs: [],
  activeTabId: null,
  tool: "select",
  placing: null,
  dialog: null,
  dialogStack: [],
  passwordRequest: null,
  toasts: [],
  search: initialSearch,
  presentation: false,
  editingId: null,
  print: null,
  dragOver: false,
  readMode: false,
  layersVersion: 0,
  autoScroll: null,
  easyRead: false,
  reading: null,

  addTab: (tab, activate = true) =>
    set((s) => ({ tabs: [...s.tabs, tab], activeTabId: activate ? tab.id : s.activeTabId ?? tab.id })),

  updateTab: (id, patch) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...(typeof patch === "function" ? patch(t) : patch) } : t)),
    })),

  removeTab: (id) =>
    set((s) => {
      const index = s.tabs.findIndex((t) => t.id === id);
      const tabs = s.tabs.filter((t) => t.id !== id);
      let activeTabId = s.activeTabId;
      if (activeTabId === id) {
        activeTabId = tabs.length ? tabs[Math.min(index, tabs.length - 1)].id : null;
      }
      return { tabs, activeTabId, search: activeTabId !== s.activeTabId ? initialSearch : s.search };
    }),

  setActiveTab: (id) =>
    set((s) => (s.activeTabId === id ? s : { activeTabId: id, search: { ...initialSearch }, editingId: null })),

  moveTab: (from, to) =>
    set((s) => {
      if (from === to || from < 0 || to < 0 || from >= s.tabs.length || to >= s.tabs.length) return s;
      const tabs = s.tabs.slice();
      const [moved] = tabs.splice(from, 1);
      tabs.splice(to, 0, moved);
      return { tabs };
    }),

  edit: (tabId, recipe, options) =>
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== tabId || t.status !== "ready") return t;
        if (t.locked && !(options?.fill && t.restrictions !== null && allows(t.restrictions, "fill"))) return t;
        const next = recipe(t.model);
        if (next === t.model) return t;
        return { ...t, ...fromHistory(commit(historyOf(t), next, { coalesceKey: options?.coalesceKey })) };
      }),
    })),

  undo: (tabId) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, ...fromHistory(historyUndo(historyOf(t))), selection: [] } : t)),
    })),

  redo: (tabId) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, ...fromHistory(historyRedo(historyOf(t))), selection: [] } : t)),
    })),

  setTool: (tool) =>
    set((s) => ({
      tool,
      placing: null,
      editingId: null,
      // Les champs ne se sélectionnent que pendant la préparation du formulaire, et eux seuls.
      ...(isFormTool(tool) !== isFormTool(s.tool) ? { tabs: s.tabs.map((x) => (x.selection.length ? { ...x, selection: [] } : x)) } : {}),
    })),
  openDialog: (dialog) =>
    set((s) => ({
      dialog,
      dialogStack: s.dialog && s.dialog.type !== dialog.type ? [...s.dialogStack, s.dialog] : s.dialogStack,
    })),
  closeDialog: () =>
    set((s) => {
      const dialogStack = s.dialogStack.slice();
      return { dialog: dialogStack.pop() ?? null, dialogStack };
    }),

  pushToast: (toast) => {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
    const timeout = toast.timeout ?? (toast.kind === "error" ? 9000 : 4500);
    if (timeout > 0) setTimeout(() => get().dismissToast(id), timeout);
    return id;
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  setSearch: (patch) => set((s) => ({ search: { ...s.search, ...patch } })),
}));

export const isDirty = (tab: Tab) => tab.savedModel !== tab.model;

export function activeTab(): Tab | undefined {
  const s = useApp.getState();
  return s.tabs.find((t) => t.id === s.activeTabId);
}

export function getTab(id: string): Tab | undefined {
  return useApp.getState().tabs.find((t) => t.id === id);
}

export function useActiveTab(): Tab | undefined {
  return useApp((s) => s.tabs.find((t) => t.id === s.activeTabId));
}

export function toast(kind: Toast["kind"], message: string, extra?: Partial<Omit<Toast, "id" | "kind" | "message">>) {
  return useApp.getState().pushToast({ kind, message, ...extra });
}
