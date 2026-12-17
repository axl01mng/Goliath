/**
 * Écrire pendant une présentation : stylo, surligneur, gomme et pointeur lumineux. Les traits vont
 * dans le document comme d'habitude ; en quittant, on peut tous les retirer d'un clic.
 */
import { create } from "zustand";
import { t } from "../../i18n";
import { getTab, setToolStyle, toast, toolStyle, useApp } from "../../state/store";
import type { DocModel, Tool, ToolStyle } from "../../state/types";
import { closeInstruments } from "../geometry/store";
import { insertBlankPage } from "../pages/pageOps";

export type PresenterMode = "none" | "laser" | "pen" | "marker" | "eraser";

export const PEN_COLORS = ["#dc2626", "#2563eb", "#16a34a", "#111827", "#ffffff"];
export const PEN_WIDTHS = [2, 4, 8];
const MARKER = { color: "#fde047", width: 18, opacity: 0.45 };

interface PresenterState {
  mode: PresenterMode;
  color: string;
  width: number;
}

export const usePresenter = create<PresenterState>(() => ({ mode: "none", color: PEN_COLORS[0], width: PEN_WIDTHS[1] }));

/** Le stylo du document, remis comme avant en quittant. */
let before: { tool: Tool; style: Partial<ToolStyle>; tabId: string; model: DocModel } | null = null;

function applyPen() {
  const { mode, color, width } = usePresenter.getState();
  if (mode === "pen") setToolStyle("ink", { color, width, opacity: 1 });
  else if (mode === "marker") setToolStyle("ink", MARKER);
  useApp.setState({ tool: mode === "pen" || mode === "marker" ? "ink" : mode === "eraser" ? "eraser" : "select" });
}

/** Choisit un outil ; le choisir de nouveau le repose. */
export function setPresenterMode(mode: PresenterMode) {
  usePresenter.setState((s) => ({ mode: s.mode === mode ? "none" : mode }));
  applyPen();
}

export function setPresenterPen(patch: Partial<Pick<PresenterState, "color" | "width">>) {
  usePresenter.setState({ ...patch, mode: "pen" });
  applyPen();
}

export function startPresenting(tabId: string) {
  const tab = getTab(tabId);
  if (!tab) return;
  const { color, width, opacity } = toolStyle("ink");
  before = { tool: useApp.getState().tool, style: { color, width, opacity }, tabId, model: tab.model };
  usePresenter.setState({ mode: "none" });
  useApp.setState({ tool: "select", editingId: null });
  useApp.getState().updateTab(tabId, { selection: [] });
}

/** Retire ce qui a été écrit, et les pages ajoutées, sans toucher à ce qui a été fait depuis. */
function removeNotes(tabId: string, from: DocModel, to: DocModel) {
  const known = new Set([...from.pages, ...from.annotations].map((x) => x.id));
  const added = new Set([...to.pages, ...to.annotations].map((x) => x.id).filter((id) => !known.has(id)));
  useApp.getState().edit(tabId, (m) =>
    m === to ? from : { ...m, pages: m.pages.filter((p) => !added.has(p.id)), annotations: m.annotations.filter((a) => !added.has(a.id) && !added.has(a.pageId)) },
  );
}

export function stopPresenting() {
  if (!before) return;
  const { tool, style, tabId, model } = before;
  before = null;
  usePresenter.setState({ mode: "none" });
  setToolStyle("ink", style);
  useApp.setState({ tool });
  closeInstruments(tabId);
  const after = getTab(tabId)?.model;
  if (!after || (after.pages === model.pages && after.annotations === model.annotations)) return;
  toast("info", t("presentation.kept"), { timeout: 12000, action: { label: t("presentation.remove"), run: () => removeNotes(tabId, model, after) } });
}

/** Page blanche ajoutée juste après celle qui est affichée, au même format. */
export function addBoard(tabId: string, index: number) {
  useApp.getState().edit(tabId, (m) => insertBlankPage(m, index + 1).model);
}

/** Efface ce qui a été écrit sur une page depuis le début de la présentation. */
export function clearNotes(tabId: string, pageId: string) {
  const known = new Set(before?.model.annotations.map((a) => a.id));
  useApp.getState().edit(tabId, (m) => {
    const annotations = m.annotations.filter((a) => a.pageId !== pageId || known.has(a.id));
    return annotations.length === m.annotations.length ? m : { ...m, annotations };
  });
}
