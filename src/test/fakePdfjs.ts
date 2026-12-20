/**
 * Remplace `features/viewer/pdfjs` dans les tests : même interface, mais PDF.js tourne dans Node
 * (sans worker, sans polices ni ressources servies par l'application).
 *
 *   vi.mock("../viewer/pdfjs", () => import("../../test/fakePdfjs"));
 */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

export const { AnnotationMode, TextLayer, PasswordResponses, RenderingCancelledException, PDFDateString, PermissionFlag } = pdfjs;

export class PdfPasswordError extends Error {
  constructor(public readonly incorrect: boolean) {
    super(incorrect ? "INCORRECT_PASSWORD" : "NEED_PASSWORD");
    this.name = "PdfPasswordError";
  }
}

export class PdfInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfInvalidError";
  }
}

export async function loadPdf(bytes: Uint8Array, password?: string): Promise<pdfjs.PDFDocumentProxy> {
  const task = pdfjs.getDocument({ data: bytes.slice(), password, disableFontFace: true, verbosity: 0 });
  try {
    return await task.promise;
  } catch (err) {
    const e = err as { name?: string; code?: number; message?: string };
    if (e?.name === "PasswordException") throw new PdfPasswordError(e.code === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    if (e?.name === "InvalidPDFException" || e?.name === "FormatError") throw new PdfInvalidError(e.message ?? "Invalid PDF");
    throw err;
  }
}

export async function isEncrypted(pdf: pdfjs.PDFDocumentProxy): Promise<boolean> {
  try {
    const { info } = await pdf.getMetadata();
    return Boolean((info as { EncryptFilterName?: string | null }).EncryptFilterName);
  } catch {
    return false;
  }
}

export function pdfjsVersion(): string {
  return pdfjs.version;
}
