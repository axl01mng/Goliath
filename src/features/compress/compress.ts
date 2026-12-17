/**
 * Réduction de la taille d'un PDF : les images trop fines pour la taille à laquelle la page les
 * affiche sont réduites et réencodées en JPEG. Le texte, les tracés et les images simples (traits,
 * schémas, noir et blanc) ne changent pas. Une image n'est remplacée que si le gain est réel.
 */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, type PDFContext, type PDFObject } from "pdf-lib";
import type { Point, Rect } from "../../state/types";
import { parseContent, type CsValue } from "../export/contentStream";
import { applyMatrix, multiply, type Matrix } from "../export/coords";
import { collectGarbage } from "../export/gc";
import { streamBytes } from "../export/pdfFonts";
import { pageContent } from "../export/textEdit";

export interface CompressLevel {
  /** Finesse visée, en points par pouce à la taille affichée. */
  ppi: number;
  /** Qualité JPEG, de 0 à 1. */
  quality: number;
}

export type LevelId = "small" | "medium" | "high";

export const COMPRESS_LEVELS: Record<LevelId, CompressLevel> = {
  small: { ppi: 110, quality: 0.5 },
  medium: { ppi: 150, quality: 0.68 },
  high: { ppi: 220, quality: 0.8 },
};

/** Pixels RVBA. */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Lecture et écriture d'images, fournies par le navigateur. */
export interface ImageCodec {
  decode(bytes: Uint8Array, mime: string): Promise<Pixels | null>;
  encode(pixels: Pixels, width: number, height: number, quality: number): Promise<Uint8Array | null>;
}

/** Endroit de la page (espace PDF) où se voit l'image la plus allégée. */
export interface CompressSpot extends Point {
  page: number;
}

export interface CompressOutcome {
  bytes: Uint8Array;
  /** Images du document, et images allégées. */
  images: number;
  changed: number;
  spot: CompressSpot | null;
}

const N = (name: string) => PDFName.of(name);
const nameOf = (v: unknown) => (v instanceof PDFName ? v.decodeText() : undefined);
const intOf = (v: unknown) => (v instanceof PDFNumber ? v.asNumber() : 0);

/** En deçà de cette réduction, l'image garde ses dimensions : le flou ne vaudrait pas le gain. */
const MIN_SHRINK = 0.87;
/** Part de la taille d'origine au-delà de laquelle une image n'est pas remplacée. */
const WORTH = 0.85;
/** Nombre de couleurs jusqu'auquel une image est un dessin plutôt qu'une photo. */
const FEW_COLORS = 256;
const MAX_DEPTH = 8;

// ---------------------------------------------------------------------------------------------
// Taille d'affichage des images
// ---------------------------------------------------------------------------------------------

interface Usage {
  ref: PDFRef;
  image: PDFStream;
  /** Plus grande taille affichée, en points. */
  w: number;
  h: number;
  spot: CompressSpot;
}

const num = (v: CsValue | undefined) => (v?.t === "num" ? v.v : 0);
const numbers = (v: unknown): number[] => (v instanceof PDFArray ? v.asArray().map((x) => (x instanceof PDFNumber ? x.asNumber() : 0)) : []);

class Walker {
  readonly images = new Map<string, Usage>();
  private stack = new Set<PDFStream>();

  constructor(private context: PDFContext) {}

  private form(form: PDFStream, resources: PDFDict | undefined, ctm: Matrix, page: number, depth: number) {
    if (depth > MAX_DEPTH || this.stack.has(form)) return;
    const own = form.dict.lookup(N("Resources"));
    const matrix = numbers(form.dict.lookup(N("Matrix")));
    this.stack.add(form);
    try {
      this.run(streamBytes(form), own instanceof PDFDict ? own : resources, matrix.length === 6 ? multiply(ctm, matrix as Matrix) : ctm, page, depth + 1);
    } catch {
      /* contenu illisible : ses images ne seront pas touchées */
    } finally {
      this.stack.delete(form);
    }
  }

  run(bytes: Uint8Array, resources: PDFDict | undefined, initial: Matrix, page: number, depth = 0) {
    const objects = resources?.lookup(N("XObject"));
    if (!(objects instanceof PDFDict)) return;
    let ctm = initial;
    const saved: Matrix[] = [];
    for (const { op, operands: o } of parseContent(bytes)) {
      if (op === "q") saved.push(ctm);
      else if (op === "Q") ctm = saved.pop() ?? ctm;
      else if (op === "cm" && o.length === 6) ctm = multiply(ctm, o.map(num) as Matrix);
      else if (op === "Do" && o[0]?.t === "name") {
        const ref = objects.get(N(o[0].v));
        const object = this.context.lookup(ref);
        if (!(object instanceof PDFStream)) continue;
        const kind = nameOf(object.dict.lookup(N("Subtype")));
        if (kind === "Form") this.form(object, resources, ctm, page, depth);
        else if (kind === "Image" && ref instanceof PDFRef) this.image(ref, object, ctm, page);
      }
    }
  }

