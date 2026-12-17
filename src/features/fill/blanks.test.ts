import { describe, expect, it } from "vitest";
import { findBlanks, type Blank } from "./blanks";

const K = 2;
/** Page dessinée au pixel : `turn` la penche, `noise` ajoute le grain d'une numérisation. */
function sheet(w = 400, h = 300, { noise = 0, paper = 255 } = {}) {
  const [W, H] = [w * K, h * K];
  const gray = new Uint8Array(W * H);
  let seed = 11;
  for (let i = 0; i < gray.length; i++) {
    seed = (seed * 16807) % 2147483647;
    gray[i] = Math.max(0, Math.min(255, paper + ((seed / 2147483647) * 2 - 1) * noise));
  }
  const rect = (x: number, y: number, rw: number, rh: number, v = 20) => {
    for (let j = Math.round(y * K); j < Math.round((y + rh) * K); j++) for (let i = Math.round(x * K); i < Math.round((x + rw) * K); i++) if (i >= 0 && j >= 0 && i < W && j < H) gray[j * W + i] = v;
  };
  return {
    rect,
    dots(x: number, y: number, length: number, { step = 3, size = 1, slope = 0 } = {}) {
      for (let d = 0; d < length; d += step) rect(x + d, y + d * slope - size, size, size, 60);
    },
    line: (x: number, y: number, length: number, slope = 0) => {
      for (let d = 0; d < length; d += 0.5) rect(x + d, y + d * slope - 0.5, 0.5, 1);
    },
    frame(x: number, y: number, fw: number, fh: number) {
      rect(x, y, fw, 1);
      rect(x, y + fh, fw + 1, 1);
      rect(x, y, 1, fh);
      rect(x + fw, y, 1, fh);
    },
    /** Suite de « o » : la forme qui ressemble le plus à une ligne. */
    rounds(x: number, y: number, count: number, size: number) {
      for (let c = 0; c < count; c++) {
        const [cx, cy, r] = [x + c * size * 1.15 + size / 2, y - size / 2, size / 2];
        for (let a = 0; a < 360; a += 2) rect(cx + Math.cos((a * Math.PI) / 180) * r - 0.6, cy + Math.sin((a * Math.PI) / 180) * r - 0.6, 1.2, 1.2);
      }
    },
    find: () => findBlanks(gray, W, H, K),
  };
}
const brief = (b: Blank) => (b.kind === "line" ? `ligne ${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)} ×${b.lines}` : `${b.kind} ${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)}`);

describe("endroits à compléter", () => {
  it("trouve pointillés et lignes après un mot", () => {
    const s = sheet();
    s.rounds(30, 60, 5, 6);
    s.dots(72, 60, 200);
    s.rounds(30, 120, 4, 6);
    s.line(62, 120, 90);
    expect(s.find().map(brief)).toEqual(["ligne 72,59 199 ×1", "ligne 62,120 90 ×1"]);
  });

  it("ne prend pas du texte souligné, des lettres rondes ou un gros titre", () => {
    const s = sheet();
    s.rounds(30, 60, 20, 6);
    s.line(30, 62, 140);
    s.rounds(30, 130, 8, 18);
    s.rounds(30, 180, 12, 9);
    expect(s.find()).toEqual([]);
  });

  it("réunit les lignes d'une même réponse", () => {
    const s = sheet();
    for (const y of [80, 104, 128]) s.dots(40, y, 300);
    s.dots(40, 220, 300);
    const [first, second] = s.find();
    expect(first).toMatchObject({ kind: "line", lines: 3 });
    expect((first as { leading: number }).leading).toBeCloseTo(24, 0);
    expect(second).toMatchObject({ lines: 1 });
  });

  it("une question entre deux lignes les sépare", () => {
    const s = sheet();
    s.dots(40, 80, 300);
    s.rounds(40, 100, 20, 6);
    s.dots(40, 120, 300);
    expect(s.find().map((b) => (b.kind === "line" ? b.lines : 0))).toEqual([1, 1]);
  });

  it("trouve les cases, les cadres et les cellules vides d'un tableau", () => {
    const s = sheet();
    s.frame(40, 40, 10, 10);
    s.frame(120, 40, 10, 10);
    s.rect(123, 43, 5, 5); // déjà cochée
    s.frame(40, 80, 300, 60);
    // Tableau 3 × 2, première ligne remplie.
    for (const y of [180, 205, 230]) s.rect(40, y, 301, 1);
    for (const x of [40, 140, 240, 340]) s.rect(x, 180, 1, 51);
    for (const x of [60, 160, 260]) s.rounds(x, 196, 6, 6);
    expect(s.find().map(brief)).toEqual(["check 40,40 10×10", "box 40,80 300×60", "box 40,205 100×25", "box 140,205 100×25", "box 240,205 100×25"]);
  });

  it("marche sur une feuille numérisée, un peu de travers", () => {
    const s = sheet(400, 300, { noise: 16, paper: 226 });
    s.dots(40, 80, 280, { slope: 0.012, step: 3, size: 1.2 });
    s.line(40, 150, 280, -0.01);
    // Cadre penché.
    s.line(40, 190, 320, 0.012);
    s.line(40, 270, 320, 0.012);
    for (let d = 0; d < 80; d += 0.5) {
      s.rect(40 - d * 0.012 - 0.5, 190 + d, 1, 0.5);
      s.rect(360 - d * 0.012 - 0.5, 193.8 + d, 1, 0.5);
    }
    const found = s.find();
    expect(found).toHaveLength(3);
    expect(found[2]).toMatchObject({ kind: "box" });
    expect((found[0] as { w: number }).w).toBeGreaterThan(260);
    expect((found[1] as { w: number }).w).toBeGreaterThan(260);
  });

  it("laisse le papier quadrillé tranquille", () => {
    const s = sheet();
    for (let x = 20; x <= 380; x += 14) s.rect(x, 20, 1, 253);
    for (let y = 20; y <= 272; y += 14) s.rect(20, y, 365, 1);
    expect(s.find()).toEqual([]);
  });
});
