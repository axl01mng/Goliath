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
import { mathOutline, type MathOutline } from "../math/outline";
import { annotationBounds } from "../annotations/geometry";
import { applyMatrix, pageMatrix } from "./coords";
import { exportPdf, type ExportInput } from "./exportPdf";
import { BASELINE_OFFSET, TEXT_PADDING } from "./text";
import { GOLIATH_ATTACHMENT, GOLIATH_NM_PREFIX, parseEdits, stripGoliathEdits } from "./goliathData";
import { runJob, type SplitResult } from "./jobs";
import { textRuns } from "./mathText";
import { Encodings } from "@pdf-lib/standard-fonts";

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

/** Annotations des outils de commentaire ajoutés avec la version 1.2. */
function reviewAnnotations(pageId: string): Annotation[] {
  const scale = { page: 1, pageUnit: "cm" as const, real: 2, realUnit: "m" as const };
  return [
    { id: "line", pageId, type: "line", from: { x: 20, y: 20 }, to: { x: 120, y: 20 }, color: "#dc2626", width: 2, opacity: 1 },
    { id: "poly", pageId, type: "polygon", points: [{ x: 20, y: 40 }, { x: 80, y: 40 }, { x: 50, y: 90 }], color: "#2563eb", fill: "#bfdbfe", width: 1.5, opacity: 1 },
    { id: "pline", pageId, type: "polyline", points: [{ x: 100, y: 40 }, { x: 140, y: 70 }, { x: 180, y: 40 }], color: "#2563eb", fill: null, width: 1.5, opacity: 1 },
    { id: "cloud", pageId, type: "cloud", points: [{ x: 200, y: 40 }, { x: 280, y: 40 }, { x: 280, y: 100 }, { x: 200, y: 100 }], color: "#dc2626", fill: null, width: 1.5, opacity: 1 },
    { id: "dist", pageId, type: "measure", kind: "distance", points: [{ x: 20, y: 130 }, { x: 20 + 72 / 2.54, y: 130 }], color: "#2563eb", width: 1, opacity: 1, scale },
    { id: "area", pageId, type: "measure", kind: "area", points: [{ x: 120, y: 120 }, { x: 160, y: 120 }, { x: 160, y: 160 }, { x: 120, y: 160 }], color: "#2563eb", width: 1, opacity: 1, scale },
    { id: "stamp", pageId, type: "stamp", rect: { x: 200, y: 130, w: 110, h: 34 }, rotation: 0, preset: "approved", label: "APPROUVÉ", color: "#15803d", opacity: 1, comment: "Bon pour accord" },
    { id: "check", pageId, type: "mark", shape: "check", rect: { x: 20, y: 180, w: 12, h: 12 }, color: "#111827", width: 2 },
    { id: "dot", pageId, type: "mark", shape: "dot", rect: { x: 40, y: 180, w: 8, h: 8 }, color: "#111827", width: 2 },
    { id: "caret", pageId, type: "caret", at: { x: 60, y: 200 }, size: 10, color: "#2563eb", comment: "mot oublié" },
    { id: "repl", pageId, type: "strikeout", rects: [{ x: 80, y: 186, w: 60, h: 16 }], color: "#dc2626", opacity: 1, replace: true, comment: "nouveau texte" },
    {
      id: "callout",
      pageId,
      type: "text",
      rect: { x: 150, y: 200, w: 120, h: 30 },
      rotation: 0,
      text: "Voir ici",
      font: "helvetica",
      size: 11,
      color: "#111827",
      bold: false,
      italic: false,
      align: "left",
      background: "#ffffff",
      cover: false,
      border: "#dc2626",
      borderWidth: 1,
      callout: { x: 100, y: 260 },
    },
    {
      id: "hl2",
      pageId,
      type: "highlight",
      rects: [{ x: 38, y: 80, w: 80, h: 20 }],
      color: "#fde047",
      opacity: 0.45,
      comment: "À revoir",
      status: "accepted",
      replies: [{ id: "r1", author: "Alice", text: "D'accord", createdAt: 1_700_000_000_000 }],
    },
  ];
}

