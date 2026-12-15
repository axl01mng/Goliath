/**
 * Caviardage d'un PDF : supprime définitivement ce qui se trouve dans les zones marquées, puis
 * dessine un cache par-dessus. Fonction pure (sans DOM), exécutée dans le worker d'export.
 *
 * Sont traités, pour chaque zone : le texte (visible ou non), les tracés, les images, les
 * annotations, les liens et les champs de formulaire qui la touchent, et les copies du texte
 * (balisage d'accessibilité, vignettes, données privées des logiciels). Si une page contient un
 * élément qu'on ne sait pas nettoyer avec certitude, elle n'est pas traitée à moitié : elle est
 * signalée dans `needsImage`, et l'appelant fournit une image de la page à mettre à la place.
 */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFPage, PDFRef, PDFString, type PDFObject } from "pdf-lib";
import { hexToRgb01 } from "../../lib/color";
import type { Rect, Rotation, ViewBox } from "../../state/types";
import { applyEdits, pdfNumber } from "./contentStream";
import { baseToPdfMatrix, rectToPdf } from "./coords";
import { pruneOrphanFields } from "./fields";
import { collectGarbage } from "./gc";
import { runText } from "./glyphText";
import { GOLIATH_ATTACHMENT } from "./goliathData";
import type { JpegPainter } from "./imageEdit";
import { DocResources, PageSink, paintAnnotation, redactLabels } from "./painter";
import { Redactor, redactedResources, type Region, type UnsafeReason } from "./redactContent";
import { newScope, listGlyphs, pageContent } from "./textEdit";

export interface RedactMark {
  /** Index de la page dans le document. */
  page: number;
  /** Zones, dans l'espace de base de la page. */
  rects: Rect[];
  color: string;
  /** Texte écrit dans la zone (facultatif). */
  label?: string;
}

export interface RedactPage {
  view: ViewBox;
  baseRotation: Rotation;
  /** Rotation ajoutée par l'utilisateur (sens des libellés). */
  rotation: Rotation;
}

export interface RedactInput {
  bytes: Uint8Array;
  marks: RedactMark[];
  pages: RedactPage[];
  /** Retire aussi l'auteur, le titre, les pièces jointes, les scripts… */
  removeHidden: boolean;
  /** Images JPEG des pages signalées par un premier passage, par index de page. */
  images?: Record<number, Uint8Array>;
}

/** Copie possible du texte caviardé, trouvée ailleurs dans le document. */
export interface Leftover {
  text: string;
  /** Numéro de page (à partir de 1), ou partie du document. */
  where: number | "outline" | "info" | "form" | "comment";
}

export interface RedactResult {
  /** null tant que des pages doivent être converties en image. */
  bytes: Uint8Array | null;
  needsImage: { page: number; reasons: UnsafeReason[] }[];
  /** Pages remplacées par une image. */
  imagePages: number[];
  removed: { glyphs: number; paths: number; images: number; annotations: number };
  leftovers: Leftover[];
}

const N = (name: string) => PDFName.of(name);

const decodeText = (obj: unknown): string => (obj instanceof PDFHexString || obj instanceof PDFString ? obj.decodeText() : "");

const touches = (a: Region, b: Region) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

function regionsOf(marks: RedactMark[], page: RedactPage): Region[] {
  const m = baseToPdfMatrix(page.view, page.baseRotation);
  return marks.flatMap((mark) =>
    mark.rects.map((r) => {
      const [x0, y0, x1, y1] = rectToPdf(m, r);
      return { x0, y0, x1, y1 };
    }),
  );
}

/* ---------- Annotations, liens et champs ---------- */

function numbers(doc: PDFDocument, obj: unknown): number[] {
  if (!(obj instanceof PDFArray)) return [];
  return obj.asArray().map((x) => {
    const v = doc.context.lookup(x);
    return v instanceof PDFNumber ? v.asNumber() : 0;
  });
}

