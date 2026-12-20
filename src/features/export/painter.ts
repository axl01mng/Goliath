/**
 * Dessin des annotations en opérateurs PDF. Les mêmes opérateurs servent à aplatir les
 * annotations dans le contenu de la page et à construire l'apparence (/AP) des annotations
 * modifiables : le rendu est identique dans les deux cas.
 */
import {
  LineCapStyle,
  LineJoinStyle,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFImage,
  PDFName,
  PDFHexString,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  PDFPage,
  PDFRef,
  StandardFonts,
  appendBezierCurve,
  beginText,
  closePath,
  concatTransformationMatrix,
  drawObject,
  endText,
  fill,
  fillAndStroke,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setCharacterSqueeze,
  setFillingRgbColor,
  setFontAndSize,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  stroke,
  TextRenderingMode,
} from "pdf-lib";
import { hexToRgb01, luminance } from "../../lib/color";
import { arrowHead, baseToDisplay, displayRectToBase, rectFromPoints, rotatedSize } from "../../lib/geometry";
import type {
  Annotation,
  FontFamily,
  ImageAsset,
  MeasureAnnotation,
  NoteAnnotation,
  Point,
  Rect,
  Rotation,
  StampAnnotation,
  TextAnnotation,
} from "../../state/types";
import { cloudRadius, NOTE_SIZE } from "../annotations/geometry";
import { labelAnchor, MEASURE_FONT_SIZE, measureLabel } from "../annotations/measure";
import { hasPressure, inkOutline } from "../annotations/ink";
import { pathSegments } from "../math/path";
import { calloutLine, caretPath, cloudPath, markPath, markStrokeWidth, openArrowHead, polyPath, type PathSeg } from "../annotations/shapes";
import { stampLayout } from "../annotations/stamps";
import { applyMatrix, boxLocalMatrix, invert, multiply, rotatedBounds, type Matrix } from "./coords";
import { codeOf, type FontInfo } from "./pdfFonts";
import type { RegionResult } from "./textEdit";
import { BASELINE_OFFSET, LINE_HEIGHT, TEXT_PADDING, sanitizeForCharset, wrapText } from "./text";

export interface ResourceSink {
  font(ref: PDFRef): PDFName;
  xobject(ref: PDFRef): PDFName;
  extGState(ref: PDFRef): PDFName;
}

/** Ressources ajoutées directement au dictionnaire de la page (annotations aplaties). */
export class PageSink implements ResourceSink {
  private cache = new Map<string, PDFName>();
  constructor(private page: PDFPage) {}
  private get(kind: string, ref: PDFRef, create: () => PDFName) {
    const key = `${kind}:${ref.toString()}`;
    let name = this.cache.get(key);
    if (!name) {
      name = create();
      this.cache.set(key, name);
    }
    return name;
  }
  font(ref: PDFRef) {
    return this.get("F", ref, () => this.page.node.newFontDictionary("GF", ref));
  }
  xobject(ref: PDFRef) {
    return this.get("X", ref, () => this.page.node.newXObject("GX", ref));
  }
  extGState(ref: PDFRef) {
    return this.get("G", ref, () => this.page.node.newExtGState("GG", ref));
  }
}

/** Ressources d'un XObject d'apparence (annotations modifiables). */
export class DictSink implements ResourceSink {
  private fonts = new Map<string, [string, PDFRef]>();
  private xobjects = new Map<string, [string, PDFRef]>();
  private states = new Map<string, [string, PDFRef]>();
  private add(map: Map<string, [string, PDFRef]>, prefix: string, ref: PDFRef) {
    const key = ref.toString();
    let entry = map.get(key);
    if (!entry) {
      entry = [`${prefix}${map.size + 1}`, ref];
      map.set(key, entry);
    }
    return PDFName.of(entry[0]);
  }
  font(ref: PDFRef) {
    return this.add(this.fonts, "F", ref);
  }
  xobject(ref: PDFRef) {
    return this.add(this.xobjects, "X", ref);
  }
  extGState(ref: PDFRef) {
    return this.add(this.states, "G", ref);
  }
  toDict(doc: PDFDocument): PDFDict {
    const section = (map: Map<string, [string, PDFRef]>) =>
      Object.fromEntries([...map.values()].map(([name, ref]) => [name, ref]));
    const literal: Record<string, Record<string, PDFRef>> = {};
    if (this.fonts.size) literal.Font = section(this.fonts);
    if (this.xobjects.size) literal.XObject = section(this.xobjects);
    if (this.states.size) literal.ExtGState = section(this.states);
    return doc.context.obj(literal);
  }
}

const FONT_VARIANTS: Record<FontFamily, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  courier: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};

export type AssetInput = Pick<ImageAsset, "mime" | "bytes">;

/** Polices, images et états graphiques intégrés au document, partagés entre les pages. */
export class DocResources {
  readonly warnings = new Set<string>();
  private fonts = new Map<string, Promise<PDFFont>>();
  private charsets = new Map<PDFFont, Set<number>>();
  private images = new Map<string, Promise<PDFImage | null>>();
  private states = new Map<string, PDFRef>();

  constructor(
    readonly doc: PDFDocument,
    private assets: Record<string, AssetInput>,
  ) {}

