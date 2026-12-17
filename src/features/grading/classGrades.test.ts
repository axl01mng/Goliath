import { describe, expect, it } from "vitest";
import type { Grading } from "../../state/types";
import { classCsv, classStats, commonScheme, copyStatus, identicalScheme, lostRows, otherScheme, sameScheme, schemeOf, sortCopies, studentNames, withScheme } from "./classGrades";
import { normalizeGrading } from "./grading";

const file = (name: string, folder: string | null = null) => ({ path: `C:/classe/${folder ? `${folder}/` : ""}${name}`, name, folder });
const scheme: Grading = { rows: [{ id: "a", label: "Question 1", max: 4, points: null }, { id: "b", label: "Question 2", max: 6, points: null }], outOf: 20, step: 0.5 };
const graded = (a: number | null, b: number | null): Grading => ({ ...scheme, rows: [{ ...scheme.rows[0], points: a }, { ...scheme.rows[1], points: b }] });

describe("noms des élèves", () => {
  it("retire ce qui est répété sur toutes les copies", () => {
    expect(studentNames([file("DM3 - Dupont Marie.pdf"), file("DM3 - Martin-Roux Paul.pdf"), file("DM3 - Zidi Inès.PDF")])).toEqual(["Dupont Marie", "Martin-Roux Paul", "Zidi Inès"]);
    expect(studentNames([file("dupont_marie_devoir_3.pdf"), file("petit_léo_devoir_3.pdf"), file("roy_anna_devoir_3.pdf")])).toEqual(["dupont marie", "petit léo", "roy anna"]);
  });

  it("garde le nom complet quand il ne resterait qu'un numéro ou que les copies sont deux", () => {
    expect(studentNames([file("Copie 1.pdf"), file("Copie 2.pdf"), file("Copie 10.pdf")])).toEqual(["Copie 1", "Copie 2", "Copie 10"]);
    expect(studentNames([file("Dupont Marie.pdf"), file("Dupont Paul.pdf")])).toEqual(["Dupont Marie", "Dupont Paul"]);
    expect(studentNames([file("Lou.pdf"), file("Lou Petit.pdf"), file("Lou Roy.pdf")])).toEqual(["Lou", "Lou Petit", "Lou Roy"]);
  });

  it("prend le nom du sous-dossier de chaque élève", () => {
    expect(studentNames([file("devoir.pdf", "Dupont Marie_12345_assignsubmission_file_"), file("a.pdf", "Petit Léo"), file("b.pdf", "Petit Léo")])).toEqual(["Dupont Marie", "Petit Léo – a", "Petit Léo – b"]);
  });

  it("trie par ordre alphabétique, nombres compris", () => {
    expect(sortCopies([{ student: "Copie 10" }, { student: "élodie" }, { student: "Copie 2" }, { student: "Eva" }], "fr").map((c) => c.student)).toEqual(["Copie 2", "Copie 10", "élodie", "Eva"]);
  });
});

describe("barème de la classe", () => {
  it("ne tient pas compte des points ni des intitulés pour comparer deux barèmes", () => {
    const renamed = { ...graded(1, 2), rows: graded(1, 2).rows.map((r) => ({ ...r, label: "x" })) };
    expect(sameScheme(renamed, scheme)).toBe(true);
    expect(identicalScheme(renamed, scheme)).toBe(false);
    expect(identicalScheme(graded(1, 2), scheme)).toBe(true);
    expect(sameScheme({ ...scheme, outOf: 10 }, scheme)).toBe(false);
    expect(sameScheme({ ...scheme, rows: scheme.rows.slice(0, 1) }, scheme)).toBe(false);
  });

  it("garde les points des questions communes et le nom de l'élève", () => {
    const old: Grading = { rows: [{ id: "a", label: "Question 1", max: 3, points: 2 }, { id: "z", label: "question 2 ", max: 5, points: 4 }, { id: "y", label: "Bonus", max: 0, points: 1 }], outOf: null, step: 0.01, student: "Léa" };
    const next = withScheme(old, scheme);
    expect(next.rows.map((r) => [r.id, r.max, r.points])).toEqual([["a", 4, 2], ["b", 6, 4]]);
    expect(next).toMatchObject({ outOf: 20, step: 0.5, student: "Léa" });
    expect(lostRows(old, scheme).map((r) => r.label)).toEqual(["Bonus"]);
    expect(withScheme(undefined, scheme)).toEqual(schemeOf(scheme));
  });

  it("retient le barème des copies déjà notées", () => {
    const other: Grading = { ...scheme, outOf: 10 };
    expect(commonScheme([undefined, other, other, graded(1, 2)])).toEqual(schemeOf(scheme));
    expect(commonScheme([undefined])).toBeNull();
    expect(otherScheme({ ...graded(1, 2), outOf: 10 }, scheme)).toBe(true);
    expect(otherScheme(other, scheme)).toBe(false);
  });

  it("relit le nom de l'élève, même avant le barème", () => {
    expect(normalizeGrading({ rows: [], student: " Léa " })).toMatchObject({ rows: [], student: "Léa" });
    expect(normalizeGrading({ rows: [], student: 4 })).toBeUndefined();
  });
});

describe("résultats", () => {
  const copies = [graded(4, 6), graded(1, 3), graded(2, 0), graded(3, null), undefined, { ...graded(4, 6), outOf: 10 }];

  it("ne compte dans la moyenne que les copies finies, au même barème", () => {
    const s = classStats(copies, scheme);
    expect(copies.map(copyStatus)).toEqual(["done", "done", "done", "partial", "todo", "done"]);
    expect(s).toMatchObject({ done: 3, min: 4, median: 8, max: 20, outOf: 20 });
    expect(s.mean).toBeCloseTo(32 / 3);
    expect(s.rows.map((r) => r.mean)).toEqual([2.5, 3]);
    expect(s.rows[0].rate).toBeCloseTo(0.625);
    expect(s.hardest).toEqual([]);
  });

  it("signale les questions les moins réussies", () => {
    expect(classStats([graded(1, 5), graded(0, 4)], scheme).hardest.map((r) => r.label)).toEqual(["Question 1"]);
    expect(classStats([], null)).toMatchObject({ done: 0, mean: null, median: null, rows: [], hardest: [] });
  });

  it("produit un tableau lisible par un tableur", () => {
    const labels = { student: "Élève", total: "Total", grade: "Note", remark: "Remarque", todo: "à corriger", partial: "en cours", other: "autre barème", mean: "Moyenne", rate: "Réussite" };
    const list = [{ student: "=Dupont; \"Léa\"", grading: graded(1.5, 6) }, { student: "Paul", grading: graded(2, null) }, { student: "Zoé" }, { student: "Yan", grading: copies[5] }];
    const csv = classCsv(list, scheme, labels, "fr");
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split("\r\n")).toEqual([
      "Élève;Question 1 (/4);Question 2 (/6);Total (/10);Note (/20);Remarque",
      "\"'=Dupont; \"\"Léa\"\"\";1,5;6;7,5;15;",
      "Paul;2;;;;en cours",
      "Zoé;;;;;à corriger",
      "Yan;;;;;autre barème : 10 / 10",
      "Moyenne;1,75;6;;15;",
      "Réussite;44 %;100 %;;;",
      "",
    ]);
    expect(classCsv(list.slice(0, 1), scheme, labels, "en")).toContain(",1.5,6,7.5,15,");
  });
});
