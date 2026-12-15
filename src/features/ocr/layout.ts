/**
 * Texte reconnu : du résultat du moteur (pixels de l'image) aux lignes du modèle (points de la
 * page), puis aux éléments de la couche texte de PDF.js. Fonctions pures, sans DOM.
 */
import type { OcrLine, OcrText, PageModel, Point } from "../../state/types";
import { multiply, pageMatrix, type Matrix } from "../export/coords";

interface RawBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface RawWord {
  text: string;
  confidence: number;
  bbox: RawBox;
}

export interface RawLine {
  words: RawWord[];
  bbox: RawBox;
  baseline?: RawBox;
  /** Hauteur du haut des majuscules au bas des jambages, en pixels. */
  rowAttributes?: { rowHeight: number };
}

/** Sortie JSON du moteur (partie utilisée). */
export interface RawBlock {
  paragraphs?: { lines: RawLine[] }[] | null;
}

/** En dessous, un « mot » est presque toujours du bruit (photo, tache, trait). */
const MIN_CONFIDENCE = 30;
/** Hauteur d'une ligne (majuscules et jambages) par rapport à la taille de la police. */
const ROW_TO_SIZE = 0.925;
/** Inclinaison maximale crédible d'une ligne de base par rapport à l'axe de la page. */
const MAX_SLOPE = 0.35;

const round = (v: number, digits = 2) => {
  const k = 10 ** digits;
  return Math.round(v * k) / k || 0;
};

const rawLines = (blocks: RawBlock[] | null): RawLine[] => (blocks ?? []).flatMap((b) => b.paragraphs ?? []).flatMap((p) => p.lines ?? []);

/** Qualité d'un résultat : nombre de caractères reconnus avec assurance (choix entre deux sens). */
export function rawScore(blocks: RawBlock[] | null): number {
  let score = 0;
  for (const line of rawLines(blocks)) {
    for (const w of line.words) if (w.confidence >= 60) score += (w.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) * (w.confidence / 100);
  }
  return score;
}

/**
 * Lignes de texte placées dans l'espace de base de la page. `place` convertit un point de l'image
 * (similitude : rotation et échelle). Les lignes peuvent être penchées, ou verticales quand la
 * page a été numérisée couchée.
 */
export function recognizedLines(blocks: RawBlock[] | null, place: (p: Point) => Point): OcrLine[] {
  const out: OcrLine[] = [];
  for (const line of rawLines(blocks)) {
    const words = line.words.filter((w) => w.text.trim() && w.confidence >= MIN_CONFIDENCE);
    if (!words.length) continue;
    const { bbox } = line;
    const base = line.baseline ?? { x0: bbox.x0, y0: bbox.y1, x1: bbox.x1, y1: bbox.y1 };
    const [bw, bh] = [base.x1 - base.x0, base.y1 - base.y0];
    const vertical = Math.abs(bh) > Math.abs(bw);
    // Une ligne de base très penchée vient d'une ligne trop courte : on reprend l'axe de la page.
    const slope = vertical ? bw / bh : bh / (bw || 1);
    const k = Number.isFinite(slope) && Math.abs(slope) <= MAX_SLOPE ? slope : 0;
    const len = Math.hypot(1, k);
    const dir = vertical ? { x: k / len, y: 1 / len } : { x: 1 / len, y: k / len };
    const origin = { x: base.x0, y: base.y0 };
    const along = (b: RawBox): [number, number] => (vertical ? [(b.y0 - origin.y) / dir.y, (b.y1 - origin.y) / dir.y] : [(b.x0 - origin.x) / dir.x, (b.x1 - origin.x) / dir.x]);

    const spans = words.map((w) => ({ text: w.text.trim(), span: along(w.bbox) })).sort((a, b) => a.span[0] - b.span[0]);
    const start = spans[0].span[0];
    const at = (d: number) => place({ x: origin.x + dir.x * d, y: origin.y + dir.y * d });
    const p0 = at(start);
    const p1 = at(start + 1);
    const scale = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const height = line.rowAttributes?.rowHeight || (vertical ? bbox.x1 - bbox.x0 : bbox.y1 - bbox.y0);
    out.push({
      x: round(p0.x),
      y: round(p0.y),
      a: round(Math.atan2(p1.y - p0.y, p1.x - p0.x), 5),
      s: Math.max(1, round((height * scale) / ROW_TO_SIZE)),
      words: spans.map(({ text, span }) => [text, round((span[0] - start) * scale), Math.max(0.1, round((span[1] - span[0]) * scale))]),
    });
  }
  return out;
}

/** Centre d'un mot, dans l'espace de base. */
export function wordCenter(line: OcrLine, index: number): Point {
  const [, at, length] = line.words[index];
  const [c, s] = [Math.cos(line.a), Math.sin(line.a)];
  const [u, v] = [at + length / 2, line.s * 0.3];
  return { x: line.x + c * u + s * v, y: line.y + s * u - c * v };
}

