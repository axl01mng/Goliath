import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFPage, PDFStream, PDFString, StandardFonts } from "pdf-lib";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { pageTexts } from "../../test/pdfFixtures";
import { parseContent } from "./contentStream";
import { zeroSamples } from "./imageEdit";
import { streamBytes } from "./pdfFonts";
import { needlesOf, redactPdf, type RedactInput, type RedactMark, type RedactPage } from "./redactPdf";
import { listGlyphs, pageContent } from "./textEdit";

const SIZE = 400;
const A4: RedactPage = { view: [0, 0, SIZE, SIZE], baseRotation: 0, rotation: 0 };
const latin1 = new TextDecoder("latin1");

/** Zone donnée en coordonnées PDF (origine en bas à gauche). */
const mark = (x0: number, y0: number, x1: number, y1: number, extra: Partial<RedactMark> = {}): RedactMark => ({
  page: 0,
  rects: [{ x: x0, y: SIZE - y1, w: x1 - x0, h: y1 - y0 }],
  color: "#000000",
  ...extra,
});

const input = (bytes: Uint8Array, marks: RedactMark[], extra: Partial<RedactInput> = {}): RedactInput => ({
  bytes,
  marks,
  pages: [A4, A4, A4],
  removeHidden: false,
  ...extra,
});

function rawPage(doc: PDFDocument, content: string, resources: Record<string, unknown> = {}): PDFPage {
  const page = doc.addPage([SIZE, SIZE]);
  const ctx = doc.context;
  page.node.set(PDFName.of("Contents"), ctx.register(ctx.flateStream(content)));
  page.node.set(PDFName.of("Resources"), ctx.obj(resources as never));
  return page;
}

/** Police simple : espace 250, « I » 200, autres lettres 500. */
function widthFont(doc: PDFDocument) {
  const widths = Array.from({ length: 95 }, (_, i) => (i === 0 ? 250 : i === 41 ? 200 : 500));
  return doc.context.register(
    doc.context.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Essai", FirstChar: 32, LastChar: 126, Widths: widths, Encoding: "WinAnsiEncoding" }),
  );
}

/** Fichier brut et tous ses flux décodés. */
async function everything(bytes: Uint8Array): Promise<string> {
  const out = [latin1.decode(bytes)];
  for (const [, obj] of (await PDFDocument.load(bytes, { updateMetadata: false })).context.enumerateIndirectObjects()) {
    if (obj instanceof PDFStream) {
      try {
        out.push(latin1.decode(streamBytes(obj)));
      } catch {
        /* image non décodable */
      }
    } else out.push(String(obj));
  }
  return out.join("\n");
}

const hex = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16)).join("");
const glyphText = async (bytes: Uint8Array, page = 0) => listGlyphs((await PDFDocument.load(bytes)).getPage(page)).map((g) => g.text).join("");

