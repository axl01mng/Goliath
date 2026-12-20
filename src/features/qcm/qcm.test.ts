import { describe, expect, it } from "vitest";
import { projection, type Quad } from "../photos/scan";
import { answersOf, readSheet } from "./read";
import { freeId, mcqGrading, normalizeMcqs, parseKey, pointsFor, type Mcq } from "./score";
import { BOX, boxAt, CODE, codeCell, CORNERS, decodeSpec, encodeSpec, ID_DIGITS, ID_GRID, idBoxAt, MARK, NAME_AREA, PAGE, WRITE_END, type SheetSpec } from "./sheet";

type Draw = "cross" | "tick" | "fill" | "faint";
/** Feuille plus ancienne : sans grille de numéro. */
let withGrid = true;
/** Luminosité de la feuille en un point (mm), avec les réponses d'un élève : dessinée une fois, à 8 points par mm. */
function sheetColor(spec: SheetSpec, marks: Map<string, Draw>) {
  const K = 8;
  const [w, h] = [PAGE.w * K, PAGE.h * K];
  const pixels = new Uint8Array(w * h).fill(235);
  const exact = exactColor(spec, marks);
  const paint = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.floor(y0 * K); y < y1 * K; y++) for (let x = Math.floor(x0 * K); x < x1 * K; x++) pixels[y * w + x] = exact((x + 0.5) / K, (y + 0.5) / K);
  };
  paint(5, 5, 205, 20);
  paint(5, 278, 205, 290);
  for (let q = 0; q < spec.questions; q++) for (let c = 0; c < spec.choices; c++) {
    const b = boxAt(spec, q, c);
    paint(b.x - 1, b.y - 1, b.x + BOX + 1, b.y + BOX + 1);
  }
  paint(ID_GRID.x - 1, ID_GRID.y - 1, idBoxAt(1, ID_DIGITS - 1).x + ID_GRID.box + 1, idBoxAt(1, 0).y + ID_GRID.box + 1);
  return (x: number, y: number) => (x < 0 || y < 0 || x >= PAGE.w || y >= PAGE.h ? 90 : pixels[Math.floor(y * K) * w + Math.floor(x * K)]);
}

function exactColor(spec: SheetSpec, marks: Map<string, Draw>) {
  const bits = encodeSpec(spec);
  const near = (x: number, y: number, x1: number, y1: number, x2: number, y2: number, r: number) => {
    const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)));
    return Math.hypot(x - x1 - t * (x2 - x1), y - y1 - t * (y2 - y1)) < r;
  };
  const boxes = Array.from({ length: spec.questions * spec.choices }, (_, i) => ({ ...boxAt(spec, Math.floor(i / spec.choices), i % spec.choices), size: BOX, mark: marks.get(`${Math.floor(i / spec.choices)}-${i % spec.choices}`) }));
  if (withGrid) for (let row = 0; row < 2; row++) for (let d = 0; d < ID_DIGITS; d++) boxes.push({ ...idBoxAt(row, d), size: ID_GRID.box, mark: marks.get(`id${row}-${d}`) });
  return (x: number, y: number): number => {
    if (x < 0 || y < 0 || x > PAGE.w || y > PAGE.h) return 90;
    for (const c of CORNERS) if (Math.abs(x - c.x) < MARK / 2 && Math.abs(y - c.y) < MARK / 2) return 20;
    if (Math.abs(y - CODE.y) < CODE.size / 2) for (let i = 0; i < CODE.bits; i++) if (bits[i] && Math.abs(x - codeCell(i).x) < CODE.size / 2) return 20;
    for (const b of boxes) {
      const S = b.size;
      const [u, v] = [((x - b.x) * BOX) / S, ((y - b.y) * BOX) / S];
      if (u < -1 || v < -1 || u > BOX + 1 || v > BOX + 1) continue;
      if (b.mark === "fill" && u > 0.4 && v > 0.4 && u < BOX - 0.4 && v < BOX - 0.4) return 50;
      if (b.mark === "cross" && (near(u, v, 0.5, 0.7, 4.8, 4.6, 0.22) || near(u, v, 4.7, 0.5, 0.6, 4.9, 0.22))) return 60;
      if (b.mark === "tick" && (near(u, v, 1, 2.6, 2.2, 4.2, 0.22) || near(u, v, 2.2, 4.2, 5, 0.3, 0.22))) return 60;
      if (b.mark === "faint" && near(u, v, 2, 2, 3, 3, 0.25)) return 110;
      const edge = Math.min(Math.abs(u), Math.abs(v), Math.abs(u - BOX), Math.abs(v - BOX));
      if (edge < 0.15 && u > -0.15 && v > -0.15 && u < BOX + 0.15 && v < BOX + 0.15) return 70;
    }
    return 235;
  };
}

