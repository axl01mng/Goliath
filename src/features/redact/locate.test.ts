import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { DocModel, RedactAnnotation, Rotation } from "../../state/types";
import { exportPdf } from "../export/exportPdf";
import { GOLIATH_ATTACHMENT, stripGoliathEdits } from "../export/goliathData";
import { redactPdf, type RedactPage } from "../export/redactPdf";
import { listGlyphs, pageContent } from "../export/textEdit";
import { modelFor, pageAnnotations } from "../../test/pdfFixtures";
import { findTerm, locateText, type LocateQuery } from "./locate";
import { marksOf, modelToRedact, redactPages } from "./marks";

const query = (q: Partial<LocateQuery>): LocateQuery => ({ terms: [], patterns: [], matchCase: false, wholeWords: false, ...q });
const PAGE: RedactPage = { view: [0, 0, 400, 400], baseRotation: 0, rotation: 0 };
const textOf = async (bytes: Uint8Array, page = 0) => listGlyphs((await PDFDocument.load(bytes)).getPage(page)).map((g) => g.text).join("");

async function letter(rotation: Rotation = 0) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 400]);
  page.setRotation(degrees(rotation));
  page.drawText("Contrat de Mme Élodie Martin, née le 12/03/1984.", { x: 20, y: 350, size: 11, font });
  page.drawText("Courriel : elodie.martin@exemple.fr", { x: 20, y: 330, size: 11, font });
  page.drawText("Représentée par Élodie", { x: 20, y: 310, size: 11, font });
  page.drawText("Martin, Martinique", { x: 20, y: 296, size: 11, font });
  doc.addPage([400, 400]);
  return doc.save();
}

describe("Recherche de textes à caviarder", () => {
  it("ignore la casse et les accents, accepte un retour à la ligne entre deux mots", () => {
    const spans = findTerm("ÉLODIE\nMartin et elodiemartin", "Élodie Martin", false, false);
    expect(spans).toEqual([{ start: 0, end: 13 }, { start: 17, end: 29 }]);
    expect(findTerm("Martinique", "martin", false, true)).toEqual([]);
    expect(findTerm("Martin.", "martin", true, true)).toEqual([]);
    expect(findTerm("a.b", "a.b", false, false)).toHaveLength(1);
  });

  it("trouve chaque occurrence et signale les pages sans texte", async () => {
    const result = await locateText(await letter(), [PAGE, PAGE], query({ terms: ["elodie martin"], wholeWords: true, patterns: ["email", "date"] }));
    expect(result.hits.map((h) => [h.kind, h.text])).toEqual([
      ["term", "Élodie Martin"],
      ["term", "Élodie Martin"],
      ["email", "elodie.martin@exemple.fr"],
      ["date", "12/03/1984"],
    ]);
    // La deuxième occurrence est coupée par un retour à la ligne : une zone par ligne.
    expect(result.hits[1].rects).toHaveLength(2);
    expect(result.withoutText).toEqual([1]);
  });

  for (const rotation of [0, 90, 180, 270] as Rotation[]) {
    it(`les zones trouvées suppriment exactement le texte cherché (page pivotée de ${rotation}°)`, async () => {
      const bytes = await letter(rotation);
      const pages = [{ ...PAGE, baseRotation: rotation }, PAGE];
      const { hits } = await locateText(bytes, pages, query({ terms: ["Élodie Martin"], wholeWords: true, patterns: ["email"] }));
      const result = await redactPdf({ bytes, pages, removeHidden: false, marks: hits.map((h) => ({ page: h.page, rects: h.rects, color: "#000000" })) });
      expect(result.needsImage).toEqual([]);
      expect((await textOf(result.bytes!)).replace(/\s+/g, " ")).toBe("Contrat de Mme , née le 12/03/1984.Courriel : Représentée par , Martinique");
      // Le nom retrouvé dans un autre mot est signalé avec ce mot.
      expect(result.leftovers).toEqual([{ text: "Martinique", where: 1 }]);
    });
  }

  it("cherche aussi dans les champs de formulaire", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 400]);
    const field = doc.getForm().createTextField("nom");
    field.setText("Élodie Martin");
    field.addToPage(page, { x: 50, y: 200, width: 150, height: 20, borderWidth: 0 });
    const { hits } = await locateText(await doc.save(), [PAGE], query({ terms: ["martin"] }));
    expect(hits).toHaveLength(1);
    expect(hits[0].rects[0]).toMatchObject({ x: 50, y: 180, w: 150, h: 20 });
  });
});