/** Zones occupées par une annotation : ses quadrilatères s'il y en a, sinon son rectangle. */
function annotationBoxes(doc: PDFDocument, dict: PDFDict): Region[] {
  const out: Region[] = [];
  const quads = numbers(doc, dict.lookup(N("QuadPoints")));
  for (let i = 0; i + 7 < quads.length; i += 8) {
    const xs = [0, 2, 4, 6].map((k) => quads[i + k]);
    const ys = [1, 3, 5, 7].map((k) => quads[i + k]);
    out.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
  }
  if (out.length) return out;
  const r = numbers(doc, dict.lookup(N("Rect")));
  if (r.length !== 4) return [];
  return [{ x0: Math.min(r[0], r[2]), y0: Math.min(r[1], r[3]), x1: Math.max(r[0], r[2]), y1: Math.max(r[1], r[3]) }];
}

function removeAnnotations(doc: PDFDocument, page: PDFPage, regions: Region[]): number {
  const annots = page.node.Annots();
  if (!annots) return 0;
  const gone = new Set<PDFDict>();
  const entries = annots.asArray().map((ref) => doc.context.lookup(ref)).filter((d): d is PDFDict => d instanceof PDFDict);
  for (const dict of entries) {
    if (annotationBoxes(doc, dict).some((box) => regions.some((r) => touches(box, r)))) gone.add(dict);
  }
  // Fenêtres contextuelles et réponses des annotations retirées.
  for (let before = -1; before !== gone.size; ) {
    before = gone.size;
    for (const dict of entries) {
      for (const k of ["Parent", "IRT"]) {
        const target = dict.lookup(N(k));
        if (target instanceof PDFDict && gone.has(target)) gone.add(dict);
      }
    }
  }
  for (let i = annots.size() - 1; i >= 0; i--) {
    const dict = doc.context.lookup(annots.get(i));
    if (dict instanceof PDFDict && gone.has(dict)) annots.remove(i);
  }
  // Champ affiché à plusieurs endroits : seul l'exemplaire retiré quitte le champ.
  for (const dict of gone) {
    const parent = dict.lookup(N("Parent"));
    const kids = parent instanceof PDFDict ? parent.lookup(N("Kids")) : undefined;
    if (!(kids instanceof PDFArray)) continue;
    for (let i = kids.size() - 1; i >= 0 && kids.size() > 1; i--) if (doc.context.lookup(kids.get(i)) === dict) kids.remove(i);
  }
  return gone.size;
}

/* ---------- Copies du texte hors du contenu des pages ---------- */

/** Retire des éléments de structure des pages caviardées les textes de remplacement. */
function cleanStructure(doc: PDFDocument, pages: Set<string>) {
  const root = doc.catalog.lookup(N("StructTreeRoot"));
  if (!(root instanceof PDFDict)) return;
  const seen = new Set<PDFObject>();
  const stack: { node: PDFObject | undefined; page: string }[] = [{ node: root.get(N("K")), page: "" }];
  while (stack.length) {
    const item = stack.pop()!;
    const node = doc.context.lookup(item.node);
    if (!node || seen.has(node)) continue;
    seen.add(node);
    if (node instanceof PDFArray) {
      for (const kid of node.asArray()) stack.push({ node: kid, page: item.page });
      continue;
    }
    if (!(node instanceof PDFDict)) continue;
    const pg = node.get(N("Pg"));
    const page = pg instanceof PDFRef ? pg.toString() : item.page;
    const kids = node.lookup(N("K"));
    const kidPages = kids instanceof PDFArray ? kids.asArray().map((k) => doc.context.lookup(k)) : [kids];
    const concerned =
      pages.has(page) ||
      kidPages.some((k) => {
        const p = k instanceof PDFDict ? k.get(N("Pg")) : undefined;
        return p instanceof PDFRef && pages.has(p.toString());
      });
    if (concerned) for (const k of ["ActualText", "Alt", "E", "T"]) node.delete(N(k));
    stack.push({ node: node.get(N("K")), page });
  }
}