  font(family: FontFamily, bold: boolean, italic: boolean): Promise<PDFFont> {
    const name = FONT_VARIANTS[family][(bold ? 1 : 0) + (italic ? 2 : 0)];
    let font = this.fonts.get(name);
    if (!font) {
      font = this.doc.embedFont(name);
      this.fonts.set(name, font);
    }
    return font;
  }

  charset(font: PDFFont): Set<number> {
    let set = this.charsets.get(font);
    if (!set) {
      set = new Set(font.getCharacterSet());
      this.charsets.set(font, set);
    }
    return set;
  }

  image(assetId: string): Promise<PDFImage | null> {
    let img = this.images.get(assetId);
    if (!img) {
      const asset = this.assets[assetId];
      img = !asset
        ? Promise.resolve(null)
        : (asset.mime === "image/png" ? this.doc.embedPng(asset.bytes) : this.doc.embedJpg(asset.bytes)).catch(() => {
            this.warnings.add("image");
            return null;
          });
      this.images.set(assetId, img);
    }
    return img;
  }

  /** État graphique : opacité et, pour le surlignage, mode de fusion « produit ». */
  graphicsState(opacity: number, multiply: boolean): PDFRef {
    const o = Math.round(Math.min(1, Math.max(0, opacity)) * 1000) / 1000;
    const key = `${o}:${multiply}`;
    let ref = this.states.get(key);
    if (!ref) {
      const literal: Record<string, unknown> = { Type: "ExtGState", CA: o, ca: o };
      if (multiply) literal.BM = "Multiply";
      ref = this.doc.context.register(this.doc.context.obj(literal as never));
      this.states.set(key, ref);
    }
    return ref;
  }
}

const rgb = (hex: string) => {
  const { r, g, b } = hexToRgb01(hex);
  return [r, g, b] as const;
};

const KAPPA = 0.5522847498;

function ellipseOps(x: number, y: number, w: number, h: number): PDFOperator[] {
  const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry;
  const ox = rx * KAPPA, oy = ry * KAPPA;
  return [
    moveTo(cx - rx, cy),
    appendBezierCurve(cx - rx, cy - oy, cx - ox, cy - ry, cx, cy - ry),
    appendBezierCurve(cx + ox, cy - ry, cx + rx, cy - oy, cx + rx, cy),
    appendBezierCurve(cx + rx, cy + oy, cx + ox, cy + ry, cx, cy + ry),
    appendBezierCurve(cx - ox, cy + ry, cx - rx, cy + oy, cx - rx, cy),
    closePath(),
  ];
}

/** Chemin lissé (mêmes courbes que l'affichage SVG), en cubiques PDF. */
function smoothPathOps(points: Point[]): PDFOperator[] {
  if (points.length === 0) return [];
  const ops: PDFOperator[] = [moveTo(points[0].x, points[0].y)];
  if (points.length === 1) return [...ops, lineTo(points[0].x + 0.01, points[0].y)];
  if (points.length === 2) return [...ops, lineTo(points[1].x, points[1].y)];
  let cur = points[0];
  for (let i = 1; i < points.length - 1; i++) {
    const q = points[i];
    const n = points[i + 1];
    const end = { x: (q.x + n.x) / 2, y: (q.y + n.y) / 2 };
    ops.push(
      appendBezierCurve(
        cur.x + (2 / 3) * (q.x - cur.x),
        cur.y + (2 / 3) * (q.y - cur.y),
        end.x + (2 / 3) * (q.x - end.x),
        end.y + (2 / 3) * (q.y - end.y),
        end.x,
        end.y,
      ),
    );
    cur = end;
  }
  const last = points[points.length - 1];
  ops.push(lineTo(last.x, last.y));
  return ops;
}

/** Tracé partagé avec l'affichage SVG, en opérateurs PDF. */
function pathOps(segs: PathSeg[]): PDFOperator[] {
  return segs.map((seg) => {
    switch (seg.op) {
      case "M":
        return moveTo(seg.p.x, seg.p.y);
      case "L":
        return lineTo(seg.p.x, seg.p.y);
      case "C":
        return appendBezierCurve(seg.c1.x, seg.c1.y, seg.c2.x, seg.c2.y, seg.p.x, seg.p.y);
      case "Z":
        return closePath();
    }
  });
}

/** Rectangle aux coins arrondis (repère quelconque). */
function roundedRectOps(x: number, y: number, w: number, h: number, r: number): PDFOperator[] {
  const k = r * KAPPA;
  return [
    moveTo(x + r, y),
    lineTo(x + w - r, y),
    appendBezierCurve(x + w - r + k, y, x + w, y + r - k, x + w, y + r),
    lineTo(x + w, y + h - r),
    appendBezierCurve(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h),
    lineTo(x + r, y + h),
    appendBezierCurve(x + r - k, y + h, x, y + h - r + k, x, y + h - r),
    lineTo(x, y + r),
    appendBezierCurve(x, y + r - k, x + r - k, y, x + r, y),
    closePath(),
  ];
}

/**
 * Une ligne de texte de largeur imposée (compression horizontale) : le texte occupe exactement
 * la même place qu'à l'écran, quelle que soit la police utilisée par l'affichage.
 */
