import { describe, expect, it } from "vitest";
import { findPattern, luhn, type PatternId } from "./patterns";

const found = (id: PatternId, text: string) => findPattern(id, text).map((s) => text.slice(s.start, s.end));

describe("Informations à caviarder", () => {
  it("repère les adresses e-mail", () => {
    expect(found("email", "Écrire à jean.dupont+pdf@exemple-pro.fr, ou à Élodie@mairie.exemple.org.")).toEqual(["jean.dupont+pdf@exemple-pro.fr", "Élodie@mairie.exemple.org"]);
    expect(found("email", "prix @ 12, a@b")).toEqual([]);
  });

  it("repère les numéros de téléphone français et internationaux", () => {
    expect(found("phone", "Tél. 01 23 45 67 89 ou 06.12.34.56.78, +33 (0)6 12 34 56 78, 0612345678")).toEqual(["01 23 45 67 89", "06.12.34.56.78", "+33 (0)6 12 34 56 78", "0612345678"]);
    expect(found("phone", "Appelez le +44 20 7946 0958.")).toEqual(["+44 20 7946 0958"]);
    expect(found("phone", "Facture 2024 0123456789012, total 1 234 567,89")).toEqual([]);
  });

  it("ne retient que les IBAN dont la clé est juste, sans le texte qui suit", () => {
    expect(found("iban", "IBAN FR76 3000 6000 0112 3456 7890 189 BIC AGRIFRPP")).toEqual(["FR76 3000 6000 0112 3456 7890 189"]);
    expect(found("iban", "DE89370400440532013000")).toEqual(["DE89370400440532013000"]);
    expect(found("iban", "FR76 3000 6000 0112 3456 7890 188")).toEqual([]);
  });

  it("ne retient que les cartes bancaires valides", () => {
    expect(luhn("4111111111111111")).toBe(true);
    expect(found("card", "Carte 4111 1111 1111 1111 exp. 12/27")).toEqual(["4111 1111 1111 1111"]);
    expect(found("card", "Référence 4111 1111 1111 1112")).toEqual([]);
  });

  it("repère les numéros de sécurité sociale", () => {
    // Clé : 97 − (2 69 05 49 588 157 mod 97) = 80.
    expect(found("nir", "NIR : 2 69 05 49 588 157 80.")).toEqual(["2 69 05 49 588 157 80"]);
    expect(found("nir", "NIR : 2 69 05 49 588 157 81.")).toEqual([]);
    expect(found("nir", "1 85 02 2A 123 456")).toEqual(["1 85 02 2A 123 456"]);
  });

  it("repère les dates en chiffres et en lettres", () => {
    expect(found("date", "Né le 12/03/1984, entré le 1er août 2019, fin 2024-12-31, March 5, 2021")).toEqual(["12/03/1984", "1er août 2019", "2024-12-31", "March 5, 2021"]);
    expect(found("date", "Version 1.2.3, page 12/34")).toEqual([]);
  });
});
