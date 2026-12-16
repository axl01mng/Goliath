/**
 * Géométrie des annotations (fonctions pures) : boîtes englobantes, déplacement,
 * redimensionnement, test de clic. Tout est exprimé dans l'espace de base de la page.
 */
import { inflate, rectContains, unionRects } from "../../lib/geometry";
import { simplifyInk, widestInk } from "./ink";
import type { Annotation, InkPoint, Point, Rect } from "../../state/types";
import { rotatedBounds } from "../export/coords";
import { labelAnchor } from "./measure";
import { caretBounds, calloutLine } from "./shapes";

export const NOTE_SIZE = 20;
export const MIN_BOX = 6;

/** Rayon des arcs d'un nuage. */
export const cloudRadius = (width: number) => Math.max(5, width * 3);

/** Demi-dimensions de la zone réservée au libellé d'une mesure. */
const MEASURE_LABEL = { w: 44, h: 9 };

function pointsRect(points: Point[]): Rect {
  return unionRects(points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 }))) ?? { x: 0, y: 0, w: 0, h: 0 };
}

function measureLabelRect(a: Extract<Annotation, { type: "measure" }>): Rect {
  const c = labelAnchor(a);
  const sideways = (a.labelRotation ?? 0) % 180 !== 0;
  const hw = sideways ? MEASURE_LABEL.h : MEASURE_LABEL.w;
  const hh = sideways ? MEASURE_LABEL.w : MEASURE_LABEL.h;
  return { x: c.x - hw, y: c.y - hh, w: 2 * hw, h: 2 * hh };
}

/** Boîte englobante visuelle (épaisseur du trait comprise). */
export function annotationBounds(a: Annotation): Rect {
  switch (a.type) {
    case "highlight":
    case "underline":
    case "strikeout":
    case "redact":
      return unionRects(a.rects) ?? { x: 0, y: 0, w: 0, h: 0 };
    case "ink":
      return inflate(pointsRect(a.paths.flat()), widestInk(a.paths, a.width) / 2);
    case "rect":
    case "ellipse":
      return inflate(a.rect, a.width / 2);
    case "arrow":
    case "line": {
      const r = pointsRect([a.from, a.to]);
      return inflate(r, a.type === "arrow" ? Math.max(8, a.width * 4.5) : Math.max(2, a.width / 2 + 1));
    }
    case "polygon":
    case "polyline":
      return inflate(pointsRect(a.points), a.width / 2 + 1);
    case "cloud":
      return inflate(pointsRect(a.points), cloudRadius(a.width) * 1.2 + a.width);
    case "measure":
      return unionRects([inflate(pointsRect(a.points), Math.max(6, a.width * 3)), measureLabelRect(a)])!;
    case "note":
      return { x: a.at.x, y: a.at.y, w: NOTE_SIZE, h: NOTE_SIZE };
    case "caret":
      return inflate(caretBounds(a.at, a.size), 1);
    case "mark":
      return inflate(a.rect, a.width);
    case "stamp":
    case "field":
      return rotatedBounds(a.rect, a.rotation);
    case "text": {
      const box = rotatedBounds(a.rect, a.rotation);
      return a.callout ? unionRects([box, inflate({ ...a.callout, w: 0, h: 0 }, 6)])! : box;
    }
    case "image":
    case "math":
      return rotatedBounds(a.rect, a.rotation);
  }
}

