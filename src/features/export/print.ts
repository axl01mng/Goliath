/**
 * Impression via la boîte de dialogue du système : le document (annotations et champs
 * compris) est aplati, rendu page par page en images, puis la fenêtre est imprimée.
 */
import { t } from "../../i18n";
import { allSources } from "../../state/registry";
import { getTab, toast, useApp } from "../../state/store";
import { exportInputFor } from "../system/save";
import { backend } from "../system/backend";
import { exportDocument } from "./client";
import { AnnotationMode, loadPdf } from "../viewer/pdfjs";
import type { DocModel } from "../../state/types";

export interface PrintOptions {
  /** Index des pages à imprimer (null : toutes), dans l'ordre du document. */
  pages: number[] | null;
  /** « all » : document et annotations ; « document » : sans les annotations. */
  content: "all" | "document";
  /** « fit » : ajuster à la feuille ; « actual » : taille réelle. */
  scale: "fit" | "actual";
}

export const DEFAULT_PRINT_OPTIONS: PrintOptions = { pages: null, content: "all", scale: "fit" };

const PRINT_DPI = 150;
let cancelled = false;

export function cancelPrint() {
  cancelled = true;
}

function clearPrintRoot(root: HTMLElement) {
  for (const img of root.querySelectorAll("img")) URL.revokeObjectURL(img.src);
  root.replaceChildren();
}

export async function printTab(tabId: string, options: PrintOptions = DEFAULT_PRINT_OPTIONS) {
  const tab = getTab(tabId);
  const root = document.getElementById("print-root");
  if (!tab || tab.status !== "ready" || !root || useApp.getState().print) return;
  cancelled = false;
  const indices = (options.pages ?? tab.model.pages.map((_, i) => i)).filter((i) => i >= 0 && i < tab.model.pages.length);
  const total = indices.length;
  if (total === 0) return;
  useApp.setState({ print: { done: 0, total } });
  clearPrintRoot(root);
  try {
    let bytes: Uint8Array;
    // Protection non prise en charge : impossible à réécrire, on imprime le fichier tel quel.
    const asIs = tab.locked && tab.restrictions === null;
    if (asIs) {
      bytes = allSources(tabId)[0].bytes;
    } else {
      const pages = indices.map((i) => tab.model.pages[i]);
      const ids = new Set(pages.map((p) => p.id));
      // Les champs de formulaire font partie du document.
      const model: DocModel = {
        ...tab.model,
        pages,
        annotations: tab.model.annotations.filter((a) => ids.has(a.pageId) && (options.content === "all" || a.type === "field")),
      };
      bytes = (await exportDocument(exportInputFor(tab, model, { flatten: true, flattenForms: true, embedEdits: false, redactMarks: "cover", plain: true, places: indices.map((index) => ({ index, total: tab.model.pages.length })) }))).bytes;
    }
    const pdf = await loadPdf(bytes);
    try {
      const numbers = asIs ? indices.map((i) => tab.model.pages[i].index + 1) : indices.map((_, i) => i + 1);
      for (let n = 0; n < numbers.length; n++) {
        if (cancelled) return;
        const i = n + 1;
        const page = await pdf.getPage(numbers[n]);
        const extra = asIs ? tab.model.pages[indices[n]].rotation : 0;
        const viewport = page.getViewport({ scale: PRINT_DPI / 72, rotation: (page.rotate + extra) % 360 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas");
        await page.render({
          canvas: null,
          canvasContext: ctx,
          viewport,
          intent: "print",
          annotationMode: options.content === "document" ? AnnotationMode.DISABLE : AnnotationMode.ENABLE,
        }).promise;
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
        canvas.width = 0;
        page.cleanup();
        if (!blob) throw new Error("JPEG");
        const img = document.createElement("img");
        img.src = URL.createObjectURL(blob);
        img.alt = "";
        // Format de la page (portrait ou paysage) pour le pilote d'impression.
        img.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
        if (options.scale === "actual") {
          // Taille réelle : largeur de la page en millimètres.
          img.style.width = `${((viewport.width * 72) / PRINT_DPI) * (25.4 / 72)}mm`;
          img.className = "actual-size";
        }
        root.append(img);
        useApp.setState({ print: { done: i, total } });
      }
    } finally {
      await pdf.loadingTask.destroy();
    }
    if (cancelled) return;
    await Promise.all([...root.querySelectorAll("img")].map((img) => img.decode().catch(() => undefined)));
    useApp.setState({ print: null });
    const cleanup = () => {
      window.removeEventListener("afterprint", cleanup);
      clearPrintRoot(root);
    };
    window.addEventListener("afterprint", cleanup);
    await backend.printWindow();
    // Certains moteurs n'émettent pas « afterprint » : nettoyage différé.
    setTimeout(cleanup, 120_000);
  } catch (err) {
    clearPrintRoot(root);
    toast("error", t("print.failed", { message: err instanceof Error ? err.message : String(err) }));
  } finally {
    if (useApp.getState().print) useApp.setState({ print: null });
    if (cancelled) clearPrintRoot(root);
  }
}
