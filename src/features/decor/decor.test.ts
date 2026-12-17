import { PDFArray, PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { DocModel } from "../../state/types";
import { makePdf, modelFor, openPdf } from "../../test/pdfFixtures";
import { exportPdf, type ExportOptions } from "../export/exportPdf";
import { stripGoliathEdits } from "../export/goliathData";
import { decorTexts, emptyDecor, normalizeDecor, pageNumbers, type PageDecor } from "./decor";

const half = (text: string) => text.length * 0.5;
const decorOf = (patch: Partial<PageDecor>): PageDecor => ({ ...emptyDecor(), ...patch });
const FULL = decorOf({
  header: ["Nom :", "", "6e B"],
  footer: ["", "", "Collège Jean Moulin"],
  number: { at: "fc", text: "Page {page} sur {total}", start: 1 },
  watermark: { text: "CORRIGÉ", color: "#dc2626", opacity: 0.2, slant: true },
});

describe("habillage : calculs", () => {
  it("numérote en sautant la page de garde", () => {
    const decor = decorOf({ number: { at: "fr", text: "{page}/{total}", start: 5 }, skipFirst: true });
    expect(pageNumbers(decor, 1, 4)).toEqual({ page: 5, total: 7 });
    expect(decorTexts(decor, { width: 600, height: 800, index: 0, total: 4 }, half)).toEqual([]);
    expect(decorTexts(decor, { width: 600, height: 800, index: 3, total: 4 }, half)[0].text).toBe("7/7");
  });

  it("place les textes et les réduit plutôt que de les superposer", () => {
    const [left, right] = decorTexts(decorOf({ header: ["Nom", "", "Classe"] }), { width: 600, height: 800, index: 0, total: 1 }, half);
    expect(left.x).toBe(42);
    expect(right.x + half("Classe") * right.size).toBeCloseTo(600 - 42);
    const long = decorTexts(decorOf({ header: ["x".repeat(80), "y".repeat(40), "z"] }), { width: 600, height: 800, index: 0, total: 1 }, half);
    expect(long[0].size).toBeLessThan(10);
    expect(long[0].x + half(long[0].text) * long[0].size).toBeLessThan(long[1].x);
  });

  it("centre le filigrane en biais dans la page", () => {
    const [mark] = decorTexts(decorOf({ watermark: FULL.watermark }), { width: 595, height: 842, index: 0, total: 1 }, half);
    const rad = (mark.angle * Math.PI) / 180;
    const width = half(mark.text) * mark.size;
    const rise = mark.size * 0.36;
    expect(mark.x + (Math.cos(rad) * width) / 2 - Math.sin(rad) * rise).toBeCloseTo(595 / 2);
    expect(mark.y - (Math.sin(rad) * width) / 2 - Math.cos(rad) * rise).toBeCloseTo(842 / 2);
  });

  it("écarte les valeurs inattendues d'un fichier", () => {
    expect(normalizeDecor({ header: ["", "", ""], number: null })).toBeUndefined();
    expect(normalizeDecor({ header: "x", footer: [1, "ok"], size: 400, number: { at: "zz", text: "a" }, watermark: { text: "M", color: "red", opacity: 9 } })).toEqual({
      header: ["", "", ""],
      footer: ["", "ok", ""],
      number: null,
      size: 18,
      skipFirst: false,
      watermark: { text: "M", color: "#dc2626", opacity: 1, slant: true },
    });
  });
});

async function save(bytes: Uint8Array, model: DocModel, options: Partial<ExportOptions> = {}): Promise<Uint8Array> {
  return (await exportPdf({ sources: { base: bytes }, baseKey: "base", model, assets: {}, options: { flatten: false, ...options } })).bytes;
}

async function texts(bytes: Uint8Array): Promise<string[]> {
  const pdf = await openPdf(bytes);
  const out: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    out.push(content.items.map((x) => ("str" in x ? x.str : "")).filter((s) => s.trim()).join("|"));
  }
  await pdf.loadingTask.destroy();
  return out;
}

const streams = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getPages().map((p) => {
    const contents = p.node.lookup(PDFName.of("Contents"));
    return contents instanceof PDFArray ? contents.size() : 1;
  });