describe("exportPdf — outils de commentaire", () => {
  it("écrit des annotations PDF standard pour chaque nouvel outil et les retrouve", async () => {
    const src = await makePdf(1);
    const base = await modelFor(src);
    const annotations = reviewAnnotations(base.pages[0].id);
    const { bytes, warnings } = await exportPdf(input({ base: src }, { ...base, annotations }, { options: { flatten: false, author: "Testeur", lang: "fr" } }));
    expect(warnings).toEqual([]);
    const [annots] = await pageAnnotations(bytes);
    const bySubtype = (t: string) => annots.filter((a: { subtype: string }) => a.subtype === t);
    expect(bySubtype("Line")).toHaveLength(2); // ligne + distance
    expect(bySubtype("Polygon")).toHaveLength(3); // polygone, nuage, aire
    expect(bySubtype("PolyLine")).toHaveLength(1);
    expect(bySubtype("Stamp")).toHaveLength(1);
    expect(bySubtype("Ink")).toHaveLength(1); // coche
    expect(bySubtype("Circle")).toHaveLength(1); // point
    expect(bySubtype("Caret")).toHaveLength(1);
    expect(bySubtype("FreeText")).toHaveLength(1);
    // Réponse et statut : annotations « Text » liées au surlignage.
    const replies = bySubtype("Text") as { inReplyTo?: string; contentsObj?: { str: string } }[];
    expect(replies).toHaveLength(2);
    const highlight = bySubtype("Highlight")[0] as { id: string; contentsObj?: { str: string } };
    expect(replies.every((r) => r.inReplyTo === highlight.id)).toBe(true);
    expect(replies.map((r) => r.contentsObj?.str).sort()).toEqual(["D'accord", "accepted"]);
    expect(highlight.contentsObj?.str).toBe("À revoir");
    // La mesure porte sa valeur à l'échelle : 1 cm sur la page = 2 m.
    const distance = bySubtype("Line").find((a: { contentsObj?: { str: string } }) => a.contentsObj?.str?.includes("m"));
    expect(distance?.contentsObj?.str).toBe("2 m");
    expect((bySubtype("Caret")[0] as { contentsObj?: { str: string } }).contentsObj?.str).toBe("mot oublié");

    const stripped = await stripGoliathEdits(bytes);
    const restored = stripped!.edits.annotations;
    expect(restored.map((a) => a.id).sort()).toEqual(annotations.map((a) => a.id).sort());
    const hl = restored.find((a) => a.id === "hl2")!;
    expect(hl.replies).toEqual([{ id: "r1", author: "Alice", text: "D'accord", createdAt: 1_700_000_000_000 }]);
    expect(hl.status).toBe("accepted");
    expect((await pageAnnotations(stripped!.bytes)).flat()).toHaveLength(0);
  });

  it("aplatit les nouveaux outils sans erreur", async () => {
    const src = await makePdf(1);
    const base = await modelFor(src);
    const annotations = reviewAnnotations(base.pages[0].id);
    const { bytes, warnings } = await exportPdf(input({ base: src }, { ...base, annotations }, { options: { flatten: true, lang: "fr" } }));
    expect(warnings).toEqual([]);
    const [annots] = await pageAnnotations(bytes);
    expect(annots).toHaveLength(0);
    const [text] = await pageTexts(bytes);
    expect(text).toContain("APPROUV");
    expect(text).toContain("Voir ici");
    expect(text).toContain("2 m");
  });
});

