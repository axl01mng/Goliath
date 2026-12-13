/**
 * Intégration de PDF.js.
 *
 * - L'analyse du PDF se fait dans le worker de PDF.js ;
 * - le dessin des pages se fait dans un second Web Worker (« renderer » de PDF.js 6) avec un
 *   OffscreenCanvas : le fil principal reste fluide même sur un document de 300 pages. Si le
 *   navigateur ne le permet pas, PDF.js revient automatiquement au rendu sur le fil principal.
 *
 * Toutes les ressources (polices standard, CMaps, décodeurs wasm) sont servies localement.
 */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import rendererUrl from "pdfjs-dist/legacy/build/pdf.renderer.min.mjs?url";

export type { PDFDocumentProxy, PDFPageProxy, PageViewport } from "pdfjs-dist/legacy/build/pdf.mjs";
export type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
export type { OptionalContentConfig } from "pdfjs-dist/types/src/display/optional_content_config";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
pdfjs.GlobalWorkerOptions.rendererSrc = rendererUrl;

export const { AnnotationMode, TextLayer, PasswordResponses, RenderingCancelledException, PDFDateString, PermissionFlag } = pdfjs;

function assetBase(): string {
  return new URL(`${import.meta.env.BASE_URL}pdfjs/`, window.location.href).href;
}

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

/** Ouvre un PDF depuis des octets. Les octets fournis ne sont pas modifiés (copie interne). */
export async function loadPdf(bytes: Uint8Array, password?: string): Promise<pdfjs.PDFDocumentProxy> {
  const base = assetBase();
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    password,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
  });
  try {
    return await task.promise;
  } catch (err) {
    void task.destroy().catch(() => undefined);
    const e = err as { name?: string; code?: number; message?: string };
    if (e?.name === "PasswordException") {
      throw new PdfPasswordError(e.code === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    }
    if (e?.name === "InvalidPDFException" || e?.name === "FormatError" || e?.name === "UnknownErrorException") {
      throw new PdfInvalidError(e.message ?? "Invalid PDF");
    }
    throw err;
  }
}

/** Vrai si le document est chiffré (pdf-lib ne peut alors pas enregistrer de modifications). */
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
