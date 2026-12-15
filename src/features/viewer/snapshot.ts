/**
 * Instantané : copie une zone d'une page, en image, dans le presse-papiers. Si la page porte
 * des modifications Goliath (annotations, champs remplis), la page est d'abord aplatie pour
 * que l'image montre exactement ce qui sera enregistré.
 */
import { t } from "../../i18n";
import { CSS_UNITS } from "../../lib/geometry";
import { getPdfPage } from "../../state/registry";
import { getTab, toast } from "../../state/store";
import type { DocModel } from "../../state/types";
import { exportDocument } from "../export/client";
import { backend } from "../system/backend";
import { exportInputFor } from "../system/save";
import { loadPdf, type PDFPageProxy } from "./pdfjs";

/** Résolution de l'instantané par rapport à l'affichage. */
const OVERSAMPLE = 2;
const MAX_PIXELS = 16_777_216;

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

async function renderRegion(page: PDFPageProxy, rotation: number, region: Region, zoom: number): Promise<Blob> {
  let k = OVERSAMPLE * Math.max(1, window.devicePixelRatio || 1) * 0.75;
  if (region.w * region.h * k * k > MAX_PIXELS) k = Math.sqrt(MAX_PIXELS / (region.w * region.h));
  const viewport = page.getViewport({ scale: zoom * CSS_UNITS * k, rotation });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(region.w * k));
  canvas.height = Math.max(1, Math.round(region.h * k));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas: null, canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -region.x * k, -region.y * k] }).promise;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  canvas.width = 0;
  if (!blob) throw new Error("PNG");
  return blob;
}

/** Copie la zone `region` (pixels affichés au zoom `zoom`) de la page `pageIndex`. */
export async function snapshotRegion(tabId: string, pageIndex: number, region: Region, zoom: number) {
  const tab = getTab(tabId);
  const page = tab?.model.pages[pageIndex];
  if (!tab || !page) return;
  let blob: Blob;
  try {
    const annotations = tab.model.annotations.filter((a) => a.pageId === page.id);
    // Protection non prise en charge : le fichier ne peut pas être réécrit, on l'affiche tel quel.
    const edited = !(tab.locked && tab.restrictions === null) && (annotations.length > 0 || Object.keys(tab.model.formValues).length > 0 || !!tab.model.takenFields?.length || page.kind === "blank");
    if (edited) {
      const model: DocModel = { ...tab.model, pages: [page], annotations };
      const { bytes } = await exportDocument(exportInputFor(tab, model, { flatten: true, flattenForms: true, embedEdits: false, redactMarks: "cover", plain: true }));
      const pdf = await loadPdf(bytes);
      try {
        const flat = await pdf.getPage(1);
        blob = await renderRegion(flat, flat.rotate, region, zoom);
      } finally {
        await pdf.loadingTask.destroy();
      }
    } else {
      const pdfPage = await getPdfPage(tabId, page.source!, page.index);
      blob = await renderRegion(pdfPage, (pdfPage.rotate + page.rotation) % 360, region, zoom);
    }
  } catch (err) {
    console.warn("Instantané impossible", err);
    toast("error", t("snapshot.failed"));
    return;
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const saveAction = {
    label: t("snapshot.save"),
    run: () => {
      void backend.exportFile(t("snapshot.fileName"), bytes, "image/png").catch(() => toast("error", t("snapshot.failed")));
    },
  };
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    toast("success", t("snapshot.copied"), { action: saveAction, timeout: 7000 });
  } catch (err) {
    console.warn("Presse-papiers indisponible", err);
    toast("info", t("snapshot.noClipboard"), { action: saveAction, timeout: 10000 });
  }
}
