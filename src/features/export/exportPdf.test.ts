import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { Annotation, DocModel, Rotation } from "../../state/types";
import { blankModel } from "../pages/newDocument";
import { deletePages, duplicatePages, insertBlankPage, movePages, rotatePages, subsetModel } from "../pages/pageOps";
import {
  makeFormPdf,
  makePdf,
  makePng,
  modelFor,
  openPdf,
  pageAnnotations,
  pageTexts,
} from "../../test/pdfFixtures";
import { annotationBounds } from "../annotations/geometry";
import { applyMatrix, pageMatrix } from "./coords";
import { exportPdf, type ExportInput } from "./exportPdf";
import { BASELINE_OFFSET, TEXT_PADDING } from "./text";
import { GOLIATH_ATTACHMENT, GOLIATH_NM_PREFIX, stripGoliathEdits } from "./goliathData";
import { runJob, type SplitResult } from "./jobs";

const PNG = makePng(24, 16);

function input(sources: Record<string, Uint8Array>, model: DocModel, extra: Partial<ExportInput> = {}): ExportInput {
  return {
    sources,
    baseKey: Object.keys(sources)[0] ?? null,
    model,
    assets: { img: { mime: "image/png", bytes: PNG } },
    options: { flatten: false },
    ...extra,
  };
}

/** Une annotation de chaque type sur la page indiquée. */
function sampleAnnotations(pageId: string): Annotation[] {
  return [
    { id: "hl", pageId, type: "highlight", rects: [{ x: 38, y: 80, w: 80, h: 20 }], color: "#fde047", opacity: 0.45, text: "Page" },
    { id: "ul", pageId, type: "underline", rects: [{ x: 38, y: 110, w: 80, h: 20 }], color: "#2563eb", opacity: 1 },
    { id: "so", pageId, type: "strikeout", rects: [{ x: 38, y: 140, w: 80, h: 20 }], color: "#dc2626", opacity: 1 },
    { id: "ink", pageId, type: "ink", paths: [[{ x: 10, y: 10 }, { x: 30, y: 25 }, { x: 50, y: 12 }]], color: "#dc2626", width: 2, opacity: 1 },
    { id: "rect", pageId, type: "rect", rect: { x: 150, y: 20, w: 60, h: 40 }, color: "#16a34a", fill: "#bbf7d0", width: 2, opacity: 1 },
    { id: "ell", pageId, type: "ellipse", rect: { x: 150, y: 70, w: 60, h: 40 }, color: "#9333ea", fill: null, width: 1.5, opacity: 0.8 },
    { id: "arr", pageId, type: "arrow", from: { x: 20, y: 200 }, to: { x: 120, y: 240 }, color: "#000000", width: 2, opacity: 1 },
    { id: "note", pageId, type: "note", at: { x: 250, y: 20 }, text: "Une note", color: "#facc15" },
    {
      id: "txt",
      pageId,
      type: "text",
      rect: { x: 30, y: 260, w: 200, h: 40 },
      rotation: 0,
      text: "Texte ajouté",
      font: "helvetica",
      size: 14,
      color: "#111827",
      bold: false,
      italic: false,
      align: "left",
      background: null,
      cover: false,
    },
    { id: "sig", pageId, type: "image", rect: { x: 180, y: 300, w: 48, h: 32 }, rotation: 0, assetId: "img", signature: true, opacity: 1 },
  ];
}

async function attachmentNames(bytes: Uint8Array): Promise<string[]> {
  const pdf = await openPdf(bytes);
  const attachments = await pdf.getAttachments();
  await pdf.loadingTask.destroy();
  return attachments ? [...attachments.values()].map((a) => a.filename) : [];
}

async function goliathNames(bytes: Uint8Array): Promise<string[][]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const annots = page.node.Annots();
    const names: string[] = [];
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const nm = annots!.lookupMaybe(i, PDFDict)?.lookup(PDFName.of("NM"));
      if (nm instanceof PDFString || nm instanceof PDFHexString) names.push(nm.decodeText());
    }
    return names;
  });
}

