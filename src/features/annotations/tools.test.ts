import { describe, expect, it } from "vitest";
import type { Annotation, MeasureAnnotation } from "../../state/types";
import { erasePaths, hitTest, moveVertex, resamplePath, snapAngle, translateAnnotation, vertexPoints } from "./geometry";
import { annotationLabel, annotationText } from "./labels";
import { measureLabel, measureValue, polygonArea, polygonCentroid, realPerPoint, sanitizeScale, scaleLabel } from "./measure";
import { calloutLine, caretBounds, cloudPath, markPath, toSvgPath } from "./shapes";
import { approxTextWidth, defaultStampSize, stampLayout, stampPdfName } from "./stamps";

const CM = 72 / 2.54;

describe("mesures", () => {
  const scale = { page: 1, pageUnit: "cm" as const, real: 2, realUnit: "m" as const };

  it("convertit les points PDF à l'échelle du plan", () => {
    expect(realPerPoint(scale) * CM).toBeCloseTo(2);
    expect(measureValue("distance", [{ x: 0, y: 0 }, { x: 3 * CM, y: 4 * CM }], scale)).toBeCloseTo(10);
    expect(measureValue("perimeter", [{ x: 0, y: 0 }, { x: CM, y: 0 }, { x: CM, y: CM }], scale)).toBeCloseTo(4);
    // Carré de 2 cm de côté = 4 m × 4 m.
    const square = [{ x: 0, y: 0 }, { x: 2 * CM, y: 0 }, { x: 2 * CM, y: 2 * CM }, { x: 0, y: 2 * CM }];
    expect(measureValue("area", square, scale)).toBeCloseTo(16);
  });

  it("met en forme les libellés selon la langue", () => {
    const a: Pick<MeasureAnnotation, "kind" | "points" | "scale"> = { kind: "distance", points: [{ x: 0, y: 0 }, { x: 1.25 * CM, y: 0 }], scale };
    expect(measureLabel(a, "fr")).toBe("2,5 m");
    expect(measureLabel(a, "en")).toBe("2.5 m");
    expect(measureLabel({ ...a, kind: "area", points: [{ x: 0, y: 0 }, { x: CM, y: 0 }, { x: CM, y: CM }] }, "fr")).toBe("2 m²");
    expect(scaleLabel(scale, "fr")).toBe("1 cm = 2 m");
  });

  it("calcule l'aire et le centre d'un polygone", () => {
    const tri = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 0, y: 6 }];
    expect(polygonArea(tri)).toBe(18);
    expect(polygonArea([...tri].reverse())).toBe(18);
    expect(polygonCentroid(tri)).toEqual({ x: 2, y: 2 });
    expect(polygonCentroid([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 0 }])).toEqual({ x: 4, y: 0 });
  });

  it("rejette les échelles invalides", () => {
    expect(sanitizeScale(null)).toEqual({ page: 1, pageUnit: "cm", real: 1, realUnit: "cm" });
    expect(sanitizeScale({ page: -2, pageUnit: "lieue", real: Infinity, realUnit: "km" })).toEqual({ page: 1, pageUnit: "cm", real: 1, realUnit: "km" });
    expect(sanitizeScale({ page: 2, pageUnit: "in", real: 50, realUnit: "ft" })).toEqual({ page: 2, pageUnit: "in", real: 50, realUnit: "ft" });
    expect(sanitizeScale({ pageUnit: "toString" }).pageUnit).toBe("cm");
  });
});

describe("tracés", () => {
  it("dessine un nuage fermé fait d'arcs", () => {
    const segs = cloudPath([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }], 10);
    expect(segs[0].op).toBe("M");
    expect(segs[segs.length - 1].op).toBe("Z");
    // 320 pt de contour, arcs de 20 pt : 16 arcs de deux courbes.
    expect(segs.filter((s) => s.op === "C")).toHaveLength(32);
    // Les arcs bombent vers l'extérieur : rien n'entre dans le rectangle de plus d'un rayon.
    for (const s of segs) if (s.op === "C") expect(s.p.y >= -10.01 && s.p.y <= 70.01).toBe(true);
  });

  it("place les marques dans leur boîte", () => {
    expect(toSvgPath(markPath("cross", { x: 0, y: 0, w: 10, h: 10 }))).toBe("M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5");
    expect(markPath("dot", { x: 0, y: 0, w: 10, h: 10 })[0]).toEqual({ op: "M", p: { x: 8.2, y: 5 } });
    expect(caretBounds({ x: 10, y: 20 }, 10)).toEqual({ x: 5.8, y: 10, w: 8.4, h: 10 });
  });

  it("relie la pointe d'une légende au côté le plus proche de la boîte", () => {
    const box = { x: 100, y: 100, w: 80, h: 40 };
    expect(calloutLine({ x: 20, y: 120 }, box)).toEqual([{ x: 20, y: 120 }, { x: 100, y: 120 }]);
    expect(calloutLine({ x: 140, y: 20 }, box)).toEqual([{ x: 140, y: 20 }, { x: 140, y: 100 }]);
    expect(calloutLine({ x: 120, y: 120 }, box)).toBeNull();
  });
});

describe("tampons", () => {
  it("dimensionne le tampon selon son libellé", () => {
    const short = defaultStampSize("COPIE");
    const long = defaultStampSize("CONFIDENTIEL");
    expect(long.w).toBeGreaterThan(short.w);
    expect(defaultStampSize("REÇU", "Axel, 13/12/2026 14:05").h).toBeGreaterThan(short.h);
    expect(approxTextWidth("MMM", 10)).toBeGreaterThan(approxTextWidth("III", 10));
  });

  it("garde le texte dans la boîte", () => {
    const rect = { w: 60, h: 30 };
    const layout = stampLayout(rect, "UN TRÈS LONG LIBELLÉ DE TAMPON");
    expect(layout.labelWidth).toBeLessThanOrEqual(rect.w - 2 * layout.border);
    expect(layout.labelBaseline).toBeLessThan(rect.h);
    expect(stampPdfName({ preset: "confidential" })).toBe("Confidential");
    expect(stampPdfName({ preset: "custom" })).toBe("Draft");
  });
});

