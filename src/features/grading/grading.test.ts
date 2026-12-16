import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { DocModel, Grading, StampAnnotation } from "../../state/types";
import { exportPdf } from "../export/exportPdf";
import { stripGoliathEdits } from "../export/goliathData";
import { fromTemplate, gradeLabel, gradingTotals, nextRow, normalizeGrading, normalizeRemarks, normalizeTemplates, parsePoints, toTemplate, withGrading } from "./grading";

const grading = (points: (number | null)[], max: number[], extra: Partial<Grading> = {}): Grading => ({
  rows: max.map((m, i) => ({ id: `q${i + 1}`, label: `Question ${i + 1}`, max: m, points: points[i] ?? null })),
  outOf: null,
  step: 0.01,
  ...extra,
});

const stamp = (id: string, grade: string, label = "–"): StampAnnotation => ({
  id, pageId: "p1", type: "stamp", rect: { x: 10, y: 10, w: 80, h: 30 }, rotation: 0, preset: "grade", grade, label, color: "#dc2626", opacity: 1,
});

const model = (g: Grading | undefined, annotations: DocModel["annotations"] = []): DocModel => ({
  pages: [{ id: "p1", kind: "blank", width: 595, height: 842, rotation: 0, baseRotation: 0, source: null, index: 0, view: [0, 0, 595, 842] }],
  annotations,
  formValues: {},
  ...(g ? { grading: g } : {}),
});

describe("points saisis", () => {
  it("accepte la virgule, le point et les malus", () => {
    expect(parsePoints("1,5")).toBe(1.5);
    expect(parsePoints(" 1.25 ")).toBe(1.25);
    expect(parsePoints("2,")).toBe(2);
    expect(parsePoints(",5")).toBe(0.5);
    expect(parsePoints("-0,5")).toBe(-0.5);
    expect(parsePoints("−1")).toBe(-1);
    expect(parsePoints("")).toBeNull();
    expect(parsePoints("0")).toBe(0);
  });

  it("refuse le reste", () => {
    for (const text of ["abc", "1,5,2", "-", ",", "1e3", "100000", "2/3"]) expect(parsePoints(text), text).toBeUndefined();
    expect(parsePoints("-1", false)).toBeUndefined();
  });
});

describe("total et note", () => {
  it("additionne sans erreur d'arrondi", () => {
    const t = gradingTotals(grading([0.1, 0.2, null], [1, 1, 1]));
    expect(t).toMatchObject({ points: 0.3, max: 3, graded: 2, missing: 1, grade: 0.3, outOf: 3 });
  });

  it("ramène la note sur 20 et l'arrondit", () => {
    expect(gradingTotals(grading([11, 12], [15, 15], { outOf: 20 })).grade).toBe(15.33);
    expect(gradingTotals(grading([11, 12], [15, 15], { outOf: 20, step: 0.5 })).grade).toBe(15.5);
    expect(gradingTotals(grading([11, 12], [15, 15], { outOf: 20, step: 0.25 })).grade).toBe(15.25);
    // Pile entre deux demi-points : vers le haut.
    expect(gradingTotals(grading([13.25], [20], { step: 0.5 })).grade).toBe(13.5);
    expect(gradingTotals(grading([0.35], [20], { step: 0.1 })).grade).toBe(0.4);
  });

  it("compte les bonus sans changer le total possible", () => {
    const g = grading([18, 1.5], [20, 0]);
    expect(gradingTotals(g)).toMatchObject({ points: 19.5, max: 20, grade: 19.5 });
    expect(gradeLabel(g, "q2", "fr")).toBe("+1,5");
    expect(gradingTotals(grading([2], [0], { outOf: 20 })).grade).toBe(0);
  });

  it("écrit les notes selon la langue", () => {
    const g = grading([1.5, null], [2, 3]);
    expect(gradeLabel(g, "q1", "fr")).toBe("1,5 / 2");
    expect(gradeLabel(g, "q2", "fr")).toBe("– / 3");
    expect(gradeLabel(g, "total", "en")).toBe("1.5 / 5");
    expect(gradeLabel(grading([], [2, 3]), "total", "fr")).toBe("– / 5");
    expect(gradeLabel(g, "inconnue", "fr")).toBeNull();
  });
});

