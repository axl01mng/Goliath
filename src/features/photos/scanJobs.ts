/** Travaux sur les photos, exécutés hors du fil principal (voir photo.worker.ts). */
import { detectPage, renderPage, type PageShape, type Quad, type RenderRequest, type RgbaImage } from "./scan";

export type PhotoRequest = { op: "detect"; image: RgbaImage } | ({ op: "render" } & RenderRequest);
export type RenderedPage = RgbaImage & PageShape;

export function runPhotoJob(request: PhotoRequest): { result: Quad | null | RenderedPage; transfer: ArrayBuffer[] } {
  if (request.op === "detect") return { result: detectPage(request.image), transfer: [] };
  const result = renderPage(request);
  return { result, transfer: [result.data.buffer as ArrayBuffer] };
}
