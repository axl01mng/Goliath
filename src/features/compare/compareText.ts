/** Comparaison du texte de deux PDF, mot à mot, avec la position de chaque modification. */
import { PDFDocument } from "pdf-lib";
import type { Point, Rect, Rotation, ViewBox } from "../../state/types";
import { applyMatrix, baseToPdfMatrix, invert } from "../export/coords";
import { glyphRect, isSideways, mergeRects, runText } from "../export/glyphText";
import { listGlyphs, type PageGlyph } from "../export/textEdit";
import { diffWords, matchWords } from "./wordDiff";

export interface ComparePageInfo {
  view: ViewBox;
  baseRotation: Rotation;
}

export interface CompareSide {
  bytes: Uint8Array;
  pages: ComparePageInfo[];
}

/** Endroit d'un document : zones sur une page, dans son espace de base. */
export interface Place {
  page: number;
  rects: Rect[];
}

export interface Change {
  kind: "added" | "removed" | "replaced" | "moved" | "visual";
  /** Texte avant et après (vides pour une différence visuelle). */
  before: string;
  after: string;
  a: Place[];
  b: Place[];
  /** Où se placer dans chaque document, même du côté où il n'y a rien à surligner. */
  at: { a: { page: number; y: number }; b: { page: number; y: number } };
}

export interface PagePair {
  a: number;
  b: number;
  /** Le texte commun est au même endroit des deux côtés : les images peuvent être comparées. */
  aligned: boolean;
  /** Zones de texte, à ignorer dans la comparaison des images. */
  textA: Rect[];
  textB: Rect[];
}

export interface CompareResult {
  changes: Change[];
  pairs: PagePair[];
  /** Nombre de mots de chaque document. */
  words: { a: number; b: number };
  /** Au moins une page sans texte (numérisation) d'un côté ou de l'autre. */
  scanned: boolean;
}

interface Word {
  text: string;
  page: number;
  rects: Rect[];
}

const LETTER = /[\p{L}\p{N}]/u;
/** Mot (avec ses apostrophes, points et virgules intérieurs), ou suite de ponctuation. */
const TOKEN = /[\p{L}\p{N}\p{M}-]+(?:['.,][\p{L}\p{N}\p{M}-]+)*|[^\s\p{L}\p{N}\p{M}-]+/gu;

/** Mots d'une page ; un mot coupé en fin de ligne par un trait d'union est recollé. */
export function pageWords(glyphs: PageGlyph[], page: number, info: ComparePageInfo): Word[] {
  const inverse = invert(baseToPdfMatrix(info.view, info.baseRotation));
  const toBase = (p: Point) => applyMatrix(inverse, p);
  // Caractère inconnu (police sans correspondance Unicode) : son code le distingue des autres.
  const known = glyphs.map((g) => (g.text === "�" ? { ...g, text: String.fromCharCode(0xe000 + (g.code % 0x1900)) } : g));
  const run = runText(known);
  let text = "";
  const source: number[] = [];
  for (let i = 0; i < run.text.length; i++) {
    const ch = run.text[i];
    if (ch === "­") continue;
    if ((ch === "-" || ch === "‐") && run.text[i + 1] === "\n" && LETTER.test(run.text[i - 1] ?? "") && /\p{Ll}/u.test(run.text[i + 2] ?? "")) {
      i++;
      continue;
    }
    text += ch === "’" || ch === "ʼ" ? "'" : ch;
    source.push(run.source[i]);
  }
  const out: Word[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const used = [...new Set(source.slice(m.index, m.index + m[0].length))].filter((i) => i >= 0);
    if (!used.length) continue;
    out.push({ text: m[0], page, rects: mergeRects(used.map((i) => glyphRect(glyphs[i], toBase)), isSideways(glyphs[used[0]], toBase)) });
  }
  return out;
}

function places(words: Word[]): Place[] {
  const byPage = new Map<number, Rect[]>();
  for (const w of words) byPage.set(w.page, [...(byPage.get(w.page) ?? []), ...w.rects]);
  // Les mots d'une même ligne sont réunis malgré l'espace qui les sépare.
  return [...byPage].map(([page, rects]) => {
    const tall = rects.filter((r) => r.h > r.w * 1.5).length > rects.length / 2 && rects.length > 1;
    const gap = Math.max(...rects.map((r) => (tall ? r.w : r.h))) * 0.6;
    return { page, rects: mergeRects(rects, tall, gap) };
  });
}

/** Texte lisible d'une suite de mots : pas d'espace avant une virgule, par exemple. */
function join(words: Word[]): string {
  let out = "";
  let previous: Word | undefined;
  for (const w of words) {
    const glued = /^[.,)\]}%'’/-]/.test(w.text) || (previous && /[([{/'’-]$/.test(previous.text));
    out += (out && !glued ? " " : "") + w.text.replace(/[-]/g, "�");
    previous = w;
    if (out.length > 600) return `${out.slice(0, 600)}…`;
  }
  return out;
}