function fittedTextOps(font: PDFFont, fontName: PDFName, text: string, size: number, x: number, baseline: number, width: number): PDFOperator[] {
  const natural = font.widthOfTextAtSize(text, size);
  const squeeze = natural > 0 ? (width / natural) * 100 : 100;
  return [
    beginText(),
    setFontAndSize(fontName, size),
    setCharacterSqueeze(Math.round(squeeze * 100) / 100),
    setTextMatrix(1, 0, 0, 1, x, baseline),
    showText(font.encodeText(text)),
    endText(),
  ];
}

async function stampOps(a: StampAnnotation, res: DocResources, sink: ResourceSink): Promise<PDFOperator[]> {
  const L = stampLayout(a.rect, a.label, a.detail);
  const { w, h } = a.rect;
  const ops: PDFOperator[] = [
    setGraphicsState(sink.extGState(res.graphicsState(a.opacity, false))),
    concatTransformationMatrix(...boxLocalMatrix(a.rect, a.rotation)),
    setStrokingRgbColor(...rgb(a.color)),
    setFillingRgbColor(1, 1, 1),
    setLineWidth(L.border),
  ];
  // Fond blanc translucide comme à l'écran : état graphique dédié.
  ops.push(pushGraphicsState(), setGraphicsState(sink.extGState(res.graphicsState(a.opacity * 0.35, false))));
  ops.push(...roundedRectOps(L.border / 2, L.border / 2, w - L.border, h - L.border, L.radius), fill(), popGraphicsState());
  ops.push(...roundedRectOps(L.border / 2, L.border / 2, w - L.border, h - L.border, L.radius), stroke());
  const bold = await res.font("helvetica", true, false);
  const label = sanitizeForCharset(a.label, res.charset(bold));
  if (label.replaced) res.warnings.add("chars");
  ops.push(setFillingRgbColor(...rgb(a.color)));
  ops.push(...fittedTextOps(bold, sink.font(bold.ref), label.text, L.labelSize, (w - L.labelWidth) / 2, h - L.labelBaseline, L.labelWidth));
  if (a.detail) {
    const regular = await res.font("helvetica", false, false);
    const detail = sanitizeForCharset(a.detail, res.charset(regular));
    if (detail.replaced) res.warnings.add("chars");
    ops.push(...fittedTextOps(regular, sink.font(regular.ref), detail.text, L.detailSize, (w - L.detailWidth) / 2, h - L.detailBaseline, L.detailWidth));
  }
  return ops;
}

async function measureOps(a: MeasureAnnotation, res: DocResources, sink: ResourceSink, lang: "fr" | "en"): Promise<PDFOperator[]> {
  const closed = a.kind === "area";
  const pts = a.points;
  const ops: PDFOperator[] = [
    setGraphicsState(sink.extGState(res.graphicsState(a.opacity, false))),
    setStrokingRgbColor(...rgb(a.color)),
    setLineWidth(a.width),
    setLineCap(LineCapStyle.Round),
    setLineJoin(LineJoinStyle.Round),
  ];
  if (closed && pts.length > 2) {
    ops.push(pushGraphicsState(), setGraphicsState(sink.extGState(res.graphicsState(a.opacity * 0.08, false))), setFillingRgbColor(...rgb(a.color)));
    ops.push(...pathOps(polyPath(pts, true)), fill(), popGraphicsState());
  }
  ops.push(...pathOps(polyPath(pts, closed)), stroke());
  if (a.kind === "distance" && pts.length >= 2) {
    const tick = Math.max(4, a.width * 3);
    for (const [p, q] of [[pts[0], pts[pts.length - 1]], [pts[pts.length - 1], pts[0]]]) {
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const nx = (-(q.y - p.y) / len) * tick;
      const ny = ((q.x - p.x) / len) * tick;
      ops.push(moveTo(p.x - nx, p.y - ny), lineTo(p.x + nx, p.y + ny), stroke());
    }
  }
  const font = await res.font("helvetica", true, false);
  const text = sanitizeForCharset(measureLabel(a, lang), res.charset(font)).text;
  const size = MEASURE_FONT_SIZE;
  const width = font.widthOfTextAtSize(text, size);
  const anchor = labelAnchor(a);
  const box = { x: anchor.x - width / 2, y: anchor.y - size / 2, w: width, h: size };
  const fontName = sink.font(font.ref);
  ops.push(
    pushGraphicsState(),
    concatTransformationMatrix(...boxLocalMatrix(box, a.labelRotation ?? 0)),
    beginText(),
    setFontAndSize(fontName, size),
    setTextMatrix(1, 0, 0, 1, 0, size * 0.15),
    setStrokingRgbColor(1, 1, 1),
    setLineWidth(2.5),
    setLineJoin(LineJoinStyle.Round),
    setTextRenderingMode(TextRenderingMode.Outline),
    showText(font.encodeText(text)),
    setTextRenderingMode(TextRenderingMode.Fill),
    setFillingRgbColor(...rgb(a.color)),
    setTextMatrix(1, 0, 0, 1, 0, size * 0.15),
    showText(font.encodeText(text)),
    endText(),
    popGraphicsState(),
  );
  return ops;
}

/** Police utilisée pour écrire un texte : police standard, ou police d'origine du document. */
interface TextFont {
  width(text: string, size: number): number;
  /** Opérateurs qui écrivent le texte (choix de la police compris). */
  show(text: string, size: number): PDFOperator[];
}

