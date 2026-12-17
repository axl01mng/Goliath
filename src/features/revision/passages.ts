/**
 * Passages surlignés d'une page : les mots couverts par le surligneur, et la phrase qui les
 * entoure. Les mots couverts sont repérés dans les morceaux de texte du PDF, puis le texte est
 * remis en paragraphes par la lecture facile : un mot coupé en fin de ligne est donc recollé.
 */
import type { Rect } from "../../state/types";
import { textBlocks, type PageView, type TextPiece } from "../easyread/blocks";
import { applyMatrix, type Matrix } from "../export/coords";

/** Caractère à usage privé glissé dans un mot couvert, retiré une fois les paragraphes faits. */
const MARK = "";
/** Au-delà, un passage se comprend seul : la phrase autour n'apporte rien. */
const SHORT_WORDS = 3;
const SENTENCE_MAX = 260;

export type Span = [start: number, end: number];

export interface Sentence {
  text: string;
  /** Mots surlignés dans la phrase. */
  marks: Span[];
}

export interface PassageText {
  /** Texte surligné ; un retour à la ligne sépare deux paragraphes. */
  text: string;
  sentence: Sentence | null;
  /** Rang dans l'ordre de lecture de la page. */
  order: number;
}

/** Largeur d'un caractère, dans la police (PDF.js) du morceau de texte. Seuls les rapports comptent. */
export type CharWidth = (ch: string, font: string | undefined) => number;

export type FontPiece = TextPiece & { fontName?: string };

interface Word {
  start: number;
  end: number;
  /** Part de la largeur du mot couverte par le surligneur. */
  share: number;
}

function coveredWords(piece: FontPiece, rects: Rect[], toBase: Matrix, charWidth: CharWidth): Word[] {
  const { str = "", transform: m, width = 0 } = piece;
  if (!m || !str.trim() || !(width > 0)) return [];
  const size = Math.hypot(m[2], m[3]);
  const along = Math.hypot(m[0], m[1]);
  if (!size || !along) return [];
  const [dx, dy] = [m[0] / along, m[1] / along];
  // Milieu des minuscules : un surlignage de la ligne voisine ne l'atteint pas.
  const [ox, oy] = [m[4] + m[2] * 0.3, m[5] + m[3] * 0.3];
  const advances = Array.from(str, (ch) => ({ ch, w: charWidth(ch, piece.fontName) }));
  const total = advances.reduce((sum, a) => sum + a.w, 0);
  if (!total) return [];
  const scale = width / total;

  const words: Word[] = [];
  let word: (Word & { w: number; hit: number }) | null = null;
  const close = () => {
    if (word) words.push({ start: word.start, end: word.end, share: word.w ? word.hit / word.w : 0 });
    word = null;
  };
  let at = 0;
  let index = 0;
  for (const { ch, w } of advances) {
    if (/\s/.test(ch)) close();
    else {
      const mid = (at + w / 2) * scale;
      const p = applyMatrix(toBase, { x: ox + dx * mid, y: oy + dy * mid });
      const hit = rects.some((r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h);
      word ??= { start: index, end: index, share: 0, w: 0, hit: 0 };
      word.end = index + ch.length;
      word.w += w;
      if (hit) word.hit += w;
    }
    at += w;
    index += ch.length;
  }
  close();
  return words;
}

/** Puce ou numéro en tête de liste : ils ne font pas partie du passage. */
const LIST_MARK = /^([•●○▪■□◦‣⁃►➢❖✓✔–—*·-]|\d{1,3}[.)°])$/;

/**
 * Glisse la marque dans un mot sans gêner le recollage des lignes, qui regarde le début du mot et
 * ses deux derniers caractères (« photo- », « être »).
 */
function markWord(word: string): string {
  const at = word.length <= 4 && !/[-‐]$/.test(word) ? word.length : Math.max(1, word.length - 2);
  return word.slice(0, at) + MARK + word.slice(at);
}

/**
 * Le texte retenu au moment du surlignage départage les mots voisins : la largeur des lettres n'est
 * qu'estimée, et quelques pixels d'écart suffisent à prendre le mot d'à côté.
 */
function trustText(pieces: FontPiece[], found: Word[][], said: string): Word[][] {
  const target = said.replace(/\s+/g, "");
  const words = found.flatMap((list, i) => list.map((w) => ({ ...w, i, str: pieces[i].str!.slice(w.start, w.end) })));
  const all = words.map((w) => w.str).join("");
  if (!target) return found;
  let best = target.length * 0.3;
  let result = found;
  for (let at = all.indexOf(target); at >= 0; at = all.indexOf(target, at + 1)) {
    let from = 0;
    let score = 0;
    const exact: Word[][] = found.map(() => []);
    for (const { i, str, start, end, share } of words) {
      const common = Math.min(at + target.length, from + str.length) - Math.max(at, from);
      if (common > 0) {
        score += common * share;
        exact[i].push({ start, end, share: common / str.length });
      }
      from += str.length;
    }
    // Le même texte peut figurer ailleurs sur la page : c'est la zone couverte qui tranche.
    if (score > best) [best, result] = [score, exact];
  }
  return result;
}

