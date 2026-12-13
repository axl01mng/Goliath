import { describe, expect, it } from "vitest";
import { baseToDisplay, displayRectToBase, displayToBase, mergeLineRects, normalizeRotation, simplifyPath } from "../../lib/geometry";
import type { Annotation, Rotation } from "../../state/types";
import { applyMatrix, boxLocalMatrix, rotatedBounds } from "../export/coords";
import { annotationBounds, hitTest, resizeBox, resizeRotatedBox, scaleToRect, translateAnnotation } from "./geometry";

const rect: Annotation = { id: "r", pageId: "p", type: "rect", rect: { x: 10, y: 10, w: 100, h: 50 }, color: "#000", fill: null, width: 2, opacity: 1 };

describe("rotations de page", () => {
  it("passe de l'espace de base à l'affichage et inversement", () => {
    for (const r of [0, 90, 180, 270] as Rotation[]) {
      const p = { x: 12, y: 34 };
      const d = baseToDisplay(p, 200, 300, r);
      expect(displayToBase(d, 200, 300, r)).toEqual(p);
    }
    expect(baseToDisplay({ x: 0, y: 0 }, 200, 300, 90)).toEqual({ x: 300, y: 0 });
    expect(displayRectToBase({ x: 0, y: 0, w: 300, h: 200 }, 200, 300, 90)).toEqual({ x: 0, y: 0, w: 200, h: 300 });
  });

  it("normalise les angles", () => {
    expect([-90, 450, 180, 360, 89].map(normalizeRotation)).toEqual([270, 90, 180, 0, 90]);
  });
});

describe("boîtes pivotées", () => {
  it("place l'origine locale en bas à gauche de la boîte", () => {
    const r = { x: 10, y: 20, w: 40, h: 10 };
    const m0 = boxLocalMatrix(r, 0);
    expect(applyMatrix(m0, { x: 0, y: 0 })).toEqual({ x: 10, y: 30 });
    expect(applyMatrix(m0, { x: 40, y: 10 })).toEqual({ x: 50, y: 20 });
    // 90° horaire : le texte descend ; la boîte occupe 10×40 autour du même centre.
    const m90 = boxLocalMatrix(r, 90);
    const bounds = rotatedBounds(r, 90);
    expect(bounds).toEqual({ x: 25, y: 5, w: 10, h: 40 });
    const o = applyMatrix(m90, { x: 0, y: 0 });
    expect(o.x).toBeCloseTo(25);
    expect(o.y).toBeCloseTo(5);
  });

  it("redimensionne une boîte pivotée en gardant le côté opposé fixe", () => {
    const r = { x: 0, y: 0, w: 40, h: 20 };
    // Boîte pivotée de 90° : la poignée « e » (bord droit local) est en bas à l'écran.
    const out = resizeRotatedBox(r, 90, "e", 0, 10);
    expect(out.w).toBeCloseTo(50);
    expect(out.h).toBeCloseTo(20);
    const before = rotatedBounds(r, 90);
    const after = rotatedBounds(out, 90);
    expect(after.y).toBeCloseTo(before.y);
    expect(after.h).toBeCloseTo(before.h + 10);
  });
});

describe("annotations", () => {
  it("calcule l'emprise en tenant compte du trait", () => {
    expect(annotationBounds(rect)).toEqual({ x: 9, y: 9, w: 102, h: 52 });
  });

  it("détecte le contour d'un rectangle vide mais pas son centre", () => {
    expect(hitTest(rect, { x: 10, y: 30 })).toBe(true);
    expect(hitTest(rect, { x: 60, y: 35 })).toBe(false);
    expect(hitTest({ ...rect, fill: "#fff" } as Annotation, { x: 60, y: 35 })).toBe(true);
  });

  it("déplace et redimensionne", () => {
    const moved = translateAnnotation(rect, 5, -5);
    expect(moved.type === "rect" && moved.rect).toEqual({ x: 15, y: 5, w: 100, h: 50 });
    const ink: Annotation = { id: "i", pageId: "p", type: "ink", paths: [[{ x: 0, y: 0 }, { x: 10, y: 10 }]], color: "#000", width: 1, opacity: 1 };
    const scaled = scaleToRect(ink, { x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: 20, h: 5 });
    expect(scaled.type === "ink" && scaled.paths[0][1]).toEqual({ x: 20, y: 5 });
  });

  it("respecte la taille minimale et les proportions", () => {
    expect(resizeBox({ x: 0, y: 0, w: 20, h: 20 }, "w", 30, 0)).toEqual({ x: 14, y: 0, w: 6, h: 20 });
    const kept = resizeBox({ x: 0, y: 0, w: 40, h: 20 }, "se", 40, 0, true);
    expect(kept).toEqual({ x: 0, y: 0, w: 80, h: 40 });
  });
});

describe("utilitaires de tracé", () => {
  it("fusionne les rectangles d'une même ligne", () => {
    const merged = mergeLineRects([
      { x: 0, y: 0, w: 10, h: 10 },
      { x: 11, y: 0.5, w: 10, h: 10 },
      { x: 0, y: 30, w: 10, h: 10 },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0].w).toBeCloseTo(21);
  });

  it("simplifie un tracé presque droit", () => {
    const pts = Array.from({ length: 50 }, (_, i) => ({ x: i, y: i % 2 ? 0.1 : 0 }));
    const simple = simplifyPath(pts, 0.5);
    expect(simple).toEqual([{ x: 0, y: 0 }, { x: 49, y: 0.1 }]);
  });
});
