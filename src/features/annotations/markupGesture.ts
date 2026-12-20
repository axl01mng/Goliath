/** Marquage du texte sélectionné (surlignage, soulignement, barré, remplacement) et zones à caviarder. */
import { CSS_UNITS, displayRectToBase, mergeLineRects, rectFromPoints } from "../../lib/geometry";
import { toolStyle, useApp } from "../../state/store";
import type { Annotation, BoxAlign, PageModel, Point, Rect, TextAnnotation } from "../../state/types";
import { LINE_HEIGHT, TEXT_PADDING } from "../export/text";
import { addAnnotation, createTextBox, newAnnotationBase, uprightRotation } from "./actions";
import { sampleColors, spanFontStyle } from "./editText";
import type { Drag } from "./layerTools";
import { MATH_FONT } from "../math/textItems";
import { paragraphAt } from "./paragraph";

/** Rectangles (espace de base) de la sélection de texte courante sur cette page. */
function selectionRectsOnPage(page: PageModel, zoom: number, pageEl: HTMLElement): { rects: Rect[]; text: string } | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const textLayer = pageEl.querySelector(".textLayer");
  if (!textLayer) return null;
  const pageRect = pageEl.getBoundingClientRect();
  const s = zoom * CSS_UNITS;
  const rects: Rect[] = [];
  let text = "";
  for (let i = 0; i < sel.rangeCount; i++) {
    const range = sel.getRangeAt(i);
    if (!textLayer.contains(range.commonAncestorContainer) && !range.intersectsNode(textLayer)) continue;
    text += range.toString();
    for (const r of range.getClientRects()) {
      if (r.width < 0.5 || r.height < 0.5) continue;
      // Ne garder que ce qui est sur cette page.
      if (r.right < pageRect.left || r.left > pageRect.right || r.bottom < pageRect.top || r.top > pageRect.bottom) continue;
      const display = { x: (r.left - pageRect.left) / s, y: (r.top - pageRect.top) / s, w: r.width / s, h: r.height / s };
      rects.push(displayRectToBase(display, page.width, page.height, page.rotation));
    }
  }
  if (rects.length === 0) return null;
  return { rects: mergeLineRects(rects), text: text.trim() };
}

export function markupFromGesture(
  tabId: string,
  page: PageModel,
  zoom: number,
  d: Extract<Drag, { kind: "zone" }>,
  moved: boolean,
  pageEl: HTMLElement | null,
): string | null {
  if (!pageEl) return null;
  const style = toolStyle(d.tool);
  const replace = d.tool === "replace";
  const type = replace ? "strikeout" : (d.tool as "highlight" | "underline" | "strikeout");
  const fromSelection = selectionRectsOnPage(page, zoom, pageEl);
  let rects: Rect[] | null = fromSelection?.rects ?? null;
  if (!rects && moved) {
    const zone = rectFromPoints(d.start, d.current);
    if (zone.w > 2 && zone.h > 2) rects = [zone];
  }
  if (!rects) return null;
  const annotation: Annotation = {
    ...newAnnotationBase(page.id),
    type,
    rects,
    color: style.color,
    opacity: type === "highlight" ? style.opacity : 1,
    ...(fromSelection?.text ? { text: fromSelection.text.slice(0, 2000) } : {}),
    ...(replace ? { replace: true, comment: "" } : {}),
  };
  addAnnotation(tabId, annotation, replace);
  window.getSelection()?.removeAllRanges();
  return annotation.id;
}

/** Marque de caviardage : le texte sélectionné, ou le rectangle tracé. */
export function redactFromGesture(tabId: string, page: PageModel, zoom: number, d: Extract<Drag, { kind: "zone" }>, moved: boolean, pageEl: HTMLElement | null) {
  let rects: Rect[] = [];
  if (!d.box) {
    rects = (pageEl && selectionRectsOnPage(page, zoom, pageEl)?.rects) ?? [];
    window.getSelection()?.removeAllRanges();
  } else if (moved) {
    const clip = (p: Point) => ({ x: Math.min(Math.max(p.x, 0), page.width), y: Math.min(Math.max(p.y, 0), page.height) });
    const zone = rectFromPoints(clip(d.start), clip(d.current));
    if (zone.w > 2 && zone.h > 2) rects = [zone];
  }
  if (!rects.length) return;
  const style = toolStyle("redact");
  const label = style.label?.trim();
  addAnnotation(tabId, { ...newAnnotationBase(page.id), type: "redact", rects, color: style.color, ...(label ? { label } : {}) }, false);
}

