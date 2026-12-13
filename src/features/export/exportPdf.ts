/**
 * Export du document : intègre le calque de modifications (pages, annotations, formulaires) au
 * PDF d'origine avec pdf-lib. Fonction pure (sans DOM), exécutée dans un Web Worker et testée
 * avec Vitest.
 */
import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFPage,
  PDFPageLeaf,
  PDFRadioGroup,
  PDFRef,
  PDFString,
  PDFTextField,
  degrees,
  type PDFField,
} from "pdf-lib";
import { hexToRgb01 } from "../../lib/color";
import type { Annotation, DocModel, FormValue, PageModel } from "../../state/types";
import { annotationBounds, NOTE_SIZE } from "../annotations/geometry";
import { applyMatrix, pageMatrix, rectToPdf, type Matrix } from "./coords";
import { collectGarbage } from "./gc";
import { GOLIATH_ATTACHMENT, GOLIATH_NM_PREFIX, serializeEdits } from "./goliathData";
import { DictSink, DocResources, PageSink, paintAnnotation, type AssetInput } from "./painter";

export interface ExportOptions {
  /** Aplatit les annotations dans le contenu des pages. */
  flatten: boolean;
  /** Aplatit aussi les champs de formulaire (impression, découpage). */
  flattenForms?: boolean;
  /** Intègre les données d'édition Goliath (annotations modifiables). Vrai par défaut si !flatten. */
  embedEdits?: boolean;
  author?: string;
}

export interface ExportInput {
  /** Octets de chaque document source, par clé. */
  sources: Record<string, Uint8Array>;
  /** Source servant de squelette (formulaires, signets, métadonnées), ou null pour un nouveau document. */
  baseKey: string | null;
  model: DocModel;
  assets: Record<string, AssetInput>;
  options: ExportOptions;
}

export interface ExportResult {
  bytes: Uint8Array;
  warnings: string[];
}

const INHERITABLE = ["MediaBox", "CropBox", "Rotate", "Resources"].map((k) => PDFName.of(k));

/** Copie sur la page les attributs hérités de l'arbre des pages, avant de la déplacer. */
function pinInheritedAttributes(page: PDFPage) {
  for (const key of INHERITABLE) {
    if (!page.node.get(key)) {
      const value = page.node.getInheritableAttribute(key);
      if (value) page.node.set(key, value);
    }
  }
}

/** Duplique une page du même document en partageant son contenu (sans copier les ressources). */
function clonePage(doc: PDFDocument, page: PDFPage): PDFPage {
  const ctx = doc.context;
  page.node.normalize();
  const clone = page.node.clone() as PDFPageLeaf;
  const contents = page.node.Contents();
  if (contents instanceof PDFArray) clone.set(PDFName.of("Contents"), ctx.obj(contents.asArray()));
  const resources = page.node.Resources();
  if (resources) {
    const res = resources.clone(ctx);
    for (const sub of ["Font", "XObject", "ExtGState"]) {
      const d = res.lookupMaybe(PDFName.of(sub), PDFDict);
      if (d) res.set(PDFName.of(sub), d.clone(ctx));
    }
    clone.set(PDFName.of("Resources"), res);
  }
  // Annotations : on recopie celles qui ne sont pas des champs de formulaire.
  const annots = page.node.Annots();
  clone.delete(PDFName.of("Annots"));
  const ref = ctx.register(clone);
  if (annots) {
    const kept: PDFRef[] = [];
    for (let i = 0; i < annots.size(); i++) {
      const dict = annots.lookupMaybe(i, PDFDict);
      if (!dict) continue;
      const subtype = dict.lookupMaybe(PDFName.of("Subtype"), PDFName);
      if (subtype === PDFName.of("Widget") || subtype === PDFName.of("Popup")) continue;
      const copy = dict.clone(ctx);
      copy.set(PDFName.of("P"), ref);
      copy.delete(PDFName.of("Popup"));
      kept.push(ctx.register(copy));
    }
    if (kept.length) clone.set(PDFName.of("Annots"), ctx.obj(kept));
  }
  return PDFPage.of(clone, ref, doc);
}

