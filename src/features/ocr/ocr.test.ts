import { PDFDocument, degrees } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { displayToBase } from "../../lib/geometry";
import type { DocModel, OcrLine, OcrText, PageModel, Point, RedactAnnotation, Rotation, TextAnnotation } from "../../state/types";
import { exportPdf } from "../export/exportPdf";
import { redactPdf } from "../export/redactPdf";
import { splitPdf } from "../export/split";
import { duplicatePages, pagesFromSource } from "../pages/pageOps";
import { redactPages } from "../redact/marks";
import { findInItems } from "../viewer/search";
import { grayImage, insideTextItem, ocrTextItems, rawScore, recognizedLines, turnedImage, withoutWords, wordCenter, type RawBlock, type RawWord } from "./layout";

const same = (p: Point) => p;
const word = (text: string, x0: number, y0: number, x1: number, y1: number, confidence = 95): RawWord => ({ text, confidence, bbox: { x0, y0, x1, y1 } });
const block = (words: RawWord[], baseline: [number, number, number, number], rowHeight = 37): RawBlock => {
  const xs = words.flatMap((w) => [w.bbox.x0, w.bbox.x1]);
  const ys = words.flatMap((w) => [w.bbox.y0, w.bbox.y1]);
  const [x0, y0, x1, y1] = baseline;
  return { paragraphs: [{ lines: [{ words, bbox: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }, baseline: { x0, y0, x1, y1 }, rowAttributes: { rowHeight } }] }] };
};

describe("Lignes reconnues", () => {
  it("convertit une ligne droite, de l'image à la page", () => {
    const k = 72 / 300;
    const [line] = recognizedLines([block([word("Bonjour", 100, 60, 200, 90), word("Besançon", 220, 60, 340, 98)], [100, 90, 340, 90])], (p) => ({ x: p.x * k, y: p.y * k }));
    expect(line).toEqual({ x: 24, y: 21.6, a: 0, s: 9.6, words: [["Bonjour", 0, 24], ["Besançon", 28.8, 28.8]] });
  });

  it("suit une ligne penchée et une ligne couchée", () => {
    const [skewed] = recognizedLines([block([word("un", 100, 60, 200, 95), word("deux", 300, 65, 500, 100)], [100, 90, 500, 100])], same);
    expect(skewed.a).toBeCloseTo(Math.atan2(10, 400), 4);
    expect(skewed.words[1][1]).toBeCloseTo(200 * Math.hypot(1, 0.025), 1);
    const [vertical] = recognizedLines([block([word("haut", 46, 100, 73, 180), word("bas", 38, 200, 73, 260)], [46, 100, 46, 260])], same);
    expect(vertical).toMatchObject({ x: 46, y: 100, words: [["haut", 0, 80], ["bas", 100, 60]] });
    expect(vertical.a).toBeCloseTo(Math.PI / 2, 4);
  });

  it("écarte le bruit et les lignes de base aberrantes", () => {
    expect(recognizedLines([block([word("~", 0, 0, 5, 5, 12), word("  ", 10, 0, 20, 5)], [0, 5, 20, 5])], same)).toEqual([]);
    const [short] = recognizedLines([block([word("À", 100, 60, 130, 90)], [100, 90, 130, 70])], same);
    expect(short.a).toBe(0);
    expect(recognizedLines(null, same)).toEqual([]);
    expect(recognizedLines([{ paragraphs: null }], same)).toEqual([]);
  });

  it("préfère le sens où les mots sont sûrs", () => {
    const good = [block([word("réunion", 0, 0, 90, 20, 96)], [0, 20, 90, 20])];
    const bad = [block([word("uoiuna1", 0, 0, 90, 20, 41)], [0, 20, 90, 20])];
    expect(rawScore(good)).toBeGreaterThan(rawScore(bad));
    expect(rawScore(null)).toBe(0);
  });

  it("prépare l'image en niveaux de gris et la retourne", () => {
    const image = grayImage(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255]), 2, 2);
    const header = new TextDecoder().decode(image.subarray(0, image.length - 4));
    expect(header).toBe("P5\n2 2\n255\n");
    expect([...image.slice(-4)]).toEqual([255, 0, 76, 28]);
    const turned = turnedImage(image, 2, 2);
    expect([...turned.slice(-4)]).toEqual([28, 76, 0, 255]);
    expect(new TextDecoder().decode(turned.subarray(0, turned.length - 4))).toBe(header);
  });
});

/** Page 300 × 400 (sans rotation) et une ligne posée en (40, 120) de la page affichée. */
const LINE: OcrLine = { x: 40, y: 120, a: 0, s: 12, words: [["Cœur", 0, 30], ["à", 34, 6], ["l’œuvre,", 44, 46], ["1 250 €", 94, 44]] };
const OCR: OcrText = { lang: "fra", lines: [LINE, { ...LINE, y: 140, words: [["Deuxième", 0, 52], ["ligne", 56, 26]] }] };