/** Distance d'un point à un segment. */
export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Vrai si le point est à l'intérieur du polygone (règle pair-impair). */
export function pointInPolygon(p: Point, points: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function nearPath(p: Point, points: Point[], closed: boolean, tolerance: number): boolean {
  for (let i = 1; i < points.length; i++) if (distToSegment(p, points[i - 1], points[i]) <= tolerance) return true;
  return closed && points.length > 2 && distToSegment(p, points[points.length - 1], points[0]) <= tolerance;
}

/** Vrai si le point touche l'annotation (tolérance en points). */
export function hitTest(a: Annotation, p: Point, tolerance = 4): boolean {
  switch (a.type) {
    case "highlight":
    case "underline":
    case "strikeout":
    case "redact":
      return a.rects.some((r) => rectContains(r, p, tolerance / 2));
    case "ink":
      // Pression ignorée : un trait fin doit rester facile à attraper.
      return a.paths.some((path) =>
        path.length === 1
          ? Math.hypot(p.x - path[0].x, p.y - path[0].y) <= a.width / 2 + tolerance
          : path.some((pt, i) => i > 0 && distToSegment(p, path[i - 1], pt) <= a.width / 2 + tolerance),
      );
    case "arrow":
    case "line":
      return distToSegment(p, a.from, a.to) <= a.width / 2 + tolerance;
    case "rect":
    case "ellipse":
      if (a.fill) return rectContains(a.rect, p, tolerance);
      return rectContains(a.rect, p, tolerance + a.width / 2) && !rectContains(inflate(a.rect, -(tolerance + a.width / 2)), p);
    case "polygon":
    case "cloud": {
      const extra = a.type === "cloud" ? cloudRadius(a.width) : 0;
      if (a.fill && pointInPolygon(p, a.points)) return true;
      return nearPath(p, a.points, true, a.width / 2 + tolerance + extra);
    }
    case "polyline":
      return nearPath(p, a.points, false, a.width / 2 + tolerance);
    case "measure":
      return (
        nearPath(p, a.points, a.kind === "area", a.width / 2 + tolerance + 2) ||
        rectContains(measureLabelRect(a), p, 0) ||
        (a.kind === "area" && pointInPolygon(p, a.points))
      );
    case "text": {
      if (rectContains(rotatedBounds(a.rect, a.rotation), p, tolerance / 2)) return true;
      const line = a.callout ? calloutLine(a.callout, rotatedBounds(a.rect, a.rotation)) : null;
      return !!line && distToSegment(p, line[0], line[1]) <= tolerance + 1;
    }
    default:
      return rectContains(annotationBounds(a), p, tolerance / 2);
  }
}

const movePoint = <T extends Point>(p: T, dx: number, dy: number): T => ({ ...p, x: p.x + dx, y: p.y + dy });
const moveRect = (r: Rect, dx: number, dy: number): Rect => ({ ...r, x: r.x + dx, y: r.y + dy });

export function translateAnnotation<T extends Annotation>(a: T, dx: number, dy: number): T {
  switch (a.type) {
    case "highlight":
    case "underline":
    case "strikeout":
    case "redact":
      return { ...a, rects: a.rects.map((r) => moveRect(r, dx, dy)) };
    case "ink":
      return { ...a, paths: a.paths.map((path) => path.map((p) => movePoint(p, dx, dy))) };
    case "arrow":
    case "line":
      return { ...a, from: movePoint(a.from, dx, dy), to: movePoint(a.to, dx, dy) };
    case "polygon":
    case "polyline":
    case "cloud":
    case "measure":
      return { ...a, points: a.points.map((p) => movePoint(p, dx, dy)) };
    case "note":
    case "caret":
      return { ...a, at: movePoint(a.at, dx, dy) };
    case "text":
      return { ...a, rect: moveRect(a.rect, dx, dy), ...(a.callout ? { callout: movePoint(a.callout, dx, dy) } : null) };
    case "rect":
    case "ellipse":
    case "image":
    case "math":
    case "stamp":
    case "mark":
    case "field":
      return { ...a, rect: moveRect(a.rect, dx, dy) };
  }
}

/** Les annotations dont on peut modifier la taille avec des poignées. */
export function isResizable(a: Annotation): boolean {
  if (a.type === "redact") return a.rects.length === 1;
  return ["rect", "ellipse", "text", "image", "math", "ink", "stamp", "mark", "polygon", "polyline", "cloud", "field"].includes(a.type);
}

/** Sommets déplaçables individuellement (poignées rondes). */
export function vertexPoints(a: Annotation): Point[] | null {
  switch (a.type) {
    case "arrow":
    case "line":
      return [a.from, a.to];
    case "polygon":
    case "polyline":
    case "cloud":
    case "measure":
      return a.points;
    case "text":
      return a.callout ? [a.callout] : null;
    default:
      return null;
  }
}

/** Déplace le sommet `index` d'une annotation. */
export function moveVertex<T extends Annotation>(a: T, index: number, p: Point): T {
  switch (a.type) {
    case "arrow":
    case "line":
      return index === 0 ? { ...a, from: p } : { ...a, to: p };
    case "polygon":
    case "polyline":
    case "cloud":
    case "measure":
      return { ...a, points: a.points.map((q, i) => (i === index ? p : q)) };
    case "text":
      return a.callout ? { ...a, callout: p } : a;
    default:
      return a;
  }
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
  const map = <T extends Point>(p: T): T => ({ ...p, x: to.x + (p.x - from.x) * sx, y: to.y + (p.y - from.y) * sy });
  switch (a.type) {
    case "ink":
      return { ...a, paths: a.paths.map((path) => path.map(map)) };
    case "polygon":
    case "polyline":
    case "cloud":
      return { ...a, points: a.points.map(map) };
    case "rect":
    case "ellipse":
    case "text":
    case "image":
    case "math":
    case "stamp":
    case "mark":
    case "field":
      return { ...a, rect: to };
    case "redact":
      return { ...a, rects: [to] };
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
    case "math":
    case "stamp":
    case "mark":
    case "field":
      return a.rect;
    case "redact":
      return a.rects.length === 1 ? a.rects[0] : null;
    case "ink":
      return pointsRect(a.paths.flat());
    case "polygon":
    case "polyline":
    case "cloud":
      return pointsRect(a.points);
    default:
      return null;
  }
}

/** Aligne `to` sur la direction multiple de 45° la plus proche autour de `from` (touche Maj). */
export function snapAngle(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: from.x + len * Math.cos(angle), y: from.y + len * Math.sin(angle) };
}

