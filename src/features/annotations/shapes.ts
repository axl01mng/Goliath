/**
 * Tracés vectoriels partagés par l'affichage (SVG) et l'enregistrement (opérateurs PDF) :
 * nuages, polygones, marques de formulaire, signe d'insertion, trait de légende.
 */
import type { MarkShape, Point, Rect } from "../../state/types";

export type PathSeg =
  | { op: "M"; p: Point }
  | { op: "L"; p: Point }
  | { op: "C"; c1: Point; c2: Point; p: Point }
  | { op: "Z" };

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();

export function toSvgPath(segs: PathSeg[]): string {
  return segs
    .map((s) => {
      switch (s.op) {
        case "M":
          return `M${fmt(s.p.x)} ${fmt(s.p.y)}`;
        case "L":
          return `L${fmt(s.p.x)} ${fmt(s.p.y)}`;
        case "C":
          return `C${fmt(s.c1.x)} ${fmt(s.c1.y)} ${fmt(s.c2.x)} ${fmt(s.c2.y)} ${fmt(s.p.x)} ${fmt(s.p.y)}`;
        case "Z":
          return "Z";
      }
    })
    .join("");
}

export function polyPath(points: Point[], closed: boolean): PathSeg[] {
  if (points.length === 0) return [];
  const segs: PathSeg[] = [{ op: "M", p: points[0] }];
  for (let i = 1; i < points.length; i++) segs.push({ op: "L", p: points[i] });
  if (closed && points.length > 2) segs.push({ op: "Z" });
  return segs;
}

/** Arc de cercle (|a1 - a0| ≤ 90°) en une courbe de Bézier cubique. */
function arcCurve(c: Point, r: number, a0: number, a1: number): PathSeg {
  const k = (4 / 3) * Math.tan((a1 - a0) / 4) * r;
  const p0 = { x: c.x + r * Math.cos(a0), y: c.y + r * Math.sin(a0) };
  const p1 = { x: c.x + r * Math.cos(a1), y: c.y + r * Math.sin(a1) };
  return {
    op: "C",
    c1: { x: p0.x - k * Math.sin(a0), y: p0.y + k * Math.cos(a0) },
    c2: { x: p1.x + k * Math.sin(a1), y: p1.y - k * Math.cos(a1) },
    p: p1,
  };
}

/**
 * Nuage : chaque côté du polygone est découpé en arcs d'environ `radius` de rayon, bombés
 * vers l'extérieur.
 */
export function cloudPath(points: Point[], radius: number): PathSeg[] {
  if (points.length < 3) return polyPath(points, false);
  const n = points.length;
  const center = { x: points.reduce((s, p) => s + p.x, 0) / n, y: points.reduce((s, p) => s + p.y, 0) / n };
  const segs: PathSeg[] = [{ op: "M", p: points[0] }];
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 0.01) continue;
    const count = Math.max(1, Math.round(length / (2 * radius)));
    const dx = (b.x - a.x) / count;
    const dy = (b.y - a.y) / count;
    // Normale vers l'extérieur (à l'opposé du centre du polygone).
    let nx = dy;
    let ny = -dx;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (nx * (center.x - mid.x) + ny * (center.y - mid.y) > 0) {
      nx = -nx;
      ny = -ny;
    }
    for (let j = 0; j < count; j++) {
      const p = { x: a.x + dx * j, y: a.y + dy * j };
      const q = { x: a.x + dx * (j + 1), y: a.y + dy * (j + 1) };
      const c = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const r = Math.hypot(q.x - p.x, q.y - p.y) / 2;
      const a0 = Math.atan2(p.y - c.y, p.x - c.x);
      // Sens de parcours : le milieu de l'arc doit être du côté extérieur.
      const mx = Math.cos(a0 + Math.PI / 2);
      const my = Math.sin(a0 + Math.PI / 2);
      const sweep = mx * nx + my * ny > 0 ? Math.PI : -Math.PI;
      segs.push(arcCurve(c, r, a0, a0 + sweep / 2), arcCurve(c, r, a0 + sweep / 2, a0 + sweep));
    }
  }
  segs.push({ op: "Z" });
  return segs;
}

/** Cercle en quatre courbes de Bézier. */
export function circlePath(c: Point, r: number): PathSeg[] {
  const q = Math.PI / 2;
  return [
    { op: "M", p: { x: c.x + r, y: c.y } },
    arcCurve(c, r, 0, q),
    arcCurve(c, r, q, 2 * q),
    arcCurve(c, r, 2 * q, 3 * q),
    arcCurve(c, r, 3 * q, 4 * q),
    { op: "Z" },
  ];
}

