/** Réponses écrites sur une fiche : le texte se pose sur la ligne, à la taille qui convient. */
import { displayToBase, rectsIntersect } from "../../lib/geometry";
import type { Annotation, FontFamily, MarkAnnotation, PageModel, Point, Rect, TextAnnotation } from "../../state/types";
import { boxFromDisplayCorner, uprightRotation } from "../annotations/actions";
import { annotationBounds } from "../annotations/geometry";
import { BASELINE_OFFSET, LINE_HEIGHT, TEXT_PADDING } from "../export/text";
import type { Blank } from "./blanks";

export const MIN_ANSWER_SIZE = 6;
/** Le texte est écrit juste au-dessus de la ligne. */
const LIFT = 1.8;

export interface AnswerStyle {
  font: FontFamily;
  size: number;
}

const round = (n: number) => Math.round(n * 2) / 2;

/** Zone cliquable, en points affichés. */
export function blankZone(b: Blank): Rect {
  if (b.kind !== "line") return { x: b.x, y: b.y, w: b.w, h: b.h };
  const up = Math.min(b.lines > 1 ? b.leading : 20, b.above);
  return { x: b.x - 1, y: b.y - up, w: b.w + 2, h: up + (b.lines - 1) * b.leading + 3 };
}

/** Boîte de texte (en points affichés) et taille pour répondre à cet endroit. */
export function answerLayout(b: Exclude<Blank, { kind: "check" }>, style: AnswerStyle) {
  const offset = BASELINE_OFFSET[style.font];
  const clampSize = (room: number) => Math.max(MIN_ANSWER_SIZE, round(Math.min(style.size, room)));
  if (b.kind === "line") {
    const several = b.lines > 1;
    // Une lettre monte aux trois quarts de la taille ; entre deux lignes, il faut aussi la place des jambages.
    const size = clampSize(several ? (b.leading - 2) / 0.95 : (b.above - LIFT) / 0.75);
    const leading = several ? b.leading : undefined;
    const baseline = offset * size + (leading ? (leading - LINE_HEIGHT * size) / 2 : 0);
    return {
      rect: { x: b.x - TEXT_PADDING + 1, y: b.y - LIFT - baseline - TEXT_PADDING, w: b.w + TEXT_PADDING, h: (leading ? leading * b.lines : LINE_HEIGHT * size) + 2 * TEXT_PADDING },
      size,
      leading,
      align: "left" as const,
      blank: { lines: b.lines, size, drop: leading ? offset - LINE_HEIGHT / 2 : offset },
    };
  }
  const size = clampSize(b.h * 0.72);
  const lines = Math.max(1, Math.floor((b.h - 4) / (size * LINE_HEIGHT)));
  // Petite case : le texte reste centré en hauteur. Grand cadre : il commence en haut.
  const h = lines < 3 ? size * LINE_HEIGHT + 2 * TEXT_PADDING : b.h - 2;
  return {
    rect: { x: b.x + 1, y: lines < 3 ? b.y + (b.h - h) / 2 : b.y + 1, w: b.w - 2, h },
    size,
    leading: undefined,
    align: lines === 1 && b.w < 70 ? ("center" as const) : ("left" as const),
    blank: { lines, size, drop: 0, ...(lines < 3 ? { room: b.h - 2 } : {}) },
  };
}

type Layout = ReturnType<typeof answerLayout>;

/** Place une boîte affichée sur la page, pivotée ou non. */
function toPage(page: PageModel, r: Rect): Pick<TextAnnotation, "rect" | "rotation"> {
  const rotation = uprightRotation(page);
  const corner = displayToBase({ x: r.x, y: r.y }, page.width, page.height, page.rotation);
  return { rect: boxFromDisplayCorner(corner, r.w, r.h, rotation), rotation };
}

export const placeAnswer = (page: PageModel, { rect, size, leading, align, blank }: Layout): Partial<TextAnnotation> & { rect: Rect } => ({
  ...toPage(page, rect),
  size,
  align,
  blank,
  ...(leading ? { leading } : {}),
});

/**
 * Change la taille du texte d'une réponse sans que sa première ligne quitte la ligne à remplir.
 * Dans une case, `height` est la nouvelle hauteur du texte, qui reste centré.
 */
export function withAnswerSize(a: TextAnnotation, size: number, height?: number): TextAnnotation {
  if (!a.blank) return a;
  if (height !== undefined) return { ...a, size, rect: { ...a.rect, y: a.rect.y + (a.rect.h - height) / 2, h: height } };
  const down = a.blank.drop * (a.size - size);
  const turn = (a.rotation * Math.PI) / 180;
  return { ...a, size, rect: { ...a.rect, x: a.rect.x - Math.sin(turn) * down, y: a.rect.y + Math.cos(turn) * down } };
}

/** Coche centrée dans une case. */
export function checkRect(page: PageModel, b: Blank & { kind: "check" }): MarkAnnotation["rect"] {
  const center: Point = displayToBase({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, page.width, page.height, page.rotation);
  const size = Math.min(b.w, b.h) * 0.82;
  return { x: center.x - size / 2, y: center.y - size / 2, w: size, h: size };
}

/** Réponse déjà donnée à cet endroit. */
export function answerAt(annotations: Annotation[], page: PageModel, b: Blank): TextAnnotation | MarkAnnotation | undefined {
  const zone = blankZone(b);
  const [p, q] = [
    displayToBase({ x: zone.x, y: zone.y }, page.width, page.height, page.rotation),
    displayToBase({ x: zone.x + zone.w, y: zone.y + zone.h }, page.width, page.height, page.rotation),
  ];
  const rect = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) };
  return annotations.find((a): a is TextAnnotation | MarkAnnotation => {
    if (a.pageId !== page.id || (b.kind === "check" ? a.type !== "mark" : a.type !== "text" || a.cover)) return false;
    const box = annotationBounds(a);
    if (!rectsIntersect(box, rect)) return false;
    const common = (Math.min(box.x + box.w, rect.x + rect.w) - Math.max(box.x, rect.x)) * (Math.min(box.y + box.h, rect.y + rect.h) - Math.max(box.y, rect.y));
    return common > 0.4 * Math.min(box.w * box.h, rect.w * rect.h);
  });
}

