import { describe, expect, it } from "vitest";
import { chunkPages, flattenGroups, formatPageRanges, parsePageRanges } from "./pageRanges";

describe("parsePageRanges", () => {
  it("lit des pages isolées et des plages", () => {
    expect(parsePageRanges("1-3, 5", 10)).toEqual({ ok: true, groups: [[0, 1, 2], [4]] });
    expect(parsePageRanges(" 2 ;4-4 ", 10)).toEqual({ ok: true, groups: [[1], [3]] });
  });

  it("accepte les plages ouvertes, décroissantes et les tirets typographiques", () => {
    expect(parsePageRanges("8-", 10)).toEqual({ ok: true, groups: [[7, 8, 9]] });
    expect(parsePageRanges("-2", 10)).toEqual({ ok: true, groups: [[0, 1]] });
    expect(parsePageRanges("3-1", 10)).toEqual({ ok: true, groups: [[2, 1, 0]] });
    expect(parsePageRanges("2–4", 10)).toEqual({ ok: true, groups: [[1, 2, 3]] });
  });

  it("signale l'élément invalide", () => {
    expect(parsePageRanges("1, 12", 10)).toEqual({ ok: false, token: "12" });
    expect(parsePageRanges("0", 10)).toEqual({ ok: false, token: "0" });
    expect(parsePageRanges("a-b", 10)).toEqual({ ok: false, token: "a-b" });
    expect(parsePageRanges("-", 10)).toEqual({ ok: false, token: "-" });
    expect(parsePageRanges("  ", 10)).toEqual({ ok: false, token: "" });
  });
});

describe("utilitaires", () => {
  it("aplatit les groupes sans doublon", () => {
    expect(flattenGroups([[2, 3], [1, 2], [5]])).toEqual([2, 3, 1, 5]);
  });

  it("découpe en groupes de taille fixe", () => {
    expect(chunkPages(5, 2)).toEqual([[0, 1], [2, 3], [4]]);
    expect(chunkPages(3, 0)).toEqual([[0], [1], [2]]);
    expect(chunkPages(0, 3)).toEqual([]);
  });

  it("écrit des plages compactes", () => {
    expect(formatPageRanges([4, 0, 1, 2, 7, 8])).toBe("1-3, 5, 8-9");
    expect(formatPageRanges([])).toBe("");
  });
});
