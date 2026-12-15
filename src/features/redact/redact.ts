/**
 * Application du caviardage. Le document ouvert n'est jamais modifié : Goliath crée une copie où
 * le contenu des zones marquées a été supprimé, puis l'ouvre dans un nouvel onglet.
 */
import { t } from "../../i18n";
import { dirname, stripPdfExtension } from "../../lib/bytes";
import { usePrefs } from "../../state/prefs";
import { getTab, toast, toolStyle, useApp } from "../../state/store";
import type { DocModel, RedactAnnotation, Tab } from "../../state/types";
import { newAnnotationBase } from "../annotations/actions";
import { encryptDocument, exportDocument, locateInDocument, redactDocument } from "../export/client";
import { baseToPdfMatrix, rectToPdf } from "../export/coords";
import { isEditedText } from "../export/exportPdf";
import type { RedactMark, RedactPage, RedactResult } from "../export/redactPdf";
import { backend } from "../system/backend";
import { openPath, samePath, suggestedName } from "../system/documents";
import { exportInputFor } from "../system/save";
import { AnnotationMode, loadPdf } from "../viewer/pdfjs";
import type { LocateHit, LocateQuery, LocateResult } from "./locate";
import { marksOf, modelToRedact, redactMarks, redactPages } from "./marks";

/** Définition des pages converties en image, et nombre maximal de pixels d'une page. */
const IMAGE_DPI = 200;
const MAX_PIXELS = 24_000_000;

/** Image JPEG d'une page sans ses annotations, zones masquées, dans le sens non pivoté du PDF. */
async function pageImages(bytes: Uint8Array, indices: number[], pages: RedactPage[], marks: RedactMark[]): Promise<Record<number, Uint8Array>> {
  const pdf = await loadPdf(bytes);
  const images: Record<number, Uint8Array> = {};
  try {
    for (const index of indices) {
      const page = await pdf.getPage(index + 1);
      const { view, baseRotation } = pages[index];
      const [x0, y0, x1, y1] = view;
      const [w, h] = [x1 - x0, y1 - y0];
      const scale = Math.min(IMAGE_DPI / 72, Math.sqrt(MAX_PIXELS / (w * h)));
      const viewport = page.getViewport({ scale: (scale * w) / page.getViewport({ scale: 1, rotation: 0 }).width, rotation: 0 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas: null, canvasContext: ctx, viewport, annotationMode: AnnotationMode.DISABLE }).promise;
      // Les zones sont effacées dans les pixels avant que l'image n'entre dans le fichier.
      const m = baseToPdfMatrix(view, baseRotation);
      const [kx, ky] = [canvas.width / w, canvas.height / h];
      for (const mark of marks) {
        if (mark.page !== index) continue;
        ctx.fillStyle = mark.color;
        for (const rect of mark.rects) {
          const [rx0, ry0, rx1, ry1] = rectToPdf(m, rect);
          const left = Math.floor((rx0 - x0) * kx) - 1;
          const top = Math.floor((y1 - ry1) * ky) - 1;
          ctx.fillRect(left, top, Math.ceil((rx1 - x0) * kx) + 1 - left, Math.ceil((y1 - ry0) * ky) + 1 - top);
        }
      }
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
      canvas.width = 0;
      page.cleanup();
      if (!blob) throw new Error("JPEG");
      images[index] = new Uint8Array(await blob.arrayBuffer());
    }
  } finally {
    await pdf.loadingTask.destroy();
  }
  return images;
}

/** Produit les octets du document caviardé (sans rien écrire sur le disque). */
export async function redactedBytes(tab: Tab, removeHidden: boolean): Promise<RedactResult> {
  const { model } = modelToRedact(tab.model);
  const { bytes } = await exportDocument(exportInputFor(tab, model, { plain: true }));
  const pages = redactPages(tab.model);
  const marks = marksOf(tab.model);
  let result = await redactDocument({ bytes, marks, pages, removeHidden });
  if (result.needsImage.length) {
    const images = await pageImages(bytes, result.needsImage.map((x) => x.page), pages, marks);
    result = await redactDocument({ bytes, marks, pages, removeHidden, images });
  }
  if (!result.bytes) throw new Error(t("redact.incomplete"));
  return result;
}