describe("notes posées sur la page", () => {
  it("suivent le barème, et partent avec leur question", () => {
    const g = grading([1], [2, 2]);
    const before = model(g, [stamp("a", "q1", "1 / 2"), stamp("b", "q2", "– / 2"), stamp("c", "total", "1 / 4"), { ...stamp("d", "q1"), grade: undefined, label: "VU" }]);
    const next = withGrading(before, { ...g, rows: [{ ...g.rows[0], points: 2 }] }, "fr");
    expect(next.annotations.map((a) => (a.type === "stamp" ? [a.id, a.label] : null))).toEqual([["a", "2 / 2"], ["c", "2 / 2"], ["d", "VU"]]);
    const none = withGrading(before, undefined, "fr");
    expect(none.annotations.map((a) => a.id)).toEqual(["d"]);
    expect("grading" in none).toBe(false);
  });

  it("sont relues dans le PDF avec leur barème", async () => {
    const g = grading([1.5, 3], [2, 5], { outOf: 20, step: 0.5 });
    const out = await exportPdf({ model: model(g, [stamp("a", "total", "13 / 20")]), baseKey: null, sources: {}, assets: {}, options: {} } as unknown as Parameters<typeof exportPdf>[0]);
    const back = await stripGoliathEdits(out.bytes);
    expect(back!.edits.grading).toEqual(g);
    expect(back!.edits.annotations[0]).toMatchObject({ type: "stamp", grade: "total", label: "13 / 20" });
    expect((await PDFDocument.load(back!.bytes)).getPage(0).node.Annots()?.size() ?? 0).toBe(0);
  });

  it("le barème est gardé même sans annotation, mais pas dans un fichier aplati", async () => {
    const input = { model: model(grading([1], [2])), baseKey: null, sources: {}, assets: {}, options: {} } as unknown as Parameters<typeof exportPdf>[0];
    expect((await stripGoliathEdits((await exportPdf(input)).bytes))?.edits.grading?.rows).toHaveLength(1);
    expect(await stripGoliathEdits((await exportPdf({ ...input, options: { flatten: true } } as typeof input)).bytes)).toBeNull();
  });
});

describe("barèmes gardés et données lues", () => {
  it("reprend un barème sans les points", () => {
    const tpl = toTemplate(grading([1, 2], [2, 3], { outOf: 20, step: 0.5 }), "Contrôle 1");
    const g = fromTemplate(tpl);
    expect(g.rows.map(({ label, max, points }) => [label, max, points])).toEqual([["Question 1", 2, null], ["Question 2", 3, null]]);
    expect([g.outOf, g.step]).toEqual([20, 0.5]);
    expect(normalizeTemplates([tpl, null, { id: "x", name: "vide", rows: [] }])).toEqual([tpl]);
  });

  it("numérote la question suivante sans doublon", () => {
    const g = grading([], [2, 4]);
    expect(nextRow(g, (n) => `Question ${n}`)).toMatchObject({ label: "Question 3", max: 4, points: null });
    expect(nextRow({ ...g, rows: g.rows.slice(1) }, (n) => `Question ${n}`).label).toBe("Question 3");
  });

  it("écarte les entrées invalides", () => {
    expect(normalizeGrading(null)).toBeUndefined();
    expect(normalizeGrading({ rows: [] })).toBeUndefined();
    const g = normalizeGrading({
      rows: [{ id: "a", label: 3, max: 2, points: "5" }, { id: "a", max: 1 }, { id: "total", max: 1 }, { id: "b", max: -1 }, { id: "c", label: "C", max: Infinity }],
      outOf: "20",
      step: 0.3,
    });
    expect(g).toEqual({ rows: [{ id: "a", label: "", max: 2, points: null }], outOf: null, step: 0.01 });
    expect(normalizeRemarks([" a ", "a", "", 3, "b"])).toEqual(["a", "b"]);
    expect(normalizeRemarks("x")).toBeNull();
  });
});
