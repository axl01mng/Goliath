/**
 * Habillage des pages : numéros, en-tête, pied de page et filigrane. Il vaut pour tout le document
 * et se recalcule seul quand des pages sont ajoutées, retirées ou déplacées. La même mise en page
 * sert à l'affichage et à l'enregistrement.
 */

/** Textes à gauche, au centre et à droite. */
export type Row = [string, string, string];

/** Emplacement : en-tête (h) ou pied de page (f), puis gauche, centre ou droite. */
export type Slot = "hl" | "hc" | "hr" | "fl" | "fc" | "fr";
export const SLOTS: Slot[] = ["hl", "hc", "hr", "fl", "fc", "fr"];

export interface PageNumber {
  at: Slot;
  /** Modèle, où {page} et {total} sont remplacés. */
  text: string;
  /** Numéro de la première page numérotée. */
  start: number;
}

export interface Watermark {
  text: string;
  color: string;
  opacity: number;
  /** En biais, d'un coin à l'autre. */
  slant: boolean;
}

export interface PageDecor {
  header: Row;
  footer: Row;
  number: PageNumber | null;
  /** Taille des en-têtes, pieds de page et numéros. */
  size: number;
  /** Page de garde : ni en-tête, ni pied de page, ni numéro sur la première page. */
  skipFirst: boolean;
  watermark: Watermark | null;
}

export const DECOR_SIZE = { min: 7, max: 18, default: 10 };
const MAX_TEXT = 200;
const COLOR = "#374151";
/** Distance des textes au bord de la page. */
const EDGE = { x: 42, y: 28 };
const GAP = 14;

export const emptyDecor = (): PageDecor => ({
  header: ["", "", ""],
  footer: ["", "", ""],
  number: null,
  size: DECOR_SIZE.default,
  skipFirst: false,
  watermark: null,
});

/** Vrai si l'habillage n'affiche rien. */
export const isBlankDecor = (d: PageDecor): boolean =>
  !d.number?.text.trim() && !d.watermark?.text.trim() && ![...d.header, ...d.footer].some((s) => s.trim());

const clean = (text: unknown): string => (typeof text === "string" ? text.replace(/\s+/g, " ").slice(0, MAX_TEXT) : "");
const row = (raw: unknown): Row => (Array.isArray(raw) ? [clean(raw[0]), clean(raw[1]), clean(raw[2])] : ["", "", ""]);
const within = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;

/** Habillage lu dans un fichier ou saisi : valeurs sûres, ou undefined s'il n'affiche rien. */
export function normalizeDecor(raw: unknown): PageDecor | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const d = raw as Partial<Record<keyof PageDecor, unknown>>;
  const n = d.number as Partial<PageNumber> | null | undefined;
  const w = d.watermark as Partial<Watermark> | null | undefined;
  const out: PageDecor = {
    header: row(d.header),
    footer: row(d.footer),
    number:
      n && SLOTS.includes(n.at as Slot) && clean(n.text).trim()
        ? { at: n.at as Slot, text: clean(n.text), start: Math.round(within(n.start, 0, 99_999, 1)) }
        : null,
    size: within(d.size, DECOR_SIZE.min, DECOR_SIZE.max, DECOR_SIZE.default),
    skipFirst: d.skipFirst === true,
    watermark:
      w && clean(w.text).trim()
        ? {
            text: clean(w.text),
            color: /^#[0-9a-f]{6}$/i.test(String(w.color)) ? w.color! : "#dc2626",
            opacity: within(w.opacity, 0.05, 1, 0.2),
            slant: w.slant !== false,
          }
        : null,
  };
  return isBlankDecor(out) ? undefined : out;
}

/** Texte à dessiner sur la page affichée (points, Y vers le bas). */
export interface DecorText {
  text: string;
  /** Début de la ligne de base. */
  x: number;
  y: number;
  size: number;
  bold: boolean;
  color: string;
  opacity: number;
  /** Inclinaison en degrés ; positif : le texte monte. */
  angle: number;
}

/** Largeur d'un texte à la taille 1. */
export type MeasureUnit = (text: string, bold: boolean) => number;

export interface DecorPage {
  /** Taille de la page telle qu'elle est affichée. */
  width: number;
  height: number;
  index: number;
  total: number;
}

/** Numéro affiché sur une page, et dernier numéro du document. */
export function pageNumbers(decor: PageDecor, index: number, total: number): { page: number; total: number } {
  const start = decor.number?.start ?? 1;
  const skipped = decor.skipFirst ? 1 : 0;
  return { page: start + index - skipped, total: start + total - skipped - 1 };
}

const joined = (parts: string[]) => parts.filter((s) => s.trim()).join("  ·  ");

/** Textes de l'habillage sur une page. */
export function decorTexts(decor: PageDecor, page: DecorPage, measure: MeasureUnit): DecorText[] {
  const out: DecorText[] = [];
  const mark = decor.watermark;
  if (mark?.text.trim()) {
    const text = mark.text.trim();
    const unit = measure(text, true) || 1;
    const angle = mark.slant ? Math.atan2(page.height, page.width) : 0;
    const room = mark.slant ? Math.hypot(page.width, page.height) * 0.72 : page.width * 0.8;
    const size = Math.min(room / unit, Math.min(page.width, page.height) * 0.24);
    const half = (unit * size) / 2;
    // Centre des capitales au milieu de la page.
    const rise = size * 0.36;
    out.push({
      text,
      x: page.width / 2 - Math.cos(angle) * half + Math.sin(angle) * rise,
      y: page.height / 2 + Math.sin(angle) * half + Math.cos(angle) * rise,
      size,
      bold: true,
      color: mark.color,
      opacity: mark.opacity,
      angle: (angle * 180) / Math.PI,
    });
  }
  if (decor.skipFirst && page.index === 0) return out;

  const numbers = pageNumbers(decor, page.index, page.total);
  const fill = (text: string) => text.replaceAll("{page}", String(numbers.page)).replaceAll("{total}", String(numbers.total)).trim();
  (["h", "f"] as const).forEach((edge) => {
    const cells = (edge === "h" ? decor.header : decor.footer).map((text, i) => {
      const number = decor.number?.at === SLOTS[(edge === "h" ? 0 : 3) + i] ? decor.number.text : "";
      // Le numéro partage sa place avec un texte : du côté du bord de la page.
      return fill(joined(i === 0 ? [number, text] : [text, number]));
    });
    if (!cells.some(Boolean)) return;
    const widths = cells.map((text) => measure(text, false) * decor.size);
    const room = page.width - 2 * EDGE.x;
    const [left, center, right] = widths;
    // Textes trop longs : toute la ligne est écrite plus petit, pour ne pas se chevaucher.
    const ratio = center
      ? Math.min(room / center, left || right ? (room / 2 - GAP) / (center / 2 + Math.max(left, right)) : 1)
      : (room - (left && right ? GAP : 0)) / (left + right || 1);
    const scale = Math.min(1, ratio);
    const size = decor.size * scale;
    const y = (edge === "h" ? EDGE.y : page.height - EDGE.y) + size * 0.36;
    cells.forEach((text, i) => {
      if (!text) return;
      const width = widths[i] * scale;
      const x = i === 0 ? EDGE.x : i === 1 ? (page.width - width) / 2 : page.width - EDGE.x - width;
      out.push({ text, x, y, size, bold: false, color: COLOR, opacity: 1, angle: 0 });
    });
  });
  return out;
}
