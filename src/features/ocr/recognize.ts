/** Reconnaissance des pages d'un document : image de chaque page, lecture, puis calque de texte. */
import { displayToBase, normalizeRotation } from "../../lib/geometry";
import { getPdfPage, getTextContent } from "../../state/registry";
import { getTab, useApp } from "../../state/store";
import type { OcrText, PageModel, Point } from "../../state/types";
import { applyMatrix, pageMatrix } from "../export/coords";
import { displaySize } from "../pages/pageOps";
import { AnnotationMode } from "../viewer/pdfjs";
import { OcrEngine, type RawPage } from "./engine";
import type { OcrLang } from "./langs";
import { grayImage, insideTextItem, rawScore, recognizedLines, turnedImage, withoutWords, type TextItemData } from "./layout";

/** Définition conseillée pour la reconnaissance, et limite de pixels des très grandes pages. */
const DPI = 300;
const MAX_PIXELS = 16_000_000;
/** En dessous, la page est peut-être à l'envers : elle est relue après un demi-tour. */
const GOOD_CONFIDENCE = 75;

const nativeItems = async (tabId: string, page: PageModel): Promise<TextItemData[]> => {
  if (page.kind !== "pdf" || !page.source) return [];
  const content = await getTextContent(tabId, page.source, page.index);
  return (content.items as TextItemData[]).filter((item) => !!item.str?.trim());
};

/** Pages sans aucun texte (numérisations, images), dans l'ordre du document. */
export async function pagesWithoutText(tabId: string, signal: AbortSignal): Promise<string[]> {
  const out: string[] = [];
  for (const page of getTab(tabId)?.model.pages ?? []) {
    if (signal.aborted) return out;
    if (page.kind !== "pdf" || page.ocr) continue;
    try {
      if (!(await nativeItems(tabId, page)).length) out.push(page.id);
    } catch {
      // Page illisible : rien à reconnaître.
    }
  }
  return out;
}

interface PageImage {
  bytes: Uint8Array;
  width: number;
  height: number;
  dpi: number;
}

/** Image en niveaux de gris de la page telle qu'elle est affichée, sans ses annotations. */
async function renderPage(tabId: string, page: PageModel, signal: AbortSignal): Promise<PageImage> {
  const pdfPage = await getPdfPage(tabId, page.source!, page.index);
  signal.throwIfAborted();
  const size = displaySize(page);
  const scale = Math.min(DPI / 72, Math.sqrt(MAX_PIXELS / (size.w * size.h)));
  const rotation = (pdfPage.rotate + page.rotation) % 360;
  const unit = pdfPage.getViewport({ scale: 1, rotation });
  const viewport = pdfPage.getViewport({ scale: (scale * size.w) / unit.width, rotation });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const task = pdfPage.render({ canvas: null, canvasContext: ctx, viewport, annotationMode: AnnotationMode.DISABLE });
    const cancel = () => task.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await task.promise;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { bytes: grayImage(data, width, height), width, height, dpi: scale * 72 };
  } finally {
    canvas.width = 0;
  }
}

/** Lit une page. Renvoie null si aucun texte nouveau n'y a été trouvé. */
async function recognizePage(engine: OcrEngine, tabId: string, page: PageModel, lang: OcrLang, signal: AbortSignal, progress: (fraction: number) => void): Promise<OcrText | null> {
  const image = await renderPage(tabId, page, signal);
  const { width, height, dpi } = image;
  let result: RawPage = await engine.recognize(image.bytes.slice(), dpi, (f) => progress(f * 0.9));
  let turned = false;
  if (result.blocks?.length && result.confidence < GOOD_CONFIDENCE) {
    const other = await engine.recognize(turnedImage(image.bytes, width, height), dpi, (f) => progress(0.5 + f * 0.4));
    if (rawScore(other.blocks) > rawScore(result.blocks)) {
      result = other;
      turned = true;
    }
  }
  const size = displaySize(page);
  const rotation = normalizeRotation(page.rotation);
  const place = (p: Point): Point => {
    const q = turned ? { x: width - p.x, y: height - p.y } : p;
    return displayToBase({ x: (q.x * size.w) / width, y: (q.y * size.h) / height }, page.width, page.height, rotation);
  };
  // Le texte déjà présent dans la page n'est pas doublé.
  const m = pageMatrix(page);
  const native = await nativeItems(tabId, page);
  const lines = withoutWords(recognizedLines(result.blocks, place), (center) => {
    const p = applyMatrix(m, center);
    return native.some((item) => insideTextItem(item, p));
  });
  return lines.length ? { lang, lines } : null;
}

