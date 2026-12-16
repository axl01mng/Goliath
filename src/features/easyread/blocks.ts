/**
 * Texte d'une page remis en paragraphes. Un PDF ne contient que des morceaux de texte placés sur
 * la page : les lignes, les titres, les listes et les paragraphes sont retrouvés d'après leur
 * position et leur taille. Sert à la lecture facile et à la lecture à voix haute.
 */

export interface TextPiece {
  str?: string;
  /** Matrice du texte dans l'espace du PDF (PDF.js). */
  transform?: number[];
  width?: number;
}

export type BlockKind = "title" | "subtitle" | "item" | "row" | "text";

export interface Block {
  kind: BlockKind;
  text: string;
  /** Ligne isolée volontairement (vers, adresse, tableau) : affichée sans espace avant elle. */
  tight: boolean;
}

export interface TextLine {
  text: string;
  /** Début et fin le long de la ligne, et hauteur de la ligne de base (vers le haut). */
  u0: number;
  u1: number;
  v: number;
  size: number;
  angle: number;
  /** Cellules séparées par de grands blancs (tableau). */
  row: boolean;
}

/** Espace large entre deux cellules d'une même ligne. */
const CELL = "\u2003";
const LIGATURES: Record<string, string> = { ﬀ: "ff", ﬁ: "fi", ﬂ: "fl", ﬃ: "ffi", ﬄ: "ffl", ﬅ: "st", ﬆ: "st" };

function cleanPiece(str: string): string {
  return str
    .replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c])
    // Caractères de contrôle et espaces exotiques ; l'espace insécable du français est gardée.
    .replace(/[\u0000-\u001f\u007f\u2000-\u200b\ufeff]/g, " ");
}

/** Rassemble les morceaux de texte en lignes, dans l'ordre du document. */
export function textLines(pieces: TextPiece[]): TextLine[] {
  const lines: TextLine[] = [];
  let current: (TextLine & { weights: Map<number, number> }) | null = null;
  const close = () => {
    if (!current) return;
    const text = current.text.replace(/ {2,}/g, " ").replace(new RegExp(` ?${CELL} ?`, "g"), CELL).trim();
    if (text) {
      const { weights, u0, u1, v, angle, row } = current;
      const size = [...weights].sort((a, b) => b[1] - a[1])[0]?.[0] ?? current.size;
      lines.push({ text, u0, u1, v, size, angle, row });
    }
    current = null;
  };
  for (const piece of pieces) {
    const m = piece.transform;
    const str = cleanPiece(piece.str ?? "");
    if (!m || !str) continue;
    const blank = !str.trim();
    const size = Math.hypot(m[2], m[3]) || Math.hypot(m[0], m[1]);
    if (!(size > 0)) continue;
    // Sens d'écriture arrondi au degré : le texte penché d'un document numérisé reste groupé.
    const angle = Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI);
    const rad = (angle * Math.PI) / 180;
    const u = m[4] * Math.cos(rad) + m[5] * Math.sin(rad);
    const v = -m[4] * Math.sin(rad) + m[5] * Math.cos(rad);
    const width = piece.width ?? 0;
    if (current) {
      const scale = Math.max(current.size, size);
      const gap: number = u - current.u1;
      const same = Math.abs(angle - current.angle) <= 1 && Math.abs(v - current.v) < scale * 0.6 && gap > -scale * 0.8;
      if (!same) close();
      else if (blank) {
        current.text += " ";
        continue;
      } else if (gap > scale * 2.5) {
        // Un numéro ou une puce suivis d'une tabulation ne font pas un tableau.
        const marker = isMarker(current.text.trim());
        current.text += marker ? " " : CELL;
        if (!marker) current.row = true;
      } else if (gap > scale * 0.18) current.text += " ";
    }
    if (blank) continue;
    if (!current) current = { text: "", u0: u, u1: u, v, size, angle, row: false, weights: new Map() };
    // La ligne de base est celle des plus grands caractères (exposants, indices).
    if (size > current.size * 1.05) {
      current.v = v;
      current.size = size;
    }
    current.text += str;
    current.u0 = Math.min(current.u0, u);
    current.u1 = Math.max(current.u1, u + width);
    const rounded = Math.round(size * 10) / 10;
    current.weights.set(rounded, (current.weights.get(rounded) ?? 0) + str.trim().length);
  }
  close();
  return lines;
}