describe("caviardage — texte", () => {
  it("retire le texte touché, laisse le reste en place et n'en garde aucune trace", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([SIZE, SIZE]).drawText("Nom : DUPONT, Paris", { x: 50, y: 300, size: 12, font });
    const src = await doc.save();
    const before = listGlyphs((await PDFDocument.load(src)).getPage(0));
    const x0 = before.find((g) => g.text === "D")!.origin.x;
    const x1 = before.find((g) => g.text === ",")!.origin.x;
    const result = await redactPdf(input(src, [mark(x0, 297, x1, 310)]));
    expect(result.needsImage).toEqual([]);
    expect(result.removed.glyphs).toBe(6);
    const after = listGlyphs((await PDFDocument.load(result.bytes!)).getPage(0));
    expect(after.map((g) => g.text).join("")).toBe("Nom : , Paris");
    for (const g of after) expect(before.some((b) => b.text === g.text && Math.abs(b.origin.x - g.origin.x) < 1e-3)).toBe(true);
    const all = (await everything(result.bytes!)).toLowerCase();
    expect(all).not.toContain("dupont");
    expect(all).not.toContain(hex("DUPONT"));
    expect((await pageTexts(result.bytes!))[0]).not.toContain("DUPONT");
  });

  it("ne laisse pas deviner les lettres par leurs positions (un Td par lettre)", async () => {
    const doc = await PDFDocument.create();
    const f1 = widthFont(doc);
    rawPage(doc, "BT /F1 10 Tf 50 100 Td (A) Tj 5 0 Td (D) Tj 5.5 0 Td (I) Tj 2.25 0 Td (X) Tj 5.125 0 Td (Z) Tj 0 -20 TD (B) Tj T* (C) Tj ET BT /F1 10 Tf 50 200 Td T* (E) Tj ET", {
      Font: { F1: f1 },
    });
    const src = await doc.save();
    const before = listGlyphs((await PDFDocument.load(src)).getPage(0));
    const result = await redactPdf(input(src, [mark(55, 95, 67.8, 112)]));
    const page = (await PDFDocument.load(result.bytes!)).getPage(0);
    const after = listGlyphs(page);
    expect(after.map((g) => g.text).join("")).toBe("AZBCE");
    for (const g of after) {
      const b = before.find((x) => x.text === g.text)!;
      expect(g.origin.x).toBeCloseTo(b.origin.x, 4);
      expect(g.origin.y).toBeCloseTo(b.origin.y, 4);
    }
    // Aucun déplacement intermédiaire (2.25 = largeur du « I ») ne reste dans le flux.
    const ops = parseContent(pageContent(page)!);
    const first = ops.slice(0, ops.findIndex((o) => o.op === "ET"));
    expect(first.some((o) => o.op === "Td" || o.op === "TD" || o.op === "T*")).toBe(false);
    expect(latin1.decode(pageContent(page)!)).not.toContain("2.25");
  });

  it("retire aussi le texte invisible, de découpe, et celui des formulaires XObject partagés", async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const f1 = widthFont(doc);
    const form = ctx.register(
      ctx.flateStream("BT /F1 10 Tf 0 0 Td (SECRET) Tj ET", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 90, 20], Resources: { Font: { F1: f1 } } }),
    );
    const shared = { Font: { F1: f1 }, XObject: { Fm: form } };
    rawPage(doc, "q 1 0 0 1 50 100 cm /Fm Do Q BT /F1 10 Tf 3 Tr 50 100 Td (CACHE) Tj 7 Tr 0 2 Td (MASQUE) Tj ET", shared);
    rawPage(doc, "q 1 0 0 1 50 100 cm /Fm Do Q", shared);
    const src = await doc.save();
    const one = await redactPdf(input(src, [mark(40, 95, 120, 115)]));
    expect(await glyphText(one.bytes!)).toBe("");
    expect(await glyphText(one.bytes!, 1)).toBe("SECRET");
    expect(one.leftovers).toContainEqual({ text: "SECRET", where: 2 });
    // Caviardé sur les deux pages : plus rien dans le fichier.
    const both = await redactPdf(input(src, [mark(40, 95, 120, 115), mark(40, 95, 120, 115, { page: 1 })]));
    expect(both.leftovers).toEqual([]);
    const all = await everything(both.bytes!);
    for (const word of ["SECRET", "CACHE", "MASQUE"]) {
      expect(all).not.toContain(word);
      expect(all.toLowerCase()).not.toContain(hex(word));
    }
  });

  it("demande une image de la page quand une police est illisible, puis remplace la page", async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const cid = ctx.register(ctx.obj({ Type: "Font", Subtype: "CIDFontType0", BaseFont: "Kanji" }));
    const f0 = ctx.register(ctx.obj({ Type: "Font", Subtype: "Type0", BaseFont: "Kanji", Encoding: "90ms-RKSJ-H", DescendantFonts: [cid] }));
    rawPage(doc, "BT /F0 10 Tf 50 100 Td (SECRET) Tj ET", { Font: { F0: f0 } });
    const src = await doc.save();
    const marks = [mark(40, 95, 120, 115)];
    const first = await redactPdf(input(src, marks));
    expect(first.bytes).toBeNull();
    expect(first.needsImage).toEqual([{ page: 0, reasons: ["font"] }]);
    const second = await redactPdf(input(src, marks, { images: { 0: TINY_JPEG } }));
    expect(second.imagePages).toEqual([0]);
    expect(await everything(second.bytes!)).not.toContain("SECRET");
  });
});