/** Image de la feuille : `view` donne l'endroit de la feuille (mm) visible à chaque coin de l'image. */
function photo(spec: SheetSpec, marks: Map<string, Draw>, view: [number, number][], W: number, H: number, { noise = 0, shade = 0 } = {}) {
  const color = sheetColor(spec, marks);
  const m = projection(view.map(([x, y]) => ({ x, y })) as Quad, 1, 1);
  const gray = new Uint8Array(W * H);
  let seed = 5;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Quatre points par pixel : des bords doux, comme un capteur.
      let sum = 0;
      for (const [dx, dy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const [u, v] = [(x + dx) / W, (y + dy) / H];
        const z = m.g * u + m.h * v + 1;
        sum += color((m.a * u + m.b * v + m.c) / z, (m.d * u + m.e * v + m.f) / z);
      }
      seed = (seed * 16807) % 2147483647;
      gray[y * W + x] = Math.max(0, Math.min(255, (sum / 4) * (1 - (shade * x) / W) + ((seed / 2147483647) * 2 - 1) * noise));
    }
  }
  return readSheet(gray, W, H);
}

const FULL: [number, number][] = [[0, 0], [210, 0], [210, 297], [0, 297]];
const spec: SheetSpec = { id: 37, questions: 24, choices: 4 };
const pupil = new Map<string, Draw>(Array.from({ length: 24 }, (_, q) => [`${q}-${(q * 3) % 4}`, (["cross", "tick", "fill"] as const)[q % 3]]));
const expected = Array.from({ length: 24 }, (_, q) => [(q * 3) % 4]);
const marksIn = (r: ReturnType<typeof readSheet>) => r && answersOf(r.ink, () => false).map((a) => a.marks);

describe("QCM : feuille", () => {
  it("le code se relit, et une erreur est détectée", () => {
    for (const s of [spec, { id: 0, questions: 1, choices: 2 }, { id: 255, questions: 60, choices: 6 }]) {
      const bits = encodeSpec(s);
      expect(decodeSpec(bits)).toEqual(s);
      for (let i = 0; i < bits.length; i++) expect(decodeSpec(bits.map((b, k) => (k === i ? !b : b)))).toBeNull();
    }
  });

  it("toutes les cases tiennent entre les repères, sans se toucher", () => {
    for (const questions of [1, 20, 21, 40, 41, 60]) {
      for (const choices of [2, 6]) {
        const all = Array.from({ length: questions * choices }, (_, i) => boxAt({ questions, choices }, Math.floor(i / choices), i % choices));
        for (const b of all) expect(b.x > 17 && b.x + BOX < 193 && b.y > 60 && b.y + BOX < 279).toBe(true);
        for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThan(BOX + 2);
      }
    }
  });
});

describe("QCM : grille du numéro", () => {
  it("tient dans la bande du nom, à droite des lignes d'écriture, loin du code et des repères", () => {
    const first = idBoxAt(0, 0);
    const last = idBoxAt(1, ID_DIGITS - 1);
    expect(first.x).toBeGreaterThan(WRITE_END + 10);
    expect(last.x + ID_GRID.box).toBeLessThanOrEqual(NAME_AREA.x + NAME_AREA.w);
    expect(first.y - 3).toBeGreaterThan(CODE.y + CODE.size / 2);
    expect(last.y + ID_GRID.box).toBeLessThan(NAME_AREA.y + NAME_AREA.h);
    expect(CORNERS[1].x - MARK / 2).toBeGreaterThan(last.x + ID_GRID.box + 3);
    // Assez d'écart pour ne pas déborder sur la case voisine en cochant.
    expect(ID_GRID.pitch - ID_GRID.box).toBeGreaterThanOrEqual(1.5);
    expect(ID_GRID.row - ID_GRID.box).toBeGreaterThanOrEqual(2.5);
  });
});

