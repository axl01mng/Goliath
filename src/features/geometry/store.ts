/** Instruments sortis (au plus un de chaque par document). Ils ne font pas partie du document. */
import { create } from "zustand";
import { displayToBase, rotatedSize } from "../../lib/geometry";
import { usePrefs } from "../../state/prefs";
import { getTab, useApp } from "../../state/store";
import type { PageModel, Point, Tab, Tool } from "../../state/types";
import { anchorPoints, CM, fromLocal, guideAt, inside, RULER, shortSide, type Guide, type Instrument, type InstrumentKind } from "./instruments";

/** Outils qui suivent le bord d'un instrument. */
export const GUIDED_TOOLS: Tool[] = ["ink", "line", "arrow", "measureDistance"];

/** Mesure affichée pendant un geste, ou graduation la plus proche du pointeur. */
export interface Readout {
  pageId: string;
  at: Point;
  text: string;
  /** Marque le point sur le bord. */
  dot?: boolean;
}

interface GeometryState {
  /** Du dessous au dessus. */
  list: Instrument[];
  readout: Readout | null;
  /** Arc en cours au compas. */
  arc: { pageId: string; points: Point[] } | null;
}

export const useGeometry = create<GeometryState>(() => ({ list: [], readout: null, arc: null }));

const same = (a: Instrument, tabId: string, kind: InstrumentKind) => a.tabId === tabId && a.kind === kind;

export const findInstrument = (tabId: string, kind: InstrumentKind) => useGeometry.getState().list.find((i) => same(i, tabId, kind));

export function setInstrument(next: Instrument) {
  useGeometry.setState(({ list }) => ({ list: list.map((i) => (same(i, next.tabId, next.kind) ? next : i)) }));
}

/** Passe un instrument au-dessus des autres. */
export function raiseInstrument(tabId: string, kind: InstrumentKind) {
  useGeometry.setState(({ list }) => {
    const top = list.find((i) => same(i, tabId, kind));
    return top && list[list.length - 1] !== top ? { list: [...list.filter((i) => i !== top), top] } : {};
  });
}

export function closeInstrument(tabId: string, kind: InstrumentKind) {
  useGeometry.setState(({ list }) => ({ list: list.filter((i) => !same(i, tabId, kind)), readout: null, arc: null }));
}

/** Range tous les instruments du document ; faux s'il n'y en avait pas. */
export function closeInstruments(tabId: string | null): boolean {
  const { list } = useGeometry.getState();
  const kept = list.filter((i) => i.tabId !== tabId);
  if (kept.length === list.length) return false;
  useGeometry.setState({ list: kept, readout: null, arc: null });
  return true;
}

export function setReadout(readout: Readout | null) {
  if (readout || useGeometry.getState().readout) useGeometry.setState({ readout });
}

/** Graduation sous le pointeur ; la mesure d'un geste en cours passe avant. */
export function setHover(readout: Readout | null) {
  const { readout: shown } = useGeometry.getState();
  if (!shown || shown.dot) setReadout(readout);
}

export const decimalMark = () => (usePrefs.getState().language === "fr" ? "," : ".");

/** Bord à suivre pour un trait qui commence en `p`. */
export function guideFor(tabId: string, pageId: string, p: Point, tool: Tool, tolerance: number): Guide | null {
  if (!GUIDED_TOOLS.includes(tool)) return null;
  const list = useGeometry.getState().list.filter((i) => i.tabId === tabId && i.pageId === pageId);
  if (!list.length || !guideAt(list, p, tolerance)) return null;
  return guideAt(list, p, tolerance, { straightOnly: tool !== "ink", anchors: anchorPoints(getTab(tabId)?.model.annotations ?? [], pageId) });
}

/** Ce que voit le lecteur : la présentation en plein écran, sinon le document. */
const stage = () => document.querySelector(".presentation") ?? document.querySelector(".viewer");