function applyFormValues(doc: PDFDocument, values: Record<string, FormValue>, warnings: Set<string>) {
  if (Object.keys(values).length === 0) return;
  const form = doc.getForm();
  for (const [name, value] of Object.entries(values)) {
    let field: PDFField | undefined;
    try {
      field = form.getFieldMaybe(name);
    } catch {
      field = undefined;
    }
    if (!field) continue;
    try {
      if (field instanceof PDFTextField) {
        const text = String(value ?? "");
        const max = field.getMaxLength();
        field.setText(max !== undefined ? text.slice(0, max) : text);
      } else if (field instanceof PDFCheckBox) {
        if (value === true || (typeof value === "string" && value !== "Off" && value !== "")) field.check();
        else field.uncheck();
      } else if (field instanceof PDFRadioGroup) {
        if (typeof value === "string" && value && value !== "Off") field.select(value);
        else field.clear();
      } else if (field instanceof PDFDropdown) {
        const list = Array.isArray(value) ? value : [String(value)];
        const options = field.getOptions();
        const valid = list.filter((v) => v !== "");
        if (valid.length === 0) field.clear();
        else if (valid.every((v) => options.includes(v)) || field.isEditable()) field.select(valid[0]);
      } else if (field instanceof PDFOptionList) {
        const list = (Array.isArray(value) ? value : [String(value)]).filter((v) => v !== "");
        if (list.length === 0) field.clear();
        else field.select(list);
      }
    } catch (err) {
      warnings.add("form");
      console.warn(`Champ « ${name} » non rempli`, err);
    }
  }
}

/** Retire de l'AcroForm les champs dont tous les widgets étaient sur des pages supprimées. */
function pruneOrphanFields(doc: PDFDocument) {
  const catalogForm = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (!catalogForm) return;
  const alive = new Set<string>();
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      if (ref instanceof PDFRef) alive.add(ref.toString());
    }
  }
  const form = doc.getForm();
  for (const field of form.getFields()) {
    const widgets = field.acroField.getWidgets();
    const anyAlive = widgets.some((w) => {
      const ref = doc.context.getObjectRef(w.dict);
      return ref ? alive.has(ref.toString()) : false;
    });
    if (!anyAlive && widgets.length > 0) form.acroForm.removeField(field.acroField);
  }
}

function annotationSubtype(a: Annotation): string {
  switch (a.type) {
    case "highlight":
      return "Highlight";
    case "underline":
      return "Underline";
    case "strikeout":
      return "StrikeOut";
    case "ink":
      return "Ink";
    case "rect":
      return "Square";
    case "ellipse":
      return "Circle";
    case "arrow":
      return "Line";
    case "note":
      return "Text";
    case "text":
      return "FreeText";
    case "image":
      return "Stamp";
  }
}

