/**
 * Création d'un document vierge : formats de papier, modèle de pages et nom « sans titre ».
 * Le document n'a pas de PDF source ; l'export le construit entièrement avec pdf-lib.
 */
import type { DocModel } from "../../state/types";
import { A4, blankPage } from "./pageOps";
import type { Ruling } from "./paper";

export type PaperFormat = "a4" | "a5" | "a3" | "letter" | "legal";
export type Orientation = "portrait" | "landscape";

export interface NewDocumentOptions {
  format: PaperFormat;
  orientation: Orientation;
  pages: number;
  ruling: Ruling;
}

/** Dimensions en points (1 pt = 1/72 po), en portrait. */
export const PAPER_SIZES: Record<PaperFormat, [number, number]> = {
  a4: A4,
  a5: [419.53, 595.28],
  a3: [841.89, 1190.55],
  letter: [612, 792],
  legal: [612, 1008],
};

export const PAPER_FORMATS: PaperFormat[] = ["a4", "a5", "a3", "letter", "legal"];

/** Nombre maximal de pages d'un nouveau document. */
export const MAX_NEW_PAGES = 500;

export const DEFAULT_NEW_DOCUMENT: NewDocumentOptions = { format: "a4", orientation: "portrait", pages: 1, ruling: "blank" };

/** Taille d'une page, orientation comprise, en points. */
export function paperSize(format: PaperFormat, orientation: Orientation): { w: number; h: number } {
  const [a, b] = PAPER_SIZES[format];
  const short = Math.min(a, b);
  const long = Math.max(a, b);
  return orientation === "portrait" ? { w: short, h: long } : { w: long, h: short };
}

/** Nombre de pages ramené entre 1 et MAX_NEW_PAGES. */
export function clampPageCount(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(MAX_NEW_PAGES, Math.round(n)));
}

/** Modèle d'un document vierge. */
export function blankModel(options: Omit<NewDocumentOptions, "ruling">): DocModel {
  const { w, h } = paperSize(options.format, options.orientation);
  const pages = Array.from({ length: clampPageCount(options.pages) }, () => blankPage(w, h));
  return { pages, annotations: [], formValues: {} };
}

/**
 * Titre d'un nouveau document : « {base}.pdf », ou « {base} 2.pdf », « {base} 3.pdf »… si ce nom
 * est déjà pris par un onglet ouvert.
 */
export function untitledTitle(base: string, taken: string[]): string {
  const used = new Set(taken.map((name) => name.toLocaleLowerCase()));
  for (let n = 1; ; n++) {
    const title = n === 1 ? `${base}.pdf` : `${base} ${n}.pdf`;
    if (!used.has(title.toLocaleLowerCase())) return title;
  }
}

/** Dimensions en millimètres, arrondies, pour l'affichage. */
export function sizeInMillimetres(size: { w: number; h: number }): { w: number; h: number } {
  const mm = (pt: number) => Math.round((pt * 25.4) / 72);
  return { w: mm(size.w), h: mm(size.h) };
}
