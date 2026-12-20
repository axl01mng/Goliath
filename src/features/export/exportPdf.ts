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
import type { Annotation, DocModel, FormValue, PageModel, Rect, TextAnnotation } from "../../state/types";
import { annotationBounds, NOTE_SIZE } from "../annotations/geometry";
import { measureLabel, POINTS_PER_UNIT } from "../annotations/measure";
import { caretBounds } from "../annotations/shapes";
import { stampPdfName } from "../annotations/stamps";
import { applyMatrix, pageMatrix, rectToPdf, type Matrix } from "./coords";
import { pruneOrphanFields, selectChoices } from "./fields";
import { writeFields } from "./formFields";
import { collectGarbage } from "./gc";
import { GOLIATH_ATTACHMENT, GOLIATH_NM_PREFIX, serializeEdits } from "./goliathData";
import { equationText } from "../math/textItems";
import { writeEncrypted } from "../security/pdfCrypt";
import { writeDecor, type DecorOptions } from "../decor/writeDecor";
import { writeMathText } from "./mathText";
import { ocrTextOps } from "./ocrText";
import { pruneDeadDestinations, writeOutline } from "./outlineWrite";
import { DictSink, DocResources, editedRegion, PageSink, paintAnnotation, paintEditedText, type AssetInput } from "./painter";
import { removeTextInRegions, type RegionResult } from "./textEdit";

/** Texte existant modifié : remplacé dans le contenu de la page, dans les deux modes d'enregistrement. */
export const isEditedText = (a: Annotation): a is TextAnnotation => a.type === "text" && a.cover;

export interface ExportOptions {
  /** Aplatit les annotations dans le contenu des pages. */
  flatten: boolean;
  /** Aplatit aussi les champs de formulaire (impression, découpage). */
  flattenForms?: boolean;
  /** Intègre les données d'édition Goliath (annotations restées modifiables). Vrai par défaut. */
  embedEdits?: boolean;
  /**
   * Résultat non chiffré, pour un usage interne (impression, comparaison…). Par défaut, la
   * protection du document est toujours conservée.
   */
  plain?: boolean;
  author?: string;
  /** Langue des libellés calculés (mesures). */
  lang?: "fr" | "en";
  /**
   * Marques de caviardage non appliquées. « mark » (par défaut) : annotations standard /Redact,
   * jamais aplaties, car un cache dessiné sur un texte toujours présent serait un faux caviardage.
   * « cover » : caches opaques, réservés à l'impression (le résultat est une image).
   */
  redactMarks?: "mark" | "cover";
  /** Numéros, en-tête et filigrane écrits pour de bon, au lieu de rester modifiables. */
  fixedDecor?: boolean;
  /** Place de chaque page dans le document entier (impression d'une partie des pages). */
  places?: DecorOptions["places"];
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
        const list = (Array.isArray(value) ? value : [String(value)]).filter((v) => v !== "");
        selectChoices(form, field, list.slice(0, 1));
      } else if (field instanceof PDFOptionList) {
        selectChoices(form, field, (Array.isArray(value) ? value : [String(value)]).filter((v) => v !== ""));
      }
    } catch (err) {
      warnings.add("form");
      console.warn(`Champ « ${name} » non rempli`, err);
    }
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
    case "line":
      return "Line";
    case "polygon":
    case "cloud":
      return "Polygon";
    case "polyline":
      return "PolyLine";
    case "measure":
      return a.kind === "distance" ? "Line" : a.kind === "perimeter" ? "PolyLine" : "Polygon";
    case "note":
      return "Text";
    case "text":
      return "FreeText";
    case "image":
    case "math":
    case "stamp":
      return "Stamp";
    case "mark":
      return a.shape === "dot" ? "Circle" : "Ink";
    case "caret":
      return "Caret";
    case "redact":
      return "Redact";
    case "field":
      return "Widget";
  }
}

const REVIEW_STATE: Record<string, string> = {
  accepted: "Accepted",
  rejected: "Rejected",
  cancelled: "Cancelled",
  completed: "Completed",
};

/**
 * Réponses et statut d'un commentaire : annotations « Text » liées au parent (/IRT), sans
 * apparence (les lecteurs les affichent dans la liste des commentaires, pas sur la page).
 */
