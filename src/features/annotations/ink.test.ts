import { afterEach, describe, expect, it } from "vitest";
import { usePrefs } from "../../state/prefs";
import type { InkAnnotation, InkPoint } from "../../state/types";
import { annotationBounds, erasePaths, scaleToRect, translateAnnotation } from "./geometry";
import { hasPressure, inkOutline, inkWidth, simplifyInk, smoothPressure } from "./ink";
import { isEraserEnd, isPalm, resetPen } from "./pen";
import type { PathSeg } from "./shapes";

/** Nombre de tours du contour autour d'un point (règle « nonzero »). */
function winding(segs: PathSeg[], x: number, y: number): number {
  let total = 0;
  let start = { x: 0, y: 0 };
  let at = start;
  const line = (b: { x: number; y: number }) => {
    if (at.y <= y !== b.y <= y && at.x + ((y - at.y) / (b.y - at.y)) * (b.x - at.x) > x) total += b.y > at.y ? 1 : -1;
    at = b;
  };
  for (const s of segs) {
    if (s.op === "M") start = at = s.p;
    else if (s.op === "L") line(s.p);
    else if (s.op === "Z") line(start);
    else {
      const a = at;
      for (let k = 1; k <= 8; k++) {
        const t = k / 8, u = 1 - t;
        line({ x: u ** 3 * a.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t ** 3 * s.p.x, y: u ** 3 * a.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t ** 3 * s.p.y });
      }
    }
  }
  return total;
}

const ink = (paths: InkPoint[][], width = 4): InkAnnotation => ({ id: "i", pageId: "p", type: "ink", paths, color: "#000000", width, opacity: 1 });

describe("trait de stylet", () => {
  it("suit la pression, et garde l'épaisseur choisie à mi-pression", () => {
    expect(inkWidth(4, undefined)).toBe(4);
    expect(inkWidth(4, 0.5)).toBe(4);
    expect(inkWidth(4, 0)).toBeCloseTo(1.2);
    expect(inkWidth(4, 5)).toBeCloseTo(6.8);
    expect(smoothPressure(undefined, 0.2)).toBe(0.2);
    expect(smoothPressure(0.2, 1)).toBeCloseTo(0.52);
  });

  it("s'élargit le long du tracé, avec des bouts ronds", () => {
    const segs = inkOutline([{ x: 0, y: 0, p: 0 }, { x: 50, y: 0, p: 0.5 }, { x: 100, y: 0, p: 1 }], 10);
    const covers = (x: number, y: number) => winding(segs, x, y) !== 0;
    expect([covers(5, 1.4), covers(5, 3)]).toEqual([true, false]);
    expect([covers(95, 7.5), covers(95, 9)]).toEqual([true, false]);
    expect([covers(107, 0), covers(110, 0), covers(-1, 0), covers(-3, 0)]).toEqual([true, false, true, false]);
  });

  it("ne laisse aucun trou dans une boucle ni dans un virage serré", () => {
    const loop: InkPoint[] = Array.from({ length: 40 }, (_, i) => ({ x: 50 + 20 * Math.cos(i / 5), y: 50 + 20 * Math.sin(i / 5) + i * 0.3, p: 0.3 + (i % 10) / 15 }));
    const zigzag: InkPoint[] = [{ x: 0, y: 0, p: 0.8 }, { x: 30, y: 0, p: 0.9 }, { x: 2, y: 3, p: 0.9 }, { x: 30, y: 8, p: 0.4 }];
    for (const path of [loop, zigzag]) {
      const segs = inkOutline(path, 6);
      // La plume passe par les milieux des points : ils sont tous couverts.
      for (let i = 1; i < path.length - 1; i++) {
        const m = { x: (path[i].x + path[i + 1].x) / 2, y: (path[i].y + path[i + 1].y) / 2 };
        expect(winding(segs, m.x + 0.01, m.y + 0.01), `point ${i}`).toBeGreaterThan(0);
      }
    }
    expect(winding(inkOutline([{ x: 5, y: 5, p: 1 }], 4), 5.5, 5.5)).toBe(1);
    expect(inkOutline([], 4)).toEqual([]);
  });

  it("garde les variations de pression en s'allégeant", () => {
    const straight: InkPoint[] = Array.from({ length: 50 }, (_, i) => ({ x: i, y: 0, p: i === 25 ? 1 : 0.2 }));
    const light = simplifyInk(straight, 4);
    expect(light.length).toBeLessThan(8);
    expect(light.some((p) => p.p === 1)).toBe(true);
    // Stylet sans capteur : pression constante, trait ordinaire.
    expect(hasPressure(simplifyInk(straight.map((p) => ({ ...p, p: 0.5 })), 4))).toBe(false);
    expect(simplifyInk([{ x: 1, y: 1 }], 4)).toEqual([{ x: 1, y: 1 }]);
  });

  it("garde la pression quand on déplace, redimensionne ou gomme", () => {
    const a = ink([[{ x: 0, y: 0, p: 0.2 }, { x: 100, y: 0, p: 1 }]]);
    expect(translateAnnotation(a, 5, 5)).toMatchObject({ paths: [[{ x: 5, y: 5, p: 0.2 }, { x: 105, y: 5, p: 1 }]] });
    expect(scaleToRect(a, { x: 0, y: 0, w: 100, h: 10 }, { x: 0, y: 0, w: 50, h: 10 }).paths[0][1]).toEqual({ x: 50, y: 0, p: 1 });
    const cut = erasePaths(a.paths, { x: 50, y: 0 }, { x: 50, y: 0 }, 5, 4);
    expect(cut).toHaveLength(2);
    expect(cut[0][cut[0].length - 1].p).toBeCloseTo(0.56, 1);
    expect(annotationBounds(a).h).toBeCloseTo(6.8);
    expect(annotationBounds(ink([[{ x: 0, y: 0 }, { x: 9, y: 0 }]])).h).toBe(4);
  });
});

describe("doigts, paume et gomme", () => {
  const touch = (size: number) => ({ pointerType: "touch", width: size, height: size });
  afterEach(() => {
    resetPen();
    usePrefs.setState({ palmRejection: true });
  });

  it("écarte la paume, pas le doigt", () => {
    expect(isPalm(touch(20))).toBe(false);
    expect(isPalm(touch(90))).toBe(true);
    expect(isPalm({ ...touch(90), pointerType: "pen" })).toBe(false);
    usePrefs.setState({ palmRejection: false });
    expect(isPalm(touch(90))).toBe(false);
  });

  it("reconnaît le stylet retourné", () => {
    expect(isEraserEnd({ pointerType: "pen", button: 5, buttons: 32 })).toBe(true);
    expect(isEraserEnd({ pointerType: "pen", button: 0, buttons: 1 })).toBe(false);
    expect(isEraserEnd({ pointerType: "mouse", button: 5, buttons: 32 })).toBe(false);
  });
});
