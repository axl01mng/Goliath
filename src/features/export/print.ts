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
import { loadPdf } from "../viewer/pdfjs";

const PRINT_DPI = 150;
let cancelled = false;

export function cancelPrint() {
  cancelled = true;
}

function clearPrintRoot(root: HTMLElement) {
  for (const img of root.querySelectorAll("img")) URL.revokeObjectURL(img.src);
  root.replaceChildren();
}

export async function printTab(tabId: string) {
  const tab = getTab(tabId);
  const root = document.getElementById("print-root");
  if (!tab || tab.status !== "ready" || !root || useApp.getState().print) return;
  cancelled = false;
  const total = tab.model.pages.length;
  useApp.setState({ print: { done: 0, total } });
  clearPrintRoot(root);
  try {
    let bytes: Uint8Array;
    if (tab.encrypted) {
      // Document chiffré : impossible à réécrire, on imprime le fichier tel quel.
      bytes = allSources(tabId)[0].bytes;
    } else {
      bytes = (await exportDocument(exportInputFor(tab, tab.model, { flatten: true, flattenForms: true, embedEdits: false }))).bytes;
    }
    const pdf = await loadPdf(bytes);
    try {
      for (let i = 1; i <= pdf.numPages; i++) {
        if (cancelled) return;
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: PRINT_DPI / 72 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas");
        await page.render({ canvas: null, canvasContext: ctx, viewport, intent: "print" }).promise;
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
        canvas.width = 0;
        page.cleanup();
        if (!blob) throw new Error("JPEG");
        const img = document.createElement("img");
        img.src = URL.createObjectURL(blob);
        img.alt = "";
        // Format de la page (portrait ou paysage) pour le pilote d'impression.
        img.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
        root.append(img);
        useApp.setState({ print: { done: i, total: pdf.numPages } });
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
