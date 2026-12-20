/**
 * Paragraphe autour d'un morceau de texte de la page, pour « Modifier du texte existant » : les
 * lignes voisines de même taille, alignées et régulièrement espacées sont reprises ensemble. La
 * boîte de texte a alors la largeur du paragraphe, et le texte modifié s'y réorganise (retours à la
 * ligne) au lieu de déborder de la marge.
 *
 * Le calcul se fait sur les rectangles affichés des morceaux de texte de PDF.js (texte horizontal à
 * l'écran, y vers le bas, en points). Ce n'est qu'une estimation : un PDF ne dit pas où commence un
 * paragraphe. Dans le doute (titre, liste, tableau, colonne voisine), le paragraphe s'arrête.
 */
import type { Rect } from "../../state/types";

export interface TextPiece {
  text: string;
  rect: Rect;
}

export interface Paragraph {
  /** Texte des lignes mises bout à bout. */
  text: string;
  /** Rectangle qui englobe les lignes reprises. */
  rect: Rect;
  /** Nombre de lignes d'origine. */
  lines: number;
  /** Hauteur des morceaux de texte (taille du texte à l'écran). */
  size: number;
  /** Écart entre deux lignes de base ; null pour une seule ligne. */
  leading: number | null;
  /** Lignes pleines alignées sur les deux marges (texte justifié). */
  justified: boolean;
}

interface Line {
  pieces: number[];
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Bas du plus grand morceau : repère de la ligne de base, d'une ligne à l'autre. */
  base: number;
  size: number;
  text: string;
}

