/** Travaux pdf-lib exécutés hors du fil principal (voir export.worker.ts). */
import { exportPdf, type ExportInput, type ExportResult } from "./exportPdf";
import { stripGoliathEdits, type ImportedEdits } from "./goliathData";
import { compareTexts, type CompareResult, type CompareSide } from "../compare/compareText";
import { locateText, type LocateQuery, type LocateResult } from "../redact/locate";
import { paintJpeg } from "./jpegPainter";
import { decryptPdf, encryptPdf, type DecryptResult } from "../security/pdfCrypt";
import type { PdfSecurity } from "../security/security";
import { redactPdf, type RedactInput, type RedactPage, type RedactResult } from "./redactPdf";
import { photosToPdf, type PhotoPage } from "../photos/toPdf";
import { splitPdf } from "./split";

export type JobRequest =
  | { op: "export"; input: ExportInput }
  | { op: "split"; input: ExportInput; groups: number[][] }
  | { op: "strip"; bytes: Uint8Array }
  | { op: "redact"; input: RedactInput }
  | { op: "locate"; bytes: Uint8Array; pages: RedactPage[]; query: LocateQuery }
  | { op: "compare"; a: CompareSide; b: CompareSide }
  | { op: "decrypt"; bytes: Uint8Array; password?: string; known?: PdfSecurity }
  | { op: "encrypt"; bytes: Uint8Array; security: PdfSecurity }
  | { op: "photos"; pages: PhotoPage[] };

export interface SplitResult {
  files: Uint8Array[];
  warnings: string[];
}

export type StripResult = { bytes: Uint8Array; edits: ImportedEdits } | null;

export type JobResponse = ExportResult | SplitResult | StripResult | RedactResult | LocateResult | CompareResult | DecryptResult | Uint8Array;

export async function runJob(request: JobRequest): Promise<{ result: JobResponse; transfer: ArrayBuffer[] }> {
  switch (request.op) {
    case "export": {
      const result = await exportPdf(request.input);
      return { result, transfer: [result.bytes.buffer as ArrayBuffer] };
    }
    case "split": {
      const exported = await exportPdf({
        ...request.input,
        options: { ...request.input.options, flattenForms: true, embedEdits: false, plain: true },
      });
      // Les parties d'un document protégé le restent.
      const files = await splitPdf(exported.bytes, request.groups, request.input.options.plain ? null : request.input.model.security);
      return { result: { files, warnings: exported.warnings }, transfer: files.map((f) => f.buffer as ArrayBuffer) };
    }
    case "strip": {
      const result = await stripGoliathEdits(request.bytes);
      return { result, transfer: result ? [result.bytes.buffer as ArrayBuffer] : [] };
    }
    case "redact": {
      const result = await redactPdf(request.input, paintJpeg);
      return { result, transfer: result.bytes ? [result.bytes.buffer as ArrayBuffer] : [] };
    }
    case "decrypt": {
      const result = await decryptPdf(request.bytes, request.password, request.known);
      return { result, transfer: result.status === "ok" ? [result.bytes.buffer as ArrayBuffer] : [] };
    }
    case "encrypt": {
      const result = await encryptPdf(request.bytes, request.security);
      return { result, transfer: [result.buffer as ArrayBuffer] };
    }
    case "photos": {
      const result = await photosToPdf(request.pages);
      return { result, transfer: [result.buffer as ArrayBuffer] };
    }
    case "compare":
      return { result: await compareTexts(request.a, request.b), transfer: [] };
    case "locate":
      return { result: await locateText(request.bytes, request.pages, request.query), transfer: [] };
  }
}
