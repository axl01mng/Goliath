/**
 * Trait de stylet : l'épaisseur suit la pression. Le contour du trait est calculé une fois et sert
 * à l'écran (SVG) comme dans le PDF enregistré.
 */
import { simplifyPath } from "../../lib/geometry";
import type { InkPoint, Point } from "../../state/types";
import type { PathSeg } from "./shapes";

/** Coefficient d'épaisseur : 0,3 à peine posé, 1 à mi-pression, 1,7 appuyé à fond. */
const factor = (p: number | undefined) => (typeof p !== "number" ? 1 : 0.3 + 1.4 * Math.min(1, Math.max(0, p)));

export const inkWidth = (width: number, p: number | undefined) => width * factor(p);

export const hasPressure = (path: InkPoint[]) => path.some((pt) => pt.p !== undefined);

/** Épaisseur maximale d'un ensemble de tracés. */
export function widestInk(paths: InkPoint[][], width: number): number {
  let best = 0;
  for (const path of paths) for (const pt of path) best = Math.max(best, factor(pt.p));
  return width * (best || 1);
}

/** Pression lissée : les capteurs tremblent, le trait non. */
export function smoothPressure(previous: number | undefined, raw: number): number {
  const p = Math.min(1, Math.max(0, raw));
  return Math.round((previous === undefined ? p : previous * 0.6 + p * 0.4) * 1000) / 1000;
}

/** Allège un tracé en gardant ses variations d'épaisseur. Pression constante : elle est retirée. */
export function simplifyInk(points: InkPoint[], width: number): InkPoint[] {
  const first = points[0]?.p;
  if (points.every((pt) => pt.p === first) && (first === undefined || first === 0.5)) {
    const plain = points.map(({ x, y }) => ({ x, y }));
    return plain.length > 2 ? simplifyPath(plain, 0.35) : plain;
  }
  return points.length > 2 ? simplifyPath(points, 0.35, (pt) => (inkWidth(width, pt.p) / 2) * 1.5) : points;
}

interface Sample extends Point {
  r: number;
}

/** Points rapprochés le long de la courbe lissée (mêmes courbes que le trait d'épaisseur constante). */
function sampleCurve(path: InkPoint[], width: number): Sample[] {
  const pts: Sample[] = path.map((pt) => ({ x: pt.x, y: pt.y, r: Math.max(0.1, inkWidth(width, pt.p) / 2) }));
  const mid = (a: Sample, b: Sample): Sample => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, r: (a.r + b.r) / 2 });
  const out: Sample[] = [pts[0]];
  const add = (s: Sample) => {
    const last = out[out.length - 1];
    if (Math.hypot(s.x - last.x, s.y - last.y) > 0.04) out.push(s);
    else last.r = Math.max(last.r, s.r);
  };
  let from = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const c = pts[i];
    const end = i === pts.length - 1;
    const to = end ? c : mid(c, pts[i + 1]);
    const steps = Math.min(24, Math.max(1, Math.ceil((Math.hypot(c.x - from.x, c.y - from.y) + Math.hypot(to.x - c.x, to.y - c.y)) / 1.2)));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const [a, b, d] = end ? [1 - t, 0, t] : [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      add({ x: a * from.x + b * c.x + d * to.x, y: a * from.y + b * c.y + d * to.y, r: a * from.r + b * c.r + d * to.r });
    }
    from = to;
  }
  return out;
}

/** Quart de cercle autour de `c`, de l'angle `a` à `a` + 90°. */
function quarter(c: Sample, a: number): PathSeg {
  const k = 0.5522847 * c.r;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  const [ex, ey] = [-sin, cos];
  return {
    op: "C",
    c1: { x: c.x + c.r * cos + k * ex, y: c.y + c.r * sin + k * ey },
    c2: { x: c.x + c.r * ex + k * cos, y: c.y + c.r * ey + k * sin },
    p: { x: c.x + c.r * ex, y: c.y + c.r * ey },
  };
}

/** Ruban à bouts ronds. Tous les rubans tournent dans le même sens : ils se superposent sans trou. */
function ribbon(run: Sample[]): PathSeg[] {
  const last = run.length - 1;
  if (last === 0) {
    const c = run[0];
    return [{ op: "M", p: { x: c.x + c.r, y: c.y } }, ...[0, 1, 2, 3].map((i) => quarter(c, (i * Math.PI) / 2)), { op: "Z" }];
  }
  const angle = (i: number) => {
    const [a, b] = [run[Math.max(0, i - 1)], run[Math.min(last, i + 1)]];
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  const angles = run.map((_, i) => angle(i));
  const side = (i: number, sign: 1 | -1): Point => ({ x: run[i].x + sign * run[i].r * Math.sin(angles[i]), y: run[i].y - sign * run[i].r * Math.cos(angles[i]) });
  const segs: PathSeg[] = [{ op: "M", p: side(0, 1) }];
  for (let i = 1; i <= last; i++) segs.push({ op: "L", p: side(i, 1) });
  segs.push(quarter(run[last], angles[last] - Math.PI / 2), quarter(run[last], angles[last]));
  for (let i = last - 1; i >= 0; i--) segs.push({ op: "L", p: side(i, -1) });
  segs.push(quarter(run[0], angles[0] + Math.PI / 2), quarter(run[0], angles[0] + Math.PI), { op: "Z" });
  return segs;
}

/** Contour à remplir (règle « nonzero ») d'un tracé dont l'épaisseur varie. */
export function inkOutline(path: InkPoint[], width: number): PathSeg[] {
  if (path.length === 0) return [];
  const samples = sampleCurve(path, width);
  const out: PathSeg[] = [];
  let run: Sample[] = [samples[0]];
  for (let i = 1; i < samples.length; i++) {
    run.push(samples[i]);
    const next = samples[i + 1];
    if (!next) break;
    const prev = samples[i - 1];
    const turn = Math.abs(Math.atan2(next.y - samples[i].y, next.x - samples[i].x) - Math.atan2(samples[i].y - prev.y, samples[i].x - prev.x));
    // Virage serré : le trait repart d'un bout rond, comme une vraie plume.
    if (Math.min(turn, 2 * Math.PI - turn) > 0.9) {
      out.push(...ribbon(run));
      run = [samples[i]];
    }
  }
  return [...out, ...ribbon(run)];
}