  private image(ref: PDFRef, image: PDFStream, ctm: Matrix, page: number) {
    const w = Math.hypot(ctm[0], ctm[1]);
    const h = Math.hypot(ctm[2], ctm[3]);
    const known = this.images.get(ref.toString());
    if (known) {
      known.w = Math.max(known.w, w);
      known.h = Math.max(known.h, h);
    } else this.images.set(ref.toString(), { ref, image, w, h, spot: { page, ...applyMatrix(ctm, { x: 0.5, y: 0.5 }) } });
  }

  /** Apparence d'une annotation : mise à l'échelle de son rectangle. */
  annotation(annot: PDFDict, page: number) {
    const ap = annot.lookup(N("AP"));
    const normal = ap instanceof PDFDict ? ap.lookup(N("N")) : undefined;
    const forms = normal instanceof PDFDict ? normal.values().map((v) => this.context.lookup(v)) : [normal];
    const rect = numbers(annot.lookup(N("Rect")));
    for (const form of forms) {
      if (!(form instanceof PDFStream) || rect.length !== 4) continue;
      const box = numbers(form.dict.lookup(N("BBox")));
      const matrix = numbers(form.dict.lookup(N("Matrix")));
      if (box.length !== 4) continue;
      const m = (matrix.length === 6 ? matrix : [1, 0, 0, 1, 0, 0]) as Matrix;
      const corners = [0, 2].flatMap((i) => [1, 3].map((j) => applyMatrix(m, { x: box[i], y: box[j] })));
      const span = (key: "x" | "y") => Math.max(...corners.map((p) => p[key])) - Math.min(...corners.map((p) => p[key]));
      const [sx, sy] = [Math.abs(rect[2] - rect[0]) / (span("x") || 1), Math.abs(rect[3] - rect[1]) / (span("y") || 1)];
      const [left, bottom] = [Math.min(...corners.map((p) => p.x)), Math.min(...corners.map((p) => p.y))];
      this.form(form, undefined, [sx, 0, 0, sy, Math.min(rect[0], rect[2]) - left * sx, Math.min(rect[1], rect[3]) - bottom * sy], page, 0);
    }
  }
}

function findImages(doc: PDFDocument): Usage[] {
  const walker = new Walker(doc.context);
  doc.getPages().forEach((page, index) => {
    const resources = doc.context.lookup(page.node.getInheritableAttribute(N("Resources")));
    const bytes = pageContent(page);
    if (bytes) walker.run(bytes, resources instanceof PDFDict ? resources : undefined, [1, 0, 0, 1, 0, 0], index);
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const annot = annots!.lookup(i);
      if (annot instanceof PDFDict) walker.annotation(annot, index);
    }
  });
  return [...walker.images.values()];
}

// ---------------------------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------------------------

type Colors = { kind: "gray" | "rgb" } | { kind: "palette"; table: Uint8Array; n: 1 | 3 };

/** Espaces de couleurs dont les valeurs se lisent directement ; null pour les autres. */
function colorsOf(value: unknown): Colors | null {
  const name = nameOf(value) ?? (value instanceof PDFArray ? nameOf(value.lookup(0)) : undefined);
  switch (name) {
    case "DeviceGray":
    case "G":
    case "CalGray":
      return { kind: "gray" };
    case "DeviceRGB":
    case "RGB":
    case "CalRGB":
      return { kind: "rgb" };
    case "ICCBased": {
      const profile = (value as PDFArray).lookup(1);
      const n = profile instanceof PDFStream ? intOf(profile.dict.lookup(N("N"))) : 0;
      return n === 1 ? { kind: "gray" } : n === 3 ? { kind: "rgb" } : null;
    }
    case "Indexed":
    case "I": {
      const base = colorsOf((value as PDFArray).lookup(1));
      const table = (value as PDFArray).lookup(3);
      if (!base || base.kind === "palette") return null;
      const bytes = table instanceof PDFStream ? streamBytes(table) : table instanceof PDFString || table instanceof PDFHexString ? table.asBytes() : null;
      return bytes && { kind: "palette", table: bytes, n: base.kind === "gray" ? 1 : 3 };
    }
    default:
      return null;
  }
}

