/**
 * Lecture d'une feuille de réponses numérisée ou photographiée : repères des coins, perspective,
 * code, puis quantité d'encre dans chaque case.
 */
import { binarize, blobs } from "../../lib/ink";
import type { Point } from "../../state/types";
import { projection, type Quad } from "../photos/scan";
import { BOX, boxAt, CODE, codeCell, CORNERS, decodeSpec, type SheetSpec } from "./sheet";

export interface SheetReading {
  spec: SheetSpec;
  /** Quarts de tour, dans le sens horaire, dont la feuille est tournée dans l'image. */
  turn: 0 | 1 | 2 | 3;
  /** Millimètres de la feuille → pixels de l'image. */
  toImage(p: Point): Point;
  /** Part d'encre de chaque case, par question. */
  ink: number[][];
}

interface Image {
  gray: Uint8Array;
  W: number;
  H: number;
}

function sample({ gray, W, H }: Image, x: number, y: number): number {
  const [sx, sy] = [Math.min(W - 1.001, Math.max(0, x - 0.5)), Math.min(H - 1.001, Math.max(0, y - 0.5))];
  const [x0, y0] = [Math.floor(sx), Math.floor(sy)];
  const [fx, fy] = [sx - x0, sy - y0];
  const i = y0 * W + x0;
  return (gray[i] * (1 - fx) + gray[i + 1] * fx) * (1 - fy) + (gray[i + W] * (1 - fx) + gray[i + W + 1] * fx) * fy;
}

/** Feuille → image, d'après la position des quatre repères. */
function mapping(corners: Point[]): (p: Point) => Point {
  const m = projection(corners as Quad, 1, 1);
  const [a, , c] = CORNERS;
  return ({ x, y }) => {
    const [u, v] = [(x - a.x) / (c.x - a.x), (y - a.y) / (c.y - a.y)];
    const z = m.g * u + m.h * v + 1;
    return { x: (m.a * u + m.b * v + m.c) / z, y: (m.d * u + m.e * v + m.f) / z };
  };
}

/** Taches carrées et pleines, les plus grosses d'abord : les repères en font partie. */
function squares({ gray, W, H }: Image): { x: number; y: number; size: number }[] {
  const { list } = blobs(binarize(gray, W, H), W, H);
  const short = Math.min(W, H);
  return [...list.values()]
    .map((b) => ({ b, w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1 }))
    .filter(({ b, w, h }) => Math.min(w, h) > short * 0.011 && Math.max(w, h) < short * 0.06 && Math.max(w, h) < 1.5 * Math.min(w, h) && b.area > 0.66 * w * h)
    .sort((p, q) => q.b.area - p.b.area)
    .slice(0, 12)
    .map(({ b, w, h }) => ({ x: b.cx + 0.5, y: b.cy + 0.5, size: Math.sqrt(w * h) }));
}

/** Range quatre points dans le sens horaire, en partant du haut à gauche ; null s'ils ne font pas un quadrilatère. */
function clockwise(points: Point[]): Point[] | null {
  const c = { x: points.reduce((s, p) => s + p.x, 0) / 4, y: points.reduce((s, p) => s + p.y, 0) / 4 };
  const sorted = [...points].sort((p, q) => Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(q.y - c.y, q.x - c.x));
  for (let i = 0; i < 4; i++) {
    const [p, q, r] = [sorted[i], sorted[(i + 1) % 4], sorted[(i + 2) % 4]];
    if ((q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x) <= 0) return null;
  }
  return sorted;
}

/** Luminosité du papier et du noir autour du code, pour juger chaque cellule. */
function readCode(image: Image, at: (p: Point) => Point): SheetSpec | null {
  const look = (x: number, y: number) => {
    const p = at({ x, y });
    return sample(image, p.x, p.y);
  };
  const cells = Array.from({ length: CODE.bits }, (_, i) => {
    const { x, y } = codeCell(i);
    let sum = 0;
    for (const dx of [-0.9, 0, 0.9]) for (const dy of [-0.9, 0, 0.9]) sum += look(x + dx, y + dy);
    return { value: sum / 9, paper: Math.max(look(x, y - 4), look(x, y + 4)) };
  });
  return decodeSpec(cells.map(({ value, paper }) => value < paper * 0.62));
}

const INSET = 0.75;
const GRID = 15;