/** Retire les mots dont le centre vérifie `covered` (texte déjà présent, zone modifiée). */
export function withoutWords(lines: OcrLine[], covered: (center: Point) => boolean): OcrLine[] {
  return lines.flatMap((line) => {
    const words = line.words.filter((_, i) => !covered(wordCenter(line, i)));
    return words.length === line.words.length ? [line] : words.length ? [{ ...line, words }] : [];
  });
}

/** Inclinaison (3°) sous laquelle les lettres restent parallèles au bord de la page. */
const SNAP = (3 * Math.PI) / 180;

/**
 * Repère des lettres d'un mot (X le long du texte, Y vers le haut) dans l'espace PDF. Une page
 * numérisée légèrement de travers donne des lignes penchées, que beaucoup de lecteurs découpent
 * en un mot par ligne à la copie : les lettres sont redressées, et chaque mot garde sa place.
 */
export function wordMatrix(line: OcrLine, index: number, m: Matrix): Matrix {
  const [, at, length] = line.words[index];
  const quarter = Math.round(line.a / (Math.PI / 2));
  const straight = Math.abs(line.a - (quarter * Math.PI) / 2) <= SNAP;
  const [c, s] = [Math.cos(line.a), Math.sin(line.a)];
  // Cosinus et sinus exacts des quarts de tour : un reste infime suffirait à pencher le texte.
  const turn = ((quarter % 4) + 4) % 4;
  const [lc, ls] = straight ? [[1, 0, -1, 0][turn], [0, 1, 0, -1][turn]] : [c, s];
  // Le milieu du mot reste sur la ligne de base d'origine.
  const middle = at + length / 2;
  return multiply(m, [lc, ls, ls, -lc, line.x + c * middle - (lc * length) / 2, line.y + s * middle - (ls * length) / 2]);
}

/** Vrai si les mots redressés d'une ligne penchée forment un escalier visible. */
export function leans(line: OcrLine): boolean {
  const [, at, length] = line.words[line.words.length - 1];
  const slope = line.a - Math.round(line.a / (Math.PI / 2)) * (Math.PI / 2);
  return Math.abs(Math.sin(slope) * (at + length)) > line.s * 0.1;
}

/** Élément de texte au format de PDF.js (`TextItem`). */
export interface TextItemData {
  str: string;
  dir: string;
  transform: number[];
  width: number;
  height: number;
  fontName: string;
  hasEOL: boolean;
}

/** Le texte existant contient-il ce point (espace PDF) ? */
export function insideTextItem(item: Pick<TextItemData, "transform" | "width" | "height">, p: Point): boolean {
  const [a, b, c, d, e, f] = item.transform;
  const along = Math.hypot(a, b) || 1;
  const up = Math.hypot(c, d) || 1;
  const [dx, dy] = [p.x - e, p.y - f];
  const u = (dx * a + dy * b) / along;
  const v = (dx * c + dy * d) / up;
  const h = item.height || up;
  return u >= 0 && u <= item.width && v >= -0.3 * h && v <= h;
}

/** Police fictive des éléments reconnus (aucune police du fichier ne porte ce nom). */
export const OCR_FONT = "goliath-ocr";
export const OCR_STYLE = { ascent: 0.86, descent: -0.22, vertical: false, fontFamily: "sans-serif" };

/** Éléments de la couche texte : un par mot et un par espace, chacun à sa place exacte. */
export function ocrTextItems(ocr: OcrText, page: Pick<PageModel, "view" | "baseRotation">): TextItemData[] {
  const m = pageMatrix(page);
  const items: TextItemData[] = [];
  for (const line of ocr.lines) {
    line.words.forEach(([text, at, length], i) => {
      const next = line.words[i + 1];
      const [a, b, c, d, e, f] = wordMatrix(line, i, m);
      const common = { dir: "ltr", height: line.s, fontName: OCR_FONT };
      const letters = [a * line.s, b * line.s, c * line.s, d * line.s];
      items.push({ ...common, str: text, transform: [...letters, e, f], width: length, hasEOL: !next });
      if (next) {
        items.push({ ...common, str: " ", transform: [...letters, e + a * length, f + b * length], width: Math.max(0, next[1] - at - length), hasEOL: false });
      }
    });
  }
  return items;
}

/**
 * Image en niveaux de gris au format PGM : en-tête de texte puis un octet par pixel. Le moteur
 * la lit directement, sans le coût d'une compression PNG.
 */
export function grayImage(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const header = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`);
  const out = new Uint8Array(header.length + width * height);
  out.set(header);
  for (let i = 0, o = header.length; o < out.length; i += 4, o++) {
    out[o] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  }
  return out;
}

/** Même image après un demi-tour. */
export function turnedImage(image: Uint8Array, width: number, height: number): Uint8Array {
  const out = image.slice();
  out.subarray(out.length - width * height).reverse();
  return out;
}
