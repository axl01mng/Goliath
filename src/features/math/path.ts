/**
 * Tracés des équations : chaîne SVG réduite (M, L, Q, C, Z en coordonnées absolues entières).
 * Les mêmes contours servent à l'écran et dans le PDF.
 */
import type { PathSeg } from "../annotations/shapes";

export interface PathCommand {
  op: "M" | "L" | "Q" | "C" | "Z";
  /** Coordonnées x, y successives ; la dernière paire est le point d'arrivée. */
  at: number[];
}

/** Matrice affine [a b c d e f], comme en SVG et en PDF. */
export type Affine = readonly [number, number, number, number, number, number];
export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

/** m ∘ n : applique n, puis m. */
export const compose = (m: Affine, n: Affine): Affine => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

const COUNT: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, Q: 4, T: 2, C: 6, S: 4, Z: 0 };

/** Lit un tracé SVG (toutes les commandes sauf les arcs) ; les raccourcis sont développés. */
export function parsePath(d: string): PathCommand[] {
  const out: PathCommand[] = [];
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  let control: { x: number; y: number; op: "Q" | "C" } | null = null;
  let command = "";
  let i = 0;
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) command = tokens[i++];
    // Des coordonnées qui suivent un « M » sans nouvelle commande sont des lignes.
    else if (command === "M") command = "L";
    else if (command === "m") command = "l";
    const op = command.toUpperCase();
    const need = COUNT[op];
    if (need === undefined || i + need > tokens.length) break;
    if (need === 0) {
      out.push({ op: "Z", at: [] });
      [x, y] = [startX, startY];
      control = null;
      if (i < tokens.length && !/[a-zA-Z]/.test(tokens[i])) break;
      continue;
    }
    const raw = tokens.slice(i, i + need).map(Number);
    i += need;
    const relative = command !== op;
    let at: number[];
    if (op === "H") at = [relative ? x + raw[0] : raw[0], y];
    else if (op === "V") at = [x, relative ? y + raw[0] : raw[0]];
    else at = raw.map((v, k) => (relative ? v + (k % 2 ? y : x) : v));
    const mirrored = (kind: "Q" | "C"): [number, number] => (control?.op === kind ? [2 * x - control.x, 2 * y - control.y] : [x, y]);
    let next: PathCommand;
    if (op === "T") next = { op: "Q", at: [...mirrored("Q"), ...at] };
    else if (op === "S") next = { op: "C", at: [...mirrored("C"), ...at] };
    else next = { op: op === "H" || op === "V" ? "L" : (op as PathCommand["op"]), at };
    out.push(next);
    const n = next.at.length;
    control = next.op === "Q" || next.op === "C" ? { op: next.op, x: next.at[n - 4], y: next.at[n - 3] } : null;
    [x, y] = [next.at[n - 2], next.at[n - 1]];
    if (op === "M") [startX, startY] = [x, y];
  }
  return out;
}

export const transformPath = (path: PathCommand[], m: Affine): PathCommand[] =>
  path.map(({ op, at }) => ({
    op,
    at: at.map((_, i) => {
      const k = i - (i % 2);
      return i % 2 ? m[1] * at[k] + m[3] * at[k + 1] + m[5] : m[0] * at[k] + m[2] * at[k + 1] + m[4];
    }),
  }));

/** Étendue du tracé (points de contrôle compris). */
export function pathExtent(path: PathCommand[]): { x0: number; y0: number; x1: number; y1: number } | null {
  let box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  for (const { at } of path) {
    for (let i = 0; i < at.length; i += 2) {
      box ??= { x0: at[i], y0: at[i + 1], x1: at[i], y1: at[i + 1] };
      box.x0 = Math.min(box.x0, at[i]);
      box.x1 = Math.max(box.x1, at[i]);
      box.y0 = Math.min(box.y0, at[i + 1]);
      box.y1 = Math.max(box.y1, at[i + 1]);
    }
  }
  return box;
}

export const formatPath = (path: PathCommand[]): string => path.map(({ op, at }) => op + at.map((v) => Math.round(v)).join(" ")).join("");

/** Tracé enregistré dans un document : seules les commandes attendues, taille raisonnable. */
export const isSafePath = (d: unknown): d is string => typeof d === "string" && d.length > 0 && d.length < 2_000_000 && /^M[-\d .MLQCZ]*$/.test(d);

/** Segments du moteur de dessin (courbes cubiques), à l'échelle de la boîte. */
export function pathSegments(d: string, sx: number, sy: number, dx = 0, dy = 0): PathSeg[] {
  let [x, y] = [0, 0];
  return transformPath(parsePath(d), [sx, 0, 0, sy, dx, dy]).map(({ op, at }): PathSeg => {
    const n = at.length;
    const p = { x: at[n - 2], y: at[n - 1] };
    const [fromX, fromY] = [x, y];
    if (n) [x, y] = [p.x, p.y];
    switch (op) {
      case "Z":
        return { op: "Z" };
      case "C":
        return { op: "C", c1: { x: at[0], y: at[1] }, c2: { x: at[2], y: at[3] }, p };
      case "Q":
        return {
          op: "C",
          c1: { x: fromX + (2 / 3) * (at[0] - fromX), y: fromY + (2 / 3) * (at[1] - fromY) },
          c2: { x: p.x + (2 / 3) * (at[0] - p.x), y: p.y + (2 / 3) * (at[1] - p.y) },
          p,
        };
      default:
        return { op, p };
    }
  });
}
