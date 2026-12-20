/** Feuilles de réponses du document ouvert : image, place du nom et réponses de chaque page. */
import type { PageModel, Point, Rotation } from "../../state/types";
import { displaySize } from "../pages/pageOps";
import { canvasBlob, pageCanvas } from "../viewer/pageImage";
import { readSheet, type IdReading } from "./read";
import { NAME_AREA, type SheetSpec } from "./sheet";

export interface ReadPage {
  index: number;
  /** Page du modèle, remise à l'endroit. */
  page: PageModel;
  size: { w: number; h: number };
  spec: SheetSpec;
  ink: number[][];
  /** Numéro noirci par l'élève (null : feuille sans grille). */
  id: IdReading | null;
  /** Millimètres de la feuille → points de la page affichée. */
  at(p: Point): Point;
  image: string;
  strip: string;
}

const LONG_SIDE = 1900;

async function grayOf(tabId: string, page: PageModel) {
  const { w, h } = displaySize(page);
  const canvas = await pageCanvas(tabId, page, { scale: LONG_SIDE / Math.max(w, h), release: true });
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
  return { canvas, gray, width, height };
}

const urlOf = async (canvas: HTMLCanvasElement, quality: number) => {
  const blob = await canvasBlob(canvas, "image/jpeg", quality);
  canvas.width = 0;
  return URL.createObjectURL(blob);
};

/** Lit une page ; null si ce n'est pas une feuille de réponses. */
export async function readPage(tabId: string, source: PageModel, index: number): Promise<ReadPage | null> {
  let page = source;
  let view = await grayOf(tabId, page);
  let found = readSheet(view.gray, view.width, view.height);
  if (found?.turn) {
    // Feuille passée à l'envers dans le scanner : elle est remise à l'endroit.
    page = { ...page, rotation: ((page.rotation + 360 - found.turn * 90) % 360) as Rotation };
    view.canvas.width = 0;
    view = await grayOf(tabId, page);
    found = readSheet(view.gray, view.width, view.height);
  }
  if (!found || found.turn) {
    view.canvas.width = 0;
    return null;
  }
  const size = displaySize(page);
  const k = view.width / size.w;
  const { toImage, spec, ink, id } = found;
  const at = (p: Point) => {
    const q = toImage(p);
    return { x: q.x / k, y: q.y / k };
  };
  const corners = [0, 1, 2, 3].map((i) => toImage({ x: NAME_AREA.x + (i % 3 ? NAME_AREA.w : 0), y: NAME_AREA.y + (i > 1 ? NAME_AREA.h : 0) }));
  const [x0, y0] = [Math.max(0, Math.min(...corners.map((c) => c.x))), Math.max(0, Math.min(...corners.map((c) => c.y)))];
  const [w, h] = [Math.min(view.width, Math.max(...corners.map((c) => c.x))) - x0, Math.min(view.height, Math.max(...corners.map((c) => c.y))) - y0];
  const strip = document.createElement("canvas");
  strip.width = Math.max(1, Math.round(w));
  strip.height = Math.max(1, Math.round(h));
  strip.getContext("2d")!.drawImage(view.canvas, x0, y0, w, h, 0, 0, strip.width, strip.height);
  return { index, page, size, spec, ink, id, at, strip: await urlOf(strip, 0.75), image: await urlOf(view.canvas, 0.72) };
}

export function releaseRead({ image, strip }: ReadPage) {
  URL.revokeObjectURL(image);
  URL.revokeObjectURL(strip);
}
