import { describe, expect, it } from "vitest";
import { linkHost, normalizeExternalUrl } from "./links";
import { speechChunks } from "./readAloud";
import { findInItems, matchSnippet } from "./search";
import { joinTextItems } from "./textExport";

describe("liens externes", () => {
  it("n'accepte que le web et la messagerie", () => {
    expect(normalizeExternalUrl("https://exemple.fr/a b")).toBe("https://exemple.fr/a%20b");
    expect(normalizeExternalUrl("www.exemple.fr")).toBe("http://www.exemple.fr/");
    expect(normalizeExternalUrl("mailto:contact@exemple.fr")).toBe("mailto:contact@exemple.fr");
    for (const bad of ["file:///C:/Windows/system32/calc.exe", "javascript:alert(1)", "ms-settings:", "\\\\serveur\\partage", "", "mailto:", "http://"]) {
      expect(normalizeExternalUrl(bad)).toBeNull();
    }
  });

  it("donne le site d'un lien", () => {
    expect(linkHost("https://Docs.Exemple.fr/page")).toBe("docs.exemple.fr");
    expect(linkHost("mailto:a@b.fr")).toBe("mailto:");
    expect(linkHost("pas une adresse")).toBe("");
  });
});

describe("lecture à voix haute", () => {
  it("découpe le texte en phrases de longueur raisonnable", () => {
    expect(speechChunks("  ")).toEqual([]);
    expect(speechChunks("Bonjour. Comment allez-vous ? Très bien !", 20)).toEqual(["Bonjour.", "Comment allez-vous ?", "Très bien !"]);
    const long = "mot ".repeat(200);
    const chunks = speechChunks(long, 50);
    expect(chunks.every((c) => c.length <= 50)).toBe(true);
    expect(chunks.join(" ").split(" ").filter(Boolean)).toHaveLength(200);
  });
});

describe("texte du document", () => {
  it("rassemble les éléments de texte en lignes", () => {
    expect(joinTextItems([{ str: "Titre", hasEOL: true }, { str: "Première " }, { str: "ligne  ", hasEOL: true }, { str: "" }])).toBe("Titre\nPremière ligne");
  });
});

describe("recherche — mots entiers et extraits", () => {
  const items = [{ str: "Le chat et le chaton dorment.", hasEOL: true }, { str: "Chat !" }];

  it("ne garde que les mots entiers sur demande", () => {
    expect(findInItems(items, "chat", false)).toHaveLength(3);
    expect(findInItems(items, "chat", false, true)).toHaveLength(2);
    expect(findInItems(items, "chat", true, true)).toHaveLength(1);
    expect(findInItems(items, "le chat", false, true)).toHaveLength(1);
  });

  it("montre le texte autour du résultat", () => {
    const [, second] = findInItems(items, "chat", false, true);
    expect(matchSnippet(items, second, 12)).toEqual({ before: "…on dorment. ", text: "Chat", after: " !" });
  });
});
