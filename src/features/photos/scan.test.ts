import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { Point } from "../../state/types";
import { cleanUp, detectPage, FULL_QUAD, orderCorners, pageRatio, pageShape, renderPage, straighten, turnQuad, validQuad, type Quad, type RgbaImage } from "./scan";
import { photosToPdf } from "./toPdf";

const inside = (q: Point[], p: Point) =>
  q.every((a, i) => {
    const b = q[(i + 1) % q.length];
    return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= 0;
  });

/** Photo de synthèse : feuille claire avec des « lignes de texte », sur un fond coloré et bruité. */
function photo(w: number, h: number, quad: Quad | null, back: [number, number, number] = [130, 90, 60], light = (_x: number, _y: number) => 1): RgbaImage {
  const px = quad?.map((p) => ({ x: p.x * w, y: p.y * h }));
  const data = new Uint8ClampedArray(w * h * 4);
  let seed = 3;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const noise = (seed / 0x7fffffff - 0.5) * 12;
      const onPage = !px || inside(px, { x, y });
      const text = onPage && y % 14 < 2 && x % 40 < 28;
      const c = onPage ? (text ? [40, 40, 60] : [238, 232, 214]) : back;
      for (let k = 0; k < 3; k++) data[i + k] = c[k] * light(x / w, y / h) + noise;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

const near = (a: Quad, b: Quad, tolerance: number) => a.every((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y) < tolerance);
const at = (img: RgbaImage, x: number, y: number) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];

describe("recherche de la feuille", () => {
  const quad: Quad = [{ x: 0.2, y: 0.15 }, { x: 0.82, y: 0.1 }, { x: 0.9, y: 0.88 }, { x: 0.1, y: 0.84 }];

  it("trouve une feuille en perspective", () => {
    const found = detectPage(photo(360, 480, quad));
    expect(found).not.toBeNull();
    expect(near(found!, quad, 0.015)).toBe(true);
  });

  it("résiste à une lumière inégale et à un fond clair", () => {
    const found = detectPage(photo(360, 480, quad, [168, 166, 160], (x, y) => 1 - 0.4 * Math.hypot(x, y)));
    expect(found && near(found, quad, 0.02)).toBe(true);
  });

  it("accepte une feuille coupée par le bord de la photo", () => {
    const cut: Quad = [{ x: -0.1, y: 0.1 }, { x: 0.85, y: 0.14 }, { x: 0.88, y: 1.2 }, { x: -0.1, y: 1.2 }];
    const found = detectPage(photo(360, 480, cut));
    expect(found![1].x).toBeCloseTo(0.85, 1);
    expect(found![2].y).toBeGreaterThan(0.98);
    expect(found![3].x).toBeLessThan(0.02);
  });

  it("ne trouve rien sans bords visibles", () => {
    expect(detectPage(photo(360, 480, null))).toBeNull();
    expect(detectPage(photo(40, 40, null))).toBeNull();
  });

  it("range les coins et refuse les formes croisées", () => {
    const [a, b, c, d] = quad;
    expect(orderCorners([c, a, d, b])).toEqual(quad);
    expect(validQuad(quad)).toBe(true);
    expect(validQuad([a, c, b, d])).toBe(false);
    expect(validQuad([a, a, b, c])).toBe(false);
  });
});

describe("redressement", () => {
  it("retrouve les proportions d'une feuille A4 photographiée de biais", () => {
    // Feuille 210 × 297 inclinée, vue par un appareil de focale 1,1 × grand côté.
    const [w, h, f] = [3000, 4000, 4400];
    const tilt = 0.5, turn = 0.2;
    const quad = [[-105, -148.5], [105, -148.5], [105, 148.5], [-105, 148.5]].map(([x, y]) => {
      const [x1, y1] = [x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn)];
      const [y2, z2] = [y1 * Math.cos(tilt), y1 * Math.sin(tilt) + 480];
      return { x: 0.5 + (f * x1) / z2 / w, y: 0.5 + (f * y2) / z2 / h };
    }) as Quad;
    expect(pageRatio(quad, w, h)).toBeCloseTo(210 / 297, 2);
    const shape = pageShape(quad, w, h);
    expect(shape.width / shape.height).toBeCloseTo(1 / Math.SQRT2, 2);
    expect([shape.pageWidth, shape.pageHeight].map(Math.round)).toEqual([595, 842]);
  });

  it("donne une page A4, ou aux proportions de l'image", () => {
    const a4 = pageShape(FULL_QUAD, 1500, 2100);
    expect([a4.pageWidth, a4.pageHeight].map(Math.round)).toEqual([595, 842]);
    const square = pageShape(FULL_QUAD, 1000, 1000);
    expect(square.pageWidth).toBeCloseTo(square.pageHeight);
    const wide = pageShape(FULL_QUAD, 2000, 500);
    expect([wide.pageWidth, wide.pageHeight].map(Math.round)).toEqual([842, 210]);
    expect([wide.width, wide.height]).toEqual([2000, 500]);
  });

  it("remet chaque coin à sa place", () => {
    const img: RgbaImage = { width: 200, height: 200, data: new Uint8ClampedArray(200 * 200 * 4).fill(255) };
    const quad: Quad = [{ x: 0.2, y: 0.1 }, { x: 0.8, y: 0.2 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.8 }];
    const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [0, 0, 0]];
    for (let y = 0, i = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++, i += 4) {
        const k = quad.findIndex((p) => Math.hypot(p.x * 200 - x, p.y * 200 - y) < 14);
        if (k >= 0) colors[k].forEach((c, n) => (img.data[i + n] = c));
      }
    }
    const out = straighten(img, quad, 100, 100);
    expect([at(out, 3, 3), at(out, 96, 3), at(out, 96, 96), at(out, 3, 96)]).toEqual(colors);
    // Un quart de tour horaire amène le coin bas gauche en haut à gauche.
    const turned = straighten(img, turnQuad(quad, 1), 100, 100);
    expect(at(turned, 3, 3)).toEqual(colors[3]);
    expect(turnQuad(turnQuad(quad, 1), 3)).toEqual(quad);
  });
});

describe("nettoyage", () => {
  it("blanchit le papier malgré les ombres et garde l'encre", () => {
    const shot = photo(300, 420, null, undefined, (x, y) => 0.95 - 0.5 * ((x + y) / 2));
    for (const mode of ["color", "bw"] as const) {
      const out = cleanUp(shot, mode);
      for (const [x, y] of [[10, 8], [150, 204], [290, 414]]) expect(Math.min(...at(out, x, y)), `${mode} papier ${x} ${y}`).toBeGreaterThan(245);
      for (const [x, y] of [[10, 1], [130, 210], [250, 406]]) expect(Math.max(...at(out, x, y)), `${mode} encre ${x} ${y}`).toBeLessThan(90);
    }
    expect(cleanUp(shot, "photo")).toBe(shot);
  });

  it("produit un PDF d'une page par photo", async () => {
    const page = renderPage({ image: photo(300, 420, null), quad: FULL_QUAD, turns: 1, mode: "bw", maxPixels: 400 });
    expect([page.width, page.height]).toEqual([400, 283]);
    // Plus petit JPEG valide : un pixel blanc.
    const jpeg = Uint8Array.from(Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==", "base64"));
    const doc = await PDFDocument.load(await photosToPdf([{ jpeg, width: page.pageWidth, height: page.pageHeight }, { jpeg, width: 200, height: 300 }]));
    expect(doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])).toEqual([[842, 595], [200, 300]]);
  });
});
