/**
 * Ressources non réactives d'un onglet : documents PDF.js chargés, octets d'origine, images
 * insérées et caches (pages, texte, champs de formulaire). Elles restent hors du store Zustand
 * pour ne pas être copiées par l'historique.
 */
import type { OptionalContentConfig, PDFDocumentProxy, PDFPageProxy, TextContent } from "../features/viewer/pdfjs";
import type { ImageAsset } from "./types";

export interface Source {
  key: string;
  name: string;
  bytes: Uint8Array;
  pdf: PDFDocumentProxy;
}

export interface TabResources {
  sources: Map<string, Source>;
  /** Source servant de squelette à l'export (formulaires, signets, métadonnées). */
  baseKey: string | null;
  assets: Map<string, ImageAsset>;
  pages: Map<string, Promise<PDFPageProxy>>;
  text: Map<string, Promise<TextContent>>;
  widgets: Map<string, Promise<unknown[]>>;
  /** Fichiers déjà écrits dans la session de sauvegarde automatique. */
  persisted: Set<string>;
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
