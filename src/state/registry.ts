/**
 * Ressources non réactives d'un onglet : documents PDF.js chargés, octets d'origine, images
 * insérées et caches (pages, texte, champs de formulaire). Elles restent hors du store Zustand
 * pour ne pas être copiées par l'historique.
 */
import type { OptionalContentConfig, PDFDocumentProxy, PDFPageProxy, TextContent } from "../features/viewer/pdfjs";
import type { PdfSecurity } from "../features/security/security";
import { OCR_FONT, OCR_STYLE, ocrTextItems } from "../features/ocr/layout";
import { MATH_FONT, MATH_STYLE, mathTextItems, pageEquations } from "../features/math/textItems";
import type { Annotation, ImageAsset, OcrText, PageModel } from "./types";

export interface Source {
  key: string;
  name: string;
  bytes: Uint8Array;
  pdf: PDFDocumentProxy;
}

export type FileFields = Map<string, { id: string; type: string; page: number }[]>;

export interface TabResources {
  sources: Map<string, Source>;
  /** Source servant de squelette à l'export (formulaires, signets, métadonnées). */
  baseKey: string | null;
  assets: Map<string, ImageAsset>;
  pages: Map<string, Promise<PDFPageProxy>>;
  text: Map<string, Promise<TextContent>>;
  widgets: Map<string, Promise<unknown[]>>;
  /** Champs de formulaire du fichier, par nom (voir features/forms/forms.ts). */
  formFields?: { names: FileFields; ready: Promise<FileFields> };
  /** Champs du fichier masqués dans le rendu de PDF.js. */
  hiddenFields?: Set<string>;
  /** Fichiers déjà écrits dans la session de sauvegarde automatique. */
  persisted: Set<string>;
  /**
   * Protection la plus récente du document : tant qu'elle est connue, la sauvegarde automatique
   * est chiffrée avec sa clé.
   */
  vault?: PdfSecurity;
  /** Clé avec laquelle les fichiers de la session ont été écrits. */
  persistedKey?: Uint8Array;
  /** Visibilité des calques choisie par l'utilisateur, par document source. */
  layers: Map<string, Promise<OptionalContentConfig>>;
}

const registry = new Map<string, TabResources>();

export function resources(tabId: string): TabResources {
  let r = registry.get(tabId);
  if (!r) {
    r = {
      sources: new Map(),
      baseKey: null,
      assets: new Map(),
      pages: new Map(),
      text: new Map(),
      widgets: new Map(),
      persisted: new Set(),
      layers: new Map(),
    };
    registry.set(tabId, r);
  }
  return r;
}

export function hasResources(tabId: string) {
  return registry.has(tabId);
}

export function getSource(tabId: string, key: string): Source | undefined {
  return registry.get(tabId)?.sources.get(key);
}

export function getPdfPage(tabId: string, sourceKey: string, index: number): Promise<PDFPageProxy> {
  const r = resources(tabId);
  const cacheKey = `${sourceKey}:${index}`;
  let page = r.pages.get(cacheKey);
  if (!page) {
    const source = r.sources.get(sourceKey);
    if (!source) return Promise.reject(new Error(`Source inconnue : ${sourceKey}`));
    page = source.pdf.getPage(index + 1);
    page.catch(() => r.pages.delete(cacheKey));
    r.pages.set(cacheKey, page);
  }
  return page;
}

/** Calques d'un document source (créés à la première demande). */
export function layerConfig(tabId: string, sourceKey: string): Promise<OptionalContentConfig> | null {
  const r = resources(tabId);
  let config = r.layers.get(sourceKey);
  if (!config) {
    const source = r.sources.get(sourceKey);
    if (!source) return null;
    config = source.pdf.getOptionalContentConfig();
    r.layers.set(sourceKey, config);
  }
  return config;
}

/** Calques modifiés par l'utilisateur (sinon : visibilité par défaut du document). */
export function customLayerConfig(tabId: string, sourceKey: string): Promise<OptionalContentConfig> | undefined {
  return registry.get(tabId)?.layers.get(sourceKey);
}

export function getTextContent(tabId: string, sourceKey: string, index: number): Promise<TextContent> {
  const r = resources(tabId);
  const cacheKey = `${sourceKey}:${index}`;
  let text = r.text.get(cacheKey);
  if (!text) {
    text = getPdfPage(tabId, sourceKey, index).then((p) => p.getTextContent({ includeMarkedContent: false }));
    text.catch(() => r.text.delete(cacheKey));
    r.text.set(cacheKey, text);
  }
  return text;
}

const recognized = new WeakMap<OcrText, Promise<TextContent>>();

/**
 * Texte d'une page du modèle : celui du fichier, suivi du texte reconnu par Goliath, puis de celui
 * des équations posées sur la page (`annotations` : celles du document).
 */
export function getPageText(tabId: string, page: PageModel, annotations?: readonly Annotation[]): Promise<TextContent> {
  const equations = pageEquations(annotations, page.id);
  const text = fileAndOcrText(tabId, page);
  if (!equations.length) return text;
  return text.then((content) => ({
    ...content,
    items: [...content.items, ...mathTextItems(equations, page)],
    styles: { ...content.styles, [MATH_FONT]: MATH_STYLE },
  }));
}

function fileAndOcrText(tabId: string, page: PageModel): Promise<TextContent> {
  const native = page.source ? getTextContent(tabId, page.source, page.index) : Promise.resolve<TextContent>({ items: [], styles: {}, lang: null });
  const { ocr } = page;
  if (!ocr) return native;
  let text = recognized.get(ocr);
  if (!text) {
    text = native.then((content) => ({
      ...content,
      items: [...content.items, ...ocrTextItems(ocr, page)],
      styles: { ...content.styles, [OCR_FONT]: OCR_STYLE },
    }));
    text.catch(() => recognized.delete(ocr));
    recognized.set(ocr, text);
  }
  return text;
}

export function addAsset(tabId: string, asset: ImageAsset) {
  resources(tabId).assets.set(asset.id, asset);
}

export function getAsset(tabId: string, id: string): ImageAsset | undefined {
  return registry.get(tabId)?.assets.get(id);
}

/** Libère les documents PDF.js d'un onglet fermé. */
export async function disposeResources(tabId: string) {
  const r = registry.get(tabId);
  registry.delete(tabId);
  if (!r) return;
  await Promise.all([...r.sources.values()].map((s) => s.pdf.loadingTask.destroy().catch(() => undefined)));
}

/** Tous les documents sources d'un onglet (export, sauvegarde automatique). */
export function allSources(tabId: string): Source[] {
  return [...(registry.get(tabId)?.sources.values() ?? [])];
}