describe("exportPdf — pages", () => {
  it("réordonne, fait pivoter, supprime, duplique et insère une page vierge", async () => {
    const src = await makePdf(4);
    let model = await modelFor(src);
    const [p1, p2, p3, p4] = model.pages.map((p) => p.id);
    model = movePages(model, [p4], 0);
    model = rotatePages(model, [p1], 90);
    model = deletePages(model, [p3]);
    model = duplicatePages(model, [p2]).model;
    model = insertBlankPage(model, model.pages.length).model;

    const { bytes, warnings } = await exportPdf(input({ base: src }, model));
    expect(warnings).toEqual([]);
    expect(await pageTexts(bytes)).toEqual(["Page 4", "Page 1", "Page 2", "Page 2", ""]);

    const doc = await PDFDocument.load(bytes);
    const pages = doc.getPages();
    expect(pages.map((p) => p.getRotation().angle)).toEqual([0, 90, 0, 0, 0]);
    expect(pages.map((p) => Math.round(p.getWidth()))).toEqual([330, 300, 310, 310, 310]);
    // La page dupliquée est un objet distinct qui partage le contenu de l'original.
    expect(pages[2].ref.toString()).not.toBe(pages[3].ref.toString());
  });

  it("fusionne plusieurs documents dans l'ordre choisi", async () => {
    const a = await makePdf([{ label: "A1" }, { label: "A2" }]);
    const b = await makePdf([{ label: "B1" }, { label: "B2" }, { label: "B3" }]);
    const ma = await modelFor(a, "a");
    const mb = await modelFor(b, "b");
    const model: DocModel = {
      pages: [ma.pages[0], mb.pages[2], ma.pages[1], mb.pages[0]],
      annotations: [],
      formValues: {},
    };
    const { bytes } = await exportPdf(input({ a, b }, model));
    expect(await pageTexts(bytes)).toEqual(["A1", "B3", "A2", "B1"]);

    // Sans document de base : nouveau document.
    const fresh = await exportPdf({ ...input({ b }, { ...mb, pages: [mb.pages[1]] }), baseKey: null });
    expect(await pageTexts(fresh.bytes)).toEqual(["B2"]);
  });

  it("place les annotations au bon endroit sur une page pivotée et recadrée", async () => {
    for (const rotate of [0, 90, 180, 270] as Rotation[]) {
      const src = await makePdf([{ width: 400, height: 600, crop: [10, 20, 300, 500], rotate }]);
      const model = await modelFor(src);
      const page = model.pages[0];
      // L'espace de base correspond à la vue PDF.js à l'échelle 1.
      const pdf = await openPdf(src);
      const pdfPage = await pdf.getPage(1);
      const viewport = pdfPage.getViewport({ scale: 1, rotation: pdfPage.rotate });
      expect([page.width, page.height]).toEqual([viewport.width, viewport.height]);
      const m = pageMatrix(page);
      for (const p of [{ x: 0, y: 0 }, { x: 37, y: 81 }, { x: page.width, y: page.height }]) {
        const [ex, ey] = viewport.convertToPdfPoint(p.x, p.y);
        const got = applyMatrix(m, p);
        expect(got.x).toBeCloseTo(ex, 6);
        expect(got.y).toBeCloseTo(ey, 6);
      }
      await pdf.loadingTask.destroy();

      const box = { x: 20, y: 30, w: 50, h: 40 };
      const annotated: DocModel = {
        ...model,
        annotations: [{ id: "r", pageId: page.id, type: "rect", rect: box, color: "#000000", fill: null, width: 1, opacity: 1 }],
      };
      const { bytes } = await exportPdf(input({ base: src }, annotated));
      const [annots] = await pageAnnotations(bytes);
      expect(annots).toHaveLength(1);
      // Boîte de l’apparence : contour (demi-épaisseur du trait) plus 1 pt de marge.
      const bounds = annotationBounds(annotated.annotations[0]);
      const corners = [
        viewport.convertToPdfPoint(bounds.x - 1, bounds.y - 1),
        viewport.convertToPdfPoint(bounds.x + bounds.w + 1, bounds.y + bounds.h + 1),
      ];
      const expected = [
        Math.min(corners[0][0], corners[1][0]),
        Math.min(corners[0][1], corners[1][1]),
        Math.max(corners[0][0], corners[1][0]),
        Math.max(corners[0][1], corners[1][1]),
      ];
      annots[0].rect.forEach((v: number, i: number) => expect(v).toBeCloseTo(expected[i], 4));
    }
  });

  it("extrait une sélection de pages avec leurs annotations", async () => {
    const src = await makePdf(5);
    const base = await modelFor(src);
    const model = { ...base, annotations: sampleAnnotations(base.pages[3].id) };
    const subset = subsetModel(model, [3, 1, 3]);
    const { bytes } = await exportPdf(input({ base: src }, subset));
    expect(await pageTexts(bytes)).toEqual(["Page 4", "Page 2", "Page 4"]);
    const names = await goliathNames(bytes);
    expect(names[0]).toHaveLength(10);
    expect(names[1]).toHaveLength(0);
    expect(names[2]).toHaveLength(10);
  });

  it("découpe un document en plusieurs fichiers", async () => {
    const src = await makePdf(5);
    const model = await modelFor(src);
    const { result } = await runJob({
      op: "split",
      input: input({ base: src }, model),
      groups: [[0, 1], [2], [3, 4]],
    });
    const { files } = result as SplitResult;
    expect(files).toHaveLength(3);
    expect(await pageTexts(files[0])).toEqual(["Page 1", "Page 2"]);
    expect(await pageTexts(files[1])).toEqual(["Page 3"]);
    expect(await pageTexts(files[2])).toEqual(["Page 4", "Page 5"]);
  });
});