/** Rééchantillonne un tracé pour qu'aucun segment ne dépasse `step`. */
export function resamplePath(path: InkPoint[], step: number): InkPoint[] {
  if (path.length < 2 || !(step > 0)) return path;
  const out: InkPoint[] = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let k = 1; k <= n; k++) {
      const p = a.p === undefined || b.p === undefined ? {} : { p: a.p + ((b.p - a.p) * k) / n };
      out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, ...p });
    }
  }
  return out;
}

/**
 * Gomme : retire des tracés à main levée ce qui passe à moins de `radius` du trajet [from, to]
 * de la gomme ; un tracé coupé en deux donne deux tracés. Renvoie le même tableau si rien
 * n'est touché.
 */
export function erasePaths(paths: InkPoint[][], from: Point, to: Point, radius: number, width = 2): InkPoint[][] {
  const zone = inflate(unionRects([{ ...from, w: 0, h: 0 }, { ...to, w: 0, h: 0 }])!, radius);
  const near = (p: Point) => distToSegment(p, from, to) <= radius;
  let touched = false;
  const out: InkPoint[][] = [];
  for (const path of paths) {
    const bounds = pointsRect(path);
    const apart =
      bounds.x > zone.x + zone.w || bounds.x + bounds.w < zone.x || bounds.y > zone.y + zone.h || bounds.y + bounds.h < zone.y;
    if (apart) {
      out.push(path);
      continue;
    }
    if (path.length === 1) {
      if (near(path[0])) touched = true;
      else out.push(path);
      continue;
    }
    const dense = resamplePath(path, radius / 2);
    if (!dense.some(near)) {
      out.push(path);
      continue;
    }
    touched = true;
    let run: InkPoint[] = [];
    const flush = () => {
      if (run.length >= 2) out.push(simplifyInk(run, width));
      run = [];
    };
    for (const p of dense) {
      if (near(p)) flush();
      else run.push(p);
    }
    flush();
  }
  return touched ? out : paths;
}
