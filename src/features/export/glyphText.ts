/** Texte et zones reconstruits à partir des glyphes d'une page (caviardage, comparaison). */
import { mergeLineRects, rectFromPoints } from "../../lib/geometry";
import type { Point, Rect } from "../../state/types";
import type { PageGlyph } from "./textEdit";

export interface TextRun {
  text: string;
  /** Glyphe à l'origine de chaque unité de `text` (−1 : séparateur ajouté). */
  source: number[];
}

/** Texte d'une page, avec les espaces et retours à la ligne déduits de la position des glyphes. */
export function runText(glyphs: PageGlyph[]): TextRun {
  let text = "";
  const source: number[] = [];
  const add = (s: string, from: number) => {
    text += s;
    for (let i = 0; i < s.length; i++) source.push(from);
  };
  let previous: PageGlyph | null = null;
  glyphs.forEach((g, i) => {
    const clean = g.text.normalize("NFKC").replace(/\s+/g, " ");
    if (previous) {
      const size = Math.max(previous.size, g.size) || 1;
      const dx = g.origin.x - previous.end.x;
      const dy = g.origin.y - previous.end.y;
      const along = dx * previous.dir.x + dy * previous.dir.y;
      const across = Math.abs(dx * previous.dir.y - dy * previous.dir.x);
      if (across > size * 0.5 || along < -size * 1.5 || along > size * 4) {
        if (!text.endsWith("\n")) add("\n", -1);
      } else if (along > size * 0.18 && !text.endsWith(" ") && !text.endsWith("\n") && !clean.startsWith(" ")) add(" ", -1);
    }
    add(clean, i);
    previous = g;
  });
  return { text, source };
}

/** Vrai si le texte est écrit verticalement dans l'espace de base de la page. */
export function isSideways(g: PageGlyph, toBase: (p: Point) => Point): boolean {
  const a = toBase(g.origin);
  const b = toBase({ x: g.origin.x + g.dir.x, y: g.origin.y + g.dir.y });
  return Math.abs(b.y - a.y) > Math.abs(b.x - a.x);
}

/** Boîte d'un glyphe dans l'espace de base : de la ligne de base au haut des capitales, et un peu plus. */
export function glyphRect(g: PageGlyph, toBase: (p: Point) => Point): Rect {
  const up = { x: -g.dir.y * g.size, y: g.dir.x * g.size };
  const ascent = Math.min(0.95, Math.max(0.7, g.font.ascent || 0.75));
  const descent = Math.max(-0.28, Math.min(-0.12, g.font.descent || -0.2));
  const at = (p: Point, k: number) => toBase({ x: p.x + up.x * k, y: p.y + up.y * k });
  const a = rectFromPoints(at(g.origin, ascent), at(g.end, descent));
  const b = rectFromPoints(at(g.origin, descent), at(g.end, ascent));
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Réunit les boîtes qui se suivent sur une même ligne, horizontale ou verticale. */
export function mergeRects(rects: Rect[], sideways: boolean, gap = 2): Rect[] {
  if (!sideways) return mergeLineRects(rects, gap);
  const swap = (r: Rect): Rect => ({ x: r.y, y: r.x, w: r.h, h: r.w });
  return mergeLineRects(rects.map(swap), gap).map(swap);
}
