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
  PDFOperator,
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
  setFillingRgbColor,
  setFontAndSize,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  setTextMatrix,
  showText,
  stroke,
} from "pdf-lib";
import { hexToRgb01 } from "../../lib/color";
import { arrowHead, baseToDisplay, displayRectToBase, rectFromPoints, rotatedSize } from "../../lib/geometry";
import type { Annotation, FontFamily, ImageAsset, NoteAnnotation, Point, Rotation, TextAnnotation } from "../../state/types";
import { NOTE_SIZE } from "../annotations/geometry";
import { boxLocalMatrix, type Matrix } from "./coords";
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

async function textOps(a: TextAnnotation, res: DocResources, sink: ResourceSink): Promise<PDFOperator[]> {
  const font = await res.font(a.font, a.bold, a.italic);
  const { text, replaced } = sanitizeForCharset(a.text, res.charset(font));
  if (replaced) res.warnings.add("chars");
  const ops: PDFOperator[] = [concatTransformationMatrix(...boxLocalMatrix(a.rect, a.rotation))];
  if (a.background) {
    ops.push(setFillingRgbColor(...rgb(a.background)), rectangle(0, 0, a.rect.w, a.rect.h), fill());
  }
  const inner = Math.max(1, a.rect.w - 2 * TEXT_PADDING);
  const lines = wrapText(text, inner, (s) => font.widthOfTextAtSize(s, a.size));
  const fontName = sink.font(font.ref);
  ops.push(beginText(), setFontAndSize(fontName, a.size), setFillingRgbColor(...rgb(a.color)));
  const lineHeight = a.size * LINE_HEIGHT;
  lines.forEach((line, i) => {
    if (!line) return;
    const width = font.widthOfTextAtSize(line, a.size);
    const x =
      a.align === "center"
        ? (a.rect.w - width) / 2
        : a.align === "right"
          ? a.rect.w - TEXT_PADDING - width
          : TEXT_PADDING;
    const y = a.rect.h - TEXT_PADDING - i * lineHeight - BASELINE_OFFSET[a.font] * a.size;
    ops.push(setTextMatrix(1, 0, 0, 1, x, y), showText(font.encodeText(line)));
  });
  ops.push(endText());
  return ops;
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

export interface PaintOptions {
  /** Vrai pour l'aplatissement (les notes affichent alors leur texte). */
  flatten: boolean;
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
      break;
    }
    case "ink": {
      body.push(
        setGraphicsState(sink.extGState(res.graphicsState(opacity, false))),
        setStrokingRgbColor(...rgb(a.color)),
        setLineWidth(a.width),
        setLineCap(LineCapStyle.Round),
        setLineJoin(LineJoinStyle.Round),
      );
      for (const path of a.paths) body.push(...smoothPathOps(path), stroke());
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
    case "note":
      body.push(...(options.flatten ? await flatNoteOps(a, res, sink, options.page) : noteIconOps(a)));
      break;
    case "text":
      body.push(...(await textOps(a, res, sink)));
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
