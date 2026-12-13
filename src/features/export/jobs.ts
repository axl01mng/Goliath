/** Travaux pdf-lib exécutés hors du fil principal (voir export.worker.ts). */
import { exportPdf, type ExportInput, type ExportResult } from "./exportPdf";
import { stripGoliathEdits, type ImportedEdits } from "./goliathData";
import { splitPdf } from "./split";

export type JobRequest =
  | { op: "export"; input: ExportInput }
  | { op: "split"; input: ExportInput; groups: number[][] }
  | { op: "strip"; bytes: Uint8Array };

export interface SplitResult {
  files: Uint8Array[];
  warnings: string[];
}

export type StripResult = { bytes: Uint8Array; edits: ImportedEdits } | null;

export type JobResponse = ExportResult | SplitResult | StripResult;

export async function runJob(request: JobRequest): Promise<{ result: JobResponse; transfer: ArrayBuffer[] }> {
  switch (request.op) {
    case "export": {
      const result = await exportPdf(request.input);
      return { result, transfer: [result.bytes.buffer as ArrayBuffer] };
    }
    case "split": {
      const exported = await exportPdf({
        ...request.input,
        options: { ...request.input.options, flattenForms: true, embedEdits: false },
      });
      const files = await splitPdf(exported.bytes, request.groups);
      return { result: { files, warnings: exported.warnings }, transfer: files.map((f) => f.buffer as ArrayBuffer) };
    }
    case "strip": {
      const result = await stripGoliathEdits(request.bytes);
      return { result, transfer: result ? [result.bytes.buffer as ArrayBuffer] : [] };
    }
  }
}
