/**
 * « Modifier du texte existant ». À l'écran, un rectangle de la couleur du fond masque le texte
 * d'origine et le nouveau texte est écrit par-dessus ; les couleurs sont relevées sur un rendu de
 * la zone concernée. À l'enregistrement, l'export retire réellement le texte d'origine du contenu
 * de la page et écrit le nouveau à sa place (voir export/textEdit.ts).
 */
import { rgbToHex } from "../../lib/color";
import { inflate } from "../../lib/geometry";
import { getPdfPage } from "../../state/registry";
import type { FontFamily, PageModel, Rect } from "../../state/types";
import { AnnotationMode } from "../viewer/pdfjs";

export interface SampledColors {
  background: string;
  text: string;
}

const FALLBACK: SampledColors = { background: "#ffffff", text: "#111827" };

/** Rend une zone de la page (espace de base) et en déduit la couleur du fond et du texte. */
export async function sampleColors(tabId: string, page: PageModel, rect: Rect): Promise<SampledColors> {
  if (page.kind !== "pdf" || !page.source) return FALLBACK;
  try {
    const pdfPage = await getPdfPage(tabId, page.source, page.index);
    const scale = 2;
    const zone = inflate(rect, 3);
    const viewport = pdfPage.getViewport({ scale, rotation: pdfPage.rotate });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(zone.w * scale));
    canvas.height = Math.max(1, Math.ceil(zone.h * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return FALLBACK;
    await pdfPage.render({
      canvas: null,
      canvasContext: ctx,
      viewport,
      transform: [1, 0, 0, 1, -zone.x * scale, -zone.y * scale],
      annotationMode: AnnotationMode.ENABLE,
    }).promise;
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return analyse(data, width, height, Math.round(2 * scale));
  } catch (err) {
    console.warn("Échantillonnage des couleurs impossible", err);
    return FALLBACK;
  }
}

/** Fond = couleur la plus fréquente sur le pourtour ; texte = couleur la plus éloignée du fond. */
export function analyse(data: Uint8ClampedArray, width: number, height: number, ring: number): SampledColors {
  const counts = new Map<number, { n: number; r: number; g: number; b: number }>();
  const add = (i: number) => {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const entry = counts.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    entry.n++;
    entry.r += r;
    entry.g += g;
    entry.b += b;
    counts.set(key, entry);
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < ring || y < ring || x >= width - ring || y >= height - ring) add((y * width + x) * 4);
    }
  }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const entry of counts.values()) if (!best || entry.n > best.n) best = entry;
  if (!best) return FALLBACK;
  const bg = { r: best.r / best.n, g: best.g / best.n, b: best.b / best.n };

  let far = { d: 0, r: 17, g: 24, b: 39 };
  const candidates: { d: number; r: number; g: number; b: number }[] = [];
  for (let y = ring; y < height - ring; y++) {
    for (let x = ring; x < width - ring; x++) {
      const i = (y * width + x) * 4;
      const d = Math.abs(data[i] - bg.r) + Math.abs(data[i + 1] - bg.g) + Math.abs(data[i + 2] - bg.b);
      if (d > 120) candidates.push({ d, r: data[i], g: data[i + 1], b: data[i + 2] });
    }
  }
  if (candidates.length) {
    // Pixels les plus contrastés (cœur des glyphes, sans l'anticrénelage).
    candidates.sort((a, b) => b.d - a.d);
    const core = candidates.slice(0, Math.max(1, Math.ceil(candidates.length * 0.3)));
    far = {
      d: 0,
      r: core.reduce((s, c) => s + c.r, 0) / core.length,
      g: core.reduce((s, c) => s + c.g, 0) / core.length,
      b: core.reduce((s, c) => s + c.b, 0) / core.length,
    };
  }
  return { background: rgbToHex(bg.r, bg.g, bg.b), text: rgbToHex(far.r, far.g, far.b) };
}

export interface SpanFontStyle {
  font: FontFamily;
  bold: boolean;
  italic: boolean;
}

interface PdfFontInfo {
  name?: string;
  bold?: boolean;
  black?: boolean;
  italic?: boolean;
  isSerifFont?: boolean;
  isMonospace?: boolean;
}

/** Famille, graisse et style d'après le nom de la police PDF (ex. « ABCDEF+Arial-BoldMT »). */
export function fontStyleFromName(info: PdfFontInfo): SpanFontStyle {
  const name = (info.name ?? "").replace(/^[A-Z]{6}\+/, "");
  const bold = !!info.bold || !!info.black || /bold|black|heavy|semibold|demi/i.test(name);
  const italic = !!info.italic || /italic|oblique/i.test(name);
  let font: FontFamily = "helvetica";
  if (info.isMonospace || /courier|mono|consol/i.test(name)) font = "courier";
  else if (info.isSerifFont || (/times|serif|roman|georgia|garamond|cambria|minion|book/i.test(name) && !/sans/i.test(name))) font = "times";
  return { font, bold, italic };
}

/**
 * Police d'un élément de la couche texte. À appeler après `sampleColors`, dont le rendu de la
 * zone charge les polices de la page.
 */
export async function spanFontStyle(tabId: string, page: PageModel, span: HTMLElement): Promise<SpanFontStyle> {
  const fallback: SpanFontStyle = { font: guessFont(span), bold: false, italic: false };
  const id = span.dataset.font;
  if (!id || page.kind !== "pdf" || !page.source) return fallback;
  try {
    const pdfPage = await getPdfPage(tabId, page.source, page.index);
    const objs = (pdfPage as unknown as { commonObjs?: { has(id: string): boolean; get(id: string): unknown } }).commonObjs;
    if (!objs?.has(id)) return fallback;
    const info = objs.get(id) as PdfFontInfo | null;
    return info ? fontStyleFromName(info) : fallback;
  } catch {
    return fallback;
  }
}

/** Police standard la plus proche d'un élément de la couche texte de PDF.js. */
export function guessFont(span: HTMLElement): FontFamily {
  const family = (span.style.fontFamily || getComputedStyle(span).fontFamily).toLowerCase();
  if (family.includes("mono") || family.includes("courier")) return "courier";
  if (/(^|[\s,"'])serif/.test(family) || family.includes("times")) return "times";
  return "helvetica";
}
