/** Décodage des photos, et calculs confiés à un Web Worker (fil principal si indisponible). */
import { runPhotoJob, type PhotoRequest, type RenderedPage } from "./scanJobs";
import type { Quad, RenderRequest, RgbaImage } from "./scan";

type Pending = { resolve: (value: unknown) => void; reject: (err: Error) => void };

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (workerBroken || worker) return worker;
  try {
    worker = new Worker(new URL("./photo.worker.ts", import.meta.url), { type: "module", name: "goliath-photos" });
  } catch (err) {
    console.warn("Worker des photos indisponible, exécution dans le fil principal", err);
    workerBroken = true;
    return null;
  }
  worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
    const { id, ok, result, error } = event.data;
    const entry = pending.get(id);
    pending.delete(id);
    if (ok) entry?.resolve(result);
    else entry?.reject(new Error(error));
  };
  worker.onerror = (event) => {
    const failure = new Error(event.message || "Le traitement des photos s'est arrêté.");
    for (const entry of pending.values()) entry.reject(failure);
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function run<T>(request: PhotoRequest, transfer: Transferable[] = []): Promise<T> {
  const w = getWorker();
  if (!w) return Promise.resolve(runPhotoJob(request).result as T);
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as Pending["resolve"], reject });
    w.postMessage({ id, request }, transfer);
  });
}

export const findSheet = (image: RgbaImage) => run<Quad | null>({ op: "detect", image }, [image.data.buffer]);

/** `keep` : l'image sert encore après l'appel (aperçu), elle est copiée. */
export const renderSheet = (request: RenderRequest, keep = false) => run<RenderedPage>({ op: "render", ...request }, keep ? [] : [request.image.data.buffer]);

/** Libère le fil de calcul quand la fenêtre se ferme. */
export function stopPhotoWorker() {
  worker?.terminate();
  worker = null;
  pending.clear();
}

// ---------------------------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------------------------

type Drawable = ImageBitmap | HTMLImageElement;
const sizeOf = (d: Drawable) => (d instanceof HTMLImageElement ? { w: d.naturalWidth, h: d.naturalHeight } : { w: d.width, h: d.height });

/** Décode une photo, orientation de l'appareil comprise. */
async function decode(blob: Blob): Promise<Drawable> {
  try {
    return await createImageBitmap(blob, { imageOrientation: "from-image" });
  } catch {
    // Safari lit certains formats (HEIC) dans une balise <img> seulement.
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function pixels(source: CanvasImageSource, w: number, h: number): RgbaImage {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  // Une image transparente est posée sur du blanc.
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = "high";
  g.drawImage(source, 0, 0, w, h);
  const data = g.getImageData(0, 0, w, h).data;
  canvas.width = canvas.height = 0;
  return { width: w, height: h, data };
}

/** Photo décodée et réduite : un jeu de pixels par taille demandée (grand côté maximal). */
export async function readPhoto(blob: Blob, sizes: number[]): Promise<RgbaImage[]> {
  const image = await decode(blob);
  const { w, h } = sizeOf(image);
  try {
    if (!w || !h) throw new Error("Image vide");
    return sizes.map((max) => {
      const k = Math.min(1, max / Math.max(w, h));
      return pixels(image, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    });
  } finally {
    if (!(image instanceof HTMLImageElement)) image.close();
  }
}

export function drawOn(canvas: HTMLCanvasElement, image: RgbaImage) {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext("2d")!.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
}

export async function toJpeg(image: RgbaImage, quality = 0.84): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  drawOn(canvas, image);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("JPEG"))), "image/jpeg", quality));
  canvas.width = canvas.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}