export async function coverFromGesture(
  tabId: string,
  page: PageModel,
  zoom: number,
  d: Extract<Drag, { kind: "zone" }>,
  moved: boolean,
  e: PointerEvent,
  pageEl: HTMLElement | null,
) {
  if (!pageEl) return;
  const s = zoom * CSS_UNITS;
  const style = toolStyle("editText");
  let rect: Rect;
  let text = "";
  let size = style.size;
  let font = style.font;
  let span: HTMLElement | undefined;
  // Paragraphe de plusieurs lignes : la boîte en prend la largeur et le texte s'y réorganise.
  let lines = 1;
  let leading: number | undefined;
  let align: BoxAlign = "left";
  if (moved) {
    rect = rectFromPoints(d.start, d.current);
    if (rect.w < 4 || rect.h < 4) return;
  } else {
    // Clic sur un mot : on reprend l'élément de texte de PDF.js sous le pointeur.
    span = document
      .elementsFromPoint(e.clientX, e.clientY)
      // Le texte d'une équation n'est pas du texte du fichier : il ne se modifie pas ainsi.
      .find((el): el is HTMLElement => el instanceof HTMLElement && el.tagName === "SPAN" && !!el.closest(".textLayer") && pageEl.contains(el) && el.dataset.font !== MATH_FONT);
    if (!span || !span.textContent?.trim()) return;
    const pageRect = pageEl.getBoundingClientRect();
    const toDisplay = (r: DOMRect): Rect => ({ x: (r.left - pageRect.left) / s, y: (r.top - pageRect.top) / s, w: r.width / s, h: r.height / s });
    let display = toDisplay(span.getBoundingClientRect());
    // Texte horizontal à l'écran : la hauteur de l'élément correspond à la taille de police.
    size = Math.max(4, Math.round(display.h * 10) / 10);
    text = span.textContent;
    // Alt + clic : seulement ce morceau de ligne.
    const layer = span.closest(".textLayer");
    if (!e.altKey && layer && display.w >= display.h) {
      const spans = [...layer.querySelectorAll<HTMLElement>("span")].filter((el) => el.childElementCount === 0 && el.dataset.font !== MATH_FONT);
      const para = paragraphAt(
        spans.map((el) => ({ text: el.textContent ?? "", rect: toDisplay(el.getBoundingClientRect()) })),
        spans.indexOf(span),
      );
      if (para && para.lines > 1 && para.leading) {
        display = para.rect;
        size = Math.max(4, Math.round(para.size * 10) / 10);
        text = para.text;
        lines = para.lines;
        leading = Math.round(para.leading * 100) / 100;
        align = para.justified ? "justify" : "left";
      }
    }
    rect = displayRectToBase(display, page.width, page.height, page.rotation);
  }
  const colors = await sampleColors(tabId, page, rect);
  const fontStyle = span ? await spanFontStyle(tabId, page, span) : { font, bold: style.bold, italic: style.italic };
  font = fontStyle.font;
  const rotation = uprightRotation(page);
  const sideways = rotation % 180 !== 0;
  // Boîte (non pivotée) qui couvre la zone, avec la marge intérieure du texte.
  const w = (sideways ? rect.h : rect.w) + 2 * TEXT_PADDING + 2;
  const h = Math.max(sideways ? rect.w : rect.h, leading ? lines * leading : size * LINE_HEIGHT) + 2 * TEXT_PADDING;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const box: TextAnnotation = createTextBox(page, { x: 0, y: 0 }, "editText", {
    rect: { x: cx - w / 2, y: cy - h / 2, w, h },
    rotation,
    text,
    size,
    font,
    bold: fontStyle.bold,
    italic: fontStyle.italic,
    color: colors.text,
    background: colors.background,
    cover: true,
    align,
    ...(leading ? { leading } : null),
  });
  addAnnotation(tabId, box);
  useApp.setState({ editingId: box.id });
}