describe("QCM : lecture", () => {
  it("lit croix, coches et cases noircies d'une feuille numérisée", () => {
    const r = photo(spec, pupil, FULL, 1000, 1414, { noise: 14 });
    expect(r?.spec).toEqual(spec);
    expect(r?.turn).toBe(0);
    expect(marksIn(r)).toEqual(expected);
    expect(answersOf(r!.ink, () => false).some((a) => a.doubt)).toBe(false);
  });

  it("lit une photo prise de biais, avec une ombre", () => {
    const r = photo(spec, pupil, [[-22, -14], [224, -30], [240, 318], [-8, 305]], 1200, 1600, { noise: 12, shade: 0.45 });
    expect(r?.spec).toEqual(spec);
    expect(marksIn(r)).toEqual(expected);
  });

  it("reconnaît une feuille à l'envers ou couchée", () => {
    const upside = photo(spec, pupil, [FULL[2], FULL[3], FULL[0], FULL[1]], 1000, 1414);
    expect(upside?.turn).toBe(2);
    expect(marksIn(upside)).toEqual(expected);
    // Tournée d'un quart de tour à droite : le haut de la feuille est à droite de l'image.
    const side = photo(spec, pupil, [FULL[3], FULL[0], FULL[1], FULL[2]], 1414, 1000);
    expect(side?.turn).toBe(1);
    expect(marksIn(side)).toEqual(expected);
  });

  it("lit la feuille la plus chargée : 60 questions, 6 réponses", () => {
    const full = { id: 200, questions: 60, choices: 6 };
    const dense = new Map<string, Draw>(Array.from({ length: 60 }, (_, q) => [`${q}-${(q * 5) % 6}`, q % 2 ? "tick" : "cross"]));
    const r = photo(full, dense, FULL, 1200, 1697, { noise: 12 });
    expect(r?.spec).toEqual(full);
    expect(marksIn(r)).toEqual(Array.from({ length: 60 }, (_, q) => [(q * 5) % 6]));
  });

  it("lit le numéro noirci dans la liste de la classe", () => {
    const sheet = (marks: [string, Draw][]) => photo(spec, new Map([...pupil, ...marks]), FULL, 1000, 1414, { noise: 12 })!;
    expect(sheet([["id0-2", "fill"], ["id1-3", "cross"]]).id).toEqual({ value: 23, doubt: false });
    // Numéro à un chiffre : les dizaines peuvent rester vides.
    expect(sheet([["id1-7", "tick"]]).id).toEqual({ value: 7, doubt: false });
    expect(sheet([["id0-0", "cross"], ["id1-9", "cross"]]).id).toEqual({ value: 9, doubt: false });
    // Grille laissée vide, ou mal remplie.
    expect(sheet([]).id).toEqual({ value: null, doubt: false });
    expect(sheet([["id1-1", "cross"], ["id1-4", "cross"]]).id).toEqual({ value: null, doubt: true });
    expect(sheet([["id0-1", "cross"]]).id).toEqual({ value: null, doubt: true });
    // Les réponses aux questions ne changent pas.
    expect(marksIn(sheet([["id0-2", "fill"], ["id1-3", "cross"]]))).toEqual(expected);
  });

  it("lit le numéro sur une photo de biais", () => {
    const r = photo(spec, new Map([...pupil, ["id0-1", "cross"], ["id1-8", "tick"]]), [[-22, -14], [224, -30], [240, 318], [-8, 305]], 1200, 1600, { noise: 12, shade: 0.45 });
    expect(r?.id).toEqual({ value: 18, doubt: false });
  });

  it("lit encore les feuilles imprimées avant la grille du numéro", () => {
    withGrid = false;
    try {
      const r = photo(spec, pupil, FULL, 1000, 1414, { noise: 12 });
      expect(r?.spec).toEqual(spec);
      expect(r?.id).toBeNull();
      expect(marksIn(r)).toEqual(expected);
    } finally {
      withGrid = true;
    }
  });

  it("signale les traces et les doubles réponses", () => {
    const messy = new Map<string, Draw>([["0-1", "cross"], ["1-0", "faint"], ["2-0", "fill"], ["2-2", "cross"], ["4-1", "tick"], ["4-3", "tick"]]);
    const answers = answersOf(photo(spec, messy, FULL, 1000, 1414)!.ink, (q) => q === 4);
    expect(answers[0]).toEqual({ marks: [1], doubt: false });
    expect(answers[1]).toEqual({ marks: [], doubt: true });
    expect(answers[2]).toEqual({ marks: [0, 2], doubt: true });
    expect(answers[3]).toEqual({ marks: [], doubt: false });
    expect(answers[4]).toEqual({ marks: [1, 3], doubt: false });
  });

  it("ne voit pas de feuille où il n'y en a pas", () => {
    expect(readSheet(new Uint8Array(400 * 560).fill(240), 400, 560)).toBeNull();
    const gray = new Uint8Array(1000 * 1400).fill(240);
    for (let k = 0; k < 40; k++) for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) gray[(60 + ((k * 137) % 1250) + y) * 1000 + 40 + ((k * 271) % 900) + x] = 20;
    expect(readSheet(gray, 1000, 1400)).toBeNull();
  });
});

