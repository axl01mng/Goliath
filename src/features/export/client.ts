/**
 * Accès aux travaux pdf-lib depuis l'interface. Ils tournent dans un Web Worker pour que
 * l'enregistrement d'un gros document ne fige pas la fenêtre ; si le worker ne peut pas être
 * créé, ils s'exécutent dans le fil principal.
 */
import type { ExportInput, ExportResult } from "./exportPdf";
import type { JobRequest, JobResponse, SplitResult, StripResult } from "./jobs";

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

export function splitDocument(input: ExportInput, groups: number[][]): Promise<SplitResult> {
  return run({ op: "split", input, groups }) as Promise<SplitResult>;
}

export function stripEdits(bytes: Uint8Array): Promise<StripResult> {
  return run({ op: "strip", bytes }) as Promise<StripResult>;
}
