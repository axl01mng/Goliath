import { PDFDict, PDFDocument, PDFName, PDFPage, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { Point } from "../../state/types";
import { parseContent } from "./contentStream";
import { parseCMap } from "./pdfFonts";
import { listGlyphs, removeTextInRegions, type PageGlyph } from "./textEdit";

const box = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

const textOf = (glyphs: PageGlyph[]) => glyphs.map((g) => g.text).join("");

/** Chaque glyphe restant existait déjà, avec le même texte, exactement au même endroit. */
function expectSamePositions(before: PageGlyph[], after: PageGlyph[]) {
  for (const g of after) {
    const match = before.find((b) => b.text === g.text && Math.abs(b.origin.x - g.origin.x) < 1e-6 && Math.abs(b.origin.y - g.origin.y) < 1e-6);
    expect(match, `« ${g.text} » en ${g.origin.x}, ${g.origin.y}`).toBeDefined();
  }
}

/** Centre d'un glyphe (avance et hauteur approximatives) pour viser une zone. */
const around = (g: PageGlyph, pad = 1) => box(g.origin.x + 0.5, g.origin.y - pad, g.origin.x + g.size * 0.4, g.origin.y + g.size * 0.5);

/** Page dont on fixe le contenu et les ressources à la main. */
function rawPage(doc: PDFDocument, content: string, resources: Record<string, unknown>): PDFPage {
  const page = doc.addPage([400, 400]);
  const ctx = doc.context;
  page.node.set(PDFName.of("Contents"), ctx.register(ctx.flateStream(content)));
  page.node.set(PDFName.of("Resources"), ctx.obj(resources as never));
  return page;
}

function widthFont(doc: PDFDocument) {
  // Police simple à largeurs explicites : espace 250, lettres 500 (codes 32 à 90).
  const widths = Array.from({ length: 59 }, (_, i) => (i === 0 ? 250 : 500));
  return doc.context.register(
    doc.context.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Essai", FirstChar: 32, LastChar: 90, Widths: widths, Encoding: "WinAnsiEncoding" }),
  );
}

async function reload(doc: PDFDocument) {
  return PDFDocument.load(await doc.save());
}

describe("flux de contenu", () => {
  it("lit les chaînes avec échappements, les tableaux et les images en ligne", () => {
    const ops = parseContent(new TextEncoder().encode("BT (a\\(b\\)c\\\\d\\101\\\ne) Tj [<4142> -20 (C)] TJ ET"));
    expect(ops.map((o) => o.op)).toEqual(["BT", "Tj", "TJ", "ET"]);
    const s = ops[1].operands[0];
    expect(s.t === "str" && new TextDecoder().decode(s.v)).toBe("a(b)c\\dAe");
    const arr = ops[2].operands[0];
    expect(arr.t === "arr" && arr.v.map((v) => v.t)).toEqual(["str", "num", "str"]);
  });

  it("lit une CMap ToUnicode (bfchar et bfrange)", () => {
    const cmap = parseCMap(
      new TextEncoder().encode(
        "1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfchar <0001> <0041> endbfchar 2 beginbfrange <0003> <0004> <0043> <0010> <0011> [<00E9> <0153>] endbfrange",
      ),
    );
    expect(cmap.unicode.get(1)).toBe("A");
    expect(cmap.unicode.get(4)).toBe("D");
    expect(cmap.unicode.get(0x11)).toBe("œ");
    expect(cmap.codespaces[0].len).toBe(2);
  });
});

describe("retrait du texte d'origine", () => {
  it("retire un mot écrit en police standard sans déplacer le reste de la ligne", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([400, 400]).drawText("Bonjour le monde", { x: 50, y: 300, size: 12, font });
    const loaded = await reload(doc);
    const page = loaded.getPage(0);
    const before = listGlyphs(page);
    expect(textOf(before)).toBe("Bonjour le monde");

    const x0 = 50 + font.widthOfTextAtSize("Bonjour ", 12);
    const x1 = 50 + font.widthOfTextAtSize("Bonjour le", 12);
    const result = removeTextInRegions(page, [box(x0 - 1, 295, x1 + 1, 315)]);
    expect(result.regions[0].glyphs.map((g) => g.font.unicode(g.code)).join("")).toBe("le");
    expect(result.regions[0].glyphs[0].size).toBeCloseTo(12);
    expect(result.regions[0].glyphs[0].origin.x).toBeCloseTo(x0);
    expect(result.regions[0].glyphs[0].origin.y).toBeCloseTo(300);

    const after = listGlyphs(page);
    expect(textOf(after)).toBe("Bonjour  monde");
    expectSamePositions(before, after);
    // Le fichier enregistré se relit et garde le résultat.
    expect(textOf(listGlyphs((await reload(loaded)).getPage(0)))).toBe("Bonjour  monde");
  });

  it("tient compte de Tc, Tw, des décalages TJ et des opérateurs ' et \"", async () => {
    const doc = await PDFDocument.create();
    const f1 = widthFont(doc);
    const page = rawPage(doc, "BT /F1 10 Tf 2 Tc 3 Tw 100 300 Td [(AB) -200 (C D)] TJ 14 TL (EF) ' 1 0.5 (GH) \" ET", { Font: { F1: f1 } });
    const before = listGlyphs(page);
    expect(textOf(before)).toBe("ABC DEFGH");
    const at = (t: string) => before.find((g) => g.text === t)!;
    const result = removeTextInRegions(page, [around(at("C")), around(at("F")), around(at("G"))]);
    expect(result.regions.map((r) => r.glyphs.length)).toEqual([1, 1, 1]);
    const after = listGlyphs(page);
    expect(textOf(after)).toBe("AB DEH");
    expectSamePositions(before, after);
  });

  it("retire un glyphe d'une police composite Identity-H et sait réencoder ses caractères", async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const toUnicode = ctx.register(
      ctx.flateStream(
        "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Essai def 1 begincodespacerange <0000> <FFFF> endcodespacerange 2 beginbfchar <0001> <0041> <0002> <0042> endbfchar 1 beginbfrange <0003> <0004> <0043> endbfrange endcmap end end",
      ),
    );
    const cid = ctx.register(ctx.obj({ Type: "Font", Subtype: "CIDFontType2", BaseFont: "ABCDEF+Essai", W: [1, [600, 700]], DW: 1000 }));
    const f0 = ctx.register(ctx.obj({ Type: "Font", Subtype: "Type0", BaseFont: "ABCDEF+Essai", Encoding: "Identity-H", DescendantFonts: [cid], ToUnicode: toUnicode }));
    const page = rawPage(doc, "BT /F0 20 Tf 50 100 Td <0001000200030004> Tj ET", { Font: { F0: f0 } });
    const before = listGlyphs(page);
    expect(textOf(before)).toBe("ABCD");
    expect(before[2].origin.x).toBeCloseTo(50 + 20 * 0.6 + 20 * 0.7);

    const result = removeTextInRegions(page, [around(before[1])]);
    const removed = result.regions[0].glyphs[0];
    expect(removed.font.subset).toBe(true);
    expect([...removed.font.encode("C")!]).toEqual([0, 3]);
    expect(removed.font.encode("Z")).toBeUndefined();
    expect([...result.used.get(removed.font)!]).toEqual([1, 2, 3, 4]);
    const after = listGlyphs(page);
    expect(textOf(after)).toBe("ACD");
    expectSamePositions(before, after);
  });

  it("copie un formulaire XObject réutilisé au lieu de le modifier partout", async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const f1 = widthFont(doc);
    const form = ctx.register(
      ctx.flateStream("BT /F1 10 Tf 0 0 Td (XY) Tj ET", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 50, 20], Resources: { Font: { F1: f1 } } }),
    );
    const page = rawPage(doc, "q 1 0 0 1 100 100 cm /Fm1 Do Q q 1 0 0 1 100 300 cm /Fm1 Do Q", { XObject: { Fm1: form } });
    const before = listGlyphs(page);
    expect(textOf(before)).toBe("XYXY");
    const result = removeTextInRegions(page, [around(before[0])]);
    expect(result.regions[0].glyphs).toHaveLength(1);
    const after = listGlyphs(page);
    expect(textOf(after)).toBe("YXY");
    expectSamePositions(before, after);
    // Le formulaire d'origine n'a pas changé ; une copie a été ajoutée aux ressources.
    const xobjects = (page.node.Resources()!.lookup(PDFName.of("XObject")) as PDFDict).keys().map((k) => k.decodeText());
    expect(xobjects).toContain("Fm1");
    expect(xobjects.length).toBe(2);
  });

  it("retire l'ancien formulaire des ressources de la page sans toucher aux autres pages", async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const f1 = widthFont(doc);
    // Formulaire sans ressources propres (il utilise celles de la page), qui en appelle un autre.
    const inner = ctx.register(
      ctx.flateStream("BT /F1 10 Tf 0 0 Td (XY) Tj ET", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 50, 20], Resources: { Font: { F1: f1 } } }),
    );
    const outer = ctx.register(ctx.flateStream("q /Fm2 Do Q", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 50, 20] }));
    const shared = ctx.register(ctx.obj({ XObject: { Fm1: outer, Fm2: inner } }));
    const a = rawPage(doc, "q 1 0 0 1 100 100 cm /Fm1 Do Q", {});
    const b = rawPage(doc, "q 1 0 0 1 100 100 cm /Fm1 Do Q", {});
    a.node.set(PDFName.of("Resources"), shared);
    b.node.set(PDFName.of("Resources"), shared);
    const names = (p: PDFPage) => (p.node.Resources()!.lookup(PDFName.of("XObject")) as PDFDict).keys().map((k) => k.decodeText());

    removeTextInRegions(a, [around(listGlyphs(a)[0])]);
    expect(textOf(listGlyphs(a))).toBe("Y");
    expect(textOf(listGlyphs(b))).toBe("XY");
    // Page modifiée : ses propres ressources, sans les deux formulaires d'origine.
    expect(names(a).filter((n) => n === "Fm1" || n === "Fm2")).toEqual([]);
    expect(names(a)).toHaveLength(2);
    // L'autre page garde le dictionnaire partagé, inchangé.
    expect(b.node.get(PDFName.of("Resources"))).toBe(shared);
    expect(names(b)).toEqual(["Fm1", "Fm2"]);

    // Une fois la seconde page retirée, les formulaires d'origine ne sont plus dans le fichier.
    doc.removePage(1);
    const reloaded = await reload(doc);
    expect(textOf(listGlyphs(reloaded.getPage(0)))).toBe("Y");
    const { collectGarbage } = await import("./gc");
    collectGarbage(doc);
    expect(doc.context.lookup(outer)).toBeUndefined();
    expect(doc.context.lookup(inner)).toBeUndefined();
  });

  it("ignore les données d'une image en ligne et gère le texte invisible ou de découpe", async () => {
    const doc = await PDFDocument.create();
    const f1 = widthFont(doc);
    const page = rawPage(
      doc,
      "q 10 0 0 10 0 0 cm BI /W 4 /H 1 /CS /G /BPC 8 ID AEIB EI Q BT /F1 10 Tf 50 50 Td (Z) Tj 3 Tr 0 20 Td (O) Tj 7 Tr 0 20 Td (K) Tj ET",
      { Font: { F1: f1 } },
    );
    const before = listGlyphs(page);
    expect(textOf(before)).toBe("ZOK");
    expect(before.map((g) => g.visible)).toEqual([true, false, false]);
    const result = removeTextInRegions(page, [around(before[0]), around(before[1]), around(before[2])]);
    expect(result.regions[0].glyphs).toHaveLength(1);
    expect(result.regions[1]).toMatchObject({ hidden: 1, blocked: false });
    expect(result.regions[2]).toMatchObject({ glyphs: [], blocked: true });
    expect(textOf(listGlyphs(page))).toBe("K");
  });

  it("ne modifie pas la page quand aucune zone ne contient de texte", async () => {
    const doc = await PDFDocument.create();
    const f1 = widthFont(doc);
    const page = rawPage(doc, "BT /F1 10 Tf 50 50 Td (A) Tj ET", { Font: { F1: f1 } });
    const contents = page.node.get(PDFName.of("Contents"));
    const result = removeTextInRegions(page, [box(300, 300, 350, 350)]);
    expect(result.regions[0]).toMatchObject({ glyphs: [], hidden: 0, blocked: false });
    expect(page.node.get(PDFName.of("Contents"))).toBe(contents);
  });
});
