/**
 * Géométrie des annotations (fonctions pures) : boîtes englobantes, déplacement,
 * redimensionnement, test de clic. Tout est exprimé dans l'espace de base de la page.
 */
import { inflate, rectContains, unionRects } from "../../lib/geometry";
import type { Annotation, Point, Rect } from "../../state/types";
import { rotatedBounds } from "../export/coords";

export const NOTE_SIZE = 20;
export const MIN_BOX = 6;

/** Boîte englobante visuelle (épaisseur du trait comprise). */
export function annotationBounds(a: Annotation): Rect {
  switch (a.type) {
    case "highlight":
    case "underline":
    case "strikeout":
      return unionRects(a.rects) ?? { x: 0, y: 0, w: 0, h: 0 };
    case "ink": {
      const pts = a.paths.flat();
      const r = unionRects(pts.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 }))) ?? { x: 0, y: 0, w: 0, h: 0 };
      return inflate(r, a.width / 2);
    }
    case "rect":
    case "ellipse":
      return inflate(a.rect, a.width / 2);
    case "arrow": {
      const r = {
        x: Math.min(a.from.x, a.to.x),
        y: Math.min(a.from.y, a.to.y),
        w: Math.abs(a.to.x - a.from.x),
        h: Math.abs(a.to.y - a.from.y),
      };
      return inflate(r, Math.max(8, a.width * 4.5));
    }
    case "note":
      return { x: a.at.x, y: a.at.y, w: NOTE_SIZE, h: NOTE_SIZE };
    case "text":
    case "image":
      return rotatedBounds(a.rect, a.rotation);
  }
}

/** Distance d'un point à un segment. */
function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Vrai si le point touche l'annotation (tolérance en points). */
export function hitTest(a: Annotation, p: Point, tolerance = 4): boolean {
  switch (a.type) {
    case "highlight":
    case "underline":
    case "strikeout":
      return a.rects.some((r) => rectContains(r, p, tolerance / 2));
    case "ink":
      return a.paths.some((path) =>
        path.length === 1
          ? Math.hypot(p.x - path[0].x, p.y - path[0].y) <= a.width / 2 + tolerance
          : path.some((pt, i) => i > 0 && distToSegment(p, path[i - 1], pt) <= a.width / 2 + tolerance),
      );
    case "arrow":
      return distToSegment(p, a.from, a.to) <= a.width / 2 + tolerance;
    case "rect":
    case "ellipse":
      if (a.fill) return rectContains(a.rect, p, tolerance);
      return rectContains(a.rect, p, tolerance + a.width / 2) && !rectContains(inflate(a.rect, -(tolerance + a.width / 2)), p);
    default:
      return rectContains(annotationBounds(a), p, tolerance / 2);
  }
}

const movePoint = (p: Point, dx: number, dy: number): Point => ({ x: p.x + dx, y: p.y + dy });
const moveRect = (r: Rect, dx: number, dy: number): Rect => ({ ...r, x: r.x + dx, y: r.y + dy });

export function translateAnnotation<T extends Annotation>(a: T, dx: number, dy: number): T {
  switch (a.type) {
    case "highlight":
    case "underline":
    case "strikeout":
      return { ...a, rects: a.rects.map((r) => moveRect(r, dx, dy)) };
    case "ink":
      return { ...a, paths: a.paths.map((path) => path.map((p) => movePoint(p, dx, dy))) };
    case "arrow":
      return { ...a, from: movePoint(a.from, dx, dy), to: movePoint(a.to, dx, dy) };
    case "note":
      return { ...a, at: movePoint(a.at, dx, dy) };
    case "rect":
    case "ellipse":
    case "text":
    case "image":
      return { ...a, rect: moveRect(a.rect, dx, dy) };
  }
}

/** Les annotations dont on peut modifier la taille avec des poignées. */
export function isResizable(a: Annotation): boolean {
  return a.type === "rect" || a.type === "ellipse" || a.type === "text" || a.type === "image" || a.type === "ink";
}

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/**
 * Redimensionne une boîte (non pivotée) en déplaçant une poignée de (dx, dy), exprimé dans le
 * repère local de la boîte. `keepRatio` conserve les proportions (images, signatures).
 */
export function resizeBox(rect: Rect, handle: Handle, dx: number, dy: number, keepRatio = false): Rect {
  let { x, y, w, h } = rect;
  if (handle.includes("e")) w += dx;
  if (handle.includes("w")) { x += dx; w -= dx; }
  if (handle.includes("s")) h += dy;
  if (handle.includes("n")) { y += dy; h -= dy; }
  if (keepRatio && rect.w > 0 && rect.h > 0) {
    const ratio = rect.w / rect.h;
    if (handle === "n" || handle === "s") {
      const nw = h * ratio;
      x += (w - nw) / 2;
      w = nw;
    } else {
      const nh = w / ratio;
      if (handle.includes("n")) y += h - nh;
      else if (handle === "e" || handle === "w") y += (h - nh) / 2;
      h = nh;
    }
  }
  if (w < MIN_BOX) {
    if (handle.includes("w")) x -= MIN_BOX - w;
    w = MIN_BOX;
  }
  if (h < MIN_BOX) {
    if (handle.includes("n")) y -= MIN_BOX - h;
    h = MIN_BOX;
  }
  return { x, y, w, h };
}

/**
 * Redimensionne une boîte pivotée : le déplacement du pointeur (espace de base) est ramené dans
 * le repère de la boîte, puis le centre est recalculé pour que le côté opposé reste fixe.
 */
export function resizeRotatedBox(rect: Rect, rotation: number, handle: Handle, dx: number, dy: number, keepRatio = false): Rect {
  if (rotation % 360 === 0) return resizeBox(rect, handle, dx, dy, keepRatio);
  const t = (rotation * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  // Déplacement dans le repère local (rotation inverse).
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  const local = resizeBox({ x: 0, y: 0, w: rect.w, h: rect.h }, handle, lx, ly, keepRatio);
  // Décalage du centre, dans le repère local puis dans l'espace de base.
  const cxShift = local.x + local.w / 2 - rect.w / 2;
  const cyShift = local.y + local.h / 2 - rect.h / 2;
  const bx = cxShift * cos - cyShift * sin;
  const by = cxShift * sin + cyShift * cos;
  const cx = rect.x + rect.w / 2 + bx;
  const cy = rect.y + rect.h / 2 + by;
  return { x: cx - local.w / 2, y: cy - local.h / 2, w: local.w, h: local.h };
}

/** Redimensionne une annotation en lui donnant une nouvelle boîte (formes et tracés). */
export function scaleToRect<T extends Annotation>(a: T, from: Rect, to: Rect): T {
  const sx = from.w ? to.w / from.w : 1;
  const sy = from.h ? to.h / from.h : 1;
  const map = (p: Point): Point => ({ x: to.x + (p.x - from.x) * sx, y: to.y + (p.y - from.y) * sy });
  switch (a.type) {
    case "ink":
      return { ...a, paths: a.paths.map((path) => path.map(map)) };
    case "rect":
    case "ellipse":
    case "text":
    case "image":
      return { ...a, rect: to };
    default:
      return a;
  }
}

/** Rectangle « logique » utilisé par les poignées (sans l'épaisseur du trait). */
export function editableRect(a: Annotation): Rect | null {
  switch (a.type) {
    case "rect":
    case "ellipse":
    case "text":
    case "image":
      return a.rect;
    case "ink": {
      const pts = a.paths.flat();
      return unionRects(pts.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })));
    }
    default:
      return null;
  }
}