describe("exportPdf — nouveau document", () => {
  it("crée un PDF à partir de pages vierges, sans fichier source", async () => {
    const base = blankModel({ format: "a4", orientation: "portrait", pages: 2 });
    const model = { ...base, annotations: sampleAnnotations(base.pages[1].id) };
    const { bytes, warnings } = await exportPdf(input({}, model, { options: { flatten: true } }));
    expect(warnings).toEqual([]);

    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(doc.getPageCount()).toBe(2);
    for (const page of doc.getPages()) {
      expect(page.getWidth()).toBeCloseTo(595.28, 2);
      expect(page.getHeight()).toBeCloseTo(841.89, 2);
    }
    expect(doc.getProducer()).toBe("Goliath");
    expect(doc.getCreator()).toBe("Goliath");
    expect(doc.getCreationDate()).toBeInstanceOf(Date);
    const texts = await pageTexts(bytes);
    expect(texts[0]).toBe("");
    expect(texts[1]).toContain("Texte ajouté");
  });

  it("garde les annotations modifiables d'un document créé et les retrouve à la réouverture", async () => {
    const base = blankModel({ format: "letter", orientation: "landscape", pages: 1 });
    const annotations = sampleAnnotations(base.pages[0].id);
    const { bytes } = await exportPdf(input({}, { ...base, annotations }));

    const doc = await PDFDocument.load(bytes);
    expect(doc.getPage(0).getSize()).toEqual({ width: 792, height: 612 });
    const stripped = await stripGoliathEdits(bytes);
    expect(stripped).not.toBeNull();
    expect(stripped!.edits.annotations.map((a) => a.id).sort()).toEqual(annotations.map((a) => a.id).sort());
    expect(stripped!.edits.annotations.every((a) => a.pageIndex === 0)).toBe(true);
  });
});