describe("caviardage — images et tracés", () => {
  /** Image 4 × 4 en gris, compressée avec le prédicteur PNG « Up ». */
  function grayImage(doc: PDFDocument, extra: Record<string, unknown> = {}) {
    const rows = [10, 20, 30, 40].map((v) => [v, v + 1, v + 2, v + 3]);
    const coded = rows.flatMap((r, y) => [2, ...r.map((v, x) => (y ? v - rows[y - 1][x] : v))]);
    const ctx = doc.context;
    return ctx.register(
      ctx.stream(new Uint8Array(deflateSync(Uint8Array.from(coded))), {
        Type: "XObject",
        Subtype: "Image",
        Width: 4,
        Height: 4,
        BitsPerComponent: 8,
        ColorSpace: "DeviceGray",
        Filter: "FlateDecode",
        DecodeParms: { Predictor: 15, Columns: 4 },
        ...extra,
      } as never),
    );
  }
  const imageOf = async (bytes: Uint8Array) => {
    const xobjects = (await PDFDocument.load(bytes)).getPage(0).node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
    return xobjects.values().map((ref) => xobjects.context.lookup(ref) as PDFStream);
  };

  it("noircit les pixels de la zone, dans l'image et dans son masque", async () => {
    const doc = await PDFDocument.create();
    const img = grayImage(doc, { SMask: grayImage(doc) });
    rawPage(doc, "q 40 0 0 40 100 100 cm /Im Do Q", { XObject: { Im: img } });
    // Angle bas gauche de l'image (un pixel, plus un pixel de marge).
    const result = await redactPdf(input(await doc.save(), [mark(90, 90, 109, 109)]));
    const [image] = await imageOf(result.bytes!);
    const expected = [10, 11, 12, 13, 20, 21, 22, 23, 0, 0, 32, 33, 0, 0, 42, 43];
    expect([...streamBytes(image)]).toEqual(expected);
    expect([...streamBytes(image.dict.lookup(PDFName.of("SMask"), PDFStream))]).toEqual(expected);
    expect(result.removed.images).toBe(1);
  });

  it("supprime une image entièrement couverte et signale celles qu'elle ne sait pas réécrire", async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const jpx = ctx.register(ctx.stream("SECRETJPX", { Type: "XObject", Subtype: "Image", Width: 9, Height: 1, Filter: "JPXDecode" } as never));
    rawPage(doc, "q 40 0 0 40 100 100 cm /Im Do Q", { XObject: { Im: jpx } });
    const src = await doc.save();
    const whole = await redactPdf(input(src, [mark(90, 90, 150, 150)]));
    expect(await everything(whole.bytes!)).not.toContain("SECRETJPX");
    expect((await redactPdf(input(src, [mark(90, 90, 120, 120)]))).needsImage).toEqual([{ page: 0, reasons: ["image"] }]);
  });

  it("confie les JPEG au moteur fourni", async () => {
    const doc = await PDFDocument.create();
    const image = await doc.embedJpg(TINY_JPEG);
    doc.addPage([SIZE, SIZE]).drawImage(image, { x: 100, y: 100, width: 100, height: 100 });
    const src = await doc.save();
    const marks = [mark(90, 90, 120, 120)];
    expect((await redactPdf(input(src, marks))).needsImage).toHaveLength(1);
    let asked = 0;
    const result = await redactPdf(input(src, marks), async (_jpeg, _w, _h, rects) => {
      asked = rects.length;
      return new TextEncoder().encode("NOUVEAU");
    });
    expect(asked).toBe(1);
    expect(latin1.decode((await imageOf(result.bytes!))[0].getContents())).toBe("NOUVEAU");
  });

  it("efface des échantillons de moins de 8 bits", () => {
    const data = Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    zeroSamples(data, 16, 3, 1, [{ x0: 5 / 16, x1: 11 / 16, y0: 0.4, y1: 0.6 }]);
    // Pixels 4 à 11 (marge comprise) des trois lignes (marge comprise).
    expect([...data]).toEqual([0xf0, 0x0f, 0xf0, 0x0f, 0xf0, 0x0f]);
  });

  it("retire les lettres vectorisées, garde les cadres, signale les grands tracés complexes", async () => {
    const doc = await PDFDocument.create();
    const letter = "60 100 m 62 110 l 64 100 l 66 104 l 61 104 l h";
    const card = "20 20 m 300 20 l 310 20 320 30 320 40 c 320 200 l 320 210 310 220 300 220 c 20 220 l h";
    rawPage(doc, `q 1 0 0 RG ${card} S 10 90 200 40 re S ${letter} f 200 300 10 10 re f Q`);
    const result = await redactPdf(input(await doc.save(), [mark(50, 95, 90, 120)]));
    expect(result.needsImage).toEqual([]);
    expect(result.removed.paths).toBe(1);
    const ops = parseContent(pageContent((await PDFDocument.load(result.bytes!)).getPage(0))!);
    expect(ops.filter((o) => o.op === "c")).toHaveLength(2);
    expect(ops.filter((o) => o.op === "re")).toHaveLength(3); // cadre, carré et cache
    expect(latin1.decode(pageContent((await PDFDocument.load(result.bytes!)).getPage(0))!)).not.toContain("62 110 l");

    const curve = Array.from({ length: 40 }, (_, i) => `${20 + i * 8} ${100 + (i % 3) * 9} l`).join(" ");
    const other = await PDFDocument.create();
    rawPage(other, `10 100 m ${curve} S`);
    const src = await other.save();
    expect((await redactPdf(input(src, [mark(50, 95, 90, 120)]))).needsImage).toEqual([{ page: 0, reasons: ["vector"] }]);
    // La même courbe, loin de la zone : rien à faire.
    expect((await redactPdf(input(src, [mark(50, 200, 90, 220)]))).needsImage).toEqual([]);
  });
});