/** Demande où enregistrer la copie, la crée, puis l'ouvre avec un bilan. */
export async function applyRedaction(tabId: string, removeHidden: boolean): Promise<void> {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || tab.locked) return;
  const marks = marksOf(tab.model);
  if (!marks.length) return;
  const name = `${stripPdfExtension(suggestedName(tab))} ${t("redact.suffix")}.pdf`;
  const dir = usePrefs.getState().saveFolder || (tab.filePath && !tab.filePath.startsWith("browser") ? dirname(tab.filePath) : null);
  const path = await backend.savePdfDialog(name, dir, t("redact.saveTitle"));
  if (!path) return;
  // Ni l'original, ni un document ouvert ne doivent être écrasés par la copie.
  if (useApp.getState().tabs.some((x) => x.filePath && samePath(x.filePath, path))) {
    toast("error", t("redact.sameFile"));
    return;
  }
  const progress = toast("info", t("redact.working"), { timeout: 0 });
  try {
    const result = await redactedBytes(tab, removeHidden);
    // La copie garde la protection de l'original.
    const { security } = tab.model;
    const info = await backend.savePdf(path, security ? await encryptDocument(result.bytes!, security) : result.bytes!);
    if (!path.startsWith("browser")) await openPath(info.path, security ? { known: security } : undefined);
    useApp.getState().openDialog({
      type: "redactResult",
      report: {
        name: info.name,
        zones: marks.reduce((n, m) => n + m.rects.length, 0),
        imagePages: result.imagePages.map((i) => i + 1),
        leftovers: result.leftovers,
      },
    });
  } catch (err) {
    console.error(err);
    toast("error", t("redact.failed", { message: err instanceof Error ? err.message : String(err) }));
  } finally {
    useApp.getState().dismissToast(progress);
  }
}

/** Cherche des textes dans le document tel qu'il serait enregistré. */
export async function locate(tab: Tab, query: LocateQuery): Promise<LocateResult> {
  // Les annotations Goliath sont exclues : elles ne sont pas du texte du document.
  const model: DocModel = { ...tab.model, annotations: tab.model.annotations.filter((a) => isEditedText(a) || a.type === "field") };
  const { bytes } = await exportDocument(exportInputFor(tab, model, { embedEdits: false, plain: true }));
  return locateInDocument(bytes, redactPages(tab.model), query);
}

/** Ajoute une marque par résultat choisi ; celles déjà couvertes par une marque sont ignorées. */
export function markHits(tabId: string, hits: LocateHit[]): number {
  const tab = getTab(tabId);
  if (!tab) return 0;
  const style = toolStyle("redact");
  const existing = redactMarks(tab.model);
  const marks: RedactAnnotation[] = [];
  for (const hit of hits) {
    const page = tab.model.pages[hit.page];
    if (!page) continue;
    const covered = hit.rects.every((r) =>
      [...existing, ...marks].some((m) => m.pageId === page.id && m.rects.some((q) => q.x <= r.x + 0.5 && q.y <= r.y + 0.5 && q.x + q.w >= r.x + r.w - 0.5 && q.y + q.h >= r.y + r.h - 0.5)),
    );
    if (covered) continue;
    marks.push({ ...newAnnotationBase(page.id), type: "redact", rects: hit.rects, color: style.color, ...(style.label?.trim() ? { label: style.label.trim() } : {}) });
  }
  if (marks.length) useApp.getState().edit(tabId, (m) => ({ ...m, annotations: [...m.annotations, ...marks] }));
  return marks.length;
}