describe("exportPdf — annotations", () => {
  it("aplatit les annotations dans le contenu des pages", async () => {
    const src = await makePdf(1);
    const base = await modelFor(src);
    const model = { ...base, annotations: sampleAnnotations(base.pages[0].id) };
    const { bytes, warnings } = await exportPdf(input({ base: src }, model, { options: { flatten: true } }));
    expect(warnings).toEqual([]);
    const [annots] = await pageAnnotations(bytes);
    expect(annots).toHaveLength(0);
    const [text] = await pageTexts(bytes);
    expect(text).toContain("Page 1");
    expect(text).toContain("Texte ajouté");
    expect(text).toContain("Une note");

    // Le texte aplati est à l'endroit affiché : marge intérieure puis ligne de base.
    const pdfText = await openPdf(bytes);
    const content = await (await pdfText.getPage(1)).getTextContent();
    const item = content.items.find((i) => "str" in i && i.str === "Texte ajouté") as { transform: number[] } | undefined;
    expect(item).toBeDefined();
    const expected = applyMatrix(pageMatrix(base.pages[0]), { x: 30 + TEXT_PADDING, y: 260 + TEXT_PADDING + BASELINE_OFFSET.helvetica * 14 });
    expect(item!.transform[4]).toBeCloseTo(expected.x, 3);
    expect(item!.transform[5]).toBeCloseTo(expected.y, 3);
    await pdfText.loadingTask.destroy();
    // Aucune pièce jointe Goliath quand tout est aplati.
    const pdf = await openPdf(bytes);
    expect(await pdf.getAttachments()).toBeFalsy();
    await pdf.loadingTask.destroy();
  });

  it("garde les annotations modifiables et les retrouve à la réouverture", async () => {
    const src = await makePdf(2);
    const base = await modelFor(src);
    const annotations = sampleAnnotations(base.pages[1].id);
    const model = { ...base, annotations };
    const { bytes } = await exportPdf(input({ base: src }, model, { options: { flatten: false, author: "Testeur" } }));

    // Annotations PDF standard, lisibles par les autres lecteurs.
    const [, annots] = await pageAnnotations(bytes);
    expect(annots.map((a: { subtype: string }) => a.subtype).sort()).toEqual(
      ["Circle", "FreeText", "Highlight", "Ink", "Line", "Square", "Stamp", "StrikeOut", "Text", "Underline"].sort(),
    );
    const names = await goliathNames(bytes);
    expect(names[1].every((n) => n.startsWith(GOLIATH_NM_PREFIX))).toBe(true);
    expect(await attachmentNames(bytes)).toEqual([GOLIATH_ATTACHMENT]);

    // Réouverture : les données Goliath sont retirées du PDF et rendues au calque.
    const stripped = await stripGoliathEdits(bytes);
    expect(stripped).not.toBeNull();
    const { edits, bytes: clean } = stripped!;
    expect(edits.annotations.map((a) => a.id).sort()).toEqual(annotations.map((a) => a.id).sort());
    expect(edits.annotations.every((a) => a.pageIndex === 1)).toBe(true);
    expect(edits.assets).toHaveLength(1);
    expect([...edits.assets[0].bytes]).toEqual([...PNG]);

    const cleanAnnots = await pageAnnotations(clean);
    expect(cleanAnnots.flat()).toHaveLength(0);
    expect(await pageTexts(clean)).toEqual(["Page 1", "Page 2"]);
    expect(await attachmentNames(clean)).toEqual([]);
    expect(clean.length).toBeLessThan(bytes.length);
  });

  it("ne grossit pas d'un cycle d'ouverture et d'enregistrement à l'autre", async () => {
    const src = await makePdf(2);
    let sources = src;
    const sizes: number[] = [];
    let annotations: Annotation[] | null = null;
    for (let cycle = 0; cycle < 3; cycle++) {
      const base = await modelFor(sources);
      annotations ??= sampleAnnotations(base.pages[0].id);
      const model = {
        ...base,
        annotations: annotations.map((a) => ({ ...a, pageId: base.pages[0].id })),
      };
      const { bytes } = await exportPdf(input({ base: sources }, model));
      sizes.push(bytes.length);
      const stripped = await stripGoliathEdits(bytes);
      sources = stripped!.bytes;
    }
    // Seules les dates peuvent faire varier la taille de quelques octets.
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(16);
  });

  it("retire du fichier les objets des pages supprimées", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 300]);
    const big = doc.addPage([300, 300]);
    const image = await doc.embedPng(makePng(160, 160, 7));
    big.drawImage(image, { x: 0, y: 0, width: 300, height: 300 });
    const src = await doc.save();
    const base = await modelFor(src);
    const { bytes } = await exportPdf(input({ base: src }, deletePages(base, [base.pages[1].id])));
    expect(await pageTexts(bytes)).toEqual([""]);
    expect(bytes.length).toBeLessThan(src.length / 4);
  });
});

describe("exportPdf — formulaires", () => {
  it("enregistre les valeurs saisies", async () => {
    const src = await makeFormPdf();
    const model = {
      ...(await modelFor(src)),
      formValues: { nom: "Élodie Durand", accord: true, pays: "Belgique", choix: "b" },
    };
    const { bytes, warnings } = await exportPdf(input({ base: src }, model));
    expect(warnings).toEqual([]);
    const form = (await PDFDocument.load(bytes)).getForm();
    expect(form.getTextField("nom").getText()).toBe("Élodie Durand");
    expect(form.getCheckBox("accord").isChecked()).toBe(true);
    expect(form.getDropdown("pays").getSelected()).toEqual(["Belgique"]);
    expect(form.getRadioGroup("choix").getSelected()).toBe("b");
  });

  it("aplatit les champs sur demande", async () => {
    const src = await makeFormPdf();
    const model = { ...(await modelFor(src)), formValues: { nom: "Élodie" } };
    const { bytes } = await exportPdf(input({ base: src }, model, { options: { flatten: true, flattenForms: true } }));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect((await pageTexts(bytes))[0]).toContain("Élodie");
  });

  it("supprime les champs des pages supprimées et garde les autres", async () => {
    const src = await makeFormPdf(2);
    const base = await modelFor(src);
    const { bytes } = await exportPdf(input({ base: src }, deletePages(base, [base.pages[1].id])));
    const names = (await PDFDocument.load(bytes)).getForm().getFields().map((f) => f.getName()).sort();
    expect(names).toEqual(["accord", "choix", "nom", "pays"]);
  });

  it("duplique une page de formulaire sans dupliquer les champs", async () => {
    const src = await makeFormPdf(1);
    const base = await modelFor(src);
    const { bytes } = await exportPdf(input({ base: src }, duplicatePages(base, [base.pages[0].id]).model));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getForm().getFields()).toHaveLength(4);
  });
});