function standardTextFont(std: PDFFont, sink: ResourceSink): TextFont {
  const name = sink.font(std.ref);
  return {
    width: (s, size) => std.widthOfTextAtSize(s, size),
    show: (s, size) => [setFontAndSize(name, size), showText(std.encodeText(s))],
  };
}

interface TextPaintOptions {
  /** Police à utiliser à la place de la police standard. */
  font?: TextFont;
  /** Dessiner le fond de la boîte (vrai par défaut). */
  background?: boolean;
  /** Ligne de base de la première ligne et, pour un texte aligné à gauche, son début (repère de la boîte). */
  anchor?: { x?: number; y: number };
  /** Pas de retour à la ligne automatique (texte d'une ligne dans l'aperçu). */
  noWrap?: boolean;
}

async function textOps(a: TextAnnotation, res: DocResources, sink: ResourceSink, options: TextPaintOptions = {}): Promise<PDFOperator[]> {
  let font = options.font;
  let text = a.text;
  if (!font) {
    const std = await res.font(a.font, a.bold, a.italic);
    const clean = sanitizeForCharset(a.text, res.charset(std));
    if (clean.replaced) res.warnings.add("chars");
    text = clean.text;
    font = standardTextFont(std, sink);
  }
  const ops: PDFOperator[] = [];
  // Trait de légende (dans l'espace de base, avant le repère de la boîte).
  if (a.callout) {
    const line = calloutLine(a.callout, rotatedBounds(a.rect, a.rotation));
    if (line) {
      const width = a.borderWidth ?? 1;
      const [p, tip, q] = openArrowHead(line[1], line[0], Math.max(6, width * 5));
      ops.push(
        setStrokingRgbColor(...rgb(a.border ?? a.color)),
        setLineWidth(width),
        setLineCap(LineCapStyle.Round),
        setLineJoin(LineJoinStyle.Round),
        moveTo(line[0].x, line[0].y),
        lineTo(line[1].x, line[1].y),
        moveTo(p.x, p.y),
        lineTo(tip.x, tip.y),
        lineTo(q.x, q.y),
        stroke(),
      );
    }
  }
  ops.push(concatTransformationMatrix(...boxLocalMatrix(a.rect, a.rotation)));
  if (a.background && options.background !== false) {
    ops.push(setFillingRgbColor(...rgb(a.background)), rectangle(0, 0, a.rect.w, a.rect.h), fill());
  }
  if (a.border) {
    const bw = a.borderWidth ?? 1;
    ops.push(setStrokingRgbColor(...rgb(a.border)), setLineWidth(bw), setLineJoin(LineJoinStyle.Miter), rectangle(bw / 2, bw / 2, a.rect.w - bw, a.rect.h - bw), stroke());
  }
  const inner = Math.max(1, a.rect.w - 2 * TEXT_PADDING);
  const paragraphs = text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  // Lignes, et si chacune termine un paragraphe (une ligne justifiée ne l'est pas en fin de paragraphe).
  const wrapped = options.noWrap ? paragraphs.map((p) => [p]) : paragraphs.map((p) => wrapText(p, inner, (s) => font.width(s, a.size)));
  const lines = wrapped.flat();
  const ends = new Set(wrapped.reduce<number[]>((acc, group) => [...acc, (acc.at(-1) ?? -1) + group.length], []));
  ops.push(beginText(), setFillingRgbColor(...rgb(a.color)));
  const lineHeight = a.leading ?? a.size * LINE_HEIGHT;
  // Comme en CSS : le texte est centré dans la hauteur de sa ligne.
  const baseline = BASELINE_OFFSET[a.font] * a.size + (lineHeight - a.size * LINE_HEIGHT) / 2;
  lines.forEach((line, i) => {
    if (!line) return;
    const width = font.width(line, a.size);
    const x =
      a.align === "center"
        ? (a.rect.w - width) / 2
        : a.align === "right"
          ? a.rect.w - TEXT_PADDING - width
          : (options.anchor?.x ?? TEXT_PADDING);
    const y = options.anchor
      ? options.anchor.y - i * lineHeight
      : a.rect.h - TEXT_PADDING - i * lineHeight - baseline;
    const words = a.align === "justify" && !ends.has(i) ? justifiedWords(line, x, a.rect.w - TEXT_PADDING, (s) => font.width(s, a.size)) : null;
    if (words) for (const w of words) ops.push(setTextMatrix(1, 0, 0, 1, w.x, y), ...font.show(w.text, a.size));
    else ops.push(setTextMatrix(1, 0, 0, 1, x, y), ...font.show(line, a.size));
  });
  ops.push(endText());
  return ops;
}

/**
 * Ligne justifiée : chaque mot à sa place, l'espace restant réparti entre les mots (comme dans
 * l'aperçu, avec text-align: justify). Null si la ligne n'a qu'un mot.
 */
export function justifiedWords(line: string, left: number, right: number, measure: (s: string) => number): { text: string; x: number }[] | null {
  const words = line.trim().split(/ +/);
  if (words.length < 2) return null;
  const widths = words.map(measure);
  const gap = (right - left - widths.reduce((s, w) => s + w, 0)) / (words.length - 1);
  // Ligne plus large que la place (police d'origine plus large) : espacement normal.
  if (gap < measure(" ") * 0.5) return null;
  let x = left + measure(line.slice(0, line.length - line.trimStart().length));
  return words.map((text, k) => {
    const at = x;
    x += widths[k] + gap;
    return { text, x: at };
  });
}