describe("gomme et sommets", () => {
  it("coupe un tracé en deux là où passe la gomme", () => {
    const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    const out = erasePaths([line], { x: 50, y: -20 }, { x: 50, y: 20 }, 5);
    expect(out).toHaveLength(2);
    expect(Math.max(...out[0].map((p) => p.x))).toBeLessThan(46);
    expect(Math.min(...out[1].map((p) => p.x))).toBeGreaterThan(54);
  });

  it("laisse intacts les tracés que la gomme ne touche pas", () => {
    const paths = [[{ x: 0, y: 0 }, { x: 100, y: 0 }], [{ x: 0, y: 50 }]];
    expect(erasePaths(paths, { x: 0, y: 200 }, { x: 100, y: 200 }, 5)).toBe(paths);
    // Un point isolé sous la gomme disparaît.
    expect(erasePaths(paths, { x: 0, y: 50 }, { x: 0, y: 50 }, 5)).toEqual([paths[0]]);
  });

  it("rééchantillonne un tracé", () => {
    const dense = resamplePath([{ x: 0, y: 0 }, { x: 10, y: 0 }], 2.5);
    expect(dense).toHaveLength(5);
    expect(dense[4]).toEqual({ x: 10, y: 0 });
  });

  it("aligne les traits à 45° avec Maj", () => {
    const p = snapAngle({ x: 0, y: 0 }, { x: 10, y: 1 });
    expect(p.x).toBeCloseTo(Math.hypot(10, 1));
    expect(p.y).toBeCloseTo(0);
    const d = snapAngle({ x: 0, y: 0 }, { x: 10, y: 9 });
    expect(d.x).toBeCloseTo(d.y);
  });

  it("déplace un sommet de polygone ou l'extrémité d'une ligne", () => {
    const poly: Annotation = { id: "p", pageId: "p", type: "polygon", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 10 }], color: "#000", fill: null, width: 1, opacity: 1 };
    expect(vertexPoints(poly)).toHaveLength(3);
    const moved = moveVertex(poly, 2, { x: 5, y: 20 });
    expect(moved.type === "polygon" && moved.points[2]).toEqual({ x: 5, y: 20 });
    const line: Annotation = { id: "l", pageId: "p", type: "line", from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, color: "#000", width: 1, opacity: 1 };
    expect(moveVertex(line, 1, { x: 3, y: 3 })).toMatchObject({ from: { x: 0, y: 0 }, to: { x: 3, y: 3 } });
    expect(vertexPoints({ ...line, type: "arrow" })).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  });

  it("touche les nouvelles annotations au bon endroit", () => {
    const poly: Annotation = { id: "p", pageId: "p", type: "polygon", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], color: "#000", fill: null, width: 1, opacity: 1 };
    expect(hitTest(poly, { x: 100, y: 50 })).toBe(true);
    expect(hitTest(poly, { x: 50, y: 50 })).toBe(false);
    expect(hitTest({ ...poly, fill: "#fff" }, { x: 50, y: 50 })).toBe(true);
    const caret: Annotation = { id: "c", pageId: "p", type: "caret", at: { x: 10, y: 10 }, size: 10, color: "#000" };
    expect(hitTest(caret, { x: 10, y: 5 })).toBe(true);
    const moved = translateAnnotation(caret, 5, 5);
    expect(moved.at).toEqual({ x: 15, y: 15 });
  });
});

describe("libellés", () => {
  it("nomme chaque annotation d'après son outil", () => {
    const base = { id: "a", pageId: "p" };
    expect(annotationLabel({ ...base, type: "strikeout", rects: [], color: "#000", opacity: 1, replace: true })).toBe("annot.replace");
    expect(annotationLabel({ ...base, type: "mark", shape: "check", rect: { x: 0, y: 0, w: 1, h: 1 }, color: "#000", width: 1 })).toBe("annot.check");
    expect(
      annotationLabel({ ...base, type: "measure", kind: "area", points: [], color: "#000", width: 1, opacity: 1, scale: { page: 1, pageUnit: "cm", real: 1, realUnit: "cm" } }),
    ).toBe("annot.measureArea");
    expect(annotationText({ ...base, type: "stamp", rect: { x: 0, y: 0, w: 1, h: 1 }, rotation: 0, preset: "draft", label: "BROUILLON", color: "#000", opacity: 1 })).toBe("BROUILLON");
  });
});

describe("boîte de texte posée d'un clic", () => {
  it("reste dans la page près des bords", async () => {
    const { keepInPage } = await import("./actions");
    const page = { width: 595, height: 842 };
    expect(keepInPage({ x: 540, y: 100, w: 220, h: 20 }, 0, page)).toEqual({ x: 375, y: 100, w: 220, h: 20 });
    expect(keepInPage({ x: -30, y: 835, w: 220, h: 20 }, 0, page)).toEqual({ x: 0, y: 822, w: 220, h: 20 });
    // Boîte pivotée d'un quart de tour : sa hauteur affichée est sa largeur.
    const turned = keepInPage({ x: 300, y: 830, w: 220, h: 20 }, 90, page);
    expect(turned.y + turned.h / 2 + 110).toBeCloseTo(842);
    // Déjà dans la page : inchangée.
    expect(keepInPage({ x: 60, y: 60, w: 220, h: 20 }, 0, page)).toEqual({ x: 60, y: 60, w: 220, h: 20 });
  });
});
