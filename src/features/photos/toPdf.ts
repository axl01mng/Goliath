/** Assemble des images JPEG en PDF, une par page. */
import { PDFDocument } from "pdf-lib";

export interface PhotoPage {
  jpeg: Uint8Array;
  /** Taille de la page, en points. */
  width: number;
  height: number;
}

export async function photosToPdf(pages: PhotoPage[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const { jpeg, width, height } of pages) {
    const image = await doc.embedJpg(jpeg);
    doc.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  doc.setCreator("Goliath");
  doc.setProducer("Goliath");
  return doc.save();
}