export interface OcrProgress {
  /** Pages terminées. */
  done: number;
  total: number;
  /** Avancement global, pages en cours comprises (0 à 1). */
  fraction: number;
}

export interface OcrOutcome {
  /** Pages où du texte a été reconnu. */
  recognized: number;
  /** Pages lues sans y trouver de texte. */
  empty: number;
  failed: number;
  /** Arrêt demandé avant la fin : les pages déjà lues sont conservées. */
  stopped: boolean;
}

const engineCount = (pages: number) => Math.max(1, Math.min(pages, 3, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

/**
 * Reconnaît le texte des pages indiquées et l'ajoute au document, en une seule modification
 * annulable. Plusieurs pages sont lues en parallèle.
 */
export async function recognizePages(tabId: string, pageIds: string[], lang: OcrLang, signal: AbortSignal, onProgress: (p: OcrProgress) => void): Promise<OcrOutcome> {
  const wanted = new Set(pageIds);
  const queue = (getTab(tabId)?.model.pages ?? []).filter((p) => wanted.has(p.id) && p.kind === "pdf" && p.source);
  const total = queue.length;
  const found = new Map<string, OcrText>();
  const running = new Map<string, number>();
  let done = 0;
  let empty = 0;
  let failed = 0;
  let failure: unknown = null;
  const report = () => onProgress({ done, total, fraction: total ? (done + [...running.values()].reduce((a, b) => a + b, 0)) / total : 1 });

  const lane = async () => {
    const engine = await OcrEngine.start(lang, signal);
    try {
      for (let page = queue.shift(); page; page = queue.shift()) {
        const { id } = page;
        const progress = (f: number) => {
          running.set(id, Math.max(running.get(id) ?? 0, f));
          report();
        };
        progress(0.05);
        try {
          const text = await recognizePage(engine, tabId, page, lang, signal, progress);
          if (text) found.set(id, text);
          else empty++;
        } catch (err) {
          if (signal.aborted) return;
          console.warn("Page non reconnue", err);
          failure = err;
          failed++;
        }
        running.delete(id);
        done++;
        report();
      }
    } finally {
      engine.stop();
    }
  };

  report();
  const lanes = await Promise.allSettled(Array.from({ length: engineCount(total) }, lane));
  // Un moteur qui n'a pas démarré laisse son travail aux autres ; si aucun n'a démarré, c'est un échec.
  const broken = lanes.find((x) => x.status === "rejected");
  if (!signal.aborted && broken && queue.length) throw broken.reason;
  if (!signal.aborted && total && failed === total) throw failure;

  if (found.size && getTab(tabId)) {
    useApp.getState().edit(tabId, (model) => ({
      ...model,
      pages: model.pages.map((p) => (found.has(p.id) ? { ...p, ocr: found.get(p.id) } : p)),
    }));
  }
  return { recognized: found.size, empty, failed, stopped: signal.aborted };
}

/** Retire le texte reconnu pendant cette session (annulable). */
export function removeRecognized(tabId: string) {
  useApp.getState().edit(tabId, (model) => ({ ...model, pages: model.pages.map(({ ocr: _, ...page }) => page) }));
}
