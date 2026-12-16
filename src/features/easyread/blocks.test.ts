import { describe, expect, it } from "vitest";
import { blocksText, bodySize, joinLines, textBlocks, textLines, type TextPiece } from "./blocks";
import type { Annotation } from "../../state/types";
import { chunkRanges, wordEnd } from "../viewer/readAloud";
import { addedBlocks } from "./pageBlocks";
import { clampRuler, DEFAULT_EASY_READ, nextSize, normalizeEasyRead } from "./style";

/** Morceau de texte horizontal ; la largeur suit une moyenne d'un demi-cadratin par caractère. */
const at = (str: string, x: number, y: number, size = 11, width = str.length * size * 0.5): TextPiece => ({ str, width, transform: [size, 0, 0, size, x, y] });

const VIEW = [0, 0, 595, 842] as const;
const FULL = "Voici une ligne de texte qui occupe toute la largeur de la colonne du document";
const CONT = "et la suite du paragraphe continue sur la ligne suivante, presque aussi longue";

describe("lignes d'une page", () => {
  it("réunit les morceaux d'une même ligne et rétablit les espaces", () => {
    const lines = textLines([at("Bon", 50, 700, 11, 18), at("jour", 68, 700, 11, 20), at("à", 94, 700, 11, 6), at(" ", 100, 700, 11, 3), at("tous", 103, 700)]);
    expect(lines.map((l) => l.text)).toEqual(["Bonjour à tous"]);
  });

  it("garde les exposants sur leur ligne et la taille du texte principal", () => {
    const lines = textLines([at("Aire = 12 m", 50, 700, 11, 60), at("2", 110, 704, 6, 4), at(" environ", 114, 700, 11, 40)]);
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toBe("Aire = 12 m2 environ");
    expect(lines[0].size).toBe(11);
    expect(lines[0].v).toBeCloseTo(700);
  });

  it("sépare les cellules d'un tableau, mais pas une puce de son texte", () => {
    const lines = textLines([at("Nom", 50, 700, 11, 20), at("Note", 200, 700, 11, 24), at("1.", 50, 680, 11, 8), at("Conjugue", 90, 680, 11, 50)]);
    expect(lines.map((l) => [l.text, l.row])).toEqual([["Nom\u2003Note", true], ["1. Conjugue", false]]);
  });

  it("lit aussi une page tournée d'un quart de tour", () => {
    const turned = (str: string, x: number, y: number): TextPiece => ({ str, width: str.length * 5, transform: [0, 11, -11, 0, x, y] });
    expect(textLines([turned("Un", 100, 50), turned("deux", 100, 64), turned("Trois", 113, 50)]).map((l) => l.text)).toEqual(["Un deux", "Trois"]);
  });

  it("remplace les ligatures", () => {
    expect(textLines([at("eﬃcace", 50, 700)])[0].text).toBe("efficace");
  });
});

