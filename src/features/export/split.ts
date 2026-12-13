import { PDFDocument } from "pdf-lib";
import { collectGarbage } from "./gc";

/**
 * Découpe un PDF déjà exporté (annotations et formulaires aplatis) en plusieurs fichiers,
 * un par groupe d'index de pages. Le document n'est analysé qu'une fois.
 */
export async function splitPdf(bytes: Uint8Array, groups: number[][]): Promise<Uint8Array[]> {
  const source = await PDFDocument.load(bytes, { updateMetadata: false });
  const title = source.getTitle();
  const out: Uint8Array[] = [];
  for (const group of groups) {
    const doc = await PDFDocument.create();
    const pages = await doc.copyPages(source, group);
    pages.forEach((page) => doc.addPage(page));
    if (title) doc.setTitle(title);
    doc.setProducer("Goliath");
    doc.setCreator("Goliath");
    collectGarbage(doc);
    out.push(await doc.save({ useObjectStreams: true }));
  }
  return out;
}
