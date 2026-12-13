import { describe, expect, it } from "vitest";
import { blankPage } from "../pages/pageOps";
import {
  computeLayout,
  currentPageIndex,
  fitZoom,
  nextZoom,
  PAGE_GAP,
  PAGE_MARGIN,
  pageAt,
  SPREAD_GAP,
  spreadRows,
  stepPage,
  visibleRange,
  windowLayout,
} from "./layout";

const pages = Array.from({ length: 300 }, () => blankPage(612, 792));

describe("disposition des pages", () => {
  it("empile les pages et centre les plus étroites", () => {
    const mixed = [blankPage(612, 792), { ...blankPage(612, 792), rotation: 90 as const }];
    const layout = computeLayout(mixed, 1, 800);
    expect(layout.boxes[0]).toEqual({ top: PAGE_MARGIN, left: Math.round((1096 - 816) / 2), width: 816, height: 1056 });
    expect(layout.boxes[1].width).toBe(1056);
    expect(layout.width).toBe(1056 + 2 * PAGE_MARGIN);
  });

  it("ne rend que les pages visibles d'un long document", () => {
    const layout = computeLayout(pages, 1, 1200);
    const [first, last] = visibleRange(layout, layout.boxes[150].top + 10, 900, 1);
    expect(first).toBe(149);
    expect(last).toBeLessThanOrEqual(152);
    expect(currentPageIndex(layout, layout.boxes[42].top, 900)).toBe(42);
  });

  it("prend pour page courante la plus visible", () => {
    const layout = computeLayout(pages, 1, 1200);
    const box = layout.boxes[10];
    // 200 px de la page 10 visibles, puis 700 px de la page 11 : la 11 est la page courante.
    expect(currentPageIndex(layout, box.top + box.height - 200, 900)).toBe(11);
    // 700 px de la page 10 visibles : elle reste la page courante.
    expect(currentPageIndex(layout, box.top + box.height - 700, 900)).toBe(10);
    // Plusieurs pages entières à l'écran (petit zoom) : la première.
    const small = computeLayout(pages, 0.25, 1200);
    expect(currentPageIndex(small, 0, 2000)).toBe(0);
  });

  it("calcule les zooms d'ajustement", () => {
    const width = fitZoom(pages, "width", 856, 600);
    expect(width).toBeCloseTo(1);
    const page = fitZoom(pages, "page", 2000, 1096);
    expect(page).toBeCloseTo(1);
  });

  it("passe d'un palier de zoom au suivant", () => {
    expect(nextZoom(1, 1)).toBe(1.1);
    expect(nextZoom(1, -1)).toBe(0.9);
    expect(nextZoom(1.05, -1)).toBe(1);
    expect(nextZoom(4, 1)).toBe(5);
    expect(nextZoom(6, 1)).toBe(6);
    expect(nextZoom(0.25, -1)).toBe(0.25);
  });

  it("regroupe les pages deux par deux, avec ou sans couverture", () => {
    expect(spreadRows(5, "none")).toEqual([[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]]);
    expect(spreadRows(5, "pairs")).toEqual([[0, 1], [2, 3], [4, 4]]);
    expect(spreadRows(5, "cover")).toEqual([[0, 0], [1, 2], [3, 4]]);
    expect(spreadRows(0, "cover")).toEqual([]);
  });

  it("place deux pages côte à côte sur une rangée", () => {
    const layout = computeLayout(pages.slice(0, 4), 1, 800, "pairs");
    expect(layout.rows).toHaveLength(2);
    const [a, b] = layout.boxes;
    expect(a.top).toBe(b.top);
    expect(b.left).toBe(a.left + a.width + SPREAD_GAP);
    expect(layout.width).toBe(2 * 816 + SPREAD_GAP + 2 * PAGE_MARGIN);
    expect(layout.boxes[2].top).toBe(PAGE_MARGIN + 1056 + PAGE_GAP);
    // Le point au milieu de la page de droite désigne la page 1, l'espace entre rangées la plus proche.
    expect(pageAt(layout, b.left + 10, b.top + 10)).toBe(1);
    expect(currentPageIndex(layout, layout.boxes[2].top, 900)).toBe(2);
  });

  it("n'affiche qu'une rangée en mode page par page", () => {
    const full = computeLayout(pages.slice(0, 10), 1, 1200);
    const single = windowLayout(full, 3);
    expect(single.boxes[3].top).toBe(PAGE_MARGIN);
    expect(single.height).toBe(1056 + 2 * PAGE_MARGIN);
  });

  it("avance d'une rangée à la fois", () => {
    expect(stepPage(10, 3, "none", 1)).toBe(4);
    expect(stepPage(10, 3, "pairs", 1)).toBe(4);
    expect(stepPage(10, 2, "pairs", 1)).toBe(4);
    expect(stepPage(10, 3, "cover", -1)).toBe(1);
    expect(stepPage(10, 2, "cover", -1)).toBe(0);
    expect(stepPage(10, 1, "cover", -1)).toBe(0);
    expect(stepPage(10, 9, "none", 1)).toBe(9);
  });
});
