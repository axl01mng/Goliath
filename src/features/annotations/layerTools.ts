/** Outils du calque d'annotations : familles d'outils et gestes en cours. */
import type { Annotation, InkPoint, MarkShape, Point, Tool } from "../../state/types";
import { fieldKindOf } from "../forms/fields";
import type { Guide } from "../geometry/instruments";
import type { Handle } from "./geometry";

export const DRAG_THRESHOLD = 3;
/** Outils qui créent par glisser (un simple clic donne une taille par défaut). */
export const DRAG_TOOLS: Tool[] = ["ink", "rect", "ellipse", "arrow", "line", "measureDistance", "textbox", "callout", "stamp"];
/** Outils qui créent d'un clic. */
export const CLICK_TOOLS: Tool[] = ["note", "text", "fillBlank", "place", "check", "cross", "dot", "caret"];
/** Outils à sommets multiples : un clic par sommet, double-clic ou Entrée pour terminer. */
export const POLY_TOOLS: Tool[] = ["polygon", "polyline", "cloud", "measurePerimeter", "measureArea"];
export const CLOSED_POLY_TOOLS: Tool[] = ["polygon", "cloud", "measureArea"];
export const DRAW_TOOLS: Tool[] = [...DRAG_TOOLS, ...CLICK_TOOLS, ...POLY_TOOLS, "eraser"];
/** Outils qui se tracent : au doigt, ils ne doivent pas faire défiler la page. */
export const isTraced = (tool: Tool) => DRAG_TOOLS.includes(tool) || !!fieldKindOf(tool);
export const MARKUP_TOOLS: Tool[] = ["highlight", "underline", "strikeout", "replace"];
export const MARK_SHAPES: Partial<Record<Tool, MarkShape>> = { check: "check", cross: "cross", dot: "dot" };
/** Rayon de la gomme, en pixels d'écran. */
export const ERASER_RADIUS = 10;
export const ERASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><circle cx="11" cy="11" r="10" fill="rgba(255,255,255,0.35)" stroke="#111827" stroke-width="1"/></svg>',
)}") 11 11, crosshair`;
/** Distance d'un instrument, en pixels, à partir de laquelle le trait suit son bord. */
export const guideReach = (e: PointerEvent) => (e.pointerType === "touch" ? 20 : 12);
/** Délai maximal entre deux clics d'un double-clic (fin d'un polygone). */
export const DOUBLE_CLICK_MS = 400;
export const POLY_EVENT = "goliath:poly-start";

export type Drag =
  | { kind: "move"; ids: string[]; start: Point; startClient: Point; delta: Point; moved: boolean }
  | { kind: "resize"; id: string; handle: Handle; start: Point; origin: Annotation; preview: Annotation }
  | { kind: "vertex"; id: string; index: number; origin: Annotation; preview: Annotation }
  | { kind: "create"; tool: Tool; start: Point; current: Point; points: InkPoint[]; shift: boolean; /** Bord d'un instrument de géométrie que le trait suit. */ guide?: Guide | null }
  | { kind: "erase"; last: Point; key: string }
  | { kind: "zone"; tool: Tool; start: Point; current: Point; startClient: Point; /** Rectangle tracé (pas de sélection de texte). */ box?: boolean };

export type CreateDrag = Extract<Drag, { kind: "create" }>;

export interface PolyDraft {
  tool: Tool;
  points: Point[];
  hover: Point | null;
  lastClick: number;
}
