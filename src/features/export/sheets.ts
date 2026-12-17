/**
 * Disposition des pages sur les feuilles imprimées : plusieurs pages par feuille, livret à plier,
 * affiche en plusieurs feuilles. Tout est en points, origine en haut à gauche.
 */

export type SheetLayout = "single" | "two" | "four" | "booklet" | "poster2" | "poster4" | "poster9";
export const SHEET_LAYOUTS: SheetLayout[] = ["single", "two", "four", "booklet", "poster2", "poster4", "poster9"];
export const isPoster = (layout: SheetLayout) => layout.startsWith("poster");

interface Size {
  w: number;
  h: number;
}

export interface SheetItem {
  /** Rang de la page parmi celles qu'on imprime. */
  page: number;
  /** Où la page entière est posée (elle peut dépasser de la feuille). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Partie visible. */
  clip: { x: number; y: number; w: number; h: number };
}

export interface Sheet extends Size {
  items: SheetItem[];
  /** Repère d'une feuille d'affiche (« A1 ») ; son cadre se découpe ou se recouvre. */
  tile?: string;
}

const MM = 72 / 25.4;
/** Bord que la plupart des imprimantes ne peuvent pas imprimer. */
const EDGE = 4 * MM;
const POSTER_EDGE = 8 * MM;
/** Bande commune à deux feuilles voisines d'une affiche, pour les coller. */
export const POSTER_OVERLAP = 10 * MM;

const portrait = ({ w, h }: Size): Size => ({ w: Math.min(w, h), h: Math.max(w, h) });
const landscape = ({ w, h }: Size): Size => ({ w: Math.max(w, h), h: Math.min(w, h) });
const isWide = ({ w, h }: Size) => w > h;

/** Centre une page dans une case, sans la déformer. */
function fitIn(page: number, size: Size, x: number, y: number, w: number, h: number, edge: number): SheetItem {
  const scale = Math.min((w - 2 * edge) / size.w, (h - 2 * edge) / size.h);
  const [pw, ph] = [size.w * scale, size.h * scale];
  const box = { x: x + (w - pw) / 2, y: y + (h - ph) / 2, w: pw, h: ph };
  return { page, ...box, clip: box };
}

/**
 * Pages de chaque côté des feuilles d'un livret, de gauche à droite (null : blanche). Imprimées en
 * recto verso (bord court) puis pliées ensemble, les pages se suivent.
 */
export function bookletSides(count: number): [number | null, number | null][] {
  const total = Math.ceil(count / 4) * 4;
  const page = (n: number) => (n < count ? n : null);
  const sides: [number | null, number | null][] = [];
  for (let s = 0; s < total / 4; s++) {
    sides.push([page(total - 1 - 2 * s), page(2 * s)]);
    sides.push([page(2 * s + 1), page(total - 2 - 2 * s)]);
  }
  return sides;
}

function tiles(page: number, size: Size, layout: SheetLayout, paper: Size): Sheet[] {
  const wide = isWide(size);
  const [cols, rows] = layout === "poster2" ? (wide ? [2, 1] : [1, 2]) : layout === "poster4" ? [2, 2] : [3, 3];
  // Deux feuilles A4 couchées, l'une sur l'autre, font une affiche A3 debout.
  const sheet = (layout === "poster2") === wide ? portrait(paper) : landscape(paper);
  const [w, h] = [sheet.w - 2 * POSTER_EDGE, sheet.h - 2 * POSTER_EDGE];
  const whole = { w: cols * w - (cols - 1) * POSTER_OVERLAP, h: rows * h - (rows - 1) * POSTER_OVERLAP };
  const scale = Math.min(whole.w / size.w, whole.h / size.h);
  const [pw, ph] = [size.w * scale, size.h * scale];
  const [left, top] = [(whole.w - pw) / 2, (whole.h - ph) / 2];
  const out: Sheet[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [x, y] = [c * (w - POSTER_OVERLAP), r * (h - POSTER_OVERLAP)];
      out.push({
        ...sheet,
        tile: `${String.fromCharCode(65 + r)}${c + 1}`,
        items: [{ page, x: POSTER_EDGE + left - x, y: POSTER_EDGE + top - y, w: pw, h: ph, clip: { x: POSTER_EDGE, y: POSTER_EDGE, w, h } }],
      });
    }
  }
  return out;
}

/** Feuilles à imprimer pour ces pages (tailles telles qu'affichées). */
export function planSheets(pages: Size[], layout: Exclude<SheetLayout, "single">, paper: Size): Sheet[] {
  if (!pages.length) return [];
  if (isPoster(layout)) return pages.flatMap((size, i) => tiles(i, size, layout, paper));
  if (layout === "booklet") {
    const sheet = landscape(paper);
    return bookletSides(pages.length).map((side) => ({
      ...sheet,
      items: side.flatMap((page, i) => (page === null ? [] : [fitIn(page, pages[page], (i * sheet.w) / 2, 0, sheet.w / 2, sheet.h, EDGE / 2)])),
    }));
  }
  // Les pages couchées se rangent l'une sous l'autre, les pages debout côte à côte.
  const wide = pages.filter(isWide).length * 2 > pages.length;
  const [cols, rows] = layout === "four" ? [2, 2] : wide ? [1, 2] : [2, 1];
  const sheet = (layout === "four") === wide ? landscape(paper) : portrait(paper);
  const per = cols * rows;
  return Array.from({ length: Math.ceil(pages.length / per) }, (_, s) => ({
    ...sheet,
    items: pages.slice(s * per, (s + 1) * per).map((size, k) => fitIn(s * per + k, size, ((k % cols) * sheet.w) / cols, (Math.floor(k / cols) * sheet.h) / rows, sheet.w / cols, sheet.h / rows, EDGE)),
  }));
}

/** Nombre de feuilles de papier, et si elles s'impriment des deux côtés. */
export const sheetCount = (pages: number, layout: SheetLayout): number =>
  layout === "booklet" ? Math.ceil(pages / 4) : layout === "two" ? Math.ceil(pages / 2) : layout === "four" ? Math.ceil(pages / 4) : isPoster(layout) ? pages * Number(layout.slice(6)) : pages;