/** Crée une annotation PDF standard, avec son apparence, pour une annotation Goliath. */
async function addEditableAnnotation(
  doc: PDFDocument,
  page: PDFPage,
  m: Matrix,
  a: Annotation,
  res: DocResources,
  author: string,
) {
  const ctx = doc.context;
  const sink = new DictSink();
  const ops = await paintAnnotation(a, m, res, sink, { flatten: false });
  if (ops.length === 0) return;
  const bounds = annotationBounds(a);
  const [x0, y0, x1, y1] = rectToPdf(m, { x: bounds.x - 1, y: bounds.y - 1, w: bounds.w + 2, h: bounds.h + 2 });
  const bbox = [x0, y0, x1, y1];
  const ap = ctx.formXObject(ops, { BBox: bbox, Matrix: [1, 0, 0, 1, 0, 0], Resources: sink.toDict(doc) });
  const apRef = ctx.register(ap);
  const color = "color" in a ? hexToRgb01(a.color) : { r: 0, g: 0, b: 0 };
  const entries: Record<string, unknown> = {
    Type: "Annot",
    Subtype: annotationSubtype(a),
    Rect: bbox,
    NM: PDFString.of(`${GOLIATH_NM_PREFIX}${a.id}`),
    F: 4,
    M: PDFString.fromDate(new Date()),
    C: [color.r, color.g, color.b],
    CA: "opacity" in a ? a.opacity : 1,
    AP: { N: apRef },
    P: page.ref,
  };
  if (author) entries.T = PDFHexString.fromText(author);
  const pt = (p: { x: number; y: number }) => applyMatrix(m, p);
  switch (a.type) {
    case "highlight":
    case "underline":
    case "strikeout": {
      const quads: number[] = [];
      for (const r of a.rects) {
        const tl = pt({ x: r.x, y: r.y });
        const tr = pt({ x: r.x + r.w, y: r.y });
        const bl = pt({ x: r.x, y: r.y + r.h });
        const br = pt({ x: r.x + r.w, y: r.y + r.h });
        quads.push(tl.x, tl.y, tr.x, tr.y, bl.x, bl.y, br.x, br.y);
      }
      entries.QuadPoints = quads;
      if (a.text) entries.Contents = PDFHexString.fromText(a.text);
      break;
    }
    case "ink":
      entries.InkList = a.paths.map((path) => path.flatMap((p) => { const q = pt(p); return [q.x, q.y]; }));
      entries.BS = { W: a.width };
      break;
    case "rect":
    case "ellipse":
      entries.BS = { W: a.width };
      if (a.fill) {
        const f = hexToRgb01(a.fill);
        entries.IC = [f.r, f.g, f.b];
      }
      break;
    case "arrow": {
      const from = pt(a.from);
      const to = pt(a.to);
      entries.L = [from.x, from.y, to.x, to.y];
      entries.LE = ["None", "ClosedArrow"];
      entries.IC = [color.r, color.g, color.b];
      entries.BS = { W: a.width };
      break;
    }
    case "note": {
      const [nx0, ny0, nx1, ny1] = rectToPdf(m, { x: a.at.x, y: a.at.y, w: NOTE_SIZE, h: NOTE_SIZE });
      entries.Rect = [nx0, ny0, nx1, ny1];
      entries.Contents = PDFHexString.fromText(a.text);
      entries.Name = "Comment";
      entries.Open = false;
      break;
    }
    case "text":
      entries.Contents = PDFHexString.fromText(a.text);
      entries.DA = PDFString.of(`/Helv ${a.size} Tf ${color.r} ${color.g} ${color.b} rg`);
      entries.Q = a.align === "center" ? 1 : a.align === "right" ? 2 : 0;
      if (a.cover) entries.IT = "FreeTextTypeWriter";
      break;
    case "image":
      entries.Name = a.signature ? "Signature" : "Image";
      break;
  }
  const ref = ctx.register(ctx.obj(entries as never));
  // Pas de page.node.addAnnot : il « normalise » la page et entoure son contenu d'une paire
  // q/Q supplémentaire à chaque enregistrement.
  const annots = page.node.Annots();
  if (annots) annots.push(ref);
  else page.node.set(PDFName.of("Annots"), ctx.obj([ref]));
}