/** Retire les informations du document qui ne se voient pas sur les pages. */
function removeHiddenData(doc: PDFDocument) {
  const { catalog, context } = doc;
  const info = context.lookup(context.trailerInfo.Info);
  if (info instanceof PDFDict) for (const k of info.keys()) info.delete(k);
  for (const k of ["Metadata", "PieceInfo", "OpenAction", "AA", "SpiderInfo", "Collection", "URI"]) catalog.delete(N(k));
  const names = catalog.lookup(N("Names"));
  if (names instanceof PDFDict) {
    names.delete(N("JavaScript"));
    const files = names.lookup(N("EmbeddedFiles"));
    const list = files instanceof PDFDict ? files.lookup(N("Names")) : undefined;
    if (files instanceof PDFDict && list instanceof PDFArray) {
      // Les données d'édition de Goliath (sans les annotations retirées) restent.
      const kept: PDFObject[] = [];
      for (let i = 0; i + 1 < list.size(); i += 2) {
        if (decodeText(list.lookup(i)) === GOLIATH_ATTACHMENT) kept.push(list.get(i), list.get(i + 1));
      }
      files.set(N("Names"), context.obj(kept as never));
      files.delete(N("Kids"));
      const refs = new Set(kept.map(String));
      const af = catalog.lookup(N("AF"));
      if (af instanceof PDFArray) for (let i = af.size() - 1; i >= 0; i--) if (!refs.has(String(af.get(i)))) af.remove(i);
    } else {
      names.delete(N("EmbeddedFiles"));
      catalog.delete(N("AF"));
    }
  }
  for (const page of doc.getPages()) for (const k of ["Metadata", "PieceInfo", "Thumb", "AA"]) page.node.delete(N(k));
}

/* ---------- Recherche de copies restantes ---------- */

const WORD = /[\p{L}\p{N}]/u;

/** Texte sans espaces, accents ni majuscules, avec la position d'origine de chaque caractère. */
function compact(text: string): { fold: string; map: number[] } {
  let out = "";
  const map: number[] = [];
  let i = 0;
  for (const ch of text) {
    for (const f of fold(ch)) {
      out += f;
      map.push(i);
    }
    i += ch.length;
  }
  return { fold: out, map };
}

const fold = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ\s]/g, "")
    .toLowerCase();

/** Textes à rechercher ailleurs : la zone entière, et ses mots distinctifs (noms, numéros). */
export function needlesOf(texts: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of texts) {
    const text = raw.replace(/\s+/g, " ").trim();
    const whole = fold(text);
    if (whole.length >= 4 && whole.length <= 80) out.set(whole, text);
    const words = text.split(" ");
    if (words.length > 6) continue;
    for (const w of words) {
      const clean = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      const f = fold(clean);
      if (f.length >= 4 && (/\d/.test(clean) || /^\p{Lu}/u.test(clean))) out.set(f, clean);
    }
  }
  return out;
}