describe("QCM : points", () => {
  const mcq: Mcq = { id: 3, title: "Verbes", questions: 4, choices: 4, key: [[1], [0, 2], [], [3]], good: 2, bad: -0.5, partial: true, outOf: 20 };

  it("bonnes, mauvaises, absentes et incomplètes", () => {
    expect(pointsFor([1], [1], mcq)).toBe(2);
    expect(pointsFor([2], [1], mcq)).toBe(-0.5);
    expect(pointsFor([], [1], mcq)).toBe(0);
    expect(pointsFor([0], [0, 2], mcq)).toBe(1);
    expect(pointsFor([0], [0, 2], { ...mcq, partial: false })).toBe(-0.5);
    expect(pointsFor([0, 1], [0, 2], mcq)).toBe(-0.5);
  });

  it("une question sans corrigé ne compte pas", () => {
    const g = mcqGrading(mcq, [[1], [2, 0], [1], []], (n) => `Question ${n}`, "Marie");
    expect(g.rows.map((r) => [r.label, r.points])).toEqual([["Question 1", 2], ["Question 2", 2], ["Question 4", 0]]);
    expect(g).toMatchObject({ outOf: 20, student: "Marie" });
  });

  it("lit un corrigé tapé au clavier", () => {
    expect(parseKey("BADC", 4, 4)).toEqual([[1], [0], [3], [2]]);
    expect(parseKey("1b 2 a,c 3) d", 4, 4)).toEqual([[1], [0, 2], [3], []]);
    expect(parseKey("B\nAC\nD", 4, 4)).toEqual([[1], [0, 2], [3], []]);
    expect(parseKey("BAE", 4, 4)).toBeNull();
    expect(parseKey("  ", 4, 4)).toBeNull();
  });

  it("donne des numéros libres, au hasard", () => {
    const taken = Array.from({ length: 255 }, (_, id) => ({ id }));
    expect(freeId(taken)).toBe(255);
    expect(freeId([{ id: 0 }], () => 0)).toBe(1);
    expect(freeId([], () => 0.9999)).toBe(255);
    expect(freeId([...taken, { id: 255 }])).toBe(255);
  });

  it("vérifie les QCM enregistrés", () => {
    expect(normalizeMcqs([{ id: 3, questions: 2, choices: 4, key: [[1, 9], "x"] }, { id: 3, questions: 2, choices: 4 }, { id: 300 }, null])).toEqual([
      { id: 3, title: "", questions: 2, choices: 4, key: [[1], []], good: 1, bad: 0, partial: false, outOf: null },
    ]);
  });
});
