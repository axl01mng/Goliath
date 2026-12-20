/**
 * Équations dans la couche texte de Goliath : un élément invisible par équation, posé sur elle,
 * pour que la recherche la trouve et que la sélection la copie (« (a+b)² = a²+2ab+b² »).
 */
import type { Annotation, MathAnnotation, PageModel } from "../../state/types";
import type { TextItem } from "../viewer/pdfjs";
import { boxLocalMatrix, multiply, pageMatrix } from "../export/coords";
import { mathPlainText } from "./plainText";

/** Police fictive des éléments d'équation (aucune police de fichier ne porte ce nom). */
export const MATH_FONT = "goliath-math";
export const MATH_STYLE = { ascent: 0.86, descent: -0.22, vertical: false, fontFamily: "sans-serif" };

const texts = new Map<string, string>();

/** Texte d'une équation, gardé en mémoire : la couche texte est refaite souvent. */
export function equationText(latex: string): string {
  let text = texts.get(latex);
  if (text === undefined) {
    text = mathPlainText(latex);
    if (texts.size > 500) texts.clear();
    texts.set(latex, text);
  }
  return text;
}

export const pageEquations = (annotations: readonly Annotation[] | undefined, pageId: string): MathAnnotation[] =>
  (annotations ?? []).filter((a): a is MathAnnotation => a.type === "math" && a.pageId === pageId);

/** Clé qui change quand une équation de la page change (texte, place ou taille). */
export const equationsKey = (annotations: readonly Annotation[] | undefined, pageId: string): string =>
  pageEquations(annotations, pageId)
    .map((a) => `${a.id}:${a.latex}:${a.rect.x},${a.rect.y},${a.rect.w},${a.rect.h},${a.rotation}`)
    .join("|");

/** Éléments de couche texte des équations de la page (espace PDF, comme ceux de PDF.js). */
export function mathTextItems(equations: MathAnnotation[], page: Pick<PageModel, "view" | "baseRotation">): TextItem[] {
  const m = pageMatrix(page);
  return equations.flatMap((a): TextItem[] => {
    const str = equationText(a.latex);
    if (!str) return [];
    const size = a.rect.h / (MATH_STYLE.ascent - MATH_STYLE.descent);
    const transform = multiply(multiply(m, boxLocalMatrix(a.rect, a.rotation)), [size, 0, 0, size, 0, -MATH_STYLE.descent * size]);
    return [{ str, dir: "ltr", transform, width: a.rect.w, height: size, fontName: MATH_FONT, hasEOL: true }];
  });
}