const BULLET = /^[•●○▪■□◦‣⁃►➢❖✓✔–—*·o-]$/;
const NUMBER = /^(\d{1,3}|[a-zA-Z]|[ivxIVX]{1,4})\s?[.)°]$/;
const isMarker = (text: string) => BULLET.test(text) || NUMBER.test(text);

/** Une ligne qui commence par une puce ou un numéro ouvre un élément de liste. */
function startsItem(text: string): boolean {
  const [first, second] = text.split(/\s+/, 2);
  if (!second) return false;
  // « o » et « - » ne sont des puces que suivis d'un mot ; « A. Dupont » n'est pas une liste.
  return BULLET.test(first) || /^(\d{1,3}[.)°]|[a-z][.)]|[ivx]{1,4}[.)]|[A-Z]\))$/.test(first);
}

/** Mots qui suivent un trait d'union véritable (« peut-être », « celui-ci », « dit-il »). */
const AFTER_HYPHEN = /^(ce|ci|là|je|tu|il|elle|on|nous|vous|ils|elles|le|la|les|lui|leur|moi|toi|y|en|t|être|même|mêmes|dire|vis)(?![\p{L}])/u;

/** Réunit la fin d'une ligne et le début de la suivante ; un mot coupé est recollé. */
export function joinLines(before: string, after: string): string {
  if (/\u00ad$/.test(before)) return before.slice(0, -1) + after;
  if (/\p{L}[-\u2010]$/u.test(before) && /^\p{Ll}/u.test(after)) {
    return AFTER_HYPHEN.test(after) ? before + after : before.slice(0, -1) + after;
  }
  if (/[-\u2010/]$/.test(before) && /\S[-\u2010/]$/.test(before)) return before + after;
  return `${before} ${after}`;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};

/** Taille du texte courant de la page : celle du plus grand nombre de caractères. */
export function bodySize(lines: TextLine[]): number {
  const weights = new Map<number, number>();
  let total = 0;
  for (const line of lines) {
    const key = Math.round(line.size * 2) / 2;
    weights.set(key, (weights.get(key) ?? 0) + line.text.length);
    total += line.text.length;
  }
  const main = [...weights].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11;
  // Page de garde : peu de texte, tout en grand. La taille courante habituelle sert de repère.
  return total < 200 ? Math.min(main, 13) : main;
}

/** Largeur approximative du premier mot d'une ligne. */
function firstWord(line: TextLine): number {
  const word = line.text.split(/\s/, 1)[0].length;
  return ((line.u1 - line.u0) * word) / Math.max(1, line.text.length);
}

/** Deux lignes qui se suivent dans un même bloc de texte (colonne, encadré) ? */
function follows(a: TextLine, b: TextLine, pitch: number): boolean {
  if (Math.abs(a.angle - b.angle) > 1 || b.size > a.size * 1.12 || b.size < a.size * 0.89) return false;
  const step = a.v - b.v;
  if (step <= 0) return false;
  const size = Math.max(a.size, b.size);
  return step <= Math.max(pitch * 1.28, pitch + size * 0.25);
}

/** Bords de la page dans le sens du texte, pour reconnaître le numéro de page. */
export type PageView = readonly [number, number, number, number];

function atEdge(line: TextLine, view: PageView): boolean {
  const rad = (line.angle * Math.PI) / 180;
  const vs = [0, 1, 2, 3].map((i) => {
    const x = view[i & 1 ? 2 : 0];
    const y = view[i & 2 ? 3 : 1];
    return -x * Math.sin(rad) + y * Math.cos(rad);
  });
  const low = Math.min(...vs);
  const high = Math.max(...vs);
  const at = (line.v - low) / (high - low || 1);
  return at < 0.09 || at > 0.93;
}

const PAGE_NUMBER = /^[–—-]?\s*(page\s*)?\d{1,4}(\s*(\/|sur|of|de)\s*\d{1,4})?\s*[–—-]?$/i;

/** Titre écrit tout en capitales (« EXERCICE 1 »), reconnu même à la taille du texte. */
const isCapsTitle = (text: string) => text.length <= 70 && (text.match(/\p{Lu}/gu)?.length ?? 0) >= 4 && !/\p{Ll}/u.test(text);

