/**
 * Noircissement d'une partie d'une image du PDF : les pixels sont réellement remplacés, dans
 * l'image et dans son masque de transparence. Une copie de l'image est créée, l'original n'est
 * pas modifié. Les formats qu'on ne sait pas réécrire renvoient null (l'appelant convertit alors
 * toute la page en image).
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, type PDFContext } from "pdf-lib";
import { streamBytes } from "./pdfFonts";

/** Zone d'une image, en fractions de sa largeur et de sa hauteur (origine en haut à gauche). */
export interface UnitRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Réécrit un JPEG avec des zones noires ; null si le moteur ne le permet pas. */
export type JpegPainter = (jpeg: Uint8Array, width: number, height: number, rects: UnitRect[]) => Promise<Uint8Array | null>;

const key = (name: string) => PDFName.of(name);

function nameOf(value: unknown): string | undefined {
  return value instanceof PDFName ? value.decodeText() : undefined;
}

/** Nombre de composantes d'un espace de couleurs (0 : inconnu). */
function components(context: PDFContext, value: unknown): number {
  const cs = value instanceof PDFRef ? context.lookup(value) : value;
  const name = nameOf(cs) ?? (cs instanceof PDFArray ? nameOf(cs.lookup(0)) : undefined);
  switch (name) {
    case "DeviceGray":
    case "G":
    case "CalGray":
    case "Indexed":
    case "I":
    case "Separation":
      return 1;
    case "DeviceRGB":
    case "RGB":
    case "CalRGB":
    case "Lab":
      return 3;
    case "DeviceCMYK":
    case "CMYK":
      return 4;
    case "ICCBased": {
      const profile = (cs as PDFArray).lookup(1);
      const n = profile instanceof PDFStream ? profile.dict.lookup(key("N")) : undefined;
      return n instanceof PDFNumber ? n.asNumber() : 0;
    }
    case "DeviceN": {
      const names = (cs as PDFArray).lookup(1);
      return names instanceof PDFArray ? names.size() : 0;
    }
    default:
      return 0;
  }
}

function filters(dict: PDFDict): string[] {
  const f = dict.lookup(key("Filter"));
  if (f instanceof PDFName) return [f.decodeText()];
  if (f instanceof PDFArray) return Array.from({ length: f.size() }, (_, i) => nameOf(f.lookup(i)) ?? "?");
  return [];
}

/** Entrées à ne pas recopier : données compressées, variantes et données privées de l'image. */
const DROPPED = new Set(["Length", "Filter", "DecodeParms", "Alternates", "OPI", "Metadata", "PieceInfo", "SMask", "Mask", "Measure", "PtData"]);

function copiedEntries(dict: PDFDict): Record<string, unknown> {
  const entries: Record<string, unknown> = {};
  for (const [k, v] of dict.entries()) if (!DROPPED.has(k.decodeText())) entries[k.decodeText()] = v;
  return entries;
}

/** Met à zéro les échantillons des zones demandées (toutes profondeurs, de 1 à 16 bits). */
export function zeroSamples(data: Uint8Array, width: number, height: number, bitsPerPixel: number, rects: UnitRect[]): void {
  const rowBytes = Math.ceil((width * bitsPerPixel) / 8);
  for (const r of rects) {
    // Un pixel de marge : l'interpolation ne doit rien laisser deviner du bord de la zone.
    const x0 = Math.max(0, Math.floor(r.x0 * width) - 1);
    const x1 = Math.min(width, Math.ceil(r.x1 * width) + 1);
    const y0 = Math.max(0, Math.floor(r.y0 * height) - 1);
    const y1 = Math.min(height, Math.ceil(r.y1 * height) + 1);
    const from = x0 * bitsPerPixel;
    const to = x1 * bitsPerPixel;
    for (let y = y0; y < y1; y++) {
      const row = y * rowBytes;
      const first = Math.ceil(from / 8);
      const last = Math.floor(to / 8);
      if (first > last) {
        for (let bit = from; bit < to; bit++) data[row + (bit >> 3)] &= ~(0x80 >> (bit & 7));
        continue;
      }
      for (let bit = from; bit < first * 8; bit++) data[row + (bit >> 3)] &= ~(0x80 >> (bit & 7));
      data.fill(0, row + first, row + last);
      for (let bit = last * 8; bit < to; bit++) data[row + (bit >> 3)] &= ~(0x80 >> (bit & 7));
    }
  }
}

/**
 * Copie d'une image dont les zones `rects` sont effacées. Renvoie la référence de la copie, ou
 * null si l'image ne peut pas être réécrite.
 */
export async function redactedImage(context: PDFContext, image: PDFStream, rects: UnitRect[], paintJpeg?: JpegPainter): Promise<PDFRef | null> {
  const dict = image.dict;
  const size = (k: string) => {
    const v = dict.lookup(key(k));
    return v instanceof PDFNumber ? v.asNumber() : 0;
  };
  const width = size("Width");
  const height = size("Height");
  if (width <= 0 || height <= 0) return null;

  const entries = copiedEntries(dict);
  // Masques : la forme d'une signature détourée se lit aussi dans son masque.
  for (const k of ["SMask", "Mask"]) {
    const mask = dict.lookup(key(k));
    if (mask instanceof PDFStream) {
      // Sans `paintJpeg` : un masque réécrit en JPEG passerait en couleurs, ce qui est interdit.
      const copy = await redactedImage(context, mask, rects);
      if (!copy) return null;
      entries[k] = copy;
    } else if (mask) {
      entries[k] = mask; // masque par couleur
    }
  }

  const chain = filters(dict);
  const last = chain[chain.length - 1];
  if (last === "DCTDecode") {
    const n = components(context, dict.lookup(key("ColorSpace")));
    // JPEG seul, en gris ou RVB, sans décodage particulier : sinon les couleurs changeraient.
    if (!paintJpeg || chain.length !== 1 || !(image instanceof PDFRawStream) || (n !== 1 && n !== 3) || dict.has(key("Decode"))) return null;
    const painted = await paintJpeg(image.contents, width, height, rects);
    if (!painted) return null;
    entries.Filter = key("DCTDecode");
    entries.BitsPerComponent = 8;
    if (n === 1) entries.ColorSpace = key("DeviceRGB");
    return context.register(context.stream(painted, entries as never));
  }

  let data: Uint8Array;
  try {
    data = streamBytes(image).slice();
  } catch {
    return null; // JBIG2, JPEG 2000, CCITT…
  }
  const stencil = String(dict.lookup(key("ImageMask"))) === "true";
  const bpc = stencil ? 1 : size("BitsPerComponent") || 8;
  const n = stencil ? 1 : components(context, dict.lookup(key("ColorSpace")));
  if (!n) return null;
  if (data.length < Math.ceil((width * n * bpc) / 8) * height) return null;
  zeroSamples(data, width, height, n * bpc, rects);
  return context.register(context.flateStream(data, entries as never));
}
