/**
 * Disposition des pages en défilement continu. Les positions sont calculées pour toutes les
 * pages (simple arithmétique) ; seules les pages visibles sont rendues.
 */
import { CSS_UNITS, clamp, rotatedSize } from "../../lib/geometry";
import type { PageModel } from "../../state/types";

export const PAGE_GAP = 14;
export const PAGE_MARGIN = 20;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

export interface PageBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Layout {
  boxes: PageBox[];
  width: number;
  height: number;
}

/** Taille affichée d'une page, en pixels CSS, au zoom indiqué (1 = taille réelle). */
export function pagePixelSize(page: Pick<PageModel, "width" | "height" | "rotation">, zoom: number) {
  const size = rotatedSize(page.width, page.height, page.rotation);
  return { width: Math.round(size.w * zoom * CSS_UNITS), height: Math.round(size.h * zoom * CSS_UNITS) };
}

export function computeLayout(pages: PageModel[], zoom: number, containerWidth: number): Layout {
  const sizes = pages.map((p) => pagePixelSize(p, zoom));
  const maxWidth = sizes.reduce((m, s) => Math.max(m, s.width), 0);
  const width = Math.max(containerWidth, maxWidth + 2 * PAGE_MARGIN);
  let top = PAGE_MARGIN;
  const boxes = sizes.map((s) => {
    const box = { top, left: Math.round((width - s.width) / 2), width: s.width, height: s.height };
    top += s.height + PAGE_GAP;
    return box;
  });
  return { boxes, width, height: pages.length ? top - PAGE_GAP + PAGE_MARGIN : 0 };
}

/** Zoom qui ajuste la page la plus large à la largeur, ou la page courante entière. */
export function fitZoom(
  pages: PageModel[],
  mode: "width" | "page",
  containerWidth: number,
  containerHeight: number,
  current = 0,
): number {
  if (pages.length === 0 || containerWidth <= 0) return 1;
  const availW = Math.max(50, containerWidth - 2 * PAGE_MARGIN);
  const availH = Math.max(50, containerHeight - 2 * PAGE_MARGIN);
  const widest = pages.reduce((m, p) => Math.max(m, rotatedSize(p.width, p.height, p.rotation).w), 0);
  const byWidth = availW / (widest * CSS_UNITS);
  if (mode === "width") return clamp(byWidth, MIN_ZOOM, MAX_ZOOM);
  const page = pages[clamp(current, 0, pages.length - 1)];
  const size = rotatedSize(page.width, page.height, page.rotation);
  return clamp(Math.min(availW / (size.w * CSS_UNITS), availH / (size.h * CSS_UNITS)), MIN_ZOOM, MAX_ZOOM);
}

/** Index de la première page dont le bas dépasse `y`. */
export function pageIndexAt(boxes: PageBox[], y: number): number {
  let lo = 0;
  let hi = boxes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (boxes[mid].top + boxes[mid].height + PAGE_GAP / 2 < y) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo);
}

/** Pages à rendre : celles qui croisent la zone visible, plus une marge. */
export function visibleRange(boxes: PageBox[], scrollTop: number, viewportHeight: number, overscan = 1): [number, number] {
  if (boxes.length === 0) return [0, -1];
  const first = pageIndexAt(boxes, scrollTop);
  let last = first;
  while (last + 1 < boxes.length && boxes[last + 1].top < scrollTop + viewportHeight) last++;
  return [Math.max(0, first - overscan), Math.min(boxes.length - 1, last + overscan)];
}

/** Page « courante » : celle qui occupe le plus le tiers supérieur de la vue. */
/** Page courante : celle qui occupe la plus grande hauteur visible (la première en cas d'égalité). */
export function currentPageIndex(boxes: PageBox[], scrollTop: number, viewportHeight: number): number {
  if (boxes.length === 0) return 0;
  const bottom = scrollTop + viewportHeight;
  const first = pageIndexAt(boxes, scrollTop);
  let best = first;
  let bestVisible = -1;
  for (let i = first; i < boxes.length && boxes[i].top < bottom; i++) {
    const box = boxes[i];
    const visible = Math.min(bottom, box.top + box.height) - Math.max(scrollTop, box.top);
    if (visible > bestVisible + 0.5) {
      best = i;
      bestVisible = visible;
    }
  }
  return best;
}

export function nextZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((z) => z > zoom + 0.001) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.001) ?? MIN_ZOOM;
}

export const clampZoom = (z: number) => clamp(z, MIN_ZOOM, MAX_ZOOM);
