import { describe, expect, it } from "vitest";
import { hasLang, isOcrLang, toggleLang } from "./langs";

describe("langues de la reconnaissance de texte", () => {
  it("ajoute et retire des langues, dans un ordre constant", () => {
    expect(toggleLang("fra", "deu")).toBe("fra+deu");
    expect(toggleLang("fra+deu", "spa")).toBe("fra+spa+deu");
    expect(toggleLang("fra+deu", "fra")).toBe("deu");
    expect(toggleLang("spa", "spa")).toBe("spa");
    expect(hasLang("fra+spa", "spa")).toBe(true);
    expect(hasLang("fra+spa", "eng")).toBe(false);
  });

  it("n'accepte que les langues livrées", () => {
    for (const ok of ["fra", "eng", "fra+eng", "spa+deu"]) expect(isOcrLang(ok)).toBe(true);
    for (const bad of ["", "ita", "eng+fra", "fra+fra", "../fra", "fra+", null, 3]) expect(isOcrLang(bad)).toBe(false);
  });
});
