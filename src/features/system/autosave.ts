/**
 * Sauvegarde automatique du travail en cours dans le dossier de données de Goliath, copie de
 * secours de l'original avant la première modification, récupération après un plantage et
 * transfert d'un onglet vers une nouvelle fenêtre.
 */
import { t } from "../../i18n";
import { addAsset, allSources, disposeResources, resources } from "../../state/registry";
import { getTab, isDirty, toast, useApp } from "../../state/store";
import type { DocModel, ImageAsset, Tab, ViewState } from "../../state/types";
import { loadPdf } from "../viewer/pdfjs";
import { backend, type SessionSummary } from "./backend";
import { createTab, errorFor } from "./documents";

const META = "meta.json";
const DEBOUNCE_MS = 1500;

export interface SessionMeta {
  version: 1;
  title: string;
  filePath: string | null;
  savedAt: number;
  model: DocModel;
  baseKey: string | null;
  sources: { key: string; name: string }[];
  assets: { id: string; mime: ImageAsset["mime"]; width: number; height: number }[];
  backupFor: string | null;
  dirty: boolean;
  readOnly: boolean;
  view?: ViewState;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const written = new Set<string>();

const sourceFile = (key: string) => `source-${key}.pdf`;
const assetFile = (id: string) => `asset-${id}.bin`;

function usedAssetIds(model: DocModel): Set<string> {
  const ids = new Set<string>();
  for (const a of model.annotations) if (a.type === "image") ids.add(a.assetId);
  return ids;
}

/** Écrit l'état complet d'un onglet dans sa session de sauvegarde. */
export async function persistSession(tab: Tab): Promise<void> {
  const res = resources(tab.id);
  for (const source of res.sources.values()) {
    const name = sourceFile(source.key);
    if (res.persisted.has(name)) continue;
    await backend.autosave.write(tab.id, name, source.bytes);
    res.persisted.add(name);
  }
  const assets = [...usedAssetIds(tab.model)].map((id) => res.assets.get(id)).filter((a): a is ImageAsset => !!a);
  for (const asset of assets) {
    const name = assetFile(asset.id);
    if (res.persisted.has(name)) continue;
    await backend.autosave.write(tab.id, name, asset.bytes);
    res.persisted.add(name);
  }
  const meta: SessionMeta = {
    version: 1,
    title: tab.title,
    filePath: tab.filePath,
    savedAt: Date.now(),
    model: tab.model,
    baseKey: res.baseKey,
    sources: [...res.sources.values()].map((s) => ({ key: s.key, name: s.name })),
    assets: assets.map(({ id, mime, width, height }) => ({ id, mime, width, height })),
    backupFor: tab.backupFor,
    dirty: isDirty(tab),
    readOnly: tab.readOnly,
    view: tab.view,
  };
  await backend.autosave.write(tab.id, META, new TextEncoder().encode(JSON.stringify(meta)));
  written.add(tab.id);
}

async function forgetSession(tabId: string) {
  if (!written.has(tabId)) return;
  written.delete(tabId);
  resources(tabId).persisted.clear();
  await backend.autosave.remove(tabId).catch(() => undefined);
}

async function flush(tabId: string) {
  timers.delete(tabId);
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready") return;
  try {
    if (isDirty(tab)) await persistSession(tab);
    else await forgetSession(tabId);
  } catch (err) {
    console.warn("Sauvegarde automatique impossible", err);
  }
}

const backups = new Set<string>();

/** Copie de secours du fichier d'origine, une fois, avant sa première modification. */
async function ensureBackup(tab: Tab) {
  const path = tab.filePath;
  if (!path || tab.backupFor === path || path.startsWith("browser") || backups.has(`${tab.id}|${path}`)) return;
  backups.add(`${tab.id}|${path}`);
  try {
    const copy = await backend.backupFile(path);
    useApp.getState().updateTab(tab.id, { backupFor: path });
    if (copy) toast("info", t("save.backup"), { timeout: 3500 });
  } catch (err) {
    backups.delete(`${tab.id}|${path}`);
    console.warn("Copie de secours impossible", err);
  }
}

/** Surveille les onglets : sauvegarde automatique et copie de secours. */
export function startAutosave(): () => void {
  const seen = new Map<string, DocModel>();
  const unsubscribe = useApp.subscribe((state) => {
    for (const tab of state.tabs) {
      if (tab.status !== "ready") continue;
      if (seen.get(tab.id) === tab.model) continue;
      const first = !seen.has(tab.id);
      seen.set(tab.id, tab.model);
      if (first && !isDirty(tab)) continue;
      if (isDirty(tab)) void ensureBackup(tab);
      clearTimeout(timers.get(tab.id));
      timers.set(tab.id, setTimeout(() => void flush(tab.id), DEBOUNCE_MS));
    }
    for (const id of [...seen.keys()]) {
      if (!state.tabs.some((tab) => tab.id === id)) {
        seen.delete(id);
        clearTimeout(timers.get(id));
        timers.delete(id);
        written.delete(id);
      }
    }
  });
  return () => {
    unsubscribe();
    for (const timer of timers.values()) clearTimeout(timer);
  };
}

/** Écrit immédiatement les sessions en attente (avant de fermer une fenêtre, par exemple). */
export async function flushAll() {
  await Promise.all([...timers.keys()].map((id) => flush(id)));
}

/** Indique qu'un onglet a été enregistré : sa session n'est plus utile. */
export async function sessionSaved(tabId: string) {
  clearTimeout(timers.get(tabId));
  timers.delete(tabId);
  await forgetSession(tabId);
}

async function readMeta(session: string): Promise<SessionMeta> {
  const bytes = await backend.autosave.read(session, META);
  const meta = JSON.parse(new TextDecoder().decode(bytes)) as SessionMeta;
  if (meta?.version !== 1 || !meta.model) throw new Error("Session illisible");
  return meta;
}

/** Recrée un onglet à partir d'une session (récupération ou fenêtre détachée). */
export async function restoreSession(session: string, options: { activate?: boolean } = {}): Promise<boolean> {
  let meta: SessionMeta;
  try {
    meta = await readMeta(session);
  } catch (err) {
    console.warn("Session illisible", session, err);
    return false;
  }
  await backend.autosave.claim(session);
  const tab = createTab({ id: session, title: meta.title, filePath: meta.filePath });
  useApp.getState().addTab(tab, options.activate ?? true);
  const res = resources(session);
  try {
    for (const source of meta.sources) {
      const bytes = await backend.autosave.read(session, sourceFile(source.key));
      const pdf = await loadPdf(bytes);
      res.sources.set(source.key, { key: source.key, name: source.name, bytes, pdf });
      res.persisted.add(sourceFile(source.key));
    }
    res.baseKey = meta.baseKey;
    for (const asset of meta.assets) {
      try {
        const bytes = await backend.autosave.read(session, assetFile(asset.id));
        addAsset(session, { ...asset, bytes });
        res.persisted.add(assetFile(asset.id));
      } catch {
        /* image manquante : l'annotation restera vide */
      }
    }
  } catch (err) {
    useApp.getState().updateTab(session, { status: "error", error: errorFor(err, meta.title) });
    return false;
  }
  written.add(session);
  const base = res.baseKey ? res.sources.get(res.baseKey)?.pdf : undefined;
  const [fields, outline] = base
    ? await Promise.all([base.getFieldObjects().catch(() => null), base.getOutline().catch(() => null)])
    : [null, null];
  useApp.getState().updateTab(session, {
    status: "ready",
    model: meta.model,
    savedModel: meta.dirty ? null : meta.model,
    readOnly: meta.readOnly,
    backupFor: meta.backupFor,
    view: meta.view ?? tab.view,
    hasForms: !!fields && fields.size > 0,
    hasOutline: !!outline && outline.length > 0,
  });
  return true;
}

/** Sessions orphelines laissées par un plantage. */
export async function recoverableSessions(): Promise<SessionSummary[]> {
  try {
    return await backend.autosave.list();
  } catch {
    return [];
  }
}

/** Déplace un onglet dans une nouvelle fenêtre. */
export async function detachTab(tabId: string) {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready") return;
  try {
    clearTimeout(timers.get(tabId));
    timers.delete(tabId);
    await persistSession(tab);
    await backend.autosave.release(tabId);
    await backend.openSessionWindow(tabId);
  } catch (err) {
    toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
    return;
  }
  // La session appartient maintenant à la nouvelle fenêtre : on ne la supprime pas.
  written.delete(tabId);
  useApp.getState().removeTab(tabId);
  await disposeResources(tabId);
}

/** Toutes les sources d'un onglet, pour l'export. */
export function exportSources(tabId: string): Record<string, Uint8Array> {
  return Object.fromEntries(allSources(tabId).map((s) => [s.key, s.bytes]));
}