function findLeftovers(doc: PDFDocument, texts: string[]): Leftover[] {
  const needles = needlesOf(texts);
  const found = new Map<string, Leftover>();
  if (!needles.size) return [];
  const check = (text: string, where: Leftover["where"]) => {
    const { fold: hay, map } = compact(text);
    for (const needle of needles.keys()) {
      const at = hay.indexOf(needle);
      if (at < 0) continue;
      // Le mot entier est montré : « Martin » retrouvé dans « Martinique » se reconnaît aussitôt.
      let start = map[at];
      let end = map[at + needle.length - 1] + 1;
      while (start > 0 && WORD.test(text[start - 1])) start--;
      while (end < text.length && WORD.test(text[end])) end++;
      const shown = text.slice(start, end).replace(/\s+/g, " ");
      found.set(`${where}:${fold(shown)}`, { text: shown, where });
    }
  };
  doc.getPages().forEach((page, i) => {
    try {
      check(runText(listGlyphs(page)).text, i + 1);
    } catch {
      /* page illisible : rien à comparer */
    }
    for (const ref of page.node.Annots()?.asArray() ?? []) {
      const dict = doc.context.lookup(ref);
      if (dict instanceof PDFDict) check(decodeText(dict.lookup(N("Contents"))), "comment");
    }
  });
  const info = doc.context.lookup(doc.context.trailerInfo.Info);
  if (info instanceof PDFDict) for (const [k] of info.entries()) check(decodeText(info.lookup(k)), "info");
  const walk = (node: unknown, visit: (dict: PDFDict) => void, seen = new Set<PDFDict>()) => {
    for (let item = node; item instanceof PDFDict && !seen.has(item); item = item.lookup(N("Next"))) {
      seen.add(item);
      visit(item);
      walk(item.lookup(N("First")), visit, seen);
    }
  };
  const outlines = doc.catalog.lookup(N("Outlines"));
  if (outlines instanceof PDFDict) walk(outlines.lookup(N("First")), (d) => check(decodeText(d.lookup(N("Title"))), "outline"));
  const form = doc.catalog.lookup(N("AcroForm"));
  if (form instanceof PDFDict) {
    const fields: unknown[] = [form.lookup(N("Fields"))];
    const seen = new Set<unknown>();
    while (fields.length) {
      const f = fields.pop();
      if (!f || seen.has(f)) continue;
      seen.add(f);
      if (f instanceof PDFArray) fields.push(...f.asArray().map((x) => doc.context.lookup(x)));
      else if (f instanceof PDFDict) {
        for (const k of ["V", "DV"]) check(decodeText(f.lookup(N(k))), "form");
        fields.push(f.lookup(N("Kids")));
      }
    }
  }
  return [...found.values()].slice(0, 20);
}

/* ---------- Page ---------- */

/** Remplace tout le contenu d'une page par une image. */
async function replaceByImage(doc: PDFDocument, page: PDFPage, view: ViewBox, jpeg: Uint8Array) {
  const image = await doc.embedJpg(jpeg);
  const [x0, y0, x1, y1] = view;
  const ctx = doc.context;
  page.node.set(N("Resources"), ctx.obj({ XObject: { GolPage: image.ref } }));
  const content = `q ${[x1 - x0, 0, 0, y1 - y0, x0, y0].map(pdfNumber).join(" ")} cm /GolPage Do Q`;
  page.node.set(N("Contents"), ctx.obj([ctx.register(ctx.flateStream(content))]));
}

/** Cache et libellé de chaque zone, dessinés dans la page. */
async function drawCovers(doc: PDFDocument, page: PDFPage, info: RedactPage, marks: RedactMark[], res: DocResources) {
  const m = baseToPdfMatrix(info.view, info.baseRotation);
  const sink = new PageSink(page);
  // Tous les caches d'abord : aucun ne doit recouvrir le libellé d'une autre zone.
  const boxes = marks.flatMap((mark) => {
    const { r, g, b } = hexToRgb01(mark.color);
    return mark.rects.map((rect) => {
      const [x0, y0, x1, y1] = rectToPdf(m, rect);
      return `${[r, g, b].map(pdfNumber).join(" ")} rg ${[x0, y0, x1 - x0, y1 - y0].map(pdfNumber).join(" ")} re f`;
    });
  });
  (page.node.Contents() as PDFArray).push(doc.context.register(doc.context.flateStream(`q\n${boxes.join("\n")}\nQ\n`)));
  for (const mark of marks) {
    for (const text of redactLabels(mark.rects, mark.label, mark.color, info.rotation)) {
      page.pushOperators(...(await paintAnnotation(text, m, res, sink, { flatten: true, lang: "fr" })));
    }
  }
}

