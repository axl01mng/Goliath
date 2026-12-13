import { describe, expect, it } from "vitest";
import { blankModel, clampPageCount, MAX_NEW_PAGES, paperSize, sizeInMillimetres, untitledTitle } from "./newDocument";

describe("paperSize", () => {
  it("donne les formats usuels en points, selon l'orientation", () => {
    expect(paperSize("a4", "portrait")).toEqual({ w: 595.28, h: 841.89 });
    expect(paperSize("a4", "landscape")).toEqual({ w: 841.89, h: 595.28 });
    expect(paperSize("letter", "portrait")).toEqual({ w: 612, h: 792 });
    expect(paperSize("legal", "landscape")).toEqual({ w: 1008, h: 612 });
  });

  it("correspond aux dimensions en millimètres", () => {
    expect(sizeInMillimetres(paperSize("a4", "portrait"))).toEqual({ w: 210, h: 297 });
    expect(sizeInMillimetres(paperSize("a5", "portrait"))).toEqual({ w: 148, h: 210 });
    expect(sizeInMillimetres(paperSize("a3", "landscape"))).toEqual({ w: 420, h: 297 });
  });
});

describe("clampPageCount", () => {
  it("ramène le nombre de pages entre 1 et le maximum", () => {
    expect(clampPageCount(3)).toBe(3);
    expect(clampPageCount(0)).toBe(1);
    expect(clampPageCount(-4)).toBe(1);
    expect(clampPageCount(2.6)).toBe(3);
    expect(clampPageCount(Number.NaN)).toBe(1);
    expect(clampPageCount(MAX_NEW_PAGES + 10)).toBe(MAX_NEW_PAGES);
  });
});

describe("blankModel", () => {
  it("crée des pages vierges du format choisi, sans source ni annotation", () => {
    const model = blankModel({ format: "letter", orientation: "landscape", pages: 3 });
    expect(model.pages).toHaveLength(3);
    expect(model.annotations).toEqual([]);
    expect(model.formValues).toEqual({});
    for (const page of model.pages) {
      expect(page).toMatchObject({ kind: "blank", source: null, width: 792, height: 612, rotation: 0, baseRotation: 0 });
    }
    expect(new Set(model.pages.map((p) => p.id)).size).toBe(3);
  });
});

describe("untitledTitle", () => {
  it("numérote les documents sans titre déjà ouverts", () => {
    expect(untitledTitle("Document sans titre", [])).toBe("Document sans titre.pdf");
    expect(untitledTitle("Document sans titre", ["rapport.pdf", "document sans titre.pdf"])).toBe("Document sans titre 2.pdf");
    expect(untitledTitle("Document sans titre", ["Document sans titre.pdf", "Document sans titre 2.pdf"])).toBe("Document sans titre 3.pdf");
  });
});