/** Avance d'une espace absente de la police d'origine (texte espacé par positionnement). */
const SPACE_EM = 0.25;

/**
 * Police d'origine réutilisée pour un nouveau texte. Un caractère n'y est pris que s'il a un code
 * et, pour une police en sous-ensemble, un glyphe déjà utilisé dans la page (donc présent dans la
 * police incorporée) ; les autres viennent de la police standard la plus proche. S'il en manque
 * plus d'un quart, tout le texte passe en police standard (renvoie null) plutôt qu'en mosaïque.
 */
function originalFont(info: FontInfo, text: string, used: Set<number> | undefined, std: PDFFont, res: DocResources, sink: ResourceSink): TextFont | null {
  if (info.type3 || info.vertical || !info.supported) return null;
  const chars = Array.from(text.replace(/[\r\n]/g, " ").replace(/\t/g, "    "));
  const codes = new Map<string, Uint8Array | null>();
  for (const ch of new Set(chars)) {
    const bytes = info.encode(ch === "\u00a0" ? " " : ch);
    codes.set(ch, bytes && (!info.subset || used?.has(codeOf(bytes))) ? bytes : null);
  }
  const visible = chars.filter((ch) => !/\s/.test(ch));
  if (visible.length && visible.filter((ch) => !codes.get(ch)).length / visible.length > 0.25) return null;

  const name = sink.font(info.ref ?? res.doc.context.register(info.dict));
  const charset = res.charset(std);
  const fallback = (ch: string) => {
    const clean = sanitizeForCharset(ch, charset);
    if (clean.replaced) res.warnings.add("chars");
    return clean.text;
  };
  const blank = (ch: string) => /\s/.test(ch);
  const advance = (ch: string, size: number) => {
    const bytes = codes.get(ch);
    if (bytes) return info.width(codeOf(bytes)) * size;
    return blank(ch) ? SPACE_EM * size : std.widthOfTextAtSize(fallback(ch), size);
  };
  return {
    width: (s, size) => Array.from(s).reduce((w, ch) => w + advance(ch, size), 0),
    show(s, size) {
      const ops: PDFOperator[] = [];
      // Segments : police d'origine (espaces sans glyphe en décalages TJ) ou police standard.
      let items: (PDFHexString | PDFNumber)[] = [];
      let hex = "";
      let std_ = "";
      const flushOriginal = () => {
        if (hex) items.push(PDFHexString.of(hex));
        hex = "";
        if (items.length) ops.push(setFontAndSize(name, size), PDFOperator.of(PDFOperatorNames.ShowTextAdjusted, [res.doc.context.obj(items)]));
        items = [];
      };
      const flushStandard = () => {
        if (std_) ops.push(setFontAndSize(sink.font(std.ref), size), showText(std.encodeText(std_)));
        std_ = "";
      };
      for (const ch of Array.from(s)) {
        const bytes = codes.get(ch);
        if (bytes || blank(ch)) {
          flushStandard();
          if (bytes) {
            for (const b of bytes) hex += b.toString(16).padStart(2, "0");
          } else {
            if (hex) items.push(PDFHexString.of(hex));
            hex = "";
            items.push(PDFNumber.of(-SPACE_EM * 1000));
          }
        } else {
          flushOriginal();
          std_ += fallback(ch);
        }
      }
      flushOriginal();
      flushStandard();
      return ops;
    },
  };
}

export interface EditedTextInfo {
  region: RegionResult;
  used: Map<FontInfo, Set<number>>;
}

/** Zone (espace PDF de la page) dont le texte d'origine est remplacé par une annotation `cover`. */
export function editedRegion(a: TextAnnotation, m: Matrix): Point[] {
  const local = multiply(m, boxLocalMatrix(a.rect, a.rotation));
  return [
    { x: 0, y: 0 },
    { x: a.rect.w, y: 0 },
    { x: a.rect.w, y: a.rect.h },
    { x: 0, y: a.rect.h },
  ].map((p) => applyMatrix(local, p));
}

/**
 * Nouveau texte d'une modification de texte existant, une fois l'ancien retiré de la page : même
 * ligne de base, même taille et, si possible, même police que le texte d'origine. Si rien n'a pu
 * être retiré, le fond de la boîte sert de cache, comme dans l'aperçu.
 */