async function scanned(rotation: Rotation = 0, view: [number, number, number, number] = [0, 0, 300, 400]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 400]);
  page.setCropBox(view[0], view[1], view[2] - view[0], view[3] - view[1]);
  page.setRotation(degrees(rotation));
  // Contenu qui laisse un état graphique modifié, comme beaucoup de numériseurs.
  page.node.set(page.doc.context.obj("Contents") as never, page.doc.context.register(page.doc.context.stream("0.24 0 0 0.24 0 0 cm 0.9 g 0 0 1250 1660 re f")));
  const bytes = await doc.save();
  const pages = pagesFromSource("base", [{ view, rotate: rotation }]);
  return { bytes, model: { pages, annotations: [], formValues: {} } as DocModel };
}

const run = (bytes: Uint8Array, model: DocModel, flatten = false) =>
  exportPdf({ sources: { base: bytes }, baseKey: "base", model, assets: {}, options: { flatten } });

interface Item {
  str: string;
  transform: number[];
  width: number;
  hasEOL: boolean;
}

async function read(bytes: Uint8Array, index = 0) {
  const pdf = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const page = await pdf.getPage(index + 1);
  const { items } = await page.getTextContent();
  const viewport = page.getViewport({ scale: 1 });
  const all = items as Item[];
  const text = all.map((i) => i.str + (i.hasEOL ? "\n" : "")).join("").trim();
  const at = (i: Item) => viewport.convertToViewportPoint(i.transform[4], i.transform[5]) as [number, number];
  await pdf.loadingTask.destroy();
  return { text, items: all, at };
}

const withOcr = (model: DocModel, ocr: OcrText): DocModel => ({ ...model, pages: model.pages.map((p) => ({ ...p, ocr })) });

