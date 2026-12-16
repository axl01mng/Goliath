/** Insertion et modification des équations sur la page. */
import { getTab, toolStyle, useApp } from "../../state/store";
import type { Annotation, MathAnnotation } from "../../state/types";
import { addAnnotation, centeredBox, newAnnotationBase, updateAnnotations } from "../annotations/actions";
import type { MathOutline } from "./outline";

/** Taille des caractères d'une équation, en points. */
export const mathSize = (a: Pick<MathAnnotation, "rect" | "box">): number => Math.round((a.rect.h / a.box.h) * 10_000) / 10;

/** Change la taille des caractères ; le point haut gauche affiché ne bouge pas sur une page droite. */
export function resizeMath(a: MathAnnotation, size: number): MathAnnotation {
  return withBox(a, (a.box.w * size) / 1000, (a.box.h * size) / 1000, "top");
}

function withBox(a: MathAnnotation, w: number, h: number, keep: "top" | "middle"): MathAnnotation {
  const { x, y, w: w0, h: h0 } = a.rect;
  // Boîte pivotée : elle tourne autour de son centre, qui reste donc en place.
  if (a.rotation) return { ...a, rect: { x: x + (w0 - w) / 2, y: y + (h0 - h) / 2, w, h } };
  return { ...a, rect: { x, y: keep === "top" ? y : y + (h0 - h) / 2, w, h } };
}

/** Insère une équation au milieu de la partie visible de la page, dans le style des textes. */
export function insertMath(tabId: string, latex: string, outline: MathOutline): string | null {
  const tab = getTab(tabId);
  const page = tab?.model.pages[tab.view.page] ?? tab?.model.pages[0];
  if (!tab || tab.status !== "ready" || !page) return null;
  const style = toolStyle("text");
  // Une équation très longue est réduite à la largeur de la page.
  const room = (page.rotation % 180 === 0 ? page.width : page.height) * 0.9;
  const scale = Math.min(style.size / 1000, room / outline.w);
  const annotation: Annotation = {
    ...newAnnotationBase(page.id),
    type: "math",
    ...centeredBox(tab, page, outline.w * scale, outline.h * scale),
    latex,
    path: outline.d,
    box: { w: outline.w, h: outline.h },
    color: style.color,
    opacity: 1,
  };
  addAnnotation(tabId, annotation);
  useApp.getState().setTool("select");
  return annotation.id;
}

/** Remplace la formule d'une équation, à la même taille de caractères. */
export function updateMath(tabId: string, id: string, latex: string, outline: MathOutline) {
  updateAnnotations(tabId, [id], (a) => {
    if (a.type !== "math" || (a.latex === latex && a.path === outline.d)) return a;
    const scale = a.rect.h / a.box.h;
    const next = { ...a, latex, path: outline.d, box: { w: outline.w, h: outline.h }, modifiedAt: Date.now() };
    return withBox(next, outline.w * scale, outline.h * scale, "middle");
  });
}

export function openMath(tabId: string, annotationId?: string) {
  useApp.getState().openDialog({ type: "math", tabId, annotationId });
}