describe("habillage : fichier", () => {
  it("s'écrit, se retire à la réouverture, et ne s'accumule pas", async () => {
    const source = await makePdf([{ width: 595, height: 842 }, { width: 842, height: 595, rotate: 90 }, { width: 400, height: 400, crop: [50, 50, 300, 300] }]);
    const model = { ...(await modelFor(source)), decor: FULL };
    let saved = await save(source, model);
    const read = await texts(saved);
    expect(read[0]).toContain("Page 1 sur 3");
    expect(read[1]).toContain("Page 2 sur 3");
    for (const page of read) for (const word of ["Nom :", "6e B", "Collège Jean Moulin", "CORRIGÉ"]) expect(page).toContain(word);

    const size = saved.length;
    for (let i = 0; i < 4; i++) {
      const opened = (await stripGoliathEdits(saved))!;
      expect(opened.edits.decor).toEqual(FULL);
      expect(await texts(opened.bytes)).toEqual(await texts(source));
      saved = await save(opened.bytes, { ...(await modelFor(opened.bytes)), decor: opened.edits.decor });
    }
    expect(Math.abs(saved.length - size)).toBeLessThan(200);
    expect(await streams(saved)).toEqual([3, 3, 3]);
  });

  it("suit l'ordre et la rotation des pages", async () => {
    const source = await makePdf(3);
    const model = await modelFor(source);
    const pages = [{ ...model.pages[2], rotation: 90 as const }, model.pages[0]];
    const saved = await save(source, { ...model, pages, decor: FULL });
    const read = await texts(saved);
    expect(read[0]).toContain("Page 3|");
    expect(read[0]).toContain("Page 1 sur 2");
    const pdf = await openPdf(saved);
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    // Sur la page tournée, l'en-tête est toujours en haut à gauche de l'écran.
    const name = content.items.find((x) => "str" in x && x.str === "Nom :") as { transform: number[] };
    const [x, y] = viewport.convertToViewportPoint(name.transform[4], name.transform[5]);
    expect(x).toBeCloseTo(42, 0);
    expect(y).toBeLessThan(40);
    await pdf.loadingTask.destroy();
  });

  it("devient définitif une fois aplati, caviardé ou ajouté à un autre document", async () => {
    const source = await makePdf(2);
    const model = { ...(await modelFor(source)), decor: FULL };
    expect(await stripGoliathEdits(await save(source, model, { flatten: true }))).toBeNull();
    expect(await stripGoliathEdits(await save(source, model, { fixedDecor: true }))).toBeNull();

    const part = (await stripGoliathEdits(await save(source, model), true))!;
    expect(part.edits.decor).toBeUndefined();
    expect((await texts(part.bytes))[0]).toContain("CORRIGÉ");
    // Un nouvel habillage ne touche pas à celui qui est entré dans les pages.
    const other = decorOf({ number: { at: "hr", text: "n° {page}", start: 10 } });
    const again = await save(part.bytes, { ...(await modelFor(part.bytes)), decor: other });
    expect((await texts(again))[1]).toContain("Page 2 sur 2");
    expect((await texts(again))[1]).toContain("n° 11");
    const opened = (await stripGoliathEdits(again))!;
    expect((await texts(opened.bytes))[1]).toContain("Page 2 sur 2");
    expect((await texts(opened.bytes))[1]).not.toContain("n° 11");
  });

  it("garde les vrais numéros quand on n'imprime qu'une partie des pages", async () => {
    const source = await makePdf(5);
    const model = await modelFor(source);
    const part = { ...model, pages: model.pages.slice(3), decor: FULL };
    const read = await texts(await save(source, part, { flatten: true, places: [{ index: 3, total: 5 }, { index: 4, total: 5 }] }));
    expect(read[0]).toContain("Page 4 sur 5");
    expect(read[1]).toContain("Page 5 sur 5");
  });

  it("oublie l'habillage qu'un autre logiciel a retiré", async () => {
    const source = await makePdf(1);
    const doc = await PDFDocument.load(await save(source, { ...(await modelFor(source)), decor: FULL }));
    const node = doc.getPage(0).node;
    node.set(PDFName.of("Contents"), (node.lookup(PDFName.of("Contents")) as PDFArray).get(1));
    expect((await stripGoliathEdits(await doc.save()))!.edits.decor).toBeUndefined();
  });
});
