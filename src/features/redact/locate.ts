/**
 * Recherche de texte à caviarder : parcourt les glyphes réellement écrits dans le PDF (et non une
 * approximation de l'affichage), pour obtenir des zones ajustées aux caractères. Exécuté dans le
 * worker d'export.
 */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString, type PDFPage } from "pdf-lib";
import { rectFromPoints } from "../../lib/geometry";
import type { Point, Rect } from "../../state/types";
import { applyMatrix, baseToPdfMatrix, invert } from "../export/coords";
import { glyphRect, isSideways, mergeRects, runText } from "../export/glyphText";
import type { RedactPage } from "../export/redactPdf";
import { listGlyphs, type PageGlyph } from "../export/textEdit";
import { findPattern, type PatternId, type Span } from "./patterns";

export interface LocateQuery {
  /** Mots ou expressions à chercher. */
  terms: string[];
  matchCase: boolean;
  wholeWords: boolean;
  patterns: PatternId[];
}

export interface LocateHit {
  /** Index de la page. */
  page: number;
  text: string;
  /** Zones à caviarder, dans l'espace de base de la page. */
  rects: Rect[];
  kind: PatternId | "term";
}

export interface LocateResult {
  hits: LocateHit[];
  /** Pages sans texte (numérisations) : la recherche n'y voit rien. */
  withoutText: number[];
}

const WORD = /[\p{L}\p{N}_]/u;

/** Minuscules et sans accents, sans changer la longueur du texte. */
export function foldKeepingLength(text: string, matchCase: boolean): string {
  let out = "";
  for (const ch of text) {
    let f = ch.normalize("NFD").replace(/[̀-ͯ]/g, "") || ch;
    if (!matchCase) f = f.toLowerCase();
    out += f.length === ch.length ? f : ch;
  }
  return out;
}

export function findTerm(text: string, term: string, matchCase: boolean, wholeWords: boolean): Span[] {
  const words = foldKeepingLength(term.normalize("NFKC"), matchCase).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  // Entre deux mots : espace, retour à la ligne ou rien (mots collés par la mise en page).
  const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*"), "gu");
  const out: Span[] = [];
  for (const m of foldKeepingLength(text, matchCase).matchAll(re)) {
    const span = { start: m.index, end: m.index + m[0].length };
    if (wholeWords) {
      const before = text[span.start - 1] ?? "";
      const after = text[span.end] ?? "";
      if ((WORD.test(before) && WORD.test(m[0][0])) || (WORD.test(after) && WORD.test(m[0].slice(-1)))) continue;
    }
    out.push(span);
  }
  return out;
}

const decode = (obj: unknown) => (obj instanceof PDFString || obj instanceof PDFHexString ? obj.decodeText() : "");

/** Textes portés par les annotations et les champs (hors du contenu de la page). */
function annotationTexts(doc: PDFDocument, page: PDFPage): { text: string; rect: [number, number, number, number] }[] {
  const out: { text: string; rect: [number, number, number, number] }[] = [];
  for (const ref of page.node.Annots()?.asArray() ?? []) {
    const dict = doc.context.lookup(ref);
    if (!(dict instanceof PDFDict)) continue;
    const box = dict.lookup(PDFName.of("Rect"));
    if (!(box instanceof PDFArray) || box.size() !== 4) continue;
    const [a, b, c, d] = box.asArray().map((n) => {
      const v = doc.context.lookup(n);
      return v instanceof PDFNumber ? v.asNumber() : 0;
    });
    if (a === c || b === d) continue;
    let value = dict.lookup(PDFName.of("V"));
    const parent = dict.lookup(PDFName.of("Parent"));
    if (!value && parent instanceof PDFDict) value = parent.lookup(PDFName.of("V"));
    const text = [decode(value), decode(dict.lookup(PDFName.of("Contents")))].filter(Boolean).join("\n");
    if (text) out.push({ text, rect: [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)] });
  }
  return out;
}

export async function locateText(bytes: Uint8Array, pages: RedactPage[], query: LocateQuery): Promise<LocateResult> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const result: LocateResult = { hits: [], withoutText: [] };
  const search = (text: string): { span: Span; kind: LocateHit["kind"] }[] => [
    ...query.terms.flatMap((term) => findTerm(text, term, query.matchCase, query.wholeWords).map((span) => ({ span, kind: "term" as const }))),
    // Un numéro peut être coupé par un retour à la ligne : les motifs acceptent toute espace.
    ...query.patterns.flatMap((id) => findPattern(id, text).map((span) => ({ span, kind: id }))),
  ];
  const clip = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 120);

  doc.getPages().forEach((page, index) => {
    const info = pages[index];
    if (!info) return;
    const inverse = invert(baseToPdfMatrix(info.view, info.baseRotation));
    const toBase = (p: Point) => applyMatrix(inverse, p);
    let glyphs: PageGlyph[] = [];
    try {
      glyphs = listGlyphs(page);
    } catch (err) {
      console.warn("Texte de la page illisible", index + 1, err);
    }
    if (!glyphs.some((g) => g.text.trim())) result.withoutText.push(index);
    const run = runText(glyphs);
    for (const { span, kind } of search(run.text)) {
      const used = [...new Set(run.source.slice(span.start, span.end))].filter((i) => i >= 0 && glyphs[i].text.trim());
      if (!used.length) continue;
      const rects = mergeRects(used.map((i) => glyphRect(glyphs[i], toBase)), isSideways(glyphs[used[0]], toBase));
      if (rects.length) result.hits.push({ page: index, text: clip(run.text.slice(span.start, span.end)), rects, kind });
    }
    for (const item of annotationTexts(doc, page)) {
      for (const { span, kind } of search(item.text.normalize("NFKC"))) {
        const [x0, y0, x1, y1] = item.rect;
        result.hits.push({ page: index, text: clip(item.text.normalize("NFKC").slice(span.start, span.end)), rects: [rectFromPoints(toBase({ x: x0, y: y0 }), toBase({ x: x1, y: y1 }))], kind });
      }
    }
  });
  return result;
}