function addReplies(doc: PDFDocument, page: PDFPage, parent: PDFRef, rect: number[], a: Annotation, author: string) {
  const ctx = doc.context;
  const empty = ctx.register(ctx.formXObject([], { BBox: [0, 0, 0, 0], Matrix: [1, 0, 0, 1, 0, 0] }));
  const items: Record<string, unknown>[] = [];
  for (const reply of a.replies ?? []) {
    items.push({
      NM: PDFString.of(`${GOLIATH_NM_PREFIX}${reply.id}`),
      Contents: PDFHexString.fromText(reply.text),
      M: PDFString.fromDate(new Date(reply.createdAt)),
      ...(reply.author || author ? { T: PDFHexString.fromText(reply.author || author) } : {}),
    });
  }
  if (a.status && a.status !== "none") {
    items.push({
      NM: PDFString.of(`${GOLIATH_NM_PREFIX}${a.id}:status`),
      Contents: PDFHexString.fromText(a.status),
      State: PDFString.of(REVIEW_STATE[a.status]),
      StateModel: PDFString.of("Review"),
      M: PDFString.fromDate(new Date()),
      ...(author ? { T: PDFHexString.fromText(author) } : {}),
    });
  }
  for (const item of items) {
    const ref = ctx.register(
      ctx.obj({ Type: "Annot", Subtype: "Text", Rect: rect, F: 4 | 8 | 16, IRT: parent, RT: "R", Name: "Comment", AP: { N: empty }, P: page.ref, ...item } as never),
    );
    const annots = page.node.Annots();
    if (annots) annots.push(ref);
    else page.node.set(PDFName.of("Annots"), ctx.obj([ref]));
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
  lang: "fr" | "en",
) {
  const ctx = doc.context;
  const sink = new DictSink();
  const ops = await paintAnnotation(a, m, res, sink, { flatten: false, lang });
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
  if (a.comment) entries.Contents = PDFHexString.fromText(a.comment);
  if (a.createdAt) entries.CreationDate = PDFString.fromDate(new Date(a.createdAt));
  const pt = (p: { x: number; y: number }) => applyMatrix(m, p);
  const vertices = (points: { x: number; y: number }[]) => points.flatMap((p) => { const q = pt(p); return [q.x, q.y]; });
  const quadPoints = (rects: Rect[]) =>
    rects.flatMap((r) => vertices([{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x, y: r.y + r.h }, { x: r.x + r.w, y: r.y + r.h }]));
  switch (a.type) {
    case "highlight":
    case "underline":
    case "strikeout": {
      entries.QuadPoints = quadPoints(a.rects);
      if (a.replace) {
        entries.IT = "StrikeOutTextEdit";
        if (a.comment) entries.Contents = PDFHexString.fromText(a.comment);
      } else if (a.text && !a.comment) {
        entries.Contents = PDFHexString.fromText(a.text);
      }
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
    case "arrow":
    case "line": {
      const from = pt(a.from);
      const to = pt(a.to);
      entries.L = [from.x, from.y, to.x, to.y];
      entries.LE = a.type === "arrow" ? ["None", "ClosedArrow"] : ["None", "None"];
      if (a.type === "arrow") entries.IC = [color.r, color.g, color.b];
      entries.BS = { W: a.width };
      break;
    }
    case "polygon":
    case "polyline":
    case "cloud":
      entries.Vertices = vertices(a.points);
      entries.BS = { W: a.width };
      if (a.type === "cloud") entries.BE = { S: "C", I: 1 };
      if (a.type !== "polyline" && a.fill) {
        const f = hexToRgb01(a.fill);
        entries.IC = [f.r, f.g, f.b];
      }
      break;
    case "measure": {
      // Dictionnaire de mesure (ISO 32000, 12.9) : les autres lecteurs affichent la même valeur.
      const label = measureLabel(a, lang);
      const factor = (1 / POINTS_PER_UNIT[a.scale.pageUnit]) * (a.scale.real / a.scale.page);
      const unit = { Type: "NumberFormat", U: PDFHexString.fromText(a.scale.realUnit), C: factor, D: 100, F: "D" };
      entries.Measure = {
        Type: "Measure",
        Subtype: "RL",
        R: PDFHexString.fromText(`${a.scale.page} ${a.scale.pageUnit} = ${a.scale.real} ${a.scale.realUnit}`),
        X: [unit],
        D: [unit],
        A: [{ ...unit, U: PDFHexString.fromText(`${a.scale.realUnit}²`), C: 1 }],
      };
      entries.Contents = PDFHexString.fromText(a.comment ? `${label}\n${a.comment}` : label);
      entries.BS = { W: a.width };
      if (a.kind === "distance") {
        const from = pt(a.points[0]);
        const to = pt(a.points[a.points.length - 1]);
        entries.L = [from.x, from.y, to.x, to.y];
        entries.IT = "LineDimension";
        entries.Cap = true;
      } else {
        entries.Vertices = vertices(a.points);
        entries.IT = a.kind === "perimeter" ? "PolyLineDimension" : "PolygonDimension";
      }
      break;
    }
    case "stamp":
      entries.Name = stampPdfName(a);
      if (!a.comment) entries.Contents = PDFHexString.fromText(a.detail ? `${a.label} — ${a.detail}` : a.label);
      break;
    case "mark":
      if (a.shape === "dot") entries.IC = [color.r, color.g, color.b];
      else {
        const r = a.rect;
        const at = (fx: number, fy: number) => pt({ x: r.x + fx * r.w, y: r.y + fy * r.h });
        const path = (pts: { x: number; y: number }[]) => pts.flatMap((q) => [q.x, q.y]);
        entries.InkList =
          a.shape === "check"
            ? [path([at(0.1, 0.55), at(0.38, 0.85), at(0.92, 0.15)])]
            : [path([at(0.15, 0.15), at(0.85, 0.85)]), path([at(0.85, 0.15), at(0.15, 0.85)])];
      }
      entries.BS = { W: a.width };
      break;
    case "redact":
      entries.QuadPoints = quadPoints(a.rects);
      entries.IC = [color.r, color.g, color.b];
      entries.C = [0.863, 0.149, 0.149];
      if (a.label?.trim()) {
        entries.OverlayText = PDFHexString.fromText(a.label.trim());
        entries.DA = PDFString.of("/Helv 0 Tf 1 g");
        entries.Q = 1;
      }
      break;
    case "caret": {
      const [cx0, cy0, cx1, cy1] = rectToPdf(m, caretBounds(a.at, a.size));
      entries.Rect = [cx0, cy0, cx1, cy1];
      entries.Sy = "None";
      break;
    }
    case "note": {
      const [nx0, ny0, nx1, ny1] = rectToPdf(m, { x: a.at.x, y: a.at.y, w: NOTE_SIZE, h: NOTE_SIZE });
      entries.Rect = [nx0, ny0, nx1, ny1];
      entries.Contents = PDFHexString.fromText(a.comment ? `${a.text}\n${a.comment}` : a.text);
      entries.Name = "Comment";
      entries.Open = false;
      break;
    }
    case "text":
      entries.Contents = PDFHexString.fromText(a.text);
      entries.DA = PDFString.of(`/Helv ${a.size} Tf ${color.r} ${color.g} ${color.b} rg`);
      entries.Q = a.align === "center" ? 1 : a.align === "right" ? 2 : 0;
      if (a.cover) entries.IT = "FreeTextTypeWriter";
      if (a.border) entries.BS = { W: a.borderWidth ?? 1 };
      else entries.BS = { W: 0 };
      if (a.callout) {
        const tip = pt(a.callout);
        const [bx0, by0, bx1, by1] = rectToPdf(m, a.rect);
        entries.IT = "FreeTextCallout";
        entries.CL = [tip.x, tip.y, (bx0 + bx1) / 2, (by0 + by1) / 2];
        entries.LE = "OpenArrow";
      }
      break;
    case "image":
      entries.Name = a.signature ? "Signature" : "Image";
      break;
    case "math": {
      entries.Name = "Equation";
      // Texte de remplacement : lu par les lecteurs d'écran et listé avec les commentaires.
      const text = equationText(a.latex);
      if (text) entries.Contents = PDFHexString.fromText(a.comment ? `${text}
${a.comment}` : text);
      break;
    }
  }
  const ref = ctx.register(ctx.obj(entries as never));
  // Pas de page.node.addAnnot : il « normalise » la page et entoure son contenu d'une paire
  // q/Q supplémentaire à chaque enregistrement.
  const annots = page.node.Annots();
  if (annots) annots.push(ref);
  else page.node.set(PDFName.of("Annots"), ctx.obj([ref]));
  if (a.replies?.length || (a.status && a.status !== "none")) addReplies(doc, page, ref, entries.Rect as number[], a, author);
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
    const annots = byPage.get(pm.id) ?? [];
    if (!annots.length && !pm.ocr) continue;
    const m = pageMatrix(pm);
    // Texte existant modifié : l'ancien texte est d'abord retiré du contenu de la page.
    const edited = annots.filter(isEditedText);
    const zones = edited.map((a) => editedRegion(a, m));
    const removal = edited.length ? removeTextInRegions(page, zones) : null;
    const regions = new Map<Annotation, RegionResult>(edited.map((a, k) => [a, removal!.regions[k]]));
    const sink = new PageSink(page);
    const ops = pm.ocr ? await ocrTextOps(pm.ocr, m, res, sink, zones) : [];
    const pageInfo = { width: pm.width, height: pm.height, rotation: pm.rotation };
    for (const a of annots) {
      if (a.type === "field") continue; // vrais champs : voir plus bas
      const region = regions.get(a);
      if (region) ops.push(...(await paintEditedText(a as TextAnnotation, m, res, sink, { region, used: removal!.used })));
      else if (options.flatten && (a.type !== "redact" || options.redactMarks === "cover"))
        ops.push(...(await paintAnnotation(a, m, res, sink, { flatten: true, redactCover: true, page: pageInfo, lang: options.lang })));
      else await addEditableAnnotation(doc, page, m, a, res, a.author ?? options.author ?? "", options.lang ?? "fr");
    }
    if (ops.length) page.pushOperators(...ops);
  }

  const embed = options.embedEdits ?? true;
  // L'habillage passe après le reste : le filigrane recouvre aussi les images pleine page.
  const decor = !options.flatten && embed && !options.fixedDecor ? model.decor : undefined;
  await writeDecor(doc, finalPages, model, res, { live: !!decor, places: options.places });
  // Texte des équations : trouvé par la recherche et copié dans tous les lecteurs. Il est réécrit à
  // chaque enregistrement tant que les équations restent modifiables.
  await writeMathText(doc, finalPages, model, res, { live: embed && !options.flatten });

  // 4. Champs de formulaire créés ou modifiés, nettoyage, aplatissement éventuel.
  const written = writeFields(doc, model, finalPages, warnings);
  applyFormValues(doc, written, warnings);
  if (input.baseKey || model.annotations.some((a) => a.type === "field")) {
    try {
      pruneOrphanFields(doc);
      if (options.flattenForms && doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)) doc.getForm().flatten();
    } catch (err) {
      warnings.add("form");
      console.warn("Formulaire non aplati", err);
    }
  }

  // 5. Données d'édition Goliath (annotations modifiables à la réouverture).
  // Après un aplatissement, seules les marques de caviardage restent à reprendre.
  const editable = model.annotations.filter((a) => !isEditedText(a) && a.type !== "field" && (!options.flatten || a.type === "redact"));
  const grading = options.flatten ? undefined : model.grading;
  if (embed && (editable.length || grading || decor)) {
    const json = serializeEdits({ ...model, annotations: editable, grading, decor }, input.assets);
    await doc.attach(json, GOLIATH_ATTACHMENT, {
      mimeType: "application/json",
      description: "Goliath — annotations modifiables",
      creationDate: new Date(),
      modificationDate: new Date(),
    });
  }

  // 6. Sommaire : celui du modèle s'il a été modifié ; plus aucune destination vers une page supprimée.
  if (model.outline) writeOutline(doc, model.outline, model.pages, finalPages);
  if (input.baseKey) pruneDeadDestinations(doc, finalPages);

  collectGarbage(doc);
  // Document créé dans Goliath (sans fichier source) : Goliath en est aussi le créateur.
  if (!input.baseKey) doc.setCreator("Goliath");
  doc.setProducer("Goliath");
  doc.setModificationDate(new Date());

  const security = options.plain ? null : model.security;
  const save = async (updateFieldAppearances: boolean) => {
    if (!security) return doc.save({ useObjectStreams: true, updateFieldAppearances });
    if (updateFieldAppearances && doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)) doc.getForm().updateFieldAppearances();
    await doc.flush();
    return writeEncrypted(doc.context, security);
  };
  let bytes: Uint8Array;
  try {
    bytes = await save(true);
  } catch (err) {
    // Valeur de champ non encodable dans la police du formulaire : le lecteur régénérera l'apparence.
    console.warn("Apparences des champs non régénérées", err);
    warnings.add("form");
    const acro = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
    acro?.set(PDFName.of("NeedAppearances"), doc.context.obj(true));
    bytes = await save(false);
  }
  for (const w of res.warnings) warnings.add(w);
  return { bytes, warnings: [...warnings] };
}

/** Rotation affichée d'une page du modèle (utilitaire partagé). */
export const totalRotation = (p: PageModel) => (p.baseRotation + p.rotation) % 360;
