/**
 * Enregistrer et Enregistrer sous : le calque de modifications est intégré au PDF avec pdf-lib
 * (dans un worker), puis le fichier est écrit par Rust (écriture atomique).
 */
import { t } from "../../i18n";
import { basename, dirname } from "../../lib/bytes";
import { usePrefs } from "../../state/prefs";
import { resources } from "../../state/registry";
import { getTab, toast, useApp } from "../../state/store";
import type { DocModel, Tab } from "../../state/types";
import { exportDocument } from "../export/client";
import type { ExportInput, ExportOptions } from "../export/exportPdf";
import type { AssetInput } from "../export/painter";
import { isClassCopy } from "../grading/classStore";
import { exportSources, sessionSaved } from "./autosave";
import { backend, BackendError } from "./backend";
import { suggestedName } from "./documents";

const saving = new Set<string>();

export function isSaving(tabId: string) {
  return saving.has(tabId);
}

/** Données d'export d'un onglet (sources, images utilisées, options). */
export function exportInputFor(tab: Tab, model: DocModel = tab.model, options?: Partial<ExportOptions>): ExportInput {
  const res = resources(tab.id);
  const assets: Record<string, AssetInput> = {};
  for (const a of model.annotations) {
    if (a.type !== "image") continue;
    const asset = res.assets.get(a.assetId);
    if (asset) assets[asset.id] = { mime: asset.mime, bytes: asset.bytes };
  }
  const prefs = usePrefs.getState();
  return {
    sources: exportSources(tab.id),
    baseKey: res.baseKey && res.sources.has(res.baseKey) ? res.baseKey : null,
    model,
    assets,
    options: { flatten: prefs.flattenOnSave, author: prefs.author || undefined, lang: prefs.language, ...options },
  };
}

function reportWarnings(warnings: string[]) {
  if (warnings.includes("chars")) toast("info", t("annot.unsupportedChars"), { timeout: 8000 });
  if (warnings.includes("textKept")) toast("info", t("annot.textKept"), { timeout: 10000 });
}

/** Dossier proposé pour ce qui vient d'un document : celui des Préférences, sinon le sien. */
export function defaultDir(tab: Tab): string | null {
  const folder = usePrefs.getState().saveFolder;
  if (folder) return folder;
  return tab.filePath && !tab.filePath.startsWith("browser") ? dirname(tab.filePath) : (tab.folder ?? null);
}

/**
 * Enregistre un onglet. Renvoie vrai si le fichier a été écrit.
 * `saveAs` force le choix d'un nouvel emplacement.
 */
export async function saveTab(tabId: string, saveAs = false): Promise<boolean> {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || saving.has(tabId)) return false;
  // Un document limité par son auteur reste enregistrable (champs remplis), avec sa protection.
  if (tab.locked && tab.restrictions === null) {
    toast("error", t("save.encrypted"));
    return false;
  }
  let target = tab.filePath;
  const needsDialog = saveAs || !target || tab.readOnly || target.startsWith("browser");
  if (tab.readOnly && !saveAs && target) toast("info", t("save.readOnly", { name: basename(target) }));
  if (needsDialog) {
    target = await backend.savePdfDialog(suggestedName(tab), defaultDir(tab), t("toolbar.saveAs"));
    if (!target) return false;
  }
  return writeTab(tabId, target!);
}

/**
 * Enregistre un onglet dans son propre fichier, sans boîte de dialogue : passage d'une copie à la
 * suivante. Renvoie faux si le fichier n'a pas pu être écrit.
 */
export async function saveInPlace(tabId: string): Promise<boolean> {
  const tab = getTab(tabId);
  if (!tab?.filePath || tab.status !== "ready" || saving.has(tabId)) return false;
  if (tab.locked && tab.restrictions === null) {
    toast("error", t("save.encrypted"));
    return false;
  }
  return writeTab(tabId, tab.filePath, true);
}

async function writeTab(tabId: string, path: string, inPlace = false): Promise<boolean> {
  const tab = getTab(tabId);
  if (!tab) return false;
  // Une copie en cours de correction garde son barème et ses annotations modifiables. Elle ne
  // remplit pas non plus la liste des fichiers récents.
  const copy = isClassCopy(path);
  saving.add(tabId);
  const progress = toast("info", t("save.saving"), { timeout: 0 });
  try {
    // Copie de secours de l'original s'il est remplacé avant toute sauvegarde automatique.
    if (path === tab.filePath && tab.backupFor !== path && !path.startsWith("browser")) {
      try {
        await backend.backupFile(path);
      } catch (err) {
        console.warn("Copie de secours impossible", err);
      }
    }
    const model = tab.model;
    const { bytes, warnings } = await exportDocument(exportInputFor(tab, model, copy ? { flatten: false } : undefined));
    const info = await backend.savePdf(path, bytes, !copy);
    const current = getTab(tabId);
    useApp.getState().updateTab(tabId, {
      filePath: info.path,
      title: info.name,
      readOnly: false,
      // Le modèle enregistré est celui qui a été exporté (l'utilisateur a pu continuer à modifier).
      savedModel: model,
      backupFor: path === tab.filePath ? (current?.backupFor ?? path) : info.path,
    });
    await sessionSaved(tabId);
    useApp.getState().dismissToast(progress);
    toast("success", t("save.saved", { name: info.name }));
    reportWarnings(warnings);
    // Des zones marquées mais pas caviardées : leur contenu est toujours dans le fichier.
    const pending = model.annotations.reduce((n, a) => n + (a.type === "redact" ? a.rects.length : 0), 0);
    if (pending) {
      toast("info", t("redact.pending", { n: pending }), {
        timeout: 12000,
        action: { label: t("redact.applyShort"), run: () => useApp.getState().openDialog({ type: "redactApply" }) },
      });
    }
    return true;
  } catch (err) {
    useApp.getState().dismissToast(progress);
    if (err instanceof BackendError && err.code === "READ_ONLY") {
      useApp.getState().updateTab(tabId, { readOnly: true });
      toast("error", t("save.readOnly", { name: basename(path) }));
      saving.delete(tabId);
      return inPlace ? false : saveTab(tabId, true);
    }
    const message = err instanceof Error ? err.message : String(err);
    toast("error", err instanceof BackendError ? t("save.failed", { message }) : t("save.exportFailed", { message }));
    return false;
  } finally {
    saving.delete(tabId);
  }
}

/** Enregistre tous les onglets modifiés ; renvoie faux si l'un d'eux n'a pas pu l'être. */
export async function saveAll(tabIds: string[]): Promise<boolean> {
  for (const id of tabIds) {
    if (!(await saveTab(id))) return false;
  }
  return true;
}
