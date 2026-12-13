import { describe, expect, it } from "vitest";
import { blankPage } from "../pages/pageOps";
import { computeLayout, currentPageIndex, fitZoom, nextZoom, PAGE_MARGIN, visibleRange } from "./layout";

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
    const [first, last] = visibleRange(layout.boxes, layout.boxes[150].top + 10, 900, 1);
    expect(first).toBe(149);
    expect(last).toBeLessThanOrEqual(152);
    expect(currentPageIndex(layout.boxes, layout.boxes[42].top, 900)).toBe(42);
  });

  it("prend pour page courante la plus visible", () => {
    const layout = computeLayout(pages, 1, 1200);
    const box = layout.boxes[10];
    // 200 px de la page 10 visibles, puis 700 px de la page 11 : la 11 est la page courante.
    expect(currentPageIndex(layout.boxes, box.top + box.height - 200, 900)).toBe(11);
    // 700 px de la page 10 visibles : elle reste la page courante.
    expect(currentPageIndex(layout.boxes, box.top + box.height - 700, 900)).toBe(10);
    // Plusieurs pages entières à l'écran (petit zoom) : la première.
    const small = computeLayout(pages, 0.25, 1200);
    expect(currentPageIndex(small.boxes, 0, 2000)).toBe(0);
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
    expect(nextZoom(4, 1)).toBe(4);
    expect(nextZoom(0.25, -1)).toBe(0.25);
  });
});
