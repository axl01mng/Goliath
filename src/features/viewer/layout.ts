/**
 * Disposition des pages. Les positions sont calculées pour toutes les pages (simple
 * arithmétique) ; seules les pages visibles sont rendues.
 *
 * Les pages sont groupées en rangées : une page par rangée (pages simples), deux pages côte à
 * côte (pages en vis-à-vis), ou la première seule puis par deux (avec page de couverture). En
 * défilement continu, toutes les rangées sont empilées ; en mode « page par page », seule la
 * rangée courante est affichée.
 */
import { CSS_UNITS, clamp, rotatedSize } from "../../lib/geometry";
import type { PageModel } from "../../state/types";

export const PAGE_GAP = 14;
export const SPREAD_GAP = 8;
export const PAGE_MARGIN = 20;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 6;
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6];

/** Défilement continu ou une rangée à la fois. */
export type ScrollMode = "continuous" | "page";
/** Pages simples, deux pages côte à côte, ou deux pages avec page de couverture seule. */
export type SpreadMode = "none" | "pairs" | "cover";

export interface PageBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface RowBox {
  /** Première et dernière page (incluses) de la rangée. */
  first: number;
  last: number;
  top: number;
  height: number;
  width: number;
}

export interface Layout {
  boxes: PageBox[];
  rows: RowBox[];
  /** Rangée de chaque page. */
  rowOf: number[];
  width: number;
  height: number;
}

/** Taille affichée d'une page, en pixels CSS, au zoom indiqué (1 = taille réelle). */
export function pagePixelSize(page: Pick<PageModel, "width" | "height" | "rotation">, zoom: number) {
  const size = rotatedSize(page.width, page.height, page.rotation);
  return { width: Math.round(size.w * zoom * CSS_UNITS), height: Math.round(size.h * zoom * CSS_UNITS) };
}

/** Groupes de pages [première, dernière] de chaque rangée. */
export function spreadRows(count: number, spread: SpreadMode): [number, number][] {
  const rows: [number, number][] = [];
  if (spread === "none") {
    for (let i = 0; i < count; i++) rows.push([i, i]);
    return rows;
  }
  let i = 0;
  if (spread === "cover" && count > 0) {
    rows.push([0, 0]);
    i = 1;
  }
  for (; i < count; i += 2) rows.push([i, Math.min(i + 1, count - 1)]);
  return rows;
}

export function computeLayout(pages: PageModel[], zoom: number, containerWidth: number, spread: SpreadMode = "none"): Layout {
  const sizes = pages.map((p) => pagePixelSize(p, zoom));
  const groups = spreadRows(pages.length, spread);
  const rowWidths = groups.map(([a, b]) => {
    let w = (b - a) * SPREAD_GAP;
    for (let i = a; i <= b; i++) w += sizes[i].width;
    return w;
  });
  const maxWidth = rowWidths.reduce((m, w) => Math.max(m, w), 0);
  const width = Math.max(containerWidth, maxWidth + 2 * PAGE_MARGIN);
  const boxes: PageBox[] = new Array(pages.length);
  const rowOf: number[] = new Array(pages.length);
  const rows: RowBox[] = [];
  let top = PAGE_MARGIN;
  groups.forEach(([a, b], r) => {
    let height = 0;
    for (let i = a; i <= b; i++) height = Math.max(height, sizes[i].height);
    let left = Math.round((width - rowWidths[r]) / 2);
    for (let i = a; i <= b; i++) {
      boxes[i] = { top: top + Math.round((height - sizes[i].height) / 2), left, width: sizes[i].width, height: sizes[i].height };
      rowOf[i] = r;
      left += sizes[i].width + SPREAD_GAP;
    }
    rows.push({ first: a, last: b, top, height, width: rowWidths[r] });
    top += height + PAGE_GAP;
  });
  return { boxes, rows, rowOf, width, height: pages.length ? top - PAGE_GAP + PAGE_MARGIN : 0 };
}

/** Disposition « page par page » : seule la rangée `row` est dans la zone de défilement. */
export function windowLayout(layout: Layout, row: number): Layout {
  const r = layout.rows[clamp(row, 0, layout.rows.length - 1)];
  if (!r) return layout;
  const shift = r.top - PAGE_MARGIN;
  return {
    ...layout,
    boxes: layout.boxes.map((b) => ({ ...b, top: b.top - shift })),
    rows: layout.rows.map((x) => ({ ...x, top: x.top - shift })),
    height: r.height + 2 * PAGE_MARGIN,
  };
}

