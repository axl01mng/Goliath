import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { openPdf } from "../../test/pdfFixtures";
import { paperSize } from "./newDocument";
import { MM, ruledPdf, RULINGS, rulingLayers } from "./paper";

const a4 = paperSize("a4", "portrait");
const ys = (layer: { lines: number[][] }) => layer.lines.filter(([x1, y1, x2, y2]) => y1 === y2 && x1 !== x2).map((l) => l[1]);
const xs = (layer: { lines: number[][] }) => layer.lines.filter(([x1, , x2]) => x1 === x2).map((l) => l[0]).sort((a, b) => a - b);
const gaps = (list: number[]) => [...new Set(list.slice(1).map((v, i) => ((v - list[i]) / MM).toFixed(2)))];

describe("papiers d'école", () => {
  it("les grands carreaux ont 8 mm, avec trois interlignes de 2 mm", () => {
    const [fine, strong, margin] = rulingLayers("seyes", a4.w, a4.h);
    expect(gaps(ys(strong))).toEqual(["8.00"]);
    expect(gaps(xs(strong))).toEqual(["8.00"]);
    expect(gaps([...ys(strong), ...ys(fine)].sort((a, b) => a - b))).toEqual(["2.00"]);
    expect(xs(margin)[0] / MM).toBeCloseTo(35, 6);
    // La marge tombe sur une ligne verticale.
    expect(xs(strong).some((x) => Math.abs(x - 35 * MM) < 1e-6)).toBe(true);
    expect(gaps(ys(rulingLayers("seyesLarge", a4.w, a4.h)[1]))).toEqual(["12.00"]);
  });

  it("le papier millimétré a des centimètres entiers, centrés", () => {
    const [, , strong] = rulingLayers("millimetre", a4.w, a4.h);
    const x = xs(strong);
    expect(gaps(x)).toEqual(["10.00"]);
    expect(x[0]).toBeCloseTo(a4.w - x[x.length - 1], 6);
    expect(rulingLayers("millimetre", a4.w, a4.h).reduce((s, l) => s + l.lines.length, 0)).toBe(190 + 1 + (280 + 1));
  });

  it("chaque portée a cinq lignes", () => {
    const [music] = rulingLayers("music", a4.w, a4.h);
    expect(music.lines.length % 5).toBe(0);
    expect(music.lines.every(([, y]) => y > 0 && y < a4.h)).toBe(true);
  });

  it("toutes les réglures restent dans la page, dans tous les formats", () => {
    for (const format of ["a5", "a4", "a3"] as const) {
      for (const orientation of ["portrait", "landscape"] as const) {
        const { w, h } = paperSize(format, orientation);
        for (const kind of RULINGS) {
          for (const { lines } of rulingLayers(kind, w, h)) for (const [x1, y1, x2, y2] of lines) expect(Math.min(x1, y1, x2, y2) >= -1e-6 && Math.max(x1, x2) <= w + 1e-6 && Math.max(y1, y2) <= h + 1e-6).toBe(true);
        }
      }
    }
  });

  it("le PDF est léger et lisible", async () => {
    const one = await ruledPdf("seyes", a4.w, a4.h, 1);
    const many = await ruledPdf("seyes", a4.w, a4.h, 200);
    expect((await PDFDocument.load(many)).getPageCount()).toBe(200);
    expect(many.length - one.length).toBeLessThan(40_000);
    const pdf = await openPdf(many);
    expect((await (await pdf.getPage(200)).getOperatorList()).fnArray.length).toBeGreaterThan(5);
    await pdf.loadingTask.destroy();
  });
});