/** Coche, croix ou point dans une boîte (les deux premières sont tracées, le point rempli). */
export function markPath(shape: MarkShape, rect: Rect, rotation: number = 0): PathSeg[] {
  if (!rotation) return uprightMark(shape, rect);
  const [cx, cy] = [rect.x + rect.w / 2, rect.y + rect.h / 2];
  const turned = rotation % 180 !== 0;
  const [w, h] = turned ? [rect.h, rect.w] : [rect.w, rect.h];
  const [cos, sin] = [Math.round(Math.cos((rotation * Math.PI) / 180)), Math.round(Math.sin((rotation * Math.PI) / 180))];
  const turn = (p: Point): Point => ({ x: cx + cos * (p.x - cx) - sin * (p.y - cy), y: cy + sin * (p.x - cx) + cos * (p.y - cy) });
  return uprightMark(shape, { x: cx - w / 2, y: cy - h / 2, w, h }).map((s) =>
    s.op === "C" ? { ...s, c1: turn(s.c1), c2: turn(s.c2), p: turn(s.p) } : "p" in s ? { ...s, p: turn(s.p) } : s,
  );
}

function uprightMark(shape: MarkShape, r: Rect): PathSeg[] {
  const at = (fx: number, fy: number): Point => ({ x: r.x + fx * r.w, y: r.y + fy * r.h });
  switch (shape) {
    case "check":
      return [
        { op: "M", p: at(0.1, 0.55) },
        { op: "L", p: at(0.38, 0.85) },
        { op: "L", p: at(0.92, 0.15) },
      ];
    case "cross":
      return [
        { op: "M", p: at(0.15, 0.15) },
        { op: "L", p: at(0.85, 0.85) },
        { op: "M", p: at(0.85, 0.15) },
        { op: "L", p: at(0.15, 0.85) },
      ];
    case "dot":
      return circlePath(at(0.5, 0.5), Math.min(r.w, r.h) * 0.32);
  }
}

/** Épaisseur du trait d'une marque selon la taille de sa boîte. */
export function markStrokeWidth(r: Rect, width: number): number {
  return Math.max(width, Math.min(r.w, r.h) * 0.12);
}

/** Signe d'insertion (chevron rempli) dont le pied est en `at`. */
export function caretPath(at: Point, size: number): PathSeg[] {
  const s = size;
  return [
    { op: "M", p: { x: at.x - 0.42 * s, y: at.y } },
    { op: "L", p: { x: at.x, y: at.y - s } },
    { op: "L", p: { x: at.x + 0.42 * s, y: at.y } },
    { op: "L", p: { x: at.x, y: at.y - 0.38 * s } },
    { op: "Z" },
  ];
}

/** Boîte englobante d'un signe d'insertion. */
export function caretBounds(at: Point, size: number): Rect {
  return { x: at.x - 0.42 * size, y: at.y - size, w: 0.84 * size, h: size };
}

/**
 * Trait d'une légende : de la pointe au bord de la boîte le plus proche. Renvoie null si la
 * pointe est dans la boîte.
 */
export function calloutLine(tip: Point, box: Rect): [Point, Point] | null {
  const x = Math.min(Math.max(tip.x, box.x), box.x + box.w);
  const y = Math.min(Math.max(tip.y, box.y), box.y + box.h);
  if (x === tip.x && y === tip.y) return null;
  // Point d'attache au milieu du côté concerné, plus lisible qu'un coin.
  const end =
    x === box.x || x === box.x + box.w
      ? y === box.y || y === box.y + box.h
        ? { x, y }
        : { x, y: box.y + box.h / 2 }
      : { x: box.x + box.w / 2, y };
  return [tip, end];
}

/** Pointe de flèche ouverte (deux segments) à l'extrémité `tip` d'un trait venant de `from`. */
export function openArrowHead(from: Point, tip: Point, size: number): [Point, Point, Point] {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const spread = Math.PI / 7;
  return [
    { x: tip.x - size * Math.cos(angle - spread), y: tip.y - size * Math.sin(angle - spread) },
    tip,
    { x: tip.x - size * Math.cos(angle + spread), y: tip.y - size * Math.sin(angle + spread) },
  ];
}