describe("exportPdf — équations", () => {
  const equation = (pageId: string, over: object = {}) => {
    const outline = mathOutline("\\frac{1}{2}") as MathOutline;
    return { id: "eq", pageId, type: "math", rect: { x: 60, y: 80, w: 24, h: 40 }, rotation: 0, latex: "\\frac{1}{2}", path: outline.d, box: { w: outline.w, h: outline.h }, color: "#1d4ed8", opacity: 1, ...over } as Annotation;
  };

  it("écrit l'équation en tracés et la retrouve modifiable", async () => {
    const src = await makePdf(1);
    const base = await modelFor(src);
    const annotations = [equation(base.pages[0].id)];
    const { bytes, warnings } = await exportPdf(input({ base: src }, { ...base, annotations }));
    expect(warnings).toEqual([]);
    const [annots] = await pageAnnotations(bytes);
    expect(annots.map((a: { subtype: string }) => a.subtype)).toEqual(["Stamp"]);
    const restored = (await stripGoliathEdits(bytes))!.edits.annotations;
    expect(restored).toMatchObject([{ id: "eq", latex: "\\frac{1}{2}", box: annotations[0].type === "math" ? annotations[0].box : null }]);
  });

  it("écrit le texte de l'équation, lisible par tous les lecteurs, sans l'accumuler", async () => {
    const latex = "\\alpha^2\\leq\\frac{1}{2}";
    const compact = async (bytes: Uint8Array) => (await pageTexts(bytes))[0].replace(/\s/g, "");
    const src = await makePdf(1);
    const base = await modelFor(src);
    const first = (await exportPdf(input({ base: src }, { ...base, annotations: [equation(base.pages[0].id, { latex })] }))).bytes;
    expect(await compact(first)).toBe("Page1α²≤1/2");
    const [annots] = await pageAnnotations(first);
    expect(annots[0].contentsObj.str).toBe("α² ≤ 1/2");
    // Réouverture : le texte part avec l'équation, et revient une seule fois à l'enregistrement suivant.
    const opened = (await stripGoliathEdits(first))!;
    expect(await compact(opened.bytes)).toBe("Page1");
    const reopened = await modelFor(opened.bytes);
    const again = (await exportPdf(input({ base: opened.bytes }, { ...reopened, annotations: [equation(reopened.pages[0].id, { latex })] }))).bytes;
    expect(await compact(again)).toBe("Page1α²≤1/2");
  });

  it("garde le texte d'une équation aplatie", async () => {
    const src = await makePdf(1);
    const base = await modelFor(src);
    const { bytes } = await exportPdf(input({ base: src }, { ...base, annotations: [equation(base.pages[0].id, { latex: "x\\in\\mathbb{R}" })] }, { options: { flatten: true } }));
    expect((await pageTexts(bytes))[0].replace(/\s/g, "")).toBe("Page1x∈R");
    expect(await stripGoliathEdits(bytes)).toBeNull();
  });

  it("choisit la police de chaque signe : Helvetica, Symbol ou un équivalent", () => {
    const plain = new Set(Encodings.WinAnsi.supportedCodePoints);
    const symbol = new Set(Encodings.Symbol.supportedCodePoints);
    expect(textRuns("x² ∈ ℝ", plain, symbol)).toEqual([
      { symbol: false, text: "x² " },
      { symbol: true, text: "∈" },
      { symbol: false, text: " R" },
    ]);
    expect(textRuns("∛8", plain, symbol)).toEqual([
      { symbol: false, text: "3" },
      { symbol: true, text: "√" },
      { symbol: false, text: "8" },
    ]);
  });

  it("écarte une équation au contenu suspect", async () => {
    const file = (a: object) => new TextEncoder().encode(JSON.stringify({ format: "goliath-edits", version: 1, annotations: [{ ...a, pageIndex: 0 }], assets: {} }));
    const read = (over: object) => parseEdits(file(equation("p", over)))?.annotations.length;
    expect(read({})).toBe(1);
    for (const bad of [{ path: "M0 0<b>" }, { path: 3 }, { box: { w: 0, h: 5 } }, { box: null }, { latex: null }]) expect(read(bad)).toBe(0);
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

describe("exportPdf — modification réelle du texte d'origine", () => {
  const SIZE = 18;

  /** Annotation « Modifier du texte existant » couvrant [x0, x1] sur la ligne de base `baseY` (espace de base). */
  function edited(pageId: string, x0: number, x1: number, baseY: number, text: string, extra: Partial<Extract<Annotation, { type: "text" }>> = {}): Annotation {
    return {
      id: "edit",
      pageId,
      type: "text",
      rect: { x: x0 - 3, y: baseY - SIZE - 2, w: x1 - x0 + 6, h: SIZE * 1.2 + 4 },
      rotation: 0,
      text,
      font: "helvetica",
      size: SIZE,
      color: "#000000",
      bold: false,
      italic: false,
      align: "left",
      background: "#ffffff",
      cover: true,
      ...extra,
    };
  }

  async function helvetica() {
    return (await PDFDocument.create()).embedFont("Helvetica");
  }

  it("retire l'ancien mot et écrit le nouveau dans la police d'origine, sur la même ligne de base", async () => {
    const { listGlyphs } = await import("./textEdit");
    const font = await helvetica();
    const src = await makePdf([{ label: "Bonjour le monde", width: 400 }]);
    const model = await modelFor(src);
    const x0 = 40 + font.widthOfTextAtSize("Bonjour ", SIZE);
    const x1 = 40 + font.widthOfTextAtSize("Bonjour le", SIZE);
    for (const flatten of [false, true]) {
      const annotations = [edited(model.pages[0].id, x0, x1, 100, "la")];
      const { bytes, warnings } = await exportPdf(input({ base: src }, { ...model, annotations }, { options: { flatten } }));
      expect(warnings).toEqual([]);
      const page = (await PDFDocument.load(bytes)).getPage(0);
      const glyphs = listGlyphs(page);
      expect(glyphs.map((g) => g.text).join("")).toBe("Bonjour  mondela");
      const l = glyphs[glyphs.length - 2];
      // Même police, même taille, même ligne de base et même début que le mot remplacé.
      expect(l.font.dict).toBe(glyphs[0].font.dict);
      expect(l.size).toBeCloseTo(SIZE);
      expect(l.origin.y).toBeCloseTo(300);
      expect(l.origin.x).toBeCloseTo(x0);
      // Le texte d'origine a disparu : PDF.js ne le trouve plus.
      const text = (await pageTexts(bytes))[0];
      expect(text).not.toContain("le monde");
      expect(text).toContain("la");
      // Plus d'annotation ni de données d'édition pour ce texte : il fait partie de la page.
      expect((await pageAnnotations(bytes))[0]).toHaveLength(0);
      expect(await attachmentNames(bytes)).not.toContain(GOLIATH_ATTACHMENT);
    }
  });

  it("ne laisse le texte retiré nulle part dans le fichier enregistré", async () => {
    const { decodePDFRawStream, PDFRawStream } = await import("pdf-lib");
    /** Le fichier brut et chaque flux décodé, en minuscules. */
    const everything = async (bytes: Uint8Array) => {
      const latin1 = new TextDecoder("latin1");
      const out = [latin1.decode(bytes)];
      for (const [, obj] of (await PDFDocument.load(bytes)).context.enumerateIndirectObjects()) {
        if (obj instanceof PDFRawStream) out.push(latin1.decode(decodePDFRawStream(obj).decode()));
      }
      return out.join("\n").toLowerCase();
    };
    const SECRET_HEX = "534543524554"; // « SECRET » en WinAnsi, tel que pdf-lib l'écrit (<…> Tj).
    const font = await helvetica();
    const src = await makePdf([{ label: "Code SECRET ici", width: 400 }]);
    expect(await everything(src)).toContain(SECRET_HEX);
    const model = await modelFor(src);
    const x0 = 40 + font.widthOfTextAtSize("Code ", SIZE);
    const x1 = 40 + font.widthOfTextAtSize("Code SECRET", SIZE);
    for (const flatten of [false, true]) {
      const annotations = [edited(model.pages[0].id, x0, x1, 100, "PUBLIC")];
      const { bytes } = await exportPdf(input({ base: src }, { ...model, annotations }, { options: { flatten } }));
      const all = await everything(bytes);
      expect(all).not.toContain(SECRET_HEX);
      expect(all).not.toContain("secret");
      expect((await pageTexts(bytes))[0]).toContain("PUBLIC");
    }
  });

  it("utilise la police standard choisie si la police d'origine est désactivée", async () => {
    const { listGlyphs } = await import("./textEdit");
    const font = await helvetica();
    const src = await makePdf([{ label: "Bonjour le monde", width: 400 }]);
    const model = await modelFor(src);
    const x0 = 40 + font.widthOfTextAtSize("Bonjour ", SIZE);
    const x1 = 40 + font.widthOfTextAtSize("Bonjour le", SIZE);
    const annotations = [edited(model.pages[0].id, x0, x1, 100, "la", { matchFont: false, font: "times" })];
    const { bytes } = await exportPdf(input({ base: src }, { ...model, annotations }));
    const glyphs = listGlyphs((await PDFDocument.load(bytes)).getPage(0));
    const l = glyphs[glyphs.length - 2];
    expect(l.font.baseFont).toBe("Times-Roman");
    expect(l.origin.y).toBeCloseTo(300);
  });

  it("garde le cache de l'aperçu quand aucun texte n'est trouvé sous la boîte", async () => {
    const src = await makePdf([{ label: "Bonjour", width: 400 }]);
    const model = await modelFor(src);
    const annotations = [edited(model.pages[0].id, 40, 140, 300, "Ajout")];
    const { bytes, warnings } = await exportPdf(input({ base: src }, { ...model, annotations }));
    expect(warnings).toContain("textKept");
    expect((await pageTexts(bytes))[0]).toBe("Bonjour Ajout");
  });

  it("revient à la police standard si la police d'origine n'a pas les caractères", async () => {
    const { listGlyphs } = await import("./textEdit");
    // Police composite en sous-ensemble : seuls A, B, C, D existent.
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const toUnicode = ctx.register(ctx.flateStream("1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfrange <0001> <0004> <0041> endbfrange"));
    const cid = ctx.register(ctx.obj({ Type: "Font", Subtype: "CIDFontType2", BaseFont: "ABCDEF+Essai", DW: 600 }));
    const f0 = ctx.register(ctx.obj({ Type: "Font", Subtype: "Type0", BaseFont: "ABCDEF+Essai", Encoding: "Identity-H", DescendantFonts: [cid], ToUnicode: toUnicode }));
    const page = doc.addPage([400, 400]);
    page.node.set(PDFName.of("Contents"), ctx.register(ctx.flateStream(`BT /F0 ${SIZE} Tf 40 300 Td <0001000200030004> Tj ET`)));
    page.node.set(PDFName.of("Resources"), ctx.obj({ Font: { F0: f0 } }));
    const src = await doc.save();
    const model = await modelFor(src);
    const x0 = 40 + SIZE * 0.6;
    const x1 = 40 + SIZE * 1.2;
    // C existe : police d'origine ; Z manque : police standard ; « CCCZ » : mélange, glyphe par glyphe.
    for (const [text, fonts] of [["C", ["Essai"]], ["Z", ["Helvetica"]], ["CCCZ", ["Essai", "Essai", "Essai", "Helvetica"]]] as const) {
      const annotations = [edited(model.pages[0].id, x0, x1, 100, text)];
      const { bytes } = await exportPdf(input({ base: src }, { ...model, annotations }));
      const glyphs = listGlyphs((await PDFDocument.load(bytes)).getPage(0));
      expect(glyphs.map((g) => g.text).join("")).toBe(`ACD${text}`);
      const added = glyphs.slice(3);
      expect(added.map((g) => g.font.baseFont)).toEqual(fonts);
      expect(added[0].origin.x).toBeCloseTo(x0);
      expect(added[0].origin.y).toBeCloseTo(300);
      // Les glyphes se suivent sans chevauchement, quelle que soit leur police.
      for (let i = 1; i < added.length; i++) expect(added[i].origin.x).toBeGreaterThan(added[i - 1].origin.x + SIZE * 0.5);
    }
  });

  it("retrouve le texte sur une page tournée", async () => {
    const font = await helvetica();
    const src = await makePdf([{ label: "Bonjour le monde", width: 400, rotate: 90 }]);
    const model = await modelFor(src);
    const pm = model.pages[0];
    // Zone du mot « le » (espace PDF) ramenée dans l'espace de base de la page tournée.
    const { invert } = await import("./coords");
    const toBase = invert(pageMatrix(pm));
    const a = applyMatrix(toBase, { x: 40 + font.widthOfTextAtSize("Bonjour ", SIZE) - 1, y: 296 });
    const b = applyMatrix(toBase, { x: 40 + font.widthOfTextAtSize("Bonjour le", SIZE) + 1, y: 312 });
    const rect = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
    const annotation = { ...edited(pm.id, 0, 0, 0, "la"), rect: { x: rect.x + rect.w / 2 - rect.h / 2, y: rect.y + rect.h / 2 - rect.w / 2, w: rect.h, h: rect.w }, rotation: 270 as Rotation };
    const { bytes, warnings } = await exportPdf(input({ base: src }, { ...model, annotations: [annotation] }));
    expect(warnings).toEqual([]);
    expect((await pageTexts(bytes))[0]).not.toContain("le monde");
  });

  it("un paragraphe modifié se réorganise dans sa largeur, à l'interligne d'origine", async () => {
    const { listGlyphs } = await import("./textEdit");
    const doc = await PDFDocument.create();
    const font = await doc.embedFont("Helvetica");
    const page = doc.addPage([400, 400]);
    const original = ["Le chat dort sur le tapis", "rouge du salon depuis ce", "matin."];
    original.forEach((line, i) => page.drawText(line, { x: 40, y: 300 - i * 15, size: 12, font }));
    const src = await doc.save();
    const model = await modelFor(src);
    const width = Math.max(...original.map((l) => font.widthOfTextAtSize(l, 12)));
    const text = "Le chien joue dans le jardin avec une balle bleue presque toute la journée.";
    for (const align of ["left", "justify"] as const) {
      const box = edited(model.pages[0].id, 40, 40 + width, 100, text, { size: 12, leading: 15, align, rect: { x: 37, y: 86, w: width + 6, h: 3 * 15 + 4 } });
      const { bytes, warnings } = await exportPdf(input({ base: src }, { ...model, annotations: [box] }));
      expect(warnings).toEqual([]);
      const glyphs = listGlyphs((await PDFDocument.load(bytes)).getPage(0));
      expect(glyphs.map((g) => g.text).join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
      // Lignes à 300, 285, 270… comme le paragraphe d'origine, toutes à la marge gauche.
      const rows = [...new Set(glyphs.map((g) => Math.round(g.origin.y)))];
      expect(rows.length).toBeGreaterThan(3);
      rows.forEach((y, i) => expect(y).toBe(300 - i * 15));
      for (const y of rows) expect(glyphs.find((g) => Math.round(g.origin.y) === y)!.origin.x).toBeCloseTo(40, 0);
      // Justifié : toutes les lignes sauf la dernière finissent à la marge droite de la boîte.
      const ends = rows.map((y) => {
        const last = glyphs.filter((g) => Math.round(g.origin.y) === y && g.text.trim()).at(-1)!;
        return last.origin.x + font.widthOfTextAtSize(last.text, 12);
      });
      const right = 37 + width + 6 - TEXT_PADDING;
      for (const end of ends) expect(end).toBeLessThanOrEqual(right + 0.5);
      if (align === "justify") for (const end of ends.slice(0, -1)) expect(end).toBeCloseTo(right, 0);
      else expect(ends.slice(0, -1).some((end) => right - end > 2)).toBe(true);
    }
  });
});

describe("lignes justifiées", () => {
  it("répartit l'espace entre les mots, sauf s'il n'y a qu'un mot ou pas de place", async () => {
    const { justifiedWords } = await import("./painter");
    const measure = (s: string) => s.length * 5;
    expect(justifiedWords("ab cd ef", 10, 110, measure)).toEqual([
      { text: "ab", x: 10 },
      { text: "cd", x: 55 },
      { text: "ef", x: 100 },
    ]);
    expect(justifiedWords("seul", 0, 100, measure)).toBeNull();
    expect(justifiedWords("trop de mots ici", 0, 40, measure)).toBeNull();
  });
});
