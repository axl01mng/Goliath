import { describe, expect, it } from "vitest";
import { bookletSides, planSheets, POSTER_OVERLAP, sheetCount, type Sheet } from "./sheets";

const A4 = { w: 595.28, h: 841.89 };
const tall = (n: number) => Array.from({ length: n }, () => A4);
const inside = (s: Sheet) => s.items.every((i) => i.clip.x >= -1e-6 && i.clip.y >= -1e-6 && i.clip.x + i.clip.w <= s.w + 1e-6 && i.clip.y + i.clip.h <= s.h + 1e-6);

describe("disposition des feuilles", () => {
  it("le livret plié se lit dans l'ordre", () => {
    expect(bookletSides(8)).toEqual([[7, 0], [1, 6], [5, 2], [3, 4]]);
    expect(bookletSides(5)).toEqual([[null, 0], [1, null], [null, 2], [3, 4]]);
    // Plié : chaque page paire est au dos de l'impaire d'avant, sur la même feuille.
    for (const count of [4, 12, 20]) {
      const sides = bookletSides(count);
      for (let s = 0; s < sides.length; s += 2) {
        const [front, back] = [sides[s], sides[s + 1]];
        expect(back[0]).toBe(front[1]! + 1);
        expect(back[1]).toBe(front[0]! - 1);
      }
      expect(sides.flat().sort((a, b) => a! - b!)).toEqual(Array.from({ length: count }, (_, i) => i));
    }
  });

  it("deux pages debout tiennent sur une feuille couchée, et l'inverse", () => {
    const [sheet] = planSheets(tall(3), "two", A4);
    expect(sheet.w).toBeGreaterThan(sheet.h);
    expect(sheet.items.map((i) => i.page)).toEqual([0, 1]);
    expect(sheet.items[1].x).toBeGreaterThan(sheet.w / 2);
    const [slides] = planSheets(tall(2).map(({ w, h }) => ({ w: h, h: w })), "two", A4);
    expect(slides.h).toBeGreaterThan(slides.w);
    expect(slides.items[1].y).toBeGreaterThan(slides.h / 2);
  });

  it("ne déforme ni ne coupe les pages", () => {
    for (const layout of ["two", "four", "booklet"] as const) {
      for (const sheet of planSheets([A4, { w: 960, h: 540 }, A4, A4, { w: 400, h: 400 }], layout, A4)) {
        expect(inside(sheet)).toBe(true);
        for (const i of sheet.items) expect(i.clip).toEqual({ x: i.x, y: i.y, w: i.w, h: i.h });
      }
    }
    expect(planSheets(tall(9), "four", A4).map((s) => s.items.length)).toEqual([4, 4, 1]);
  });

  it("les feuilles d'une affiche se recouvrent d'un centimètre et montrent toute la page", () => {
    for (const [layout, n] of [["poster2", 2], ["poster4", 4], ["poster9", 9]] as const) {
      for (const size of [A4, { w: A4.h, h: A4.w }]) {
        const sheets = planSheets([size], layout, A4);
        expect(sheets).toHaveLength(n);
        expect(new Set(sheets.map((s) => s.tile)).size).toBe(n);
        expect(sheets.every(inside)).toBe(true);
        // Partie de l'affiche montrée par chaque feuille.
        const shown = sheets.map(({ items: [i] }) => ({ x0: i.clip.x - i.x, y0: i.clip.y - i.y, x1: i.clip.x - i.x + i.clip.w, y1: i.clip.y - i.y + i.clip.h }));
        const { w, h } = sheets[0].items[0];
        expect(Math.min(...shown.map((s) => s.x0))).toBeLessThanOrEqual(1e-6);
        expect(Math.min(...shown.map((s) => s.y0))).toBeLessThanOrEqual(1e-6);
        expect(Math.max(...shown.map((s) => s.x1))).toBeGreaterThanOrEqual(w - 1e-6);
        expect(Math.max(...shown.map((s) => s.y1))).toBeGreaterThanOrEqual(h - 1e-6);
        const next = shown.find((s) => s !== shown[0] && (s.x0 > shown[0].x0) !== (s.y0 > shown[0].y0))!;
        expect(next.x0 > shown[0].x0 ? shown[0].x1 - next.x0 : shown[0].y1 - next.y0).toBeCloseTo(POSTER_OVERLAP, 6);
      }
    }
    // Une affiche de deux feuilles A4 est proche du format A3.
    const [{ items: [a3] }] = planSheets([A4], "poster2", A4);
    expect(a3.w / A4.w).toBeGreaterThan(1.25);
  });

  it("compte les feuilles", () => {
    expect((["single", "two", "four", "booklet", "poster9"] as const).map((l) => sheetCount(9, l))).toEqual([9, 5, 3, 3, 81]);
  });
});
