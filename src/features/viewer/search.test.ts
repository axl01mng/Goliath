import { describe, expect, it } from "vitest";
import { findInItems, foldItems } from "./search";

describe("recherche", () => {
  it("ignore la casse, les accents et les espaces multiples", () => {
    const items = [{ str: "Le  Château " }, { str: "de", hasEOL: true }, { str: "Versailles" }];
    expect(foldItems(items, false).text).toBe("le chateau de versailles");
    const [m] = findInItems(items, "chateau de", false);
    expect(m).toEqual({ start: [0, 4], end: [1, 2] });
    expect(findInItems(items, "CHÂTEAU", true)).toHaveLength(0);
    expect(findInItems(items, "Château", true)).toHaveLength(1);
  });

  it("trouve toutes les occurrences et décompose les ligatures", () => {
    const items = [{ str: "eﬃcace, efficace" }];
    const matches = findInItems(items, "efficace", false);
    expect(matches).toHaveLength(2);
    // La ligature compte pour un seul caractère d'origine.
    expect(matches[0]).toEqual({ start: [0, 0], end: [0, 6] });
    expect(matches[1]).toEqual({ start: [0, 8], end: [0, 16] });
  });

  it("relie les mots coupés par un retour à la ligne", () => {
    const items = [{ str: "vos PDF,", hasEOL: true }, { str: "sans limites" }];
    expect(findInItems(items, "pdf, sans", false)).toEqual([{ start: [0, 4], end: [1, 4] }]);
  });

  it("ne trouve rien pour une requête vide", () => {
    expect(findInItems([{ str: "abc" }], "   ", false)).toEqual([]);
  });
});