describe("Texte reconnu dans le fichier enregistré", () => {
  for (const rotation of [0, 90, 180, 270] as Rotation[]) {
    it(`est lisible et à sa place (page pivotée de ${rotation}°)`, async () => {
      const { bytes, model } = await scanned(rotation, [10, 20, 290, 380]);
      const out = await run(bytes, withOcr(model, OCR));
      expect(out.warnings).toEqual([]);
      const { text, items, at } = await read(out.bytes);
      expect(text).toBe("Cœur à l’œuvre, 1 250 €\nDeuxième ligne");
      const [x, y] = at(items[0]);
      expect(x).toBeCloseTo(40, 1);
      expect(y).toBeCloseTo(120, 1);
      const last = items.find((i) => i.str.includes("Deuxième"))!;
      expect(at(last)[1]).toBeCloseTo(140, 1);
    });
  }

  it("suit la rotation choisie dans Goliath", async () => {
    const { bytes, model } = await scanned();
    const page: PageModel = { ...model.pages[0], rotation: 90 };
    // Ligne horizontale dans la page affichée (400 × 300), convertie dans l'espace de base.
    const raw = [block([word("Couché", 50, 80, 110, 92)], [50, 90, 110, 90], 11)];
    const lines = recognizedLines(raw, (p) => displayToBase(p, page.width, page.height, 90));
    const out = await run(bytes, { ...model, pages: [{ ...page, ocr: { lang: "fra", lines } }] });
    const { text, items, at } = await read(out.bytes);
    expect(text).toBe("Couché");
    expect(at(items[0])[0]).toBeCloseTo(50, 1);
    expect(at(items[0])[1]).toBeCloseTo(90, 1);
  });

  it("donne dans Goliath le même texte aux mêmes endroits avant et après l'enregistrement", async () => {
    const { bytes, model } = await scanned(90);
    const live = ocrTextItems(OCR, model.pages[0]);
    const saved = (await read((await run(bytes, withOcr(model, OCR))).bytes)).items;
    expect(live.map((i) => i.str + (i.hasEOL ? "\n" : "")).join("").trim()).toBe("Cœur à l’œuvre, 1 250 €\nDeuxième ligne");
    expect(live[0].transform[4]).toBeCloseTo(saved[0].transform[4], 1);
    expect(live[0].transform[5]).toBeCloseTo(saved[0].transform[5], 1);
    expect(findInItems(live, "A L’ŒUVRE", false)).toHaveLength(1);
    expect(findInItems(live, "€ deuxieme", false)).toHaveLength(1);
  });

  for (const [name, a] of [["penchée", 0.024], ["presque droite", 0.0004], ["couchée", Math.PI / 2 + 0.01], ["à l'envers", Math.PI - 0.02]] as const) {
    it(`une ligne ${name} reste d'un seul tenant, chaque mot à sa place`, async () => {
      const { bytes, model } = await scanned();
      const ocr: OcrText = { lang: "fra", lines: [{ ...LINE, x: 150, y: 200, a }] };
      const { text, items, at } = await read((await run(bytes, withOcr(model, ocr))).bytes);
      expect(text).toBe("Cœur à l’œuvre, 1 250 €");
      // Le milieu du premier mot est sur la ligne de base d'origine.
      const [x, y] = at(items[0]);
      const axis = Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
      expect(x + Math.cos(axis) * 15).toBeCloseTo(150 + Math.cos(a) * 15, 1);
      expect(y + Math.sin(axis) * 15).toBeCloseTo(200 + Math.sin(a) * 15, 1);
      // Le dernier aussi, même si la ligne penche.
      const last = items.find((i) => i.str.startsWith("1 250"));
      if (Math.abs(a - axis) > 0.005) {
        expect(at(last!)[0] + Math.cos(axis) * 22).toBeCloseTo(150 + Math.cos(a) * 116, 1);
        expect(at(last!)[1] + Math.sin(axis) * 22).toBeCloseTo(200 + Math.sin(a) * 116, 1);
      } else expect(last).toBeUndefined();
    });
  }

  it("est copié avec la page (duplication, découpage)", async () => {
    const { bytes, model } = await scanned();
    const { model: two } = duplicatePages(withOcr(model, OCR), [model.pages[0].id]);
    const out = await run(bytes, two);
    expect((await read(out.bytes, 1)).text).toContain("Deuxième ligne");
    const [part] = await splitPdf((await run(bytes, two)).bytes, [[1]], null);
    expect((await read(part)).text).toContain("Deuxième ligne");
  });

  it("ne s'ajoute pas deux fois au fil des enregistrements", async () => {
    const { bytes, model } = await scanned();
    const first = (await run(bytes, withOcr(model, OCR))).bytes;
    const again = (await run(first, model)).bytes;
    expect((await read(again)).text).toBe("Cœur à l’œuvre, 1 250 €\nDeuxième ligne");
  });

  it("disparaît là où le texte a été modifié", async () => {
    const { bytes, model } = await scanned();
    const cover: TextAnnotation = {
      id: "t", pageId: model.pages[0].id, type: "text", createdAt: 0, rect: { x: 38, y: 126, w: 90, h: 18 }, rotation: 0, text: "Remplacé", font: "helvetica", size: 12,
      color: "#000000", bold: false, italic: false, align: "left", background: "#ffffff", cover: true,
    };
    const { text } = await read((await run(bytes, { ...withOcr(model, OCR), annotations: [cover] })).bytes);
    expect(text).toContain("Cœur à l’œuvre");
    expect(text).toContain("Remplacé");
    expect(text).not.toContain("Deuxième");
  });

  it("est supprimé par le caviardage", async () => {
    const { bytes, model } = await scanned();
    const full = withOcr(model, OCR);
    const mark: Pick<RedactAnnotation, "rects" | "color"> = { rects: [{ x: 38, y: 108, w: 33, h: 17 }], color: "#000000" };
    const result = await redactPdf({ bytes: (await run(bytes, full)).bytes, pages: redactPages(full), removeHidden: false, marks: [{ page: 0, ...mark }] });
    const { text } = await read(result.bytes!);
    expect(text).not.toContain("Cœur");
    expect(text).toContain("l’œuvre");
  });

  it("remplace les caractères que la police ne connaît pas", async () => {
    const { bytes, model } = await scanned();
    const { text } = await read((await run(bytes, withOcr(model, { lang: "eng", lines: [{ ...LINE, words: [["eﬃcient", 0, 50], ["āb", 60, 12]] }] }))).bytes);
    expect(text).toBe("efficient ab");
  });
});

describe("Texte déjà présent", () => {
  it("n'est pas doublé", () => {
    const item = { transform: [12, 0, 0, 12, 40, 280], width: 30, height: 12 };
    expect(insideTextItem(item, { x: 55, y: 284 })).toBe(true);
    expect(insideTextItem(item, { x: 75, y: 284 })).toBe(false);
    expect(insideTextItem({ transform: [0, 12, -12, 0, 40, 280], width: 30, height: 12 }, { x: 36, y: 300 })).toBe(true);
    const center = wordCenter(LINE, 0);
    expect(center.x).toBeCloseTo(55);
    expect(center.y).toBeCloseTo(116.4);
    const left = withoutWords(OCR.lines, (p) => p.x < 72 && p.y < 125);
    expect(left[0].words.map((w) => w[0])).toEqual(["à", "l’œuvre,", "1 250 €"]);
    expect(left[1]).toBe(OCR.lines[1]);
    expect(withoutWords(OCR.lines, () => true)).toEqual([]);
  });
});