export async function paintEditedText(a: TextAnnotation, m: Matrix, res: DocResources, sink: ResourceSink, info: EditedTextInfo): Promise<PDFOperator[]> {
  const { glyphs, blocked } = info.region;
  const covered = glyphs.length === 0 || blocked;
  if (covered) res.warnings.add("textKept");

  // Taille d'origine (médiane), tant que l'utilisateur ne l'a pas changée.
  const sizes = glyphs.map((g) => g.size).sort((x, y) => x - y);
  const original = sizes.length ? sizes[Math.floor(sizes.length / 2)] : null;
  const size = original && Math.abs(original - a.size) < 0.3 ? original : a.size;
  const text: TextAnnotation = { ...a, size };
  // Boîte d'une ligne : le texte n'est pas coupé (comme dans l'aperçu) ; paragraphe : il se
  // réorganise dans la largeur de la boîte, à l'interligne d'origine.
  const lineHeight = a.leading ?? size * LINE_HEIGHT;
  const noWrap = Math.floor((a.rect.h - 2 * TEXT_PADDING + 0.01) / lineHeight) <= 1;

  // Ligne de base et début du texte d'origine, dans le repère de la boîte.
  let anchor: TextPaintOptions["anchor"];
  if (glyphs.length) {
    const inv = invert(multiply(m, boxLocalMatrix(a.rect, a.rotation)));
    const pts = glyphs.map((g) => {
      const d = { x: inv[0] * g.dir.x + inv[2] * g.dir.y, y: inv[1] * g.dir.x + inv[3] * g.dir.y };
      const len = Math.hypot(d.x, d.y) || 1;
      return { p: applyMatrix(inv, g.origin), straight: d.x / len > 0.99 };
    });
    if (pts.every((q) => q.straight)) {
      const top = Math.max(...pts.map((q) => q.p.y));
      const first = pts.filter((q) => q.p.y > top - size * 0.3).reduce((best, q) => (q.p.x < best.p.x ? q : best));
      if (first.p.y >= 0 && first.p.y <= a.rect.h && first.p.x >= -size && first.p.x <= a.rect.w) {
        // Paragraphe : sa marge gauche, sans le retrait éventuel de la première ligne.
        const start = noWrap ? first.p.x : Math.max(0, Math.min(...pts.map((q) => q.p.x)));
        anchor = { y: first.p.y, x: a.align === "left" || a.align === "justify" ? start : undefined };
      }
    }
  }

  // Police d'origine (la plus représentée parmi les glyphes retirés).
  let font: TextFont | null = null;
  if (a.matchFont !== false && glyphs.length && !covered) {
    const counts = new Map<FontInfo, number>();
    for (const g of glyphs) counts.set(g.font, (counts.get(g.font) ?? 0) + 1);
    const dominant = [...counts].sort((x, y) => y[1] - x[1])[0][0];
    font = originalFont(dominant, a.text, info.used.get(dominant), await res.font(a.font, a.bold, a.italic), res, sink);
  }

  const body = await textOps(text, res, sink, { font: font ?? undefined, background: covered, anchor, noWrap });
  return [pushGraphicsState(), concatTransformationMatrix(...m), ...body, popGraphicsState()];
}

function noteIconOps(a: NoteAnnotation): PDFOperator[] {
  const { x, y } = a.at;
  const s = NOTE_SIZE;
  const [r, g, b] = rgb(a.color);
  return [
    setFillingRgbColor(r, g, b),
    setStrokingRgbColor(r * 0.55, g * 0.55, b * 0.55),
    setLineWidth(1),
    setLineJoin(LineJoinStyle.Round),
    moveTo(x + 2, y + 2),
    lineTo(x + s - 2, y + 2),
    lineTo(x + s - 2, y + s - 6),
    lineTo(x + s - 8, y + s - 6),
    lineTo(x + 5, y + s - 1),
    lineTo(x + 6, y + s - 6),
    lineTo(x + 2, y + s - 6),
    closePath(),
    fillAndStroke(),
    setStrokingRgbColor(r * 0.45, g * 0.45, b * 0.45),
    setLineWidth(1.2),
    moveTo(x + 5, y + 6.5), lineTo(x + s - 5, y + 6.5),
    moveTo(x + 5, y + 10), lineTo(x + s - 5, y + 10),
    moveTo(x + 5, y + 13.5), lineTo(x + s - 9, y + 13.5),
    stroke(),
  ];
}

/** Largeur de l'encadré affichant le texte d'une note aplatie. */
const NOTE_BOX_WIDTH = 160;

/**
 * Version aplatie d'une note : l'icône et le texte dans un encadré à côté, placé dans le sens
 * de lecture de la page affichée et sans déborder de la page.
 */
async function flatNoteOps(
  a: NoteAnnotation,
  res: DocResources,
  sink: ResourceSink,
  page: PaintOptions["page"],
): Promise<PDFOperator[]> {
  const ops = noteIconOps(a);
  if (!a.text.trim()) return ops;
  const font = await res.font("helvetica", false, false);
  const size = 9;
  const lines = wrapText(sanitizeForCharset(a.text, res.charset(font)).text, NOTE_BOX_WIDTH - 2 * TEXT_PADDING, (s) =>
    font.widthOfTextAtSize(s, size),
  );
  const boxW = NOTE_BOX_WIDTH;
  const boxH = lines.length * size * LINE_HEIGHT + 2 * TEXT_PADDING;
  const rotation: Rotation = page?.rotation ?? 0;
  const W = page?.width ?? Infinity;
  const H = page?.height ?? Infinity;
  // Position de l'icône dans la page affichée.
  const icon = page
    ? rectFromPoints(
        baseToDisplay(a.at, W, H, rotation),
        baseToDisplay({ x: a.at.x + NOTE_SIZE, y: a.at.y + NOTE_SIZE }, W, H, rotation),
      )
    : { x: a.at.x, y: a.at.y, w: NOTE_SIZE, h: NOTE_SIZE };
  const display = rotatedSize(W, H, rotation);
  let x = icon.x + icon.w + 4;
  if (x + boxW > display.w) x = Math.max(0, Math.min(icon.x - 4 - boxW, display.w - boxW));
  const y = Math.max(0, Math.min(icon.y, display.h - boxH));
  const baseRect = page ? displayRectToBase({ x, y, w: boxW, h: boxH }, W, H, rotation) : { x, y, w: boxW, h: boxH };
  const cx = baseRect.x + baseRect.w / 2;
  const cy = baseRect.y + baseRect.h / 2;
  const box: TextAnnotation = {
    id: a.id,
    pageId: a.pageId,
    type: "text",
    rect: { x: cx - boxW / 2, y: cy - boxH / 2, w: boxW, h: boxH },
    rotation: ((360 - rotation) % 360) as Rotation,
    text: a.text,
    font: "helvetica",
    size,
    color: "#1f2937",
    bold: false,
    italic: false,
    align: "left",
    background: "#fef9c3",
    cover: false,
  };
  return [...ops, pushGraphicsState(), ...(await textOps(box, res, sink)), popGraphicsState()];
}