/** Partie visible de la page la plus présente à l'écran, en points affichés. */
function visiblePart(tab: Tab): { page: PageModel; x: number; y: number; w: number; h: number } | null {
  const root = stage();
  const view = root?.getBoundingClientRect();
  let best: ReturnType<typeof visiblePart> = null;
  for (const el of root?.querySelectorAll<HTMLElement>(".page[data-page-index]") ?? []) {
    const page = tab.model.pages[Number(el.dataset.pageIndex)];
    if (!view || !page) continue;
    const r = el.getBoundingClientRect();
    const scale = r.width / rotatedSize(page.width, page.height, page.rotation).w;
    const [left, top] = [Math.max(r.left, view.left), Math.max(r.top, view.top)];
    const w = (Math.min(r.right, view.right) - left) / scale;
    const h = (Math.min(r.bottom, view.bottom) - top) / scale;
    if (w > 0 && h > 0 && (!best || w * h > best.w * best.h)) best = { page, x: (left - r.left) / scale, y: (top - r.top) / scale, w, h };
  }
  if (best) return best;
  const page = tab.model.pages[tab.view.page];
  return page ? { page, x: 0, y: 0, ...rotatedSize(page.width, page.height, page.rotation) } : null;
}

/** Tailles possibles : la plus grande qui tient à l'écran est choisie. */
const SIZES: Record<InstrumentKind, number[]> = { ruler: [20, 15, 10], square: [12, 10, 8], protractor: [5, 4, 3], compass: [3] };
/** Endroit où l'instrument se pose, en parts de la zone visible. */
const PLACE: Record<InstrumentKind, [number, number]> = { ruler: [0.5, 0.85], square: [0.42, 0.66], protractor: [0.42, 0.36], compass: [0.76, 0.42] };

function place(tab: Tab, kind: InstrumentKind): Instrument | null {
  const part = visiblePart(tab);
  if (!part) return null;
  const { page } = part;
  const extent = (size: number): [number, number] =>
    kind === "ruler" ? [size + 2 * RULER.margin, RULER.height] : kind === "square" ? [size, shortSide(size)] : kind === "protractor" ? [2 * size, size] : [size, 7 * CM];
  const sizes = SIZES[kind].map((n) => n * CM);
  const size = sizes.find((n) => extent(n)[0] <= part.w && extent(n)[1] <= part.h * 0.9) ?? sizes[sizes.length - 1];
  const at = displayToBase({ x: part.x + part.w * PLACE[kind][0], y: part.y + part.h * PLACE[kind][1] }, page.width, page.height, page.rotation);
  // Posé droit pour le lecteur, même si la page est pivotée.
  const draft: Instrument = { kind, tabId: tab.id, pageId: page.id, x: 0, y: 0, angle: -page.rotation, size };
  const middle = fromLocal(draft, kind === "compass" ? { x: size / 2, y: -3.5 * CM } : inside(draft));
  return { ...draft, x: at.x - middle.x, y: at.y - middle.y };
}

/** L'instrument est-il sous les yeux du lecteur ? */
function onScreen(kind: InstrumentKind): boolean {
  const view = stage()?.getBoundingClientRect();
  const r = stage()?.querySelector(`[data-instrument="${kind}"] [data-part="body"]`)?.getBoundingClientRect();
  return !!view && !!r && r.right > view.left + 10 && r.left < view.right - 10 && r.bottom > view.top + 10 && r.top < view.bottom - 10;
}

/** Sort ou range un instrument ; s'il est resté sur une autre page, il revient sous les yeux. */
export function toggleInstrument(tabId: string, kind: InstrumentKind) {
  const tab = getTab(tabId);
  if (!tab) return;
  const open = findInstrument(tabId, kind);
  if (open && onScreen(kind)) return closeInstrument(tabId, kind);
  const next = place(tab, kind);
  if (!next) return;
  if (open && kind === "compass") next.size = open.size;
  const app = useApp.getState();
  if (app.easyRead) useApp.setState({ easyRead: false });
  useGeometry.setState(({ list }) => ({ list: [...list.filter((i) => !same(i, tabId, kind) && getTab(i.tabId)), next] }));
  app.updateTab(tabId, { selection: [] });
  if (!GUIDED_TOOLS.includes(app.tool)) app.setTool("ink");
  requestAnimationFrame(() => stage()?.querySelector<SVGElement>(`[data-instrument="${kind}"]`)?.focus({ preventScroll: true }));
}
