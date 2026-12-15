/** Marques de caviardage d'un document : préparation du modèle avant de les appliquer. */
import { rectsIntersect } from "../../lib/geometry";
import type { Annotation, DocModel, RedactAnnotation } from "../../state/types";
import { annotationBounds } from "../annotations/geometry";
import { isEditedText } from "../export/exportPdf";
import type { RedactMark, RedactPage } from "../export/redactPdf";

export const redactMarks = (model: DocModel) => model.annotations.filter((a): a is RedactAnnotation => a.type === "redact");

export const redactPages = (model: DocModel): RedactPage[] =>
  model.pages.map((p) => ({ view: p.view, baseRotation: p.baseRotation, rotation: p.rotation }));

/**
 * Modèle exporté avant le caviardage : sans les marques, ni les annotations Goliath qui touchent
 * une zone (elles peuvent citer ou recouvrir ce qu'il faut supprimer). Les textes modifiés font
 * partie de la page : ils sont caviardés avec elle.
 */
export function modelToRedact(model: DocModel): { model: DocModel; dropped: number } {
  const marks = redactMarks(model);
  const touches = (a: Annotation) => {
    const box = annotationBounds(a);
    return marks.some((m) => m.pageId === a.pageId && m.rects.some((r) => rectsIntersect(r, box)));
  };
  const annotations = model.annotations.filter((a) => a.type !== "redact" && (isEditedText(a) || !touches(a)));
  return { model: { ...model, annotations }, dropped: model.annotations.length - marks.length - annotations.length };
}

export function marksOf(model: DocModel): RedactMark[] {
  const index = new Map(model.pages.map((p, i) => [p.id, i]));
  return redactMarks(model).flatMap((a) => {
    const page = index.get(a.pageId);
    return page === undefined ? [] : [{ page, rects: a.rects, color: a.color, ...(a.label?.trim() ? { label: a.label.trim() } : {}) }];
  });
}