/** Part d'encre à l'intérieur d'une case. Le papier est jugé juste autour : une ombre ne compte pas. */
function inkOf(image: Image, at: (p: Point) => Point, x: number, y: number): number {
  const around: number[] = [];
  for (let k = 0; k <= 8; k++) {
    const d = (k / 8) * (BOX + 2) - 1;
    for (const p of [at({ x: x + d, y: y - 1 }), at({ x: x + d, y: y + BOX + 1 }), at({ x: x - 1, y: y + d }), at({ x: x + BOX + 1, y: y + d })]) around.push(sample(image, p.x, p.y));
  }
  const paper = around.sort((a, b) => a - b)[Math.floor(around.length * 0.7)];
  let dark = 0;
  const inner = BOX - 2 * INSET;
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const p = at({ x: x + INSET + ((i + 0.5) / GRID) * inner, y: y + INSET + ((j + 0.5) / GRID) * inner });
      if (sample(image, p.x, p.y) < paper * 0.66) dark++;
    }
  }
  return dark / (GRID * GRID);
}

/** Le contour des cases est-il bien là où on l'attend ? Écarte les codes lus par hasard. */
function outlined(image: Image, at: (p: Point) => Point, spec: SheetSpec): boolean {
  let seen = 0;
  let tried = 0;
  for (let q = 0; q < spec.questions; q += Math.max(1, Math.floor(spec.questions / 6))) {
    for (const c of [0, spec.choices - 1]) {
      const { x, y } = boxAt(spec, q, c);
      for (const [dx, dy] of [[BOX / 2, 0], [BOX / 2, BOX], [0, BOX / 2], [BOX, BOX / 2]]) {
        const out = at({ x: x + dx + Math.sign(dx - BOX / 2) * 1.1, y: y + dy + Math.sign(dy - BOX / 2) * 1.1 });
        const paper = sample(image, out.x, out.y);
        const line = Math.min(...[-0.5, -0.25, 0, 0.25, 0.5].map((e) => {
          const p = at({ x: x + dx + (dx === BOX / 2 ? 0 : e), y: y + dy + (dy === BOX / 2 ? 0 : e) });
          return sample(image, p.x, p.y);
        }));
        tried++;
        if (line < paper * 0.8) seen++;
      }
    }
  }
  return seen >= tried * 0.7;
}

/** Lit une feuille de réponses dans une image en niveaux de gris ; null s'il n'y en a pas. */
export function readSheet(gray: Uint8Array, W: number, H: number): SheetReading | null {
  const image = { gray, W, H };
  const marks = squares(image);
  const n = marks.length;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      for (let c = b + 1; c < n; c++) {
        for (let d = c + 1; d < n; d++) {
          const four = [marks[a], marks[b], marks[c], marks[d]];
          const sizes = four.map((m) => m.size);
          if (Math.max(...sizes) > 1.7 * Math.min(...sizes)) continue;
          const corners = clockwise(four);
          if (!corners) continue;
          // Les repères sont espacés de trente fois leur taille : des cases noircies, non.
          const side = Math.hypot(corners[0].x - corners[1].x, corners[0].y - corners[1].y);
          if (side < 18 * (sizes.reduce((s, x) => s + x, 0) / 4) || side > 80 * Math.min(...sizes)) continue;
          for (const turn of [0, 1, 2, 3] as const) {
            const toImage = mapping([0, 1, 2, 3].map((i) => corners[(i + turn) % 4]));
            const spec = readCode(image, toImage);
            if (!spec || !outlined(image, toImage, spec)) continue;
            const ink = Array.from({ length: spec.questions }, (_, q) => Array.from({ length: spec.choices }, (_, k) => {
              const { x, y } = boxAt(spec, q, k);
              return inkOf(image, toImage, x, y);
            }));
            return { spec, turn, toImage, ink };
          }
        }
      }
    }
  }
  return null;
}

/** Au-dessus : case cochée. Entre les deux : trace de gomme, coche très légère… à vérifier. */
const MARKED = 0.075;
const FAINT = 0.028;

export interface Answer {
  marks: number[];
  /** À vérifier par l'enseignant. */
  doubt: boolean;
}

/** Cases cochées à chaque question. `several` : questions qui attendent plusieurs réponses. */
export function answersOf(ink: number[][], several: (q: number) => boolean): Answer[] {
  return ink.map((shares, q) => {
    const marks = shares.flatMap((s, c) => (s >= MARKED ? [c] : []));
    const faint = shares.some((s) => s >= FAINT && s < MARKED);
    // Case noircie puis une autre cochée : l'élève s'est peut-être corrigé.
    return { marks, doubt: faint || (marks.length > 1 && !several(q)) };
  });
}

