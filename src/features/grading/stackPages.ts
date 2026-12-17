/** Lecture d'un paquet de copies : haut de chaque page (le nom de l'élève), miniature, page blanche. */
import type { PageModel } from "../../state/types";
import { displaySize } from "../pages/pageOps";
import { canvasBlob, pageCanvas } from "../viewer/pageImage";
import { isBlankPage } from "./stack";

export interface StackPage {
  /** Haut de la page, où se trouve le nom. */
  strip: string;
  thumb: string;
  blank: boolean;
}

const WIDTH = 820;
export const STRIP_SHARE = 0.24;

function reduced(source: HTMLCanvasElement, width: number, height = Math.round((width * source.height) / source.width), from = source.height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, source.width, from, 0, 0, width, canvas.height);
  return { canvas, ctx };
}

export async function readStackPage(tabId: string, page: PageModel): Promise<StackPage> {
  const full = await pageCanvas(tabId, page, { scale: WIDTH / displaySize(page).w, release: true });
  const small = reduced(full, 400);
  const { width, height } = small.canvas;
  const blank = isBlankPage(small.ctx.getImageData(0, 0, width, height).data, width, height);
  const top = Math.round(full.height * STRIP_SHARE);
  const url = async (c: HTMLCanvasElement, quality: number) => {
    const blob = await canvasBlob(c, "image/jpeg", quality);
    c.width = 0;
    return URL.createObjectURL(blob);
  };
  const [strip, thumb] = await Promise.all([url(reduced(full, full.width, top, top).canvas, 0.72), url(reduced(full, 96).canvas, 0.7)]);
  full.width = small.canvas.width = 0;
  return { strip, thumb, blank };
}

export function releaseStackPage({ strip, thumb }: StackPage) {
  URL.revokeObjectURL(strip);
  URL.revokeObjectURL(thumb);
}