/** Morceaux de texte de la page où les mots couverts portent la marque (null : aucun mot couvert). */
function markPieces(pieces: FontPiece[], rects: Rect[], toBase: Matrix, charWidth: CharWidth, said = ""): { pieces: TextPiece[]; order: number } | null {
  const found = pieces.map((piece) => coveredWords(piece, rects, toBase, charWidth));
  const covered = trustText(pieces, found, said).map((words) => words.filter((w) => w.share > 0));
  // Un mot à peine touché est laissé, sauf si le surligneur ne couvre que des bouts de mots.
  const whole = covered.some((words) => words.some((w) => w.share >= 0.5));
  let order = -1;
  const out = pieces.map((piece, i): TextPiece => {
    let str = (piece.str ?? "").replaceAll(MARK, "");
    const words = covered[i].filter((w) => !whole || w.share >= 0.5);
    for (const { start, end } of words.reverse()) {
      const word = str.slice(start, end);
      if (start === 0 && LIST_MARK.test(word)) continue;
      str = str.slice(0, start) + markWord(word) + str.slice(end);
      if (order < 0) order = i;
    }
    return { ...piece, str };
  });
  return order < 0 ? null : { pieces: out, order };
}

/** Longueur du mot sans la ponctuation qui le suit (« Bastille, ») ; celle d'une abréviation reste. */
function bareLength(word: string): number {
  const found = /^(.*[\p{L}\p{N}]{3}[»”")\]]*)[,;:.…]+$/u.exec(word) ?? /^(.*[\p{L}\p{N}])[,;:]+$/u.exec(word);
  return found ? found[1].length : word.length;
}

/** Retire les marques : texte lisible et position des mots marqués, les voisins réunis. */
function readMarks(marked: string): Sentence {
  let text = "";
  const marks: Span[] = [];
  for (const token of marked.split(/(\s+)/)) {
    const clean = token.replaceAll(MARK, "");
    if (token !== clean) {
      const last = marks[marks.length - 1];
      if (last && !text.slice(last[1]).trim()) last[1] = text.length + clean.length;
      else marks.push([text.length, text.length + clean.length]);
    }
    text += clean;
  }
  for (const mark of marks) mark[1] = mark[0] + bareLength(text.slice(mark[0], mark[1]));
  return { text, marks };
}

/** Fin de phrase : au moins trois lettres avant le point écarte « M. », « av. J.-C. », « p. ». */
const SENTENCE_END = /(?<=(?:\p{L}{3}|[\p{N})\]»%”"])[.!?…]+[»”")]?)\s+(?=["«“(—–-]?\s?[\p{Lu}\p{N}])/gu;

/** Phrase (ou phrases) qui contient les mots marqués, raccourcie si elle est très longue. */
export function sentenceAround({ text, marks }: Sentence): Sentence {
  const first = marks[0][0];
  const last = marks[marks.length - 1][1];
  let start = 0;
  let end = text.length;
  for (const m of text.matchAll(SENTENCE_END)) {
    if (m.index + m[0].length <= first) start = m.index + m[0].length;
    else if (m.index >= last) {
      end = m.index;
      break;
    }
  }
  let before = "";
  let after = "";
  if (end - start > SENTENCE_MAX) {
    const room = Math.max(40, (SENTENCE_MAX - (last - first)) / 2);
    if (first - start > room) {
      start = text.indexOf(" ", first - room) + 1 || start;
      if (start > first) start = first;
      before = "… ";
    }
    if (end - last > room) {
      const cut = text.lastIndexOf(" ", last + room);
      end = cut > last ? cut : last;
      after = " …";
    }
  }
  const shift = before.length - start;
  return { text: before + text.slice(start, end) + after, marks: marks.map(([a, b]) => [a + shift, b + shift]) };
}

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;
/** Cellules d'un tableau, séparées par un cadratin dans la lecture facile. */
const tidy = (text: string) => text.replaceAll(" ", " — ").trim();

/**
 * Texte couvert par `rects` (espace de base de la page), ou null s'il n'y en a pas. `said` est le
 * texte retenu au moment du surlignage, s'il est connu.
 */
export function passageText(pieces: FontPiece[], rects: Rect[], toBase: Matrix, charWidth: CharWidth, view?: PageView, said?: string): PassageText | null {
  const marked = markPieces(pieces, rects, toBase, charWidth, said);
  if (!marked) return null;
  const blocks = textBlocks(marked.pieces, view).filter((b) => b.text.includes(MARK));
  const read = blocks.map((b) => readMarks(b.text));
  const text = read
    .map((b) => {
      const said = tidy(b.marks.map(([a, z]) => b.text.slice(a, z)).join(" … "));
      // Une phrase entière garde son point.
      const end = b.text.slice(b.marks[b.marks.length - 1][1]);
      return countWords(said) > SHORT_WORDS && /^[.…]/.test(end) ? `${said}.` : said;
    })
    .join("\n");
  if (!text) return null;
  let sentence: Sentence | null = null;
  if (blocks.length === 1 && blocks[0].kind !== "title" && countWords(text) <= SHORT_WORDS) {
    const around = sentenceAround(read[0]);
    if (countWords(around.text) > countWords(text)) sentence = around;
  }
  return { text, sentence, order: marked.order };
}

/** Rang de lecture d'une zone sans texte : celui du texte le plus proche au-dessus d'elle. */
export function zoneOrder(pieces: FontPiece[], zone: Rect, toBase: Matrix): number {
  let order = -0.5;
  let nearest = Infinity;
  pieces.forEach((piece, i) => {
    if (!piece.transform || !piece.str?.trim()) return;
    const p = applyMatrix(toBase, { x: piece.transform[4], y: piece.transform[5] });
    const gap = zone.y - p.y;
    if (gap >= 0 && gap <= nearest) {
      nearest = gap;
      order = i + 0.5;
    }
  });
  return order;
}