describe("caviardage — annotations et données cachées", () => {
  it("retire liens, commentaires, réponses et champs de la zone, et rien d'autre", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([SIZE, SIZE]);
    const ctx = doc.context;
    const add = (dict: Record<string, unknown>) => {
      const ref = ctx.register(ctx.obj({ Type: "Annot", ...dict } as never));
      page.node.addAnnot(ref);
      return ref;
    };
    add({ Subtype: "Link", Rect: [50, 100, 120, 115], A: { S: "URI", URI: PDFString.of("https://exemple.test/SECRET") } });
    const note = add({ Subtype: "Text", Rect: [60, 100, 80, 120], Contents: PDFHexString.fromText("CONFIDENTIEL") });
    add({ Subtype: "Text", Rect: [300, 300, 320, 320], IRT: note, Contents: PDFString.of("REPONSE") });
    add({ Subtype: "Link", Rect: [300, 10, 320, 20], A: { S: "URI", URI: PDFString.of("https://exemple.test/public") } });
    const form = doc.getForm();
    const secret = form.createTextField("nom");
    secret.setText("DURAND");
    secret.addToPage(page, { x: 50, y: 95, width: 80, height: 20 });
    const other = form.createTextField("ville");
    other.setText("Lyon");
    other.addToPage(page, { x: 50, y: 200, width: 80, height: 20 });
    const result = await redactPdf(input(await doc.save(), [mark(40, 95, 130, 120)]));
    const all = await everything(result.bytes!);
    for (const word of ["SECRET", "REPONSE", "DURAND"]) expect(all).not.toContain(word);
    expect(all).not.toContain(String(PDFHexString.fromText("CONFIDENTIEL")));
    expect(all).toContain("https://exemple.test/public");
    const out = await PDFDocument.load(result.bytes!);
    expect(out.getForm().getFields().map((f) => f.getName())).toEqual(["ville"]);
    expect(result.removed.annotations).toBe(4);
  });

  it("retire les copies du texte : balisage, vignette, données privées et, sur demande, métadonnées", async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const f1 = widthFont(doc);
    const page = rawPage(
      doc,
      "/Span <</MCID 0 /ActualText (SECRET)>> BDC BT /F1 10 Tf 50 100 Td (SECRET) Tj ET EMC /Span /MC1 BDC EMC BT /F1 10 Tf 50 200 Td (Public) Tj ET",
      { Font: { F1: f1 }, Properties: { MC1: { MCID: 1, ActualText: PDFString.of("SECRET") } } },
    );
    page.node.set(PDFName.of("Thumb"), ctx.register(ctx.stream("SECRETVIGNETTE")));
    page.node.set(PDFName.of("PieceInfo"), ctx.obj({ App: { Private: PDFString.of("SECRET") } } as never));
    const elem = ctx.register(ctx.obj({ Type: "StructElem", S: "P", Pg: page.ref, K: 0, Alt: PDFString.of("SECRET"), ActualText: PDFString.of("SECRET") } as never));
    doc.catalog.set(PDFName.of("StructTreeRoot"), ctx.register(ctx.obj({ Type: "StructTreeRoot", K: [elem] } as never)));
    doc.setTitle("Dossier SECRET");
    doc.setAuthor("Auteur");
    await doc.attach(new TextEncoder().encode("SECRET"), "annexe.txt", { mimeType: "text/plain" });
    const src = await doc.save();
    const kept = await redactPdf(input(src, [mark(40, 95, 90, 112)]));
    expect(kept.leftovers).toEqual([{ text: "SECRET", where: "info" }]);
    const result = await redactPdf(input(src, [mark(40, 95, 90, 112)], { removeHidden: true }));
    expect(result.leftovers).toEqual([]);
    const all = await everything(result.bytes!);
    expect(all).not.toContain("SECRET");
    expect(all).not.toContain("annexe.txt");
    expect((await PDFDocument.load(result.bytes!, { updateMetadata: false })).getAuthor()).toBeUndefined();
    expect(await glyphText(result.bytes!)).toBe("Public");
  });

  it("dessine le cache et le libellé au bon endroit, même si la page laisse un état graphique décalé", async () => {
    const doc = await PDFDocument.create();
    const f1 = widthFont(doc);
    rawPage(doc, "Q q 2 0 0 2 30 30 cm BT /F1 5 Tf 10 35 Td (SECRET) Tj ET", { Font: { F1: f1 } });
    const result = await redactPdf(input(await doc.save(), [mark(45, 95, 145, 115, { label: "Retiré", color: "#000000" })]));
    const page = (await PDFDocument.load(result.bytes!)).getPage(0);
    const glyphs = listGlyphs(page);
    expect(glyphs.map((g) => g.text).join("")).toBe("Retiré");
    for (const g of glyphs) {
      expect(g.origin.x).toBeGreaterThan(45);
      expect(g.origin.x).toBeLessThan(145);
      expect(g.origin.y).toBeGreaterThan(95);
      expect(g.origin.y).toBeLessThan(115);
    }
    const ops = parseContent(pageContent(page)!);
    expect(ops.filter((o) => o.op === "q")).toHaveLength(ops.filter((o) => o.op === "Q").length);
  });

  it("choisit des mots distinctifs à rechercher ailleurs", () => {
    const words = [...needlesOf(["Jean Dupont", "le contrat", "n° 2026-041", "abc"]).values()];
    expect(words).toEqual(["Jean Dupont", "Jean", "Dupont", "le contrat", "n° 2026-041", "2026-041"]);
  });
});

/** Plus petit JPEG utile (1 × 1, en-tête valide pour pdf-lib). */
const TINY_JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  ),
  (c) => c.charCodeAt(0),
);