/** Zoom qui ajuste la rangée la plus large à la largeur, ou la rangée courante entière. */
export function fitZoom(
  pages: PageModel[],
  mode: "width" | "page",
  containerWidth: number,
  containerHeight: number,
  current = 0,
  spread: SpreadMode = "none",
): number {
  if (pages.length === 0 || containerWidth <= 0) return 1;
  const availW = Math.max(50, containerWidth - 2 * PAGE_MARGIN);
  const availH = Math.max(50, containerHeight - 2 * PAGE_MARGIN);
  const groups = spreadRows(pages.length, spread);
  // Dimensions d'une rangée au zoom 1 (en points), écarts fixes en pixels mis de côté.
  const rowSize = ([a, b]: [number, number]) => {
    let w = 0;
    let h = 0;
    for (let i = a; i <= b; i++) {
      const s = rotatedSize(pages[i].width, pages[i].height, pages[i].rotation);
      w += s.w;
      h = Math.max(h, s.h);
    }
    return { w, h, gaps: (b - a) * SPREAD_GAP };
  };
  if (mode === "width") {
    const z = groups.reduce((m, g) => {
      const s = rowSize(g);
      return Math.min(m, (availW - s.gaps) / (s.w * CSS_UNITS));
    }, Infinity);
    return clamp(z, MIN_ZOOM, MAX_ZOOM);
  }
  const index = clamp(current, 0, pages.length - 1);
  const group = groups.find(([a, b]) => index >= a && index <= b) ?? groups[0];
  const s = rowSize(group);
  return clamp(Math.min((availW - s.gaps) / (s.w * CSS_UNITS), availH / (s.h * CSS_UNITS)), MIN_ZOOM, MAX_ZOOM);
}

/** Index de la première rangée dont le bas dépasse `y`. */
export function rowIndexAt(rows: RowBox[], y: number): number {
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].top + rows[mid].height + PAGE_GAP / 2 < y) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo);
}

/** Pages à rendre : celles des rangées qui croisent la zone visible, plus une marge. */
export function visibleRange(layout: Layout, scrollTop: number, viewportHeight: number, overscan = 1): [number, number] {
  const { rows } = layout;
  if (rows.length === 0) return [0, -1];
  const first = rowIndexAt(rows, scrollTop);
  let last = first;
  while (last + 1 < rows.length && rows[last + 1].top < scrollTop + viewportHeight) last++;
  return [rows[Math.max(0, first - overscan)].first, rows[Math.min(rows.length - 1, last + overscan)].last];
}

/** Rangée courante : celle qui occupe la plus grande hauteur visible (la première en cas d'égalité). */
export function currentRowIndex(layout: Layout, scrollTop: number, viewportHeight: number): number {
  const { rows } = layout;
  if (rows.length === 0) return 0;
  const bottom = scrollTop + viewportHeight;
  const first = rowIndexAt(rows, scrollTop);
  let best = first;
  let bestVisible = -1;
  for (let i = first; i < rows.length && rows[i].top < bottom; i++) {
    const row = rows[i];
    const visible = Math.min(bottom, row.top + row.height) - Math.max(scrollTop, row.top);
    if (visible > bestVisible + 0.5) {
      best = i;
      bestVisible = visible;
    }
  }
  return best;
}

/** Page courante : la première page de la rangée la plus visible. */
export function currentPageIndex(layout: Layout, scrollTop: number, viewportHeight: number): number {
  if (layout.rows.length === 0) return 0;
  return layout.rows[currentRowIndex(layout, scrollTop, viewportHeight)].first;
}

/** Page sous un point de la zone de contenu (ou la plus proche sur la rangée). */
export function pageAt(layout: Layout, x: number, y: number): number {
  if (layout.rows.length === 0) return -1;
  const row = layout.rows[rowIndexAt(layout.rows, y)];
  let best = row.first;
  let bestDist = Infinity;
  for (let i = row.first; i <= row.last; i++) {
    const b = layout.boxes[i];
    const d = x < b.left ? b.left - x : x > b.left + b.width ? x - b.left - b.width : 0;
    if (d < bestDist) {
      best = i;
      bestDist = d;
    }
  }
  return best;
}

/** Page atteinte en avançant (1) ou reculant (-1) d'une rangée. */
export function stepPage(count: number, current: number, spread: SpreadMode, direction: 1 | -1): number {
  if (count === 0) return 0;
  const groups = spreadRows(count, spread);
  const row = groups.findIndex(([a, b]) => current >= a && current <= b);
  const target = clamp((row < 0 ? 0 : row) + direction, 0, groups.length - 1);
  return groups[target][0];
}

export function nextZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((z) => z > zoom + 0.001) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.001) ?? MIN_ZOOM;
}

export const clampZoom = (z: number) => clamp(z, MIN_ZOOM, MAX_ZOOM);
