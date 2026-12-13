import { describe, expect, it } from "vitest";
import { sanitizeForCharset, wrapText } from "./text";

/** Police fictive : chaque caractère mesure 1 unité. */
const measure = (s: string) => [...s].length;

describe("wrapText", () => {
  it("coupe aux espaces", () => {
    expect(wrapText("le petit chat dort", 9, measure)).toEqual(["le petit", "chat dort"]);
  });

  it("garde les retours à la ligne et les lignes vides", () => {
    expect(wrapText("a\r\n\nb", 10, measure)).toEqual(["a", "", "b"]);
  });

  it("coupe un mot trop long caractère par caractère", () => {
    expect(wrapText("abcdefgh ij", 3, measure)).toEqual(["abc", "def", "gh", "ij"]);
  });

  it("ne produit jamais de ligne vide pour un mot isolé", () => {
    expect(wrapText("x", 0.5, measure)).toEqual(["x"]);
  });
});

describe("sanitizeForCharset", () => {
  const charset = new Set([..."abcé ?"].map((c) => c.codePointAt(0)!));

  it("remplace les caractères absents de la police", () => {
    expect(sanitizeForCharset("abc😀é", charset)).toEqual({ text: "abc?é", replaced: true });
  });

  it("convertit les espaces insécables", () => {
    expect(sanitizeForCharset("a b c", charset)).toEqual({ text: "a b c", replaced: false });
  });
});
