/**
 * Texte du document : extraction (lecture à voix haute, « Enregistrer en texte »).
 */
import { t } from "../../i18n";
import { basename, stripPdfExtension } from "../../lib/bytes";
import { getPageText } from "../../state/registry";
import { getTab, toast, useApp } from "../../state/store";
import { ocrAction } from "../ocr/open";
import { backend } from "../system/backend";
import { defaultDir } from "../system/save";

export interface TextItemLike {
  str?: string;
  hasEOL?: boolean;
}

/** Assemble les éléments de texte d'une page en lignes (espaces et retours à la ligne). */
export function joinTextItems(items: TextItemLike[]): string {
  let out = "";
  // PDF.js fournit les espaces visibles comme éléments ou dans le texte ; les fins de ligne
  // sont signalées par hasEOL.
  for (const item of items) {
    out += item.str ?? "";
    if (item.hasEOL) out += "\n";
  }
  return out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Texte d'une page du modèle (vide pour une page blanche ou illisible). */
export async function pageText(tabId: string, pageIndex: number): Promise<string> {
  const page = getTab(tabId)?.model.pages[pageIndex];
  if (!page || page.kind !== "pdf" || !page.source) return "";
  try {
    const content = await getPageText(tabId, page, getTab(tabId)?.model.annotations);
    return joinTextItems(content.items as TextItemLike[]);
  } catch {
    return "";
  }
}

/** Enregistre tout le texte du document dans un fichier .txt choisi par l'utilisateur. */
export async function saveAsText(tabId: string) {
  const tab = getTab(tabId);
  if (!tab) return;
  const count = tab.model.pages.length;
  const progress = toast("info", t("textExport.progress"), { timeout: 0 });
  try {
    const parts: string[] = [];
    for (let i = 0; i < count; i++) parts.push(await pageText(tabId, i));
    useApp.getState().dismissToast(progress);
    const text = parts.join("\n\n\f");
    if (!text.replace(/\f/g, "").trim()) {
      toast("info", t("textExport.empty"), ocrAction());
      return;
    }
    // UTF-8 avec BOM et fins de ligne Windows : lisible par tous les éditeurs.
    const body = new TextEncoder().encode(`﻿${text.replace(/\n/g, "\r\n")}`);
    const base = stripPdfExtension(tab.filePath ? basename(tab.filePath) : tab.title);
    const path = await backend.exportFile(`${base}.txt`, body, "text/plain", defaultDir(tab));
    if (path) toast("success", t("textExport.done", { name: basename(path) }));
  } catch (err) {
    useApp.getState().dismissToast(progress);
    toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
  }
}