const anchor = (words: Word[], index: number) => {
  const w = words[Math.min(index, words.length - 1)];
  return w ? { page: w.page, y: w.rects[0]?.y ?? 0 } : { page: 0, y: 0 };
};

const kindOf = (c: Change): Change["kind"] | null => (c.before ? (c.after ? "replaced" : "removed") : c.after ? "added" : null);

/** Textes supprimés d'un côté et retrouvés à l'identique de l'autre : ils ont été déplacés. */
function pairMoves(changes: Change[]): Change[] {
  const long = (text: string) => text.split(" ").length >= 4;
  const arrivals = new Map<string, Change>();
  for (const c of changes) if (long(c.after) && !arrivals.has(c.after)) arrivals.set(c.after, c);
  const out: Change[] = [];
  for (const c of changes) {
    const twin = long(c.before) ? arrivals.get(c.before) : undefined;
    if (twin && twin !== c && twin.after === c.before) {
      out.push({ ...c, kind: "moved", after: twin.after, b: twin.b, at: { a: c.at.a, b: twin.at.b } });
      // Chaque côté garde ce qui n'a pas été déplacé.
      Object.assign(twin, { after: "", b: [] });
      Object.assign(c, { before: "", a: [] });
    }
    out.push(c);
  }
  return out.flatMap((c) => {
    const kind = c.kind === "moved" ? c.kind : kindOf(c);
    return kind ? [{ ...c, kind }] : [];
  });
}

async function wordsOf(side: CompareSide): Promise<{ words: Word[]; empty: Set<number> }> {
  const doc = await PDFDocument.load(side.bytes, { updateMetadata: false });
  const words: Word[] = [];
  const empty = new Set<number>();
  doc.getPages().forEach((page, i) => {
    const info = side.pages[i];
    if (!info) return;
    let list: Word[] = [];
    try {
      list = pageWords(listGlyphs(page), i, info);
    } catch (err) {
      console.warn("Texte de la page illisible", i + 1, err);
    }
    if (!list.length) empty.add(i);
    for (const w of list) words.push(w);
  });
  return { words, empty };
}

/** Associe les pages des deux documents : le plus de mots communs, sinon le même rang. */
function pairPages(a: Word[], b: Word[], matches: [number, number][], countA: number, countB: number): PagePair[] {
  const votes = new Map<number, Map<number, { n: number; same: number }>>();
  for (const [i, j] of matches) {
    const pages = votes.get(a[i].page) ?? new Map<number, { n: number; same: number }>();
    votes.set(a[i].page, pages);
    const v = pages.get(b[j].page) ?? { n: 0, same: 0 };
    pages.set(b[j].page, v);
    v.n++;
    const [p, q] = [a[i].rects[0], b[j].rects[0]];
    if (p && q && Math.abs(p.x - q.x) < 1.5 && Math.abs(p.y - q.y) < 1.5) v.same++;
  }
  const textOf = (words: Word[], page: number) => words.filter((w) => w.page === page).flatMap((w) => w.rects);
  const count = (words: Word[]) => words.reduce((m, w) => m.set(w.page, (m.get(w.page) ?? 0) + 1), new Map<number, number>());
  const [ca, cb] = [count(a), count(b)];
  const pairs: PagePair[] = [];
  let previous = -1;
  for (let page = 0; page < countA; page++) {
    const best = [...(votes.get(page) ?? [])]
      .filter(([q, v]) => q > previous && v.n >= 0.2 * Math.min(ca.get(page) ?? 0, cb.get(q) ?? 0))
      .sort((x, y) => y[1].n - x[1].n)[0];
    // Sans texte commun, la page suivante du second document est la meilleure hypothèse.
    const q = best ? best[0] : previous + 1;
    if (q >= countB) break;
    previous = q;
    const aligned = best ? best[1].same >= best[1].n * 0.9 : !ca.get(page) || !cb.get(q);
    pairs.push({ a: page, b: q, aligned, textA: aligned ? textOf(a, page) : [], textB: aligned ? textOf(b, q) : [] });
  }
  return pairs;
}

export async function compareTexts(a: CompareSide, b: CompareSide): Promise<CompareResult> {
  const [left, right] = [await wordsOf(a), await wordsOf(b)];
  const [wa, wb] = [left.words, right.words];
  const [ta, tb] = [wa.map((w) => w.text), wb.map((w) => w.text)];
  const changes = pairMoves(
    diffWords(ta, tb).map((d): Change => {
      const before = wa.slice(d.a0, d.a1);
      const after = wb.slice(d.b0, d.b1);
      return {
        kind: "replaced", // précisé ensuite selon les côtés présents
        before: join(before),
        after: join(after),
        a: places(before),
        b: places(after),
        at: { a: anchor(wa, d.a0), b: anchor(wb, d.b0) },
      };
    }),
  );
  return {
    changes,
    pairs: pairPages(wa, wb, matchWords(ta, tb), a.pages.length, b.pages.length),
    words: { a: wa.length, b: wb.length },
    scanned: left.empty.size + right.empty.size > 0,
  };
}
