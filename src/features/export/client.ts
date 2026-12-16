/**
 * Accès aux travaux pdf-lib depuis l'interface. Ils tournent dans un Web Worker pour que
 * l'enregistrement d'un gros document ne fige pas la fenêtre ; si le worker ne peut pas être
 * créé, ils s'exécutent dans le fil principal.
 */
import type { ExportInput, ExportResult } from "./exportPdf";
import type { CompareResult, CompareSide } from "../compare/compareText";
import type { PhotoPage } from "../photos/toPdf";
import type { LocateQuery, LocateResult } from "../redact/locate";
import type { DecryptResult } from "../security/pdfCrypt";
import type { PdfSecurity } from "../security/security";
import type { JobRequest, JobResponse, SplitResult, StripResult } from "./jobs";
import type { RedactInput, RedactPage, RedactResult } from "./redactPdf";

type Pending = { resolve: (value: JobResponse) => void; reject: (err: Error) => void };

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./export.worker.ts", import.meta.url), { type: "module", name: "goliath-export" });
  } catch (err) {
    console.warn("Worker d'export indisponible, exécution dans le fil principal", err);
    workerBroken = true;
    return null;
  }
  worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: JobResponse; error?: string }>) => {
    const { id, ok, result, error } = event.data;
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (ok) entry.resolve(result as JobResponse);
    else entry.reject(new Error(error));
  };
  worker.onerror = (event) => {
    console.error("Erreur du worker d'export", event);
    const failure = new Error(event.message || "Le worker d'export s'est arrêté.");
    for (const entry of pending.values()) entry.reject(failure);
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

async function runInline(request: JobRequest): Promise<JobResponse> {
  const { runJob } = await import("./jobs");
  return (await runJob(request)).result;
}

function run(request: JobRequest): Promise<JobResponse> {
  const w = getWorker();
  if (!w) return runInline(request);
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    // Les octets des sources restent dans l'onglet : ils sont copiés, pas transférés.
    w.postMessage({ id, request });
  });
}

export function exportDocument(input: ExportInput): Promise<ExportResult> {
  return run({ op: "export", input }) as Promise<ExportResult>;
}

/** Assemble des pages en images (photos redressées) dans un PDF. */
export function photosDocument(pages: PhotoPage[]): Promise<Uint8Array> {
  return run({ op: "photos", pages }) as Promise<Uint8Array>;
}

export function splitDocument(input: ExportInput, groups: number[][]): Promise<SplitResult> {
  return run({ op: "split", input, groups }) as Promise<SplitResult>;
}

/** Ouvre un PDF protégé : renvoie son contenu déchiffré (gardé en mémoire) et sa protection. */
export function decryptDocument(bytes: Uint8Array, password?: string, known?: PdfSecurity): Promise<DecryptResult> {
  return run({ op: "decrypt", bytes, password, known }) as Promise<DecryptResult>;
}

/** Protège un PDF ordinaire. */
export function encryptDocument(bytes: Uint8Array, security: PdfSecurity): Promise<Uint8Array> {
  return run({ op: "encrypt", bytes, security }) as Promise<Uint8Array>;
}

export function stripEdits(bytes: Uint8Array): Promise<StripResult> {
  return run({ op: "strip", bytes }) as Promise<StripResult>;
}

/** Supprime le contenu des zones marquées (voir redactPdf.ts). */
export function redactDocument(input: RedactInput): Promise<RedactResult> {
  return run({ op: "redact", input }) as Promise<RedactResult>;
}

/** Compare le texte de deux documents. */
export function compareDocuments(a: CompareSide, b: CompareSide): Promise<CompareResult> {
  return run({ op: "compare", a, b }) as Promise<CompareResult>;
}

/** Cherche dans le PDF les textes à caviarder, avec leur position exacte. */
export function locateInDocument(bytes: Uint8Array, pages: RedactPage[], query: LocateQuery): Promise<LocateResult> {
  return run({ op: "locate", bytes, pages, query }) as Promise<LocateResult>;
}