describe("Marques de caviardage en attente", () => {
  const withMark = async (): Promise<{ bytes: Uint8Array; model: DocModel; mark: RedactAnnotation }> => {
    const bytes = await letter();
    const model = await modelFor(bytes);
    const mark: RedactAnnotation = { id: "m", pageId: model.pages[0].id, type: "redact", rects: [{ x: 18, y: 38, w: 300, h: 16 }], color: "#000000", label: "SECRET" };
    return { bytes, model: { ...model, annotations: [mark] }, mark };
  };

  for (const flatten of [false, true]) {
    it(`restent des marques à l'enregistrement, jamais des caches (aplatir : ${flatten})`, async () => {
      const { bytes, model, mark } = await withMark();
      const out = await exportPdf({ sources: { base: bytes }, baseKey: "base", model, assets: {}, options: { flatten } });
      const annotations = (await pageAnnotations(out.bytes)).flat() as { subtype?: string }[];
      expect(annotations.filter((a) => a.subtype === "Redact")).toHaveLength(1);
      // Rien n'est dessiné dans la page : le texte reste là, visible.
      const page = (await PDFDocument.load(out.bytes)).getPage(0);
      expect(new TextDecoder("latin1").decode(pageContent(page)!)).not.toMatch(/ re\b/);
      expect(await textOf(out.bytes)).toContain("Élodie Martin");
      // À la réouverture, la marque est de nouveau modifiable.
      const { pageId: _page, ...stored } = mark;
      void _page;
      expect((await stripGoliathEdits(out.bytes))?.edits.annotations).toEqual([{ ...stored, pageIndex: 0 }]);
    });
  }

  it("ne laisse que les marques dans les données d'édition d'un fichier aplati", async () => {
    const { bytes, model } = await withMark();
    const note = { id: "n", pageId: model.pages[0].id, type: "note" as const, at: { x: 200, y: 200 }, text: "Aplatie", color: "#facc15" };
    const out = await exportPdf({ sources: { base: bytes }, baseKey: "base", model: { ...model, annotations: [note, ...model.annotations] }, assets: {}, options: { flatten: true } });
    expect((await stripGoliathEdits(out.bytes))?.edits.annotations.map((a) => a.id)).toEqual(["m"]);
  });

  it("sont dessinées comme des caches opaques à l'impression", async () => {
    const { bytes, model } = await withMark();
    const out = await exportPdf({ sources: { base: bytes }, baseKey: "base", model, assets: {}, options: { flatten: true, embedEdits: false, redactMarks: "cover" } });
    const doc = await PDFDocument.load(out.bytes);
    expect(new TextDecoder("latin1").decode(pageContent(doc.getPage(0))!)).toMatch(/0 0 0 rg[\s\S]* re\s/);
    expect(new TextDecoder("latin1").decode(out.bytes)).not.toContain(GOLIATH_ATTACHMENT);
  });

  it("appliquées, elles retirent le texte et les annotations qui les touchent", async () => {
    const { bytes, model } = await withMark();
    const pageId = model.pages[0].id;
    const near = { id: "h1", pageId, type: "highlight" as const, rects: [{ x: 20, y: 40, w: 60, h: 12 }], color: "#fde047", opacity: 0.4, text: "Contrat" };
    const far = { ...near, id: "h2", rects: [{ x: 20, y: 100, w: 60, h: 12 }], text: "Martin" };
    const prepared = modelToRedact({ ...model, annotations: [near, far, ...model.annotations] });
    expect(prepared.dropped).toBe(1);
    expect(prepared.model.annotations.map((a) => a.id)).toEqual(["h2"]);
    const exported = await exportPdf({ sources: { base: bytes }, baseKey: "base", model: prepared.model, assets: {}, options: { flatten: false } });
    const result = await redactPdf({ bytes: exported.bytes, pages: redactPages(model), marks: marksOf(model), removeHidden: true });
    expect((await textOf(result.bytes!)).replace(/\s+/g, " ")).toBe("Courriel : elodie.martin@exemple.frReprésentée par ÉlodieMartin, MartiniqueSECRET");
    // L'annotation conservée reste modifiable dans la copie, même sans les données cachées.
    expect((await stripGoliathEdits(result.bytes!))?.edits.annotations.map((a) => a.id)).toEqual(["h2"]);
  });
});