const MAX_LINES = 60;
/** Début d'un élément de liste : puce, tiret, « 1. », « a) »… */
const LIST_MARK = /^\s*([•●▪◦‣■□➢►✓–—*-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s/;
/** Espace maximal entre deux morceaux d'une même ligne, en tailles de texte. */
const WORD_GAP = 1.5;
/** Interligne maximal pris pour un paragraphe (au-delà : tableau, paragraphes séparés…). */
const MAX_LEADING = 1.75;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/** Regroupe les morceaux en lignes : même hauteur de ligne de base, morceaux proches. */
function buildLines(pieces: TextPiece[]): { lines: Line[]; lineOf: number[] } {
  const lineOf = pieces.map(() => -1);
  const usable = pieces.map((_, i) => i).filter((i) => pieces[i].text.trim() !== "" && pieces[i].rect.w > 0 && pieces[i].rect.h > 0);
  // Les plus grands morceaux d'abord : exposants et indices rejoignent la ligne de leur texte.
  const seeds = [...usable].sort((a, b) => pieces[b].rect.h - pieces[a].rect.h || pieces[a].rect.y - pieces[b].rect.y || pieces[a].rect.x - pieces[b].rect.x);
  const lines: Line[] = [];
  for (const seed of seeds) {
    if (lineOf[seed] !== -1) continue;
    const s = pieces[seed].rect;
    const row = usable.filter((i) => {
      if (lineOf[i] !== -1 || i === seed) return false;
      const r = pieces[i].rect;
      const mid = r.y + r.h / 2;
      return mid >= s.y && mid <= s.y + s.h && r.h >= 0.45 * s.h && r.h <= s.h * 1.05;
    });
    const members = [seed];
    let left = s.x;
    let right = s.x + s.w;
    for (let grown = true; grown; ) {
      grown = false;
      for (const i of row) {
        if (members.includes(i)) continue;
        const r = pieces[i].rect;
        if (Math.max(r.x - right, left - (r.x + r.w)) <= WORD_GAP * s.h) {
          members.push(i);
          left = Math.min(left, r.x);
          right = Math.max(right, r.x + r.w);
          grown = true;
        }
      }
    }
    members.sort((a, b) => pieces[a].rect.x - pieces[b].rect.x);
    const index = lines.length;
    for (const i of members) lineOf[i] = index;
    const size = median(members.map((i) => pieces[i].rect.h));
    let text = "";
    members.forEach((i, k) => {
      const piece = pieces[i];
      if (k > 0) {
        const prev = pieces[members[k - 1]];
        const gap = piece.rect.x - (prev.rect.x + prev.rect.w);
        if (gap > 0.15 * size && !/\s$/.test(text) && !/^\s/.test(piece.text)) text += " ";
      }
      text += piece.text;
    });
    lines.push({
      pieces: members,
      left,
      right,
      top: Math.min(...members.map((i) => pieces[i].rect.y)),
      bottom: Math.max(...members.map((i) => pieces[i].rect.y + pieces[i].rect.h)),
      base: s.y + s.h,
      size,
      text: text.replace(/\s+/g, " ").trim(),
    });
  }
  return { lines, lineOf };
}

/** Deux lignes de taille comparable. */
const sameSize = (a: Line, b: Line) => b.size / a.size > 0.85 && b.size / a.size < 1.18;

/** Recouvrement horizontal, rapporté à la plus étroite des deux étendues. */
function overlap(a: { left: number; right: number }, b: { left: number; right: number }): number {
  const common = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  return common / Math.max(1e-6, Math.min(a.right - a.left, b.right - b.left));
}

/** Ligne la plus proche au-dessus ou au-dessous, dans l'étendue du paragraphe. */
function neighbour(lines: Line[], from: Line, extent: { left: number; right: number }, down: boolean): Line | null {
  let best: Line | null = null;
  for (const line of lines) {
    const step = down ? line.base - from.base : from.base - line.base;
    if (step < 0.5 * from.size || overlap(line, extent) < 0.5) continue;
    if (!best || step < (down ? best.base - from.base : from.base - best.base)) best = line;
  }
  return best;
}

/** Texte de lignes successives : un trait d'union en fin de ligne est gardé, sans espace. */
export function joinLines(texts: string[]): string {
  let out = "";
  for (const text of texts) {
    if (!out) out = text;
    else if (/\u00ad$/.test(out)) out = out.slice(0, -1) + text;
    else if (/[-‐]$/.test(out)) out += text;
    else out += ` ${text}`;
  }
  return out;
}

/** Paragraphe qui contient le morceau `hit`, ou null s'il n'y a pas de texte à cet endroit. */
export function paragraphAt(pieces: TextPiece[], hit: number): Paragraph | null {
  const { lines, lineOf } = buildLines(pieces);
  if (lineOf[hit] === undefined || lineOf[hit] < 0) return null;
  const start = lines[lineOf[hit]];
  const para: Line[] = [start];
  const size = start.size;
  const extent = () => ({ left: Math.min(...para.map((l) => l.left)), right: Math.max(...para.map((l) => l.right)) });
  let leading: number | null = null;
  const regular = (step: number) => step <= MAX_LEADING * size && (leading === null || Math.abs(step - leading) <= 0.2 * size);

  // Vers le bas : tant que la ligne courante est pleine et que la suivante est alignée.
  for (let cur = start; para.length < MAX_LINES; ) {
    const next = neighbour(lines, cur, extent(), true);
    if (!next || para.includes(next) || !sameSize(start, next) || !regular(next.base - cur.base) || LIST_MARK.test(next.text)) break;
    const { left, right } = extent();
    // La ligne courante finit avant la marge : c'est la dernière du paragraphe.
    if (cur.right < Math.max(right, next.right) - 2.5 * size) break;
    // Alignée sur la marge, ou sous une première ligne en retrait.
    const aligned = Math.abs(next.left - left) <= 1.2 * size || (para.length === 1 && next.left < cur.left && cur.left - next.left <= 4 * size);
    if (!aligned) break;
    leading ??= next.base - cur.base;
    para.push(next);
    cur = next;
  }

  // Vers le haut : la ligne précédente doit être pleine (sinon elle termine un autre paragraphe).
  const margin = () => (para.length > 1 ? Math.min(...para.slice(1).map((l) => l.left)) : para[0].left);
  for (let cur = start; para.length < MAX_LINES; ) {
    // Ligne en retrait ou début de liste : premier du paragraphe.
    if (LIST_MARK.test(cur.text) || cur.left > margin() + 1.2 * size) break;
    const prev = neighbour(lines, cur, extent(), false);
    if (!prev || para.includes(prev) || !sameSize(start, prev) || !regular(cur.base - prev.base)) break;
    const { right } = extent();
    if (prev.right < Math.max(right, prev.right) - 2.5 * size) break;
    const shift = prev.left - margin();
    if (shift < -1.2 * size || shift > 4 * size) break;
    leading ??= cur.base - prev.base;
    para.unshift(prev);
    cur = prev;
  }

  const { left, right } = extent();
  const top = Math.min(...para.map((l) => l.top));
  const bottom = Math.max(...para.map((l) => l.bottom));
  const full = para.slice(0, -1);
  return {
    text: joinLines(para.map((l) => l.text)),
    rect: { x: left, y: top, w: right - left, h: bottom - top },
    lines: para.length,
    size,
    leading: para.length > 1 ? median(para.slice(1).map((l, i) => l.base - para[i].base)) : null,
    // Texte justifié : lignes pleines alignées à moins d'un tiers d'espace près (une fin de ligne
    // irrégulière tombe rarement aussi juste deux fois de suite).
    justified: full.length >= 2 && full.every((l) => right - l.right <= 0.3 * size),
  };
}