export async function redactPdf(input: RedactInput, paintJpeg?: JpegPainter): Promise<RedactResult> {
  const doc = await PDFDocument.load(input.bytes, { updateMetadata: false });
  const pages = doc.getPages();
  const ctx = doc.context;
  const byPage = new Map<number, RedactMark[]>();
  for (const mark of input.marks) {
    if (mark.page < 0 || mark.page >= pages.length || !mark.rects.length) continue;
    byPage.set(mark.page, [...(byPage.get(mark.page) ?? []), mark]);
  }
  const result: RedactResult = { bytes: null, needsImage: [], imagePages: [], removed: { glyphs: 0, paths: 0, images: 0, annotations: 0 }, leftovers: [] };
  const texts: string[] = [];
  const res = new DocResources(doc, {});

  for (const [index, marks] of byPage) {
    const page = pages[index];
    const info = input.pages[index];
    const regions = regionsOf(marks, info);
    const inherited = ctx.lookup(page.node.getInheritableAttribute(N("Resources")));
    const resources = inherited instanceof PDFDict ? inherited : undefined;
    const bytes = pageContent(page);
    const redactor = new Redactor(ctx, regions, paintJpeg);
    const jpeg = input.images?.[index];

    if (bytes) {
      const scope = newScope(resources);
      const clean = applyEdits(bytes, await redactor.run(bytes, scope));
      texts.push(...redactor.result.texts);
      if (!jpeg) {
        const next = redactedResources(ctx, scope) ?? resources;
        // Contrôle : un second passage ne doit plus rien trouver à retirer.
        const check = new Redactor(ctx, regions, async () => new Uint8Array());
        await check.run(clean, newScope(next));
        if (check.result.removed.glyphs || check.result.removed.paths) redactor.result.unsafe.add("verify");
        if (!redactor.result.unsafe.size) {
          const { extraQ, openQ } = redactor.balance;
          // L'état graphique laissé par la page ne doit pas déplacer les caches.
          const before = ctx.register(ctx.flateStream("q\n".repeat(extraQ + 1)));
          const after = ctx.register(ctx.flateStream("\nQ".repeat(openQ + 1) + "\n"));
          page.node.set(N("Contents"), ctx.obj([before, ctx.register(ctx.flateStream(clean)), after]));
          if (next) page.node.set(N("Resources"), next);
        }
      }
    } else if (page.node.Contents() && !jpeg) {
      redactor.result.unsafe.add("content");
    } else if (!page.node.Contents()) {
      page.node.set(N("Contents"), ctx.obj([]));
    }

    if (jpeg) {
      await replaceByImage(doc, page, info.view, jpeg);
      result.imagePages.push(index);
    } else if (redactor.result.unsafe.size) {
      result.needsImage.push({ page: index, reasons: [...redactor.result.unsafe] });
      continue;
    }
    const { glyphs, paths, images } = redactor.result.removed;
    result.removed.glyphs += glyphs;
    result.removed.paths += paths;
    result.removed.images += images;
    result.removed.annotations += removeAnnotations(doc, page, regions);
    for (const k of ["Thumb", "PieceInfo", "Metadata"]) page.node.delete(N(k));
    await drawCovers(doc, page, info, marks, res);
  }
  if (result.needsImage.length) return result;

  const form = doc.catalog.lookup(N("AcroForm"));
  if (form instanceof PDFDict) {
    // Les données XFA recopient toutes les valeurs du formulaire.
    form.delete(N("XFA"));
    pruneOrphanFields(doc);
  }
  doc.catalog.delete(N("PieceInfo"));
  cleanStructure(doc, new Set([...byPage.keys()].map((i) => pages[i].ref.toString())));
  if (input.removeHidden) removeHiddenData(doc);
  result.leftovers = findLeftovers(doc, texts);

  collectGarbage(doc);
  doc.setProducer("Goliath");
  doc.setModificationDate(new Date());
  result.bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return result;
}