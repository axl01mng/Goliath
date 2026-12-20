import { describe, expect, it } from "vitest";
import type { GradingTemplate } from "./grading";
import { mergeRemarks, mergeTemplates, readShared, shareFile } from "./share";

const tpl = (name: string, max = 4): GradingTemplate => ({ id: `id-${name}`, name, rows: [{ label: "Exercice 1", max }, { label: "Bonus", max: 0 }], outOf: 20, step: 0.5 });

describe("partage des barèmes et commentaires", () => {
  it("écrit un fichier relu à l'identique, sans identifiants", () => {
    const text = shareFile([tpl("DS 3")], ["Bien", "Revoir la leçon"]);
    expect(text).not.toContain("id-");
    expect(readShared(text)).toEqual({ templates: [{ name: "DS 3", rows: tpl("DS 3").rows, outOf: 20, step: 0.5 }], remarks: ["Bien", "Revoir la leçon"] });
  });

  it("n'écrit pas les commentaires proposés par défaut", () => {
    expect(JSON.parse(shareFile([tpl("A")], null))).not.toHaveProperty("remarks");
  });

  it("vérifie le contenu reçu", () => {
    const evil = JSON.stringify({
      kind: "goliath-grading",
      templates: [{ name: "Ok", rows: [{ label: "Q1", max: 2 }], step: 0.5 }, { name: "Sans question", rows: [] }, { name: 3 }, null, { name: "Faux", rows: [{ label: "Q", max: -1 }] }],
      remarks: ["Bien", "", 4, "Bien"],
    });
    expect(readShared(evil)).toEqual({ templates: [{ name: "Ok", rows: [{ label: "Q1", max: 2 }], outOf: null, step: 0.5 }], remarks: ["Bien"] });
    expect(readShared('{"kind":"autre","templates":[]}')).toBeNull();
    expect(readShared("{ pas du json")).toBeNull();
    expect(readShared("")).toBeNull();
  });

  it("lit une liste de commentaires, un par ligne, puces retirées", () => {
    expect(readShared("\uFEFF- Bien\r\n* Soigner la présentation\n\n1. Justifier\n• Bien\n")).toEqual({ templates: [], remarks: ["Bien", "Soigner la présentation", "Justifier"] });
  });

  it("n'ajoute pas un barème identique et numérote un nom déjà pris", () => {
    const mine = [tpl("DS 3"), tpl("DS 4")];
    const { list, added } = mergeTemplates(mine, [
      { ...tpl("DS 3"), id: undefined } as unknown as GradingTemplate,
      { name: "DS 4", rows: [{ label: "Exercice 1", max: 6 }], outOf: 20, step: 0.5 },
      { name: "DS 4", rows: [{ label: "Exercice 1", max: 8 }], outOf: 20, step: 0.5 },
    ]);
    expect(added).toBe(2);
    expect(list.map((x) => x.name)).toEqual(["DS 3", "DS 4", "DS 4 (2)", "DS 4 (3)"]);
    expect(new Set(list.map((x) => x.id)).size).toBe(4);
  });

  it("ajoute les commentaires nouveaux à la suite", () => {
    expect(mergeRemarks(["Bien", "Revoir"], ["Revoir", "Très bien", " Bien "])).toEqual({ list: ["Bien", "Revoir", "Très bien"], added: 1 });
  });
});