/** Pixels d'une image sans perte, à 8 bits par composante (ou à palette). */
function rawPixels(image: PDFStream, width: number, height: number, colors: Colors): Pixels | null {
  const bpc = intOf(image.dict.lookup(N("BitsPerComponent")));
  if (colors.kind === "palette" ? ![1, 2, 4, 8].includes(bpc) : bpc !== 8) return null;
  const samples = streamBytes(image);
  const channels = colors.kind === "rgb" ? 3 : 1;
  const rowBytes = Math.ceil((width * channels * bpc) / 8);
  if (samples.length < rowBytes * height) return null;
  const data = new Uint8ClampedArray(width * height * 4);
  const mask = (1 << bpc) - 1;
  for (let y = 0, k = 0; y < height; y++) {
    const row = y * rowBytes;
    for (let x = 0; x < width; x++, k += 4) {
      if (colors.kind === "palette") {
        const at = x * bpc;
        const index = ((samples[row + (at >> 3)] >> (8 - bpc - (at & 7))) & mask) * colors.n;
        for (let c = 0; c < 3; c++) data[k + c] = colors.table[index + (colors.n === 3 ? c : 0)];
      } else {
        for (let c = 0; c < 3; c++) data[k + c] = samples[row + x * channels + (channels === 3 ? c : 0)];
      }
      data[k + 3] = 255;
    }
  }
  return { data, width, height };
}

/** Vrai pour un schéma ou une capture d'écran : peu de couleurs, que le JPEG abîmerait. */
export function isDrawing({ data }: Pixels): boolean {
  const seen = new Set<number>();
  const step = Math.max(1, Math.floor(data.length / 4 / 20_000)) * 4;
  for (let i = 0; i < data.length; i += step) {
    seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    if (seen.size > FEW_COLORS) return false;
  }
  return true;
}

/** Réduit un masque de transparence (gris, 8 bits) par moyenne de zones. */
export function shrinkGray(data: Uint8Array, width: number, height: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / w));
      let sum = 0;
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) sum += data[j * width + i];
      out[y * w + x] = Math.round(sum / ((x1 - x0) * (y1 - y0)));
    }
  }
  return out;
}

