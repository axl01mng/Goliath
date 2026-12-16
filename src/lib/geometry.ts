import type { Point, Rect, Rotation } from "../state/types";

/** Pixels CSS par point PDF à 100 % (96 / 72). */
export const CSS_UNITS = 96 / 72;

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function normalizeRotation(r: number): Rotation {
  const n = ((Math.round(r / 90) * 90) % 360 + 360) % 360;
  return n as Rotation;
}

/** Taille affichée d'une page de taille (w, h) après rotation. */
export function rotatedSize(w: number, h: number, rotation: Rotation): { w: number; h: number } {
  return rotation === 90 || rotation === 270 ? { w: h, h: w } : { w, h };
}

/**
 * Passe d'un point de l'espace de base (W×H, Y vers le bas) à l'espace affiché après une
 * rotation horaire `r` (sans mise à l'échelle).
 */
export function baseToDisplay(p: Point, W: number, H: number, r: Rotation): Point {
  switch (r) {
    case 90:
      return { x: H - p.y, y: p.x };
    case 180:
      return { x: W - p.x, y: H - p.y };
    case 270:
      return { x: p.y, y: W - p.x };
    default:
      return { x: p.x, y: p.y };
  }
}

/** Inverse de `baseToDisplay`. */
export function displayToBase(p: Point, W: number, H: number, r: Rotation): Point {
  switch (r) {
    case 90:
      return { x: p.y, y: H - p.x };
    case 180:
      return { x: W - p.x, y: H - p.y };
    case 270:
      return { x: W - p.y, y: p.x };
    default:
      return { x: p.x, y: p.y };
  }
}

/** Matrice CSS (a, b, c, d, e, f) qui place l'espace de base (en points) dans la page affichée. */
export function baseToDisplayMatrix(W: number, H: number, r: Rotation, s: number): [number, number, number, number, number, number] {
  switch (r) {
    case 90:
      return [0, s, -s, 0, s * H, 0];
    case 180:
      return [-s, 0, 0, -s, s * W, s * H];
    case 270:
      return [0, -s, s, 0, 0, s * W];
    default:
      return [s, 0, 0, s, 0, 0];
  }
}

export function rectFromPoints(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}

/** Rectangle de base correspondant à un rectangle affiché (rotation multiple de 90°). */
export function displayRectToBase(r: Rect, W: number, H: number, rot: Rotation): Rect {
  const a = displayToBase({ x: r.x, y: r.y }, W, H, rot);
  const b = displayToBase({ x: r.x + r.w, y: r.y + r.h }, W, H, rot);
  return rectFromPoints(a, b);
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function rectContains(r: Rect, p: Point, margin = 0): boolean {
  return p.x >= r.x - margin && p.x <= r.x + r.w + margin && p.y >= r.y - margin && p.y <= r.y + r.h + margin;
}

export function unionRects(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function inflate(r: Rect, d: number): Rect {
  return { x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d };
}

/**
 * Fusionne les rectangles d'une sélection de texte ligne par ligne : les rectangles qui se
 * chevauchent verticalement (même ligne) et se touchent horizontalement sont réunis.
 */
export function mergeLineRects(rects: Rect[], tolerance = 2): Rect[] {
  const sorted = rects
    .filter((r) => r.w > 0.5 && r.h > 0.5)
    .sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);
  const out: Rect[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last) {
      const midA = last.y + last.h / 2;
      const midB = r.y + r.h / 2;
      const sameLine = Math.abs(midA - midB) < Math.min(last.h, r.h) / 2;
      const touching = r.x <= last.x + last.w + tolerance && r.x + r.w >= last.x - tolerance;
      if (sameLine && touching) {
        const x0 = Math.min(last.x, r.x);
        const y0 = Math.min(last.y, r.y);
        const x1 = Math.max(last.x + last.w, r.x + r.w);
        const y1 = Math.max(last.y + last.h, r.y + r.h);
        out[out.length - 1] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        continue;
      }
    }
    out.push({ ...r });
  }
  return out;
}

/**
 * Simplification de Ramer-Douglas-Peucker pour les tracés à main levée. `extra` ajoute une
 * troisième mesure à préserver (épaisseur du trait), dans la même unité que les coordonnées.
 */
export function simplifyPath<T extends Point>(points: T[], epsilon = 0.6, extra?: (p: T) => number): T[] {
  if (points.length < 3) return points.slice();
  const sqDist = (p: T, a: T, b: T) => {
    let x = a.x, y = a.y, z = extra ? extra(a) : 0;
    const zb = extra ? extra(b) : 0;
    let dx = b.x - x, dy = b.y - y;
    if (dx !== 0 || dy !== 0) {
      const t = ((p.x - x) * dx + (p.y - y) * dy) / (dx * dx + dy * dy);
      if (t > 1) { x = b.x; y = b.y; z = zb; } else if (t > 0) { x += dx * t; y += dy * t; z += (zb - z) * t; }
    }
    dx = p.x - x; dy = p.y - y;
    const dz = extra ? extra(p) - z : 0;
    return dx * dx + dy * dy + dz * dz;
  };
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  const eps2 = epsilon * epsilon;
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let maxD = 0, index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = sqDist(points[i], points[first], points[last]);
      if (d > maxD) { maxD = d; index = i; }
    }
    if (maxD > eps2 && index > 0) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Chemin SVG lissé (courbes quadratiques passant par les milieux). */
export function smoothPathD(points: Point[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    const p = points[0];
    return `M${p.x} ${p.y}L${p.x + 0.01} ${p.y}`;
  }
  if (points.length === 2) return `M${points[0].x} ${points[0].y}L${points[1].x} ${points[1].y}`;
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const n = points[i + 1];
    d += `Q${p.x} ${p.y} ${(p.x + n.x) / 2} ${(p.y + n.y) / 2}`;
  }
  const last = points[points.length - 1];
  d += `L${last.x} ${last.y}`;
  return d;
}

/** Pointe de flèche : trois points (gauche, pointe, droite) pour un trait `from` → `to`. */
export function arrowHead(from: Point, to: Point, width: number): [Point, Point, Point] {
  const len = Math.max(8, width * 4.5);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const spread = Math.PI / 7;
  return [
    { x: to.x - len * Math.cos(angle - spread), y: to.y - len * Math.sin(angle - spread) },
    { x: to.x, y: to.y },
    { x: to.x - len * Math.cos(angle + spread), y: to.y - len * Math.sin(angle + spread) },
  ];
}
