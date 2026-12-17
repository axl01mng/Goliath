/** Lecture et écriture d'images avec les outils du navigateur, disponibles aussi dans un worker. */
import type { ImageCodec, Pixels } from "./compress";

const canvas = (width: number, height: number) => {
  const surface = new OffscreenCanvas(width, height);
  const context = surface.getContext("2d");
  if (!context) throw new Error("Dessin indisponible");
  return { surface, context };
};

/** Faux sur un système trop ancien (macOS 12 et antérieurs). */
export const codecAvailable = () => typeof OffscreenCanvas !== "undefined" && typeof createImageBitmap !== "undefined";

export const browserCodec: ImageCodec = {
  async decode(bytes, mime): Promise<Pixels | null> {
    if (!codecAvailable()) return null;
    try {
      // Sans conversion de couleurs ni rotation EXIF : le PDF ignore ces informations.
      const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }), { colorSpaceConversion: "none", imageOrientation: "none" as ImageOrientation, premultiplyAlpha: "none" });
      const { width, height } = bitmap;
      const { context } = canvas(width, height);
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return { data: context.getImageData(0, 0, width, height).data, width, height };
    } catch (err) {
      console.warn("Image illisible", err);
      return null;
    }
  },

  async encode(pixels, width, height, quality): Promise<Uint8Array | null> {
    if (!codecAvailable()) return null;
    try {
      let { surface, context } = canvas(pixels.width, pixels.height);
      context.putImageData(new ImageData(pixels.data as Uint8ClampedArray<ArrayBuffer>, pixels.width, pixels.height), 0, 0);
      // Par moitiés successives : une forte réduction en une fois laisserait des traits hachés.
      while (surface.width > width || surface.height > height) {
        const step = canvas(Math.max(width, Math.ceil(surface.width / 2)), Math.max(height, Math.ceil(surface.height / 2)));
        step.context.imageSmoothingQuality = "high";
        step.context.drawImage(surface, 0, 0, step.surface.width, step.surface.height);
        ({ surface, context } = step);
      }
      const blob = await surface.convertToBlob({ type: "image/jpeg", quality });
      return blob.type === "image/jpeg" ? new Uint8Array(await blob.arrayBuffer()) : null;
    } catch (err) {
      console.warn("Image non réécrite", err);
      return null;
    }
  },
};