/** Largeur d'un texte en Helvetica, estimée par excès (en tailles de police). */
const widthBound = (text: string) =>
  [...text].reduce((w, ch) => w + (/[MWmw@%—…Œœ]/.test(ch) ? 1 : ch !== ch.toLowerCase() ? 0.78 : 0.56), 0);

/** Libellés des caches d'un caviardage : un texte centré par zone, à la plus grande taille qui tient. */
export function redactLabels(rects: Rect[], text: string | undefined, color: string, pageRotation: Rotation): TextAnnotation[] {
  const label = text?.trim();
  if (!label) return [];
  const rotation = ((360 - pageRotation) % 360) as Rotation;
  const sideways = rotation % 180 !== 0;
  return rects.flatMap((rect) => {
    const w = sideways ? rect.h : rect.w;
    const h = sideways ? rect.w : rect.h;
    // Trop petite pour être lue, l'inscription est omise.
    const size = Math.min(14, h * 0.68, (w - 5) / widthBound(label));
    if (size < 4) return [];
    const boxH = size * 1.25;
    return [
      {
        id: "label",
        pageId: "",
        type: "text" as const,
        rect: { x: rect.x + rect.w / 2 - w / 2, y: rect.y + rect.h / 2 - boxH / 2 - 2, w, h: boxH + 4 },
        rotation,
        text: label,
        font: "helvetica" as const,
        size,
        color: luminance(color) > 0.4 ? "#000000" : "#ffffff",
        bold: false,
        italic: false,
        align: "center" as const,
        background: null,
        cover: false,
      },
    ];
  });
}

export interface PaintOptions {
  /** Vrai pour l'aplatissement (les notes affichent alors leur texte). */
  flatten: boolean;
  /** Dessine les marques de caviardage comme des caches opaques (impression). */
  redactCover?: boolean;
  /** Langue des libellés calculés (mesures). */
  lang?: "fr" | "en";
  /** Taille de base de la page et rotation ajoutée par l'utilisateur. */
  page?: { width: number; height: number; rotation: Rotation };
}

/**
 * Opérateurs dessinant une annotation sur une page dont la matrice base → PDF est `m`.
 * Le résultat est encadré par q/Q et n'altère pas l'état graphique de la page.
 */