describe("paragraphes", () => {
  it("recolle les lignes d'un paragraphe et les mots coupés", () => {
    expect(textBlocks([at(FULL, 50, 700), at(CONT, 50, 686), at("Fin.", 50, 672)])).toEqual([{ kind: "text", text: `${FULL} ${CONT} Fin.`, tight: false }]);
    expect(joinLines("un exem-", "ple")).toBe("un exemple");
    expect(joinLines("peut-", "être")).toBe("peut-être");
    expect(joinLines("celui-", "ci")).toBe("celui-ci");
    expect(joinLines("Saint-", "Étienne")).toBe("Saint-Étienne");
    expect(joinLines("le résultat -", "dit")).toBe("le résultat - dit");
  });

  it("ouvre un paragraphe après une ligne courte, un retrait ou un grand blanc", () => {
    const short = [at(FULL, 50, 700), at("Fin du premier.", 50, 686), at(FULL, 50, 672), at(CONT, 50, 658)];
    expect(textBlocks(short).map((b) => b.tight)).toEqual([false, false]);
    const indented = [at(FULL, 50, 700), at(CONT, 50, 686), at(FULL.slice(4), 70, 672), at(CONT, 50, 658)];
    expect(textBlocks(indented)).toHaveLength(2);
    const spaced = [at(FULL, 50, 700), at(CONT, 50, 686), at(FULL, 50, 660), at(CONT, 50, 646)];
    expect(textBlocks(spaced)).toHaveLength(2);
  });

  it("garde les vers d'un poème sur des lignes séparées, groupées par strophe", () => {
    const poem = [at("Demain, dès l'aube, à l'heure où blanchit la campagne,", 50, 700), at("Je partirai. Vois-tu, je sais que tu m'attends.", 50, 686), at("J'irai par la forêt,", 50, 672), at("J'irai par la montagne.", 50, 658)];
    const blocks = textBlocks(poem);
    expect(blocks).toHaveLength(4);
    expect(blocks.slice(2).every((b) => b.tight)).toBe(true);
  });

  it("reconnaît les titres, les capitales et les listes", () => {
    const blocks = textBlocks([
      at("La Révolution", 50, 780, 22),
      at("Les causes", 50, 745, 14),
      at(FULL, 50, 720), at(CONT, 50, 706), at(FULL, 50, 692),
      at("EXERCICE 1", 50, 660),
      at("1. Souligne les verbes.", 50, 640), at("2. Donne leur temps.", 50, 626),
      at("• Attention aux accords", 50, 600),
    ], VIEW);
    expect(blocks.map((b) => b.kind)).toEqual(["title", "subtitle", "text", "subtitle", "item", "item", "item"]);
  });

  it("ignore le numéro de page, mais pas un nombre dans la page", () => {
    const blocks = textBlocks([at("12", 290, 30), at(FULL, 50, 700), at("42", 50, 400)], VIEW);
    expect(blocks.map((b) => b.text)).toEqual([FULL, "42"]);
    expect(textBlocks([at("Page 3 / 10", 270, 815), at(FULL, 50, 700)], VIEW)).toHaveLength(1);
  });

  it("poursuit une phrase coupée par un changement de colonne", () => {
    const blocks = textBlocks([at("Le texte de la première colonne qui", 50, 200), at("descend jusqu'en bas de la feuille et", 50, 186), at("reprend en haut de la seconde colonne.", 320, 700)]);
    expect(blocks).toEqual([{ kind: "text", text: "Le texte de la première colonne qui descend jusqu'en bas de la feuille et reprend en haut de la seconde colonne.", tight: false }]);
  });

  it("supporte les pages vides et les morceaux incomplets", () => {
    expect(textBlocks([])).toEqual([]);
    expect(textBlocks([{ str: "sans position" }, at("   ", 10, 10)])).toEqual([]);
    expect(bodySize([])).toBe(11);
    expect(blocksText([{ kind: "text", text: "a", tight: false }, { kind: "text", text: "b", tight: false }])).toBe("a\nb");
  });
});

describe("réglages de la lecture facile", () => {
  it("reprend les réglages d'origine pour toute valeur inattendue", () => {
    expect(normalizeEasyRead(null)).toEqual(DEFAULT_EASY_READ);
    expect(normalizeEasyRead({ font: "comic", size: "grand", spacing: "xlarge", paper: 3 })).toEqual({ ...DEFAULT_EASY_READ, spacing: "xlarge" });
    expect(normalizeEasyRead({ size: 900 }).size).toBe(50);
  });

  it("parcourt les tailles et borne la règle", () => {
    expect(nextSize(22, 1)).toBe(25);
    expect(nextSize(22, -1)).toBe(20);
    expect(nextSize(50, 1)).toBe(50);
    expect(nextSize(14, -1)).toBe(14);
    expect(clampRuler(5)).toBe(36);
    expect(clampRuler(9999)).toBe(320);
  });
});

describe("suivi de la lecture à voix haute", () => {
  it("retrouve chaque phrase dans le paragraphe", () => {
    const text = "Le chat dort. Le chien  aboie ! Et toi ?";
    expect(chunkRanges(text, 18).map(([a, b]) => text.slice(a, b))).toEqual(["Le chat dort.", "Le chien  aboie !", "Et toi ?"]);
    expect(chunkRanges("")).toEqual([]);
  });

  it("trouve la fin du mot prononcé", () => {
    expect(wordEnd("Le chat dort.", 3)).toBe(7);
    expect(wordEnd("Le chat dort.", 8)).toBe(12);
    expect(wordEnd("Le chat dort.", 3, 4)).toBe(7);
    expect(wordEnd("fin", 0)).toBe(3);
  });
});

describe("textes ajoutés dans Goliath", () => {
  it("les reprend de haut en bas, page par page", () => {
    const text = (text: string, y: number, pageId = "p1", size = 12) => ({ id: text, type: "text", pageId, text, size, rect: { x: 0, y, width: 10, height: 10 } }) as unknown as Annotation;
    const blocks = addedBlocks([text("Second\nsuite", 200), text("Titre", 50, "p1", 24), text("Ailleurs", 10, "p2"), text("  ", 0)], "p1");
    expect(blocks.map((b) => [b.kind, b.text, b.tight])).toEqual([["title", "Titre", false], ["text", "Second", false], ["text", "suite", true]]);
  });
});
