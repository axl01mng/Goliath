import { describe, expect, it } from "vitest";
import type { DocModel, Grading, StampAnnotation } from "../../state/types";
import { classCsv, classStats, copyStatus, identicalScheme, schemeOf, withScheme, type CsvLabels } from "./classGrades";
import { fromTemplate, gradeColor, gradeLabel, keptGrading, normalizeGrading, normalizeTemplates, SKILL_COLORS, toTemplate, withGrading } from "./grading";
import { readShared, shareFile } from "./share";

const skills = (...levels: (1 | 2 | 3 | 4 | null)[]): Grading => ({
  rows: [],
  outOf: null,
  step: 0.01,
  skills: levels.map((level, i) => ({ id: `c${i + 1}`, label: ["Chercher", "Raisonner", "Communiquer"][i], level })),
});

const stamp = (grade: string): StampAnnotation => ({ id: "s", pageId: "p1", type: "stamp", rect: { x: 10, y: 10, w: 80, h: 20 }, rotation: 0, preset: "grade", grade, label: "–", color: "#dc2626", opacity: 1 });
const model = (g: Grading, annotations: DocModel["annotations"]): DocModel => ({ pages: [], annotations, formValues: {}, grading: g });

describe("compétences", () => {
  it("se posent sur la copie avec le code et la couleur du niveau", () => {
    const g = skills(3, null);
    expect(gradeLabel(g, "skill:c1", "fr")).toBe("Chercher : MS");
    expect(gradeLabel(g, "skill:c2", "fr")).toBe("Raisonner : –");
    expect(gradeLabel(g, "skill:c1", "en")).toBe("Chercher : S");
    expect(gradeColor(g, "skill:c1")).toBe(SKILL_COLORS[2]);
    expect(gradeLabel(g, "skill:absente", "fr")).toBeNull();
  });

  it("le tampon suit le niveau, et part avec la compétence", () => {
    const placed = model(skills(1), [stamp("skill:c1")]);
    const better = withGrading(placed, skills(4), "fr").annotations[0] as StampAnnotation;
    expect(better).toMatchObject({ label: "Chercher : TB", color: SKILL_COLORS[3] });
    expect(withGrading(placed, { ...skills(4), skills: [] }, "fr").annotations).toEqual([]);
  });

  it("suffisent à garder la correction dans le document, et se relisent", () => {
    expect(keptGrading(skills(null))).toBeDefined();
    const read = normalizeGrading({ rows: [], skills: [{ id: "a", label: "Lire", level: 2 }, { id: "a", label: "doublon", level: 1 }, { id: "b", label: "Écrire", level: 7 }, { label: "sans id" }] });
    expect(read?.skills).toEqual([
      { id: "a", label: "Lire", level: 2 },
      { id: "b", label: "Écrire", level: null },
    ]);
  });

  it("font partie des barèmes gardés et partagés", () => {
    const tpl = toTemplate({ ...skills(2, 3), rows: [{ id: "q1", label: "Ex. 1", max: 5, points: 3 }] }, "DS");
    expect(tpl.skills).toEqual(["Chercher", "Raisonner"]);
    expect(fromTemplate(tpl).skills?.map((s) => [s.label, s.level])).toEqual([["Chercher", null], ["Raisonner", null]]);
    expect(normalizeTemplates([{ ...tpl, rows: [] }])[0].skills).toEqual(["Chercher", "Raisonner"]);
    expect(readShared(shareFile([tpl], null))?.templates[0].skills).toEqual(["Chercher", "Raisonner"]);
  });
});

describe("compétences en mode classe", () => {
  it("le barème de la classe transmet les compétences, sans perdre les niveaux déjà donnés", () => {
    const scheme = schemeOf(skills(4, 4, 4));
    expect(scheme.skills?.every((s) => s.level === null)).toBe(true);
    const copy: Grading = { rows: [], outOf: null, step: 0.01, skills: [{ id: "autre", label: "raisonner", level: 2 }] };
    expect(withScheme(copy, scheme).skills?.map((s) => s.level)).toEqual([null, 2, null]);
    expect(identicalScheme(scheme, schemeOf(skills(1, 2, 3)))).toBe(true);
    expect(identicalScheme(scheme, schemeOf(skills(1, 2)))).toBe(false);
  });

  it("une copie est finie quand chaque compétence a un niveau", () => {
    expect(copyStatus(skills(null, null))).toBe("todo");
    expect(copyStatus(skills(3, null))).toBe("partial");
    expect(copyStatus(skills(3, 1))).toBe("done");
  });

  const labels: CsvLabels = { student: "Élève", total: "Total", grade: "Note", remark: "Remarque", todo: "À corriger", partial: "En cours", other: "Autre barème", mean: "Moyenne", rate: "Réussite" };

  it("le tableau donne le niveau de chaque élève et la part de la classe qui maîtrise", () => {
    const scheme = schemeOf(skills(null, null));
    const csv = classCsv(
      [
        { student: "Ali", grading: skills(3, 1) },
        { student: "Bea", grading: skills(4, null) },
        { student: "Cy", grading: skills(2, 2) },
      ],
      scheme,
      labels,
      "fr",
    );
    expect(csv.replace(/^\uFEFF/, "").split("\r\n")).toEqual(["Élève;Chercher;Raisonner;Remarque", "Ali;MS;MI;", "Bea;TB;;En cours", "Cy;MF;MF;", "Moyenne;;;", "Réussite;67 %;0 %;", ""]);
    expect(classStats([skills(3, 1), skills(4, null), skills(2, 2)], scheme).skills.map((s) => s.counts)).toEqual([
      [0, 1, 1, 1],
      [1, 1, 0, 0],
    ]);
  });

  it("points et compétences ensemble", () => {
    const both = (points: number | null, level: 1 | 2 | 3 | 4 | null): Grading => ({ ...skills(level), rows: [{ id: "q1", label: "Ex. 1", max: 10, points }], outOf: 20 });
    const csv = classCsv([{ student: "Ali", grading: both(7, 3) }], schemeOf(both(null, null)), labels, "fr");
    expect(csv.split("\r\n")[0].replace(/^\uFEFF/, "")).toBe("Élève;Ex. 1 (/10);Total (/10);Note (/20);Chercher;Remarque");
    expect(csv.split("\r\n")[1]).toBe("Ali;7;7;14;MS;");
  });
});
