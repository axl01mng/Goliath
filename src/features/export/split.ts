import { PDFDocument } from "pdf-lib";
import { writeEncrypted } from "../security/pdfCrypt";
import type { PdfSecurity } from "../security/security";
import { collectGarbage } from "./gc";

/**
 * Découpe un PDF déjà exporté (annotations et formulaires aplatis) en plusieurs fichiers,
 * un par groupe d'index de pages. Le document n'est analysé qu'une fois. Chaque partie reçoit la
 * protection indiquée.
 */
export async function splitPdf(bytes: Uint8Array, groups: number[][], security?: PdfSecurity | null): Promise<Uint8Array[]> {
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
    if (security) {
      await doc.flush();
      out.push(writeEncrypted(doc.context, security));
    } else {
      out.push(await doc.save({ useObjectStreams: true }));
    }
  }
  return out;
}