/** Paragraphes, titres et listes d'une page. */
export function textBlocks(pieces: TextPiece[], view?: PageView): Block[] {
  const all = textLines(pieces);
  const lines = view ? all.filter((l) => !(PAGE_NUMBER.test(l.text) && atEdge(l, view))) : all;
  if (!lines.length) return [];
  const body = bodySize(lines);
  // Interligne habituel, rapporté à la taille des caractères.
  const steps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const [a, b] = [lines[i - 1], lines[i]];
    const step = (a.v - b.v) / a.size;
    if (Math.abs(a.angle - b.angle) <= 1 && Math.abs(a.size - b.size) < a.size * 0.1 && step > 0.8 && step < 3) steps.push(step);
  }
  const usual = median(steps) || 1.2;

  const out: Block[] = [];
  let start = 0;
  for (let i = 1; i <= lines.length; i++) {
    if (i < lines.length && follows(lines[i - 1], lines[i], usual * lines[i - 1].size)) continue;
    const run = lines.slice(start, i);
    const [first, ...rest] = runBlocks(run, body, run.length > 2 ? 0 : columnRight(lines, run[0]));
    const last = out[out.length - 1];
    // Paragraphe coupé par un changement de colonne : la phrase continue en minuscule.
    if (last?.kind === "text" && first.kind === "text" && /[\p{L},\u00ad]$|\p{L}[-\u2010]$/u.test(last.text) && /^\p{Ll}/u.test(first.text)) {
      last.text = joinLines(last.text, first.text);
    } else {
      // Les rangées d'un tableau restent groupées, même très espacées.
      out.push(last?.kind === "row" && first.kind === "row" ? { ...first, tight: true } : first);
    }
    out.push(...rest);
    start = i;
  }
  return out;
}

/**
 * Bord droit habituel des lignes qui partent du même côté. Deux ou trois lignes courtes ne
 * suffisent pas à connaître la largeur de leur colonne : le reste de la page renseigne.
 */
function columnRight(lines: TextLine[], from: TextLine): number {
  const ends = lines.filter((l) => Math.abs(l.angle - from.angle) <= 1 && Math.abs(l.u0 - from.u0) < from.size * 3).map((l) => l.u1);
  return ends.length < 4 ? 0 : ends.sort((a, b) => a - b)[Math.floor(ends.length * 0.75)];
}

/** Découpe un bloc de lignes voisines en paragraphes. `column` : bord droit connu par ailleurs. */
function runBlocks(lines: TextLine[], body: number, column: number): Block[] {
  const left = Math.min(...lines.map((l) => l.u0));
  const right = Math.max(column, ...lines.map((l) => l.u1));
  // Chaque ligne commence par une capitale : poème, adresse, liste sans puces.
  const verses = lines.length >= 3 && lines.every((l) => /^["«“'’(—–-]?\s*\p{Lu}/u.test(l.text)) && lines.some((l) => /\p{Ll}/u.test(l.text));
  const out: Block[] = [];
  let item = false;
  // Nombre de lignes du paragraphe en cours.
  let count = 0;
  lines.forEach((line, i) => {
    const before = lines[i - 1];
    const size = line.size;
    const opens = startsItem(line.text);
    const title = size >= body * 1.55 ? "title" : size >= body * 1.16 || isCapsTitle(line.text) ? "subtitle" : null;
    const kind: BlockKind = title ?? (line.row ? "row" : opens ? "item" : "text");
    const last = out[out.length - 1];
    if (last && before) {
      // La ligne précédente s'arrête alors que le mot suivant y tenait : retour à la ligne voulu.
      const broken = verses || right - before.u1 > firstWord(line) + size * 0.8;
      const indented = line.u0 - before.u0 > size * 0.8 && before.u0 - left < size * 0.8 && !item;
      const table = line.row || before.row;
      const continues = !broken && !opens && !table && !indented && (last.kind === kind || (last.kind === "item" && kind === "text"));
      if (continues) {
        last.text = joinLines(last.text, line.text);
        count++;
        return;
      }
      item = opens;
      // Lignes isolées qui se suivent (vers, adresse, tableau, liste) : elles restent groupées.
      const tight = kind === last.kind && !title && (kind !== "text" || (count === 1 && !indented));
      out.push({ kind, text: line.text, tight });
      count = 1;
      return;
    }
    item = opens;
    count = 1;
    out.push({ kind, text: line.text, tight: false });
  });
  return out;
}

/** Texte continu d'une page (lecture à voix haute) : un paragraphe par ligne. */
export const blocksText = (blocks: Block[]): string => blocks.map((b) => b.text).join("\n");