/** Produit le PDF final. */
export async function exportPdf(input: ExportInput): Promise<ExportResult> {
  const { model, options } = input;
  const warnings = new Set<string>();
  const doc = input.baseKey
    ? await PDFDocument.load(input.sources[input.baseKey], { updateMetadata: false })
    : await PDFDocument.create();

  // 1. Formulaires (sur le document de base, avant de déplacer les pages).
  if (input.baseKey) applyFormValues(doc, model.formValues, warnings);

  // 2. Pages dans l'ordre du modèle.
  const basePages = input.baseKey ? doc.getPages() : [];
  basePages.forEach(pinInheritedAttributes);
  const foreign = new Map<string, PDFDocument>();
  const copied = new Map<string, PDFPage[]>();
  for (const key of new Set(model.pages.filter((p) => p.kind === "pdf" && p.source !== input.baseKey).map((p) => p.source!))) {
    const bytes = input.sources[key];
    if (!bytes) throw new Error(`Source manquante : ${key}`);
    foreign.set(key, await PDFDocument.load(bytes, { updateMetadata: false }));
  }
  for (const [key, src] of foreign) {
    const indices = model.pages.filter((p) => p.kind === "pdf" && p.source === key).map((p) => p.index);
    copied.set(key, await doc.copyPages(src, indices));
  }
  const used = new Set<number>();
  const finalPages: PDFPage[] = model.pages.map((p) => {
    if (p.kind === "blank") {
      const page = PDFPage.create(doc);
      page.setSize(p.width, p.height);
      return page;
    }
    if (p.source === input.baseKey) {
      const original = basePages[p.index];
      if (!original) throw new Error(`Page introuvable : ${p.index + 1}`);
      if (used.has(p.index)) return clonePage(doc, original);
      used.add(p.index);
      return original;
    }
    const page = copied.get(p.source!)!.shift();
    if (!page) throw new Error("Copie de page manquante");
    return page;
  });
  for (let i = doc.getPageCount() - 1; i >= 0; i--) doc.removePage(i);
  finalPages.forEach((page, i) => doc.insertPage(i, page));

  // 3. Rotation et annotations.
  const res = new DocResources(doc, input.assets);
  const byPage = new Map<string, Annotation[]>();
  for (const a of model.annotations) {
    const list = byPage.get(a.pageId) ?? [];
    list.push(a);
    byPage.set(a.pageId, list);
  }
  for (let i = 0; i < model.pages.length; i++) {
    const pm: PageModel = model.pages[i];
    const page = finalPages[i];
    page.setRotation(degrees((pm.baseRotation + pm.rotation) % 360));
    const annots = byPage.get(pm.id);
    if (!annots?.length) continue;
    const m = pageMatrix(pm);
    if (options.flatten) {
      const sink = new PageSink(page);
      const ops = [];
      const pageInfo = { width: pm.width, height: pm.height, rotation: pm.rotation };
      for (const a of annots) ops.push(...(await paintAnnotation(a, m, res, sink, { flatten: true, page: pageInfo })));
      if (ops.length) page.pushOperators(...ops);
    } else {
      for (const a of annots) await addEditableAnnotation(doc, page, m, a, res, a.author ?? options.author ?? "");
    }
  }

  // 4. Nettoyage des formulaires, aplatissement éventuel.
  if (input.baseKey) {
    try {
      pruneOrphanFields(doc);
      if (options.flattenForms && doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)) doc.getForm().flatten();
    } catch (err) {
      warnings.add("form");
      console.warn("Formulaire non aplati", err);
    }
  }

  // 5. Données d'édition Goliath (annotations modifiables à la réouverture).
  const embed = options.embedEdits ?? !options.flatten;
  if (embed && model.annotations.length > 0) {
    const json = serializeEdits(model, input.assets);
    await doc.attach(json, GOLIATH_ATTACHMENT, {
      mimeType: "application/json",
      description: "Goliath — annotations modifiables",
      creationDate: new Date(),
      modificationDate: new Date(),
    });
  }

  collectGarbage(doc);
  // Document créé dans Goliath (sans fichier source) : Goliath en est aussi le créateur.
  if (!input.baseKey) doc.setCreator("Goliath");
  doc.setProducer("Goliath");
  doc.setModificationDate(new Date());

  let bytes: Uint8Array;
  try {
    bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: true });
  } catch (err) {
    // Valeur de champ non encodable dans la police du formulaire : le lecteur régénérera l'apparence.
    console.warn("Apparences des champs non régénérées", err);
    warnings.add("form");
    const acro = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
    acro?.set(PDFName.of("NeedAppearances"), doc.context.obj(true));
    bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  }
  for (const w of res.warnings) warnings.add(w);
  return { bytes, warnings: [...warnings] };
}

/** Rotation affichée d'une page du modèle (utilitaire partagé). */
export const totalRotation = (p: PageModel) => (p.baseRotation + p.rotation) % 360;