/** Dimensions en pixels pour une taille affichée (en points) : celles d'origine si l'écart est faible. */
export function targetSize(width: number, height: number, w: number, h: number, ppi: number): { width: number; height: number } {
  const scale = Math.max((w / 72) * (ppi / width), (h / 72) * (ppi / height));
  if (!(scale < MIN_SHRINK)) return { width, height };
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Entrées recopiées telles quelles ; le reste décrit l'ancien encodage ou des données annexes. */
const KEPT = ["Type", "Subtype", "Name", "Interpolate", "Intent", "OC", "StructParent", "SMask", "Mask"];

async function shrinkImage(context: PDFContext, use: Usage, level: CompressLevel, codec: ImageCodec): Promise<number> {
  const { image, ref } = use;
  const { dict } = image;
  const width = intOf(dict.lookup(N("Width")));
  const height = intOf(dict.lookup(N("Height")));
  const before = image instanceof PDFRawStream ? image.contents.length : 0;
  // Petites images (logos, puces) : rien à gagner.
  if (width < 1 || height < 1 || before < 8_000 || dict.has(N("Decode")) || String(dict.lookup(N("ImageMask"))) === "true") return 0;
  // Un masque par couleur désigne des valeurs exactes, que le JPEG changerait.
  if (dict.lookup(N("Mask")) instanceof PDFArray) return 0;
  const colors = colorsOf(dict.lookup(N("ColorSpace")));
  if (!colors) return 0;
  const size = targetSize(width, height, use.w, use.h, level.ppi);
  const smaller = size.width < width;

  const filter = dict.lookup(N("Filter"));
  const chain = filter instanceof PDFArray ? filter.asArray().map((f) => nameOf(context.lookup(f))) : [nameOf(filter)];
  let pixels: Pixels | null = null;
  let quality = level.quality;
  if (chain.includes("DCTDecode")) {
    if (chain.length !== 1 || colors.kind === "palette") return 0;
    pixels = await codec.decode((image as PDFRawStream).contents, "image/jpeg");
    if (!pixels || pixels.width !== width || pixels.height !== height) return 0;
  } else {
    try {
      pixels = rawPixels(image, width, height, colors);
    } catch {
      return 0; // JPEG 2000, JBIG2…
    }
    if (!pixels) return 0;
    if (isDrawing(pixels)) {
      if (!smaller) return 0;
      quality = Math.max(quality, 0.85);
    }
  }
  const jpeg = await codec.encode(pixels, size.width, size.height, quality);
  if (!jpeg || jpeg.length > before * WORTH) return 0;

  const entries: Record<string, PDFObject> = {};
  for (const k of KEPT) {
    const v = dict.get(N(k));
    if (v) entries[k] = v;
  }
  // Le JPEG produit est toujours en couleurs.
  entries.ColorSpace = colors.kind === "rgb" ? dict.get(N("ColorSpace"))! : N("DeviceRGB");
  Object.assign(entries, { Width: size.width, Height: size.height, BitsPerComponent: 8, Filter: N("DCTDecode") });
  context.assign(ref, context.stream(jpeg, entries as never));
  const gain = before - jpeg.length;
  return gain + (smaller ? shrinkMask(context, dict.get(N("SMask")), size) : 0);
}

/** Met le masque de transparence à la taille de son image. */
function shrinkMask(context: PDFContext, ref: PDFObject | undefined, size: { width: number; height: number }): number {
  const mask = context.lookup(ref);
  if (!(ref instanceof PDFRef) || !(mask instanceof PDFRawStream)) return 0;
  const { dict } = mask;
  const [width, height] = [intOf(dict.lookup(N("Width"))), intOf(dict.lookup(N("Height")))];
  if (width <= size.width || height <= size.height || intOf(dict.lookup(N("BitsPerComponent"))) !== 8 || dict.has(N("Decode")) || dict.has(N("Matte"))) return 0;
  try {
    const data = streamBytes(mask);
    if (data.length < width * height) return 0;
    const stream = context.flateStream(shrinkGray(data, width, height, size.width, size.height), {
      Type: "XObject",
      Subtype: "Image",
      Width: size.width,
      Height: size.height,
      ColorSpace: "DeviceGray",
      BitsPerComponent: 8,
    });
    const gain = mask.contents.length - stream.getContentsSize();
    if (gain <= 0) return 0;
    context.assign(ref, stream);
    return gain;
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------------------------

/** Compresse les flux écrits sans compression et retire les aperçus et données privées d'autres logiciels. */
function tidyStreams(doc: PDFDocument) {
  const { context } = doc;
  for (const node of [doc.catalog as PDFDict, ...doc.getPages().map((p) => p.node as PDFDict)]) {
    node.delete(N("Thumb"));
    node.delete(N("PieceInfo"));
  }
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || object.dict.has(N("Filter")) || object.contents.length < 200) continue;
    // Les métadonnées XMP restent lisibles sans décompression, comme le veut l'usage.
    if (nameOf(object.dict.lookup(N("Type"))) === "Metadata") continue;
    const entries = Object.fromEntries(object.dict.entries().filter(([k]) => !["Length", "DecodeParms"].includes(k.decodeText())).map(([k, v]) => [k.decodeText(), v]));
    const stream = context.flateStream(object.contents, entries as never);
    if (stream.getContentsSize() < object.contents.length) context.assign(ref, stream);
  }
}

export async function compressPdf(bytes: Uint8Array, level: CompressLevel, codec: ImageCodec, onProgress?: (done: number, total: number) => void): Promise<CompressOutcome> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const images = findImages(doc);
  let changed = 0;
  let best = 0;
  let spot: CompressSpot | null = null;
  for (const [i, use] of images.entries()) {
    onProgress?.(i, images.length);
    const gain = await shrinkImage(doc.context, use, level, codec);
    if (gain <= 0) continue;
    changed++;
    if (gain > best) {
      best = gain;
      spot = use.spot;
    }
  }
  onProgress?.(images.length, images.length);
  tidyStreams(doc);
  collectGarbage(doc);
  return { bytes: await doc.save({ useObjectStreams: true, updateFieldAppearances: false }), images: images.length, changed, spot };
}

/** Allège une image insérée dans Goliath : elle est aussi jointe au fichier pour rester modifiable. */
export async function shrinkAsset<T extends { mime: string; bytes: Uint8Array }>(asset: T, rect: Pick<Rect, "w" | "h">, level: CompressLevel, codec: ImageCodec): Promise<T> {
  if (asset.bytes.length < 30_000) return asset;
  const pixels = await codec.decode(asset.bytes, asset.mime);
  if (!pixels) return asset;
  if (asset.mime !== "image/jpeg") {
    // Transparence (signature) : le JPEG ne la connaît pas.
    for (let i = 3; i < pixels.data.length; i += 4) if (pixels.data[i] < 255) return asset;
    if (isDrawing(pixels)) return asset;
  }
  const size = targetSize(pixels.width, pixels.height, rect.w, rect.h, level.ppi);
  const jpeg = await codec.encode(pixels, size.width, size.height, level.quality);
  return jpeg && jpeg.length < asset.bytes.length * WORTH ? { ...asset, mime: "image/jpeg", bytes: jpeg } : asset;
}
