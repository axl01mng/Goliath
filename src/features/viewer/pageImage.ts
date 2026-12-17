/** Image d'une page ou d'une partie de page, telle qu'elle est tournée à l'écran. */
import { getPdfPage } from "../../state/registry";
import type { PageModel } from "../../state/types";
import { displaySize } from "../pages/pageOps";
import { AnnotationMode } from "./pdfjs";

export interface PageImageOptions {
  /** Pixels par point. */
  scale: number;
  /** Partie à dessiner, en points affichés (toute la page par défaut). */
  region?: { x: number; y: number; w: number; h: number };
  /** Libère aussitôt les images décodées de la page (parcours d'un long document numérisé). */
  release?: boolean;
}

/** Dessine une page sur fond blanc. Une page vierge ajoutée dans Goliath donne une image blanche. */
export async function pageCanvas(tabId: string, page: PageModel, { scale, region, release }: PageImageOptions): Promise<HTMLCanvasElement> {
  const size = displaySize(page);
  const { x, y, w, h } = region ?? { x: 0, y: 0, ...size };
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (page.kind !== "pdf" || !page.source) return canvas;
  const pdfPage = await getPdfPage(tabId, page.source, page.index);
  const viewport = pdfPage.getViewport({ scale, rotation: (pdfPage.rotate + page.rotation) % 360 });
  await pdfPage.render({ canvas: null, canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -x * scale, -y * scale], annotationMode: AnnotationMode.ENABLE }).promise;
  if (release) pdfPage.cleanup();
  return canvas;
}

export const canvasBlob = (canvas: HTMLCanvasElement, type = "image/jpeg", quality = 0.8): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Image"))), type, quality));
