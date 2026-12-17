/** Travaux pdf-lib exécutés hors du fil principal (voir export.worker.ts). */
import { exportPdf, type ExportInput, type ExportResult } from "./exportPdf";
import { readGrading, stripGoliathEdits, type ImportedEdits } from "./goliathData";
import type { Grading } from "../../state/types";
import { compareTexts, type CompareResult, type CompareSide } from "../compare/compareText";
import { locateText, type LocateQuery, type LocateResult } from "../redact/locate";
import { browserCodec } from "../compress/codec";
import { compressPdf, shrinkAsset, type CompressLevel, type CompressOutcome } from "../compress/compress";
import { paintJpeg } from "./jpegPainter";
import { decryptPdf, encryptPdf, type DecryptResult } from "../security/pdfCrypt";
import type { PdfSecurity } from "../security/security";
import { redactPdf, type RedactInput, type RedactPage, type RedactResult } from "./redactPdf";
import { photosToPdf, type PhotoPage } from "../photos/toPdf";
import { revisionSheet, type SheetInput, type SheetResult } from "../revision/sheet";
import type { FontFiles } from "./fontFiles";
import { ruledPdf, type Ruling } from "../pages/paper";
import { cardsPdf } from "../cards/cardsPdf";
import type { SheetSpec } from "../qcm/sheet";
import { mcqSheet, type SheetTexts } from "../qcm/sheetPdf";
import { splitPdf } from "./split";

export type JobRequest =
  | { op: "export"; input: ExportInput }
  | { op: "split"; input: ExportInput; groups: number[][] }
  | { op: "strip"; bytes: Uint8Array; keepDecor?: boolean }
  | { op: "grading"; bytes: Uint8Array }
  | { op: "redact"; input: RedactInput }
  | { op: "locate"; bytes: Uint8Array; pages: RedactPage[]; query: LocateQuery }
  | { op: "compare"; a: CompareSide; b: CompareSide }
  | { op: "decrypt"; bytes: Uint8Array; password?: string; known?: PdfSecurity }
  | { op: "encrypt"; bytes: Uint8Array; security: PdfSecurity }
  | { op: "photos"; pages: PhotoPage[] }
  | { op: "cards"; title: string; cards: { front: string; back: string }[]; fonts: FontFiles }
  | { op: "mcq"; spec: SheetSpec; texts: SheetTexts; fonts: FontFiles }
  | { op: "paper"; ruling: Ruling; width: number; height: number; count: number }
  | { op: "sheet"; input: SheetInput; fonts: FontFiles }
  | { op: "compress"; input: ExportInput; level: CompressLevel };

export interface CompressResult extends CompressOutcome {
  /** Taille du document enregistré sans réduction. */
  before: number;
  warnings: string[];
}

export type Progress = (done: number, total: number) => void;

export interface SplitResult {
  files: Uint8Array[];
  warnings: string[];
}

export type StripResult = { bytes: Uint8Array; edits: ImportedEdits } | null;

export type JobResponse = ExportResult | SplitResult | StripResult | RedactResult | LocateResult | CompareResult | DecryptResult | Uint8Array | Grading | CompressResult | SheetResult | null;

async function compress(input: ExportInput, level: CompressLevel, onProgress?: Progress): Promise<CompressResult> {
  const assets = { ...input.assets };
  // Une image utilisée plusieurs fois garde la finesse qu'il faut à la plus grande.
  const shown = new Map<string, { w: number; h: number }>();
  for (const a of input.model.annotations) {
    if (a.type !== "image") continue;
    const known = shown.get(a.assetId);
    shown.set(a.assetId, { w: Math.max(known?.w ?? 0, a.rect.w), h: Math.max(known?.h ?? 0, a.rect.h) });
  }
  let lightened = 0;
  for (const [id, size] of shown) {
    if (!assets[id]) continue;
    const length = assets[id].bytes.length;
    assets[id] = await shrinkAsset(assets[id], size, level, browserCodec);
    lightened += length - assets[id].bytes.length;
  }
  const exported = await exportPdf({ ...input, assets, options: { ...input.options, plain: true } });
  const result = await compressPdf(exported.bytes, level, browserCodec, onProgress);
  const { security } = input.model;
  // Une image modifiable est écrite deux fois : dessinée dans la page, et jointe pour la reprendre.
  const about = { before: exported.bytes.length + lightened * (input.options.flatten ? 1 : 2), warnings: exported.warnings };
  // Une fois chiffré, le résultat ne peut plus servir à l'aperçu.
  return security ? { ...result, ...about, bytes: await encryptPdf(result.bytes, security), spot: null } : { ...result, ...about };
}

export async function runJob(request: JobRequest, onProgress?: Progress): Promise<{ result: JobResponse; transfer: ArrayBuffer[] }> {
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
      const result = await stripGoliathEdits(request.bytes, request.keepDecor);
      return { result, transfer: result ? [result.bytes.buffer as ArrayBuffer] : [] };
    }
    case "grading":
      return { result: await readGrading(request.bytes), transfer: [] };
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
    case "cards": {
      const result = await cardsPdf(request.title, request.cards, request.fonts);
      return { result, transfer: [result.buffer as ArrayBuffer] };
    }
    case "mcq": {
      const result = await mcqSheet(request.spec, request.texts, request.fonts);
      return { result, transfer: [result.buffer as ArrayBuffer] };
    }
    case "paper": {
      const result = await ruledPdf(request.ruling, request.width, request.height, request.count);
      return { result, transfer: [result.buffer as ArrayBuffer] };
    }
    case "sheet": {
      const result = await revisionSheet(request.input, request.fonts);
      return { result, transfer: [result.bytes.buffer as ArrayBuffer] };
    }
    case "compress": {
      const result = await compress(request.input, request.level, onProgress);
      return { result, transfer: [result.bytes.buffer as ArrayBuffer] };
    }
    case "compare":
      return { result: await compareTexts(request.a, request.b), transfer: [] };
    case "locate":
      return { result: await locateText(request.bytes, request.pages, request.query), transfer: [] };
  }
}
