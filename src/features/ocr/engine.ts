/**
 * Moteur de reconnaissance de texte : Tesseract, compilé en WebAssembly, dans un Web Worker. Le
 * script, le moteur et les données de langue sont ceux de l'application (public/ocr) : aucune
 * page ni aucun texte ne quitte l'ordinateur. Goliath dialogue directement avec le worker de
 * tesseract.js, sans sa couche d'accès, qui télécharge ses fichiers par défaut.
 */
import type { RawBlock } from "./layout";

export type OcrLang = "fra" | "eng" | "fra+eng";

export interface RawPage {
  confidence: number;
  blocks: RawBlock[] | null;
}

interface Reply {
  jobId: string;
  action: string;
  status: "resolve" | "reject" | "progress";
  data: unknown;
}

const asset = (name: string) => new URL(`${import.meta.env.BASE_URL}ocr/${name}`, window.location.href).href;

/** Module WebAssembly minimal qui n'est valide que si les instructions SIMD sont prises en charge. */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
const coreFile = () => (WebAssembly.validate(SIMD_PROBE) ? "tesseract-core-simd-lstm.wasm.js" : "tesseract-core-lstm.wasm.js");

const languageData = new Map<string, Promise<Uint8Array>>();

function loadLanguage(code: string): Promise<Uint8Array> {
  let data = languageData.get(code);
  if (!data) {
    data = fetch(asset(`${code}.traineddata.gz`)).then(async (response) => {
      if (!response.ok) throw new Error(`Données de langue absentes : ${code}`);
      return new Uint8Array(await response.arrayBuffer());
    });
    data.catch(() => languageData.delete(code));
    languageData.set(code, data);
  }
  return data;
}

/** Réseau de neurones seul (les données fournies ne contiennent pas l'ancien moteur). */
const LSTM_ONLY = 1;
/** Analyse automatique de la mise en page : colonnes, blocs, lignes couchées. */
const PAGE_MODE_AUTO = "3";
const START_TIMEOUT = 60_000;

export class OcrEngine {
  private jobs = new Map<string, { resolve: (data: unknown) => void; reject: (err: Error) => void; progress?: (fraction: number) => void }>();
  private counter = 0;
  private stopped: Error | null = null;

  private constructor(private worker: Worker) {
    worker.onmessage = (event: MessageEvent<Reply>) => {
      const { jobId, status, data } = event.data;
      const job = this.jobs.get(jobId);
      if (!job) return;
      if (status === "progress") {
        const { status: step, progress } = (data ?? {}) as { status?: string; progress?: number };
        if (step === "recognizing text" && typeof progress === "number") job.progress?.(Math.min(1, progress));
        return;
      }
      this.jobs.delete(jobId);
      if (status === "resolve") job.resolve(data);
      else job.reject(new Error(String(data)));
    };
    worker.onerror = (event) => this.stop(new Error(event.message || "Le moteur de reconnaissance s'est arrêté."));
  }

  /** Démarre un moteur prêt à lire la langue demandée. */
  static async start(lang: OcrLang, signal: AbortSignal): Promise<OcrEngine> {
    const codes = lang.split("+");
    const langs = await Promise.all(codes.map(async (code) => ({ code, data: await loadLanguage(code) })));
    signal.throwIfAborted();
    const engine = new OcrEngine(new Worker(asset("worker.min.js"), { name: "goliath-ocr" }));
    const abort = () => engine.stop();
    signal.addEventListener("abort", abort, { once: true });
    // Un moteur qui ne se compile pas ne répond jamais : on n'attend pas indéfiniment.
    const timer = setTimeout(() => engine.stop(new Error("Le moteur de reconnaissance ne démarre pas.")), START_TIMEOUT);
    try {
      await engine.run("load", { options: { lstmOnly: true, corePath: asset(coreFile()), logging: false } });
      await engine.run("loadLanguage", { langs, options: { cacheMethod: "none", gzip: true, lstmOnly: true } });
      await engine.run("initialize", { langs: lang, oem: LSTM_ONLY, config: {} });
      await engine.run("setParameters", { params: { tessedit_pageseg_mode: PAGE_MODE_AUTO } });
      return engine;
    } catch (err) {
      engine.stop();
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private run(action: string, payload: unknown, transfer: Transferable[] = [], progress?: (fraction: number) => void): Promise<unknown> {
    if (this.stopped) return Promise.reject(this.stopped);
    const jobId = `${action}-${++this.counter}`;
    return new Promise((resolve, reject) => {
      this.jobs.set(jobId, { resolve, reject, progress });
      this.worker.postMessage({ workerId: "goliath", jobId, action, payload }, transfer);
    });
  }

  /** Lit une image (fichier PGM, PNG ou JPEG). Le tampon est cédé au moteur. */
  async recognize(image: Uint8Array, dpi: number, progress?: (fraction: number) => void): Promise<RawPage> {
    const options = { user_defined_dpi: String(Math.round(dpi)) };
    const output = { text: false, blocks: true };
    const { confidence, blocks } = (await this.run("recognize", { image, options, output }, [image.buffer as ArrayBuffer], progress)) as RawPage;
    return { confidence, blocks };
  }

  /** Arrête le moteur immédiatement, même au milieu d'une page. */
  stop(reason: Error = new DOMException("Arrêté", "AbortError")) {
    if (this.stopped) return;
    this.stopped = reason;
    this.worker.terminate();
    for (const job of this.jobs.values()) job.reject(reason);
    this.jobs.clear();
  }
}
