/** Efface des zones d'une image JPEG avec les outils du navigateur (disponibles dans un worker). */
import type { JpegPainter } from "./imageEdit";

export const paintJpeg: JpegPainter = async (jpeg, width, height, rects) => {
  if (typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") return null;
  try {
    // Sans conversion de couleurs ni rotation EXIF : le PDF ignore ces informations.
    const bitmap = await createImageBitmap(new Blob([jpeg as BlobPart], { type: "image/jpeg" }), {
      colorSpaceConversion: "none",
      imageOrientation: "none" as ImageOrientation,
    });
    if (bitmap.width !== width || bitmap.height !== height) {
      bitmap.close();
      return null;
    }
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    ctx.fillStyle = "#000000";
    for (const r of rects) {
      const x = Math.floor(r.x0 * width) - 1;
      const y = Math.floor(r.y0 * height) - 1;
      ctx.fillRect(x, y, Math.ceil(r.x1 * width) + 1 - x, Math.ceil(r.y1 * height) + 1 - y);
    }
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
    return blob.type === "image/jpeg" ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch (err) {
    console.warn("Image JPEG non modifiable", err);
    return null;
  }
};