export async function paintAnnotation(
  a: Annotation,
  m: Matrix,
  res: DocResources,
  sink: ResourceSink,
  options: PaintOptions,
): Promise<PDFOperator[]> {
  const body: PDFOperator[] = [];
  const opacity = "opacity" in a ? a.opacity : 1;
  switch (a.type) {
    case "highlight": {
      body.push(setGraphicsState(sink.extGState(res.graphicsState(opacity, true))), setFillingRgbColor(...rgb(a.color)));
      for (const r of a.rects) body.push(rectangle(r.x, r.y, r.w, r.h));
      body.push(fill());
      break;
    }
    case "underline":
    case "strikeout": {
      body.push(setGraphicsState(sink.extGState(res.graphicsState(opacity, false))), setStrokingRgbColor(...rgb(a.color)));
      for (const r of a.rects) {
        const lw = Math.max(0.75, r.h * 0.075);
        const y = a.type === "underline" ? r.y + r.h - lw / 2 - r.h * 0.04 : r.y + r.h * 0.55;
        body.push(setLineWidth(lw), moveTo(r.x, y), lineTo(r.x + r.w, y), stroke());
      }
      const last = a.rects[a.rects.length - 1];
      if (a.replace && last) {
        body.push(setFillingRgbColor(...rgb(a.color)), ...pathOps(caretPath({ x: last.x + last.w, y: last.y + last.h }, Math.max(6, last.h * 0.6))), fill());
      }
      break;
    }
    case "ink": {
      body.push(
        setGraphicsState(sink.extGState(res.graphicsState(opacity, false))),
        setStrokingRgbColor(...rgb(a.color)),
        setFillingRgbColor(...rgb(a.color)),
        setLineWidth(a.width),
        setLineCap(LineCapStyle.Round),
        setLineJoin(LineJoinStyle.Round),
      );
      for (const path of a.paths) body.push(...(hasPressure(path) ? [...pathOps(inkOutline(path, a.width)), fill()] : [...smoothPathOps(path), stroke()]));
      break;
    }
    case "rect":
    case "ellipse": {
      body.push(setGraphicsState(sink.extGState(res.graphicsState(opacity, false))), setLineWidth(a.width), setLineJoin(LineJoinStyle.Miter));
      body.push(setStrokingRgbColor(...rgb(a.color)));
      if (a.fill) body.push(setFillingRgbColor(...rgb(a.fill)));
      const { x, y, w, h } = a.rect;
      body.push(...(a.type === "rect" ? [rectangle(x, y, w, h)] : ellipseOps(x, y, w, h)));
      body.push(a.fill ? (a.width > 0 ? fillAndStroke() : fill()) : stroke());
      break;
    }
    case "arrow": {
      const [l, tip, r] = arrowHead(a.from, a.to, a.width);
      const back = { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 };
      body.push(
        setGraphicsState(sink.extGState(res.graphicsState(opacity, false))),
        setStrokingRgbColor(...rgb(a.color)),
        setFillingRgbColor(...rgb(a.color)),
        setLineWidth(a.width),
        setLineCap(LineCapStyle.Round),
        setLineJoin(LineJoinStyle.Round),
        moveTo(a.from.x, a.from.y),
        lineTo(back.x, back.y),
        stroke(),
        moveTo(l.x, l.y),
        lineTo(tip.x, tip.y),
        lineTo(r.x, r.y),
        closePath(),
        fillAndStroke(),
      );
      break;
    }
    case "line":
      body.push(
        setGraphicsState(sink.extGState(res.graphicsState(opacity, false))),
        setStrokingRgbColor(...rgb(a.color)),
        setLineWidth(a.width),
        setLineCap(LineCapStyle.Round),
        moveTo(a.from.x, a.from.y),
        lineTo(a.to.x, a.to.y),
        stroke(),
      );
      break;
    case "polygon":
    case "polyline":
    case "cloud": {
      const segs = a.type === "cloud" ? cloudPath(a.points, cloudRadius(a.width)) : polyPath(a.points, a.type === "polygon");
      const filled = a.type !== "polyline" && !!a.fill;
      body.push(
        setGraphicsState(sink.extGState(res.graphicsState(opacity, false))),
        setStrokingRgbColor(...rgb(a.color)),
        setLineWidth(a.width),
        setLineCap(LineCapStyle.Round),
        setLineJoin(LineJoinStyle.Round),
      );
      if (filled) body.push(setFillingRgbColor(...rgb(a.fill!)));
      body.push(...pathOps(segs), filled ? (a.width > 0 ? fillAndStroke() : fill()) : stroke());
      break;
    }
    case "measure":
      body.push(...(await measureOps(a, res, sink, options.lang ?? "fr")));
      break;
    case "stamp":
      body.push(...(await stampOps(a, res, sink)));
      break;
    case "mark": {
      const segs = markPath(a.shape, a.rect, a.rotation);
      body.push(setStrokingRgbColor(...rgb(a.color)), setFillingRgbColor(...rgb(a.color)));
      if (a.shape === "dot") body.push(...pathOps(segs), fill());
      else body.push(setLineWidth(markStrokeWidth(a.rect, a.width)), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round), ...pathOps(segs), stroke());
      break;
    }
    case "redact":
      if (options.redactCover) {
        body.push(setFillingRgbColor(...rgb(a.color)));
        for (const r of a.rects) body.push(rectangle(r.x, r.y, r.w, r.h));
        body.push(fill());
        for (const text of redactLabels(a.rects, a.label, a.color, options.page?.rotation ?? 0)) {
          body.push(pushGraphicsState(), ...(await textOps(text, res, sink)), popGraphicsState());
        }
      } else {
        // Marque non appliquée : un contour, pour que personne ne la prenne pour un vrai cache.
        body.push(setStrokingRgbColor(0.863, 0.149, 0.149), setLineWidth(1));
        for (const r of a.rects) body.push(rectangle(r.x, r.y, r.w, r.h));
        body.push(stroke());
      }
      break;
    case "caret":
      body.push(setFillingRgbColor(...rgb(a.color)), ...pathOps(caretPath(a.at, a.size)), fill());
      break;
    case "field":
      // Les champs ne sont pas dessinés : ils deviennent de vrais champs (formFields.ts).
      break;
    case "note":
      body.push(...(options.flatten ? await flatNoteOps(a, res, sink, options.page) : noteIconOps(a)));
      break;
    case "text":
      body.push(...(await textOps(a, res, sink)));
      break;
    case "math":
      body.push(
        setGraphicsState(sink.extGState(res.graphicsState(opacity, false))),
        setFillingRgbColor(...rgb(a.color)),
        concatTransformationMatrix(...boxLocalMatrix(a.rect, a.rotation)),
        // Le repère de la boîte monte ; celui de la formule descend.
        ...pathOps(pathSegments(a.path, a.rect.w / a.box.w, -a.rect.h / a.box.h, 0, a.rect.h)),
        fill(),
      );
      break;
    case "image": {
      const img = await res.image(a.assetId);
      if (!img) break;
      body.push(
        setGraphicsState(sink.extGState(res.graphicsState(opacity, false))),
        concatTransformationMatrix(...boxLocalMatrix(a.rect, a.rotation)),
        concatTransformationMatrix(a.rect.w, 0, 0, a.rect.h, 0, 0),
        drawObject(sink.xobject(img.ref)),
      );
      break;
    }
  }
  if (body.length === 0) return [];
  return [pushGraphicsState(), concatTransformationMatrix(...m), ...body, popGraphicsState()];
}
