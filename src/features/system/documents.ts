/**
 * Ouverture, fermeture et détachement des documents (un onglet par document).
 */
import { t } from "../../i18n";
import { basename, stripPdfExtension } from "../../lib/bytes";
import { uid } from "../../lib/id";
import { usePrefs } from "../../state/prefs";
import { addAsset, disposeResources, resources } from "../../state/registry";
import { getTab, isDirty, toast, useApp } from "../../state/store";
import type { Annotation, DocModel, PageModel, Tab, TabError, ViewState } from "../../state/types";
import { decryptDocument, stripEdits } from "../export/client";
import { GOLIATH_ATTACHMENT, type ImportedEdits } from "../export/goliathData";
import { GRADE_TOTAL } from "../grading/grading";
import { blankModel, untitledTitle, type NewDocumentOptions } from "../pages/newDocument";
import { insertPages, pagesFromSource, type SourcePageInfo } from "../pages/pageOps";
import { accessFor } from "../security/access";
import { mayBeEncrypted } from "../security/detect";
import { allows, type PdfSecurity } from "../security/security";
import { PdfInvalidError, PdfPasswordError, isEncrypted, loadPdf, type PDFDocumentProxy } from "../viewer/pdfjs";
import { backend, BackendError } from "./backend";

export const BASE_KEY = "base";

export function initialView(): ViewState {
  const pref = usePrefs.getState().defaultZoom;
  return {
    zoom: typeof pref === "number" ? pref : 1,
    fit: typeof pref === "number" ? null : pref,
    page: 0,
    scrollTop: 0,
    scrollLeft: 0,
  };
}

const EMPTY_MODEL: DocModel = { pages: [], annotations: [], formValues: {} };

export function createTab(init: Partial<Tab> & { id?: string; title: string }): Tab {
  return {
    id: init.id ?? uid("s"),
    filePath: init.filePath ?? null,
    status: "loading",
    model: EMPTY_MODEL,
    past: [],
    future: [],
    savedModel: null,
    readOnly: false,
    locked: false,
    restrictions: null,
    backupFor: null,
    view: initialView(),
    selection: [],
    selectedPages: [],
    hasForms: false,
    hasOutline: false,
    ...init,
  };
}

interface PasswordWait {
  submit(password: string): Promise<void>;
  /** Le travail récupéré reste sur le disque si l'utilisateur renonce à saisir le mot de passe. */
  keepSession?: boolean;
}

/** Onglets en attente d'un mot de passe. */
const pendingPasswords = new Map<string, PasswordWait>();

/** Affiche la demande de mot de passe dans l'onglet. */
export function waitForPassword(tabId: string, retry: boolean, wait: PasswordWait) {
  pendingPasswords.set(tabId, wait);
  useApp.getState().updateTab(tabId, { status: "password", passwordRetry: retry });
}

/** Mot de passe, ou protection déjà connue (copie que Goliath vient d'écrire). */
export type Opener = string | { known: PdfSecurity };

export interface LoadedSource {
  pdf: PDFDocumentProxy;
  /** Contenu du document ; déchiffré si le fichier est protégé. */
  bytes: Uint8Array;
  security: PdfSecurity | null;
  /** Ouvert avec tous les droits. */
  owner: boolean;
  /** Protection que Goliath ne sait pas reproduire : lecture seule. */
  unsupported: boolean;
  edits: ImportedEdits | null;
  pages: SourcePageInfo[];
}

/** Dimensions et rotation de toutes les pages d'un document PDF.js. */
export async function readPageInfos(pdf: PDFDocumentProxy): Promise<SourcePageInfo[]> {
  const infos: SourcePageInfo[] = [];
  // Par paquets, pour ne pas saturer le worker sur un document de plusieurs centaines de pages.
  for (let start = 1; start <= pdf.numPages; start += 64) {
    const batch = [];
    for (let i = start; i < Math.min(start + 64, pdf.numPages + 1); i++) batch.push(pdf.getPage(i));
    for (const page of await Promise.all(batch)) {
      infos.push({ view: page.view as SourcePageInfo["view"], rotate: page.rotate });
    }
  }
  return infos;
}

async function hasGoliathEdits(pdf: PDFDocumentProxy): Promise<boolean> {
  try {
    const attachments = await pdf.getAttachments();
    return !!attachments && [...attachments.values()].some((a) => a.filename === GOLIATH_ATTACHMENT);
  } catch {
    return false;
  }
}

/** Déchiffre un fichier protégé, en mémoire. Null : fichier ordinaire, ou protection inconnue. */
async function decrypt(bytes: Uint8Array, opener?: Opener) {
  if (!mayBeEncrypted(bytes)) return null;
  const password = typeof opener === "string" ? opener : undefined;
  const known = typeof opener === "object" ? opener.known : undefined;
  let result;
  try {
    result = await decryptDocument(bytes, password, known);
  } catch (err) {
    // Fichier que pdf-lib n'arrive pas à relire : PDF.js, plus tolérant, pourra peut-être l'afficher.
    console.warn("Déchiffrement impossible", err);
    return null;
  }
  if (result.status === "password") throw new PdfPasswordError(result.incorrect);
  return result.status === "ok" ? result : null;
}

/**
 * Charge un PDF pour l'affichage. Si le fichier contient des annotations modifiables créées par
 * Goliath, elles sont retirées du PDF affiché et renvoyées pour être recréées dans le calque.
 * `part` : ses pages vont dans un autre document, avec leurs numéros et leur filigrane tels quels.
 */
export async function loadSource(file: Uint8Array, opener?: Opener, part = false): Promise<LoadedSource> {
  const opened = await decrypt(file, opener);
  let bytes = opened?.bytes ?? file;
  let pdf = await loadPdf(bytes, opened || typeof opener !== "string" ? undefined : opener);
  const unsupported = !opened && (await isEncrypted(pdf));
  let edits: ImportedEdits | null = null;
  if (!unsupported && (await hasGoliathEdits(pdf))) {
    try {
      const stripped = await stripEdits(bytes, part);
      if (stripped) {
        const clean = await loadPdf(stripped.bytes);
        await pdf.loadingTask.destroy();
        pdf = clean;
        bytes = stripped.bytes;
        edits = stripped.edits;
      }
    } catch (err) {
      console.warn("Annotations Goliath non récupérées : elles restent des annotations PDF.", err);
    }
  }
  const pages = await readPageInfos(pdf);
  return { pdf, bytes, security: opened?.security ?? null, owner: opened?.owner ?? true, unsupported, edits, pages };
}

/** Recrée les annotations importées sur les pages du modèle, avec leurs images. */
export function importEdits(tabId: string, edits: ImportedEdits, pages: PageModel[]): Annotation[] {
  for (const asset of edits.assets) {
    void createImageAsset(asset.id, asset.mime, asset.bytes).then((a) => addAsset(tabId, a));
  }
  return placeEdits(edits, pages);
}

/** Annotations importées, rattachées aux pages du modèle. */
export function placeEdits(edits: ImportedEdits, pages: PageModel[]): Annotation[] {
  // Une note dont la question n'est pas dans le barème importé devient un simple tampon.
  const targets = new Set([...(edits.grading ? [GRADE_TOTAL] : []), ...(edits.grading?.rows ?? []).map((r) => r.id)]);
  const out: Annotation[] = [];
  for (const stored of edits.annotations) {
    const page = pages[stored.pageIndex];
    if (!page) continue;
    const { pageIndex: _index, ...rest } = stored;
    void _index;
    const a = { ...rest, pageId: page.id } as Annotation;
    if (a.type === "stamp" && a.grade !== undefined && !targets.has(a.grade)) delete a.grade;
    out.push(a);
  }
  return out;
}

async function createImageAsset(id: string, mime: "image/png" | "image/jpeg", bytes: Uint8Array) {
  let width = 0;
  let height = 0;
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
    width = bitmap.width;
    height = bitmap.height;
    bitmap.close();
  } catch {
    /* dimensions inconnues : sans incidence sur l'affichage */
  }
  return { id, mime, bytes, width, height };
}

export function errorFor(err: unknown, name: string): TabError {
  if (err instanceof PdfInvalidError) return { code: "CORRUPT", message: t("error.corrupt", { name }) };
  if (err instanceof BackendError) {
    switch (err.code) {
      case "NOT_PDF":
        return { code: err.code, message: t("error.notPdf", { name }) };
      case "NOT_FOUND":
        return { code: err.code, message: t("error.notFound", { name }) };
      case "PERMISSION_DENIED":
        return { code: err.code, message: t("error.permission", { name }) };
      case "NOT_ALLOWED":
        return { code: err.code, message: t("error.notAllowed") };
    }
  }
  const message = err instanceof Error ? err.message : String(err);
  if (/invalid pdf|format|xref|unexpected/i.test(message)) return { code: "CORRUPT", message: t("error.corrupt", { name }) };
  return { code: "IO", message: t("error.generic", { message }) };
}

/** Termine le chargement d'un onglet à partir des octets du fichier. */
async function finishLoading(tabId: string, bytes: Uint8Array, path: string | null, opener?: Opener): Promise<void> {
  const name = path ? basename(path) : getTab(tabId)?.title ?? "";
  let loaded: LoadedSource;
  try {
    loaded = await loadSource(bytes, opener);
  } catch (err) {
    if (err instanceof PdfPasswordError) {
      waitForPassword(tabId, err.incorrect, { submit: (password) => finishLoading(tabId, bytes, path, password) });
      return;
    }
    useApp.getState().updateTab(tabId, { status: "error", error: errorFor(err, name) });
    return;
  }
  pendingPasswords.delete(tabId);
  if (!getTab(tabId)) {
    await loaded.pdf.loadingTask.destroy();
    return;
  }
  const res = resources(tabId);
  res.sources.set(BASE_KEY, { key: BASE_KEY, name, bytes: loaded.bytes, pdf: loaded.pdf });
  res.baseKey = BASE_KEY;
  if (loaded.security) res.vault = loaded.security;
  const pages = pagesFromSource(BASE_KEY, loaded.pages);
  const annotations = loaded.edits ? importEdits(tabId, loaded.edits, pages) : [];
  const model: DocModel = { pages, annotations, formValues: {}, ...(loaded.edits?.grading ? { grading: loaded.edits.grading } : {}), ...(loaded.edits?.decor ? { decor: loaded.edits.decor } : {}), ...(loaded.security ? { security: loaded.security } : {}) };
  const access = loaded.unsupported ? { locked: true, restrictions: null } : accessFor(loaded.security, loaded.owner);

  let readOnly = false;
  if (path) {
    try {
      readOnly = (await backend.fileInfo(path)).readOnly;
    } catch {
      /* information facultative */
    }
  }
  const [fields, outline] = await Promise.all([
    loaded.pdf.getFieldObjects().catch(() => null),
    loaded.pdf.getOutline().catch(() => null),
  ]);
  useApp.getState().updateTab(tabId, {
    status: "ready",
    error: undefined,
    passwordRetry: undefined,
    model,
    savedModel: model,
    past: [],
    future: [],
    readOnly,
    ...access,
    backupFor: null,
    hasForms: !!fields && fields.size > 0,
    hasOutline: !!outline && outline.length > 0,
  });
  if (loaded.unsupported) toast("info", t("save.encrypted"));
  else if (access.locked) {
    toast("info", t(allows(access.restrictions!, "fill") ? "security.restrictedFill" : "security.restricted"), {
      timeout: 8000,
      action: { label: t("security.unlock"), run: () => useApp.getState().openDialog({ type: "unlock", tabId }) },
    });
  }
}

export interface OpenOptions {
  /** L'ajouter aux fichiers récents (vrai par défaut). */
  remember?: boolean;
  /** Affichage de départ (zoom). */
  view?: ViewState;
}

/** Ouvre un fichier PDF dans un nouvel onglet (ou active l'onglet qui l'affiche déjà). */
export async function openPath(path: string, opener?: Opener, options: OpenOptions = {}): Promise<void> {
  const app = useApp.getState();
  const existing = app.tabs.find((tab) => tab.filePath && samePath(tab.filePath, path));
  if (existing) {
    app.setActiveTab(existing.id);
    return;
  }
  const tab = createTab({ title: basename(path), filePath: path, ...(options.view ? { view: options.view } : {}) });
  app.addTab(tab);
  try {
    const bytes = await backend.readPdf(path, options.remember ?? true);
    await finishLoading(tab.id, bytes, path, opener);
  } catch (err) {
    useApp.getState().updateTab(tab.id, { status: "error", error: errorFor(err, basename(path)) });
  }
}

export async function openPaths(paths: string[]) {
  for (const path of paths) await openPath(path);
}

/** Ouvre un document à partir d'octets (fichier déposé dans le navigateur, extraction…). */
export async function openBytes(bytes: Uint8Array, title: string, filePath: string | null = null): Promise<string> {
  const tab = createTab({ title, filePath });
  useApp.getState().addTab(tab);
  await finishLoading(tab.id, bytes, filePath);
  return tab.id;
}

/**
 * Ajoute un PDF que Goliath vient de produire (photos…) : dans le document `into`, ou dans un
 * nouvel onglet, pas encore enregistré (`folder` : dossier à proposer ; `at` : place dans `into`). Renvoie l'onglet et le nombre
 * de pages.
 */
export async function addGeneratedPdf(bytes: Uint8Array, title: string, into: string | null, { folder = null, at }: { folder?: string | null; at?: number } = {}): Promise<{ tabId: string; pages: number }> {
  const loaded = await loadSource(bytes);
  const app = useApp.getState();
  const target = into ? getTab(into) : undefined;
  if (into && (target?.status !== "ready" || target.locked)) {
    await loaded.pdf.loadingTask.destroy();
    throw new Error(title);
  }
  const tab = target ? null : createTab({ title, folder });
  const tabId = target?.id ?? tab!.id;
  const res = resources(tabId);
  const key = `src-${uid()}`;
  res.sources.set(key, { key, name: title, bytes: loaded.bytes, pdf: loaded.pdf });
  const pages = pagesFromSource(key, loaded.pages);
  if (tab) {
    res.baseKey = key;
    app.addTab({ ...tab, status: "ready", model: { pages, annotations: [], formValues: {} }, savedModel: null });
  } else app.edit(tabId, (m) => insertPages(m, pages, at));
  return { tabId, pages: pages.length };
}

/**
 * Crée un document vierge dans un nouvel onglet. Il n'a pas encore de fichier : le premier
 * enregistrement demande où l'écrire. Tant qu'il n'est pas modifié, il se ferme sans question.
 */
export function newDocument(options: NewDocumentOptions): string {
  const app = useApp.getState();
  const model = blankModel(options);
  const title = untitledTitle(t("save.untitled"), app.tabs.map((tab) => tab.title));
  const tab = createTab({ title, status: "ready", model, savedModel: model });
  app.addTab(tab);
  return tab.id;
}

export async function openWithDialog() {
  try {
    const paths = await backend.openPdfDialog(true);
    await openPaths(paths);
  } catch (err) {
    toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
  }
}

export async function submitPassword(tabId: string, password: string) {
  const pending = pendingPasswords.get(tabId);
  if (!pending) return;
  useApp.getState().updateTab(tabId, { status: "loading" });
  await pending.submit(password);
}

export async function retryTab(tabId: string) {
  const tab = getTab(tabId);
  if (!tab?.filePath) return;
  useApp.getState().updateTab(tabId, { status: "loading", error: undefined });
  try {
    const bytes = await backend.readPdf(tab.filePath);
    await finishLoading(tabId, bytes, tab.filePath);
  } catch (err) {
    useApp.getState().updateTab(tabId, { status: "error", error: errorFor(err, tab.title) });
  }
}

export function samePath(a: string, b: string) {
  const norm = (p: string) => p.replace(/\\/g, "/");
  return /Mac|Win/.test(navigator.userAgent) ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

/** Libère un onglet sans confirmation. */
export async function discardTab(tabId: string) {
  const keep = pendingPasswords.get(tabId)?.keepSession;
  pendingPasswords.delete(tabId);
  useApp.getState().removeTab(tabId);
  await (keep ? backend.autosave.release(tabId) : backend.autosave.remove(tabId)).catch(() => undefined);
  await disposeResources(tabId);
}

/** Ferme un onglet ; demande confirmation s'il contient des modifications non enregistrées. */
export async function closeTab(tabId: string) {
  const tab = getTab(tabId);
  if (!tab) return;
  if (isDirty(tab) && tab.status === "ready") {
    useApp.getState().setActiveTab(tabId);
    useApp.getState().openDialog({ type: "closeTab", tabId });
    return;
  }
  await discardTab(tabId);
}

/** Titre de fichier proposé pour un document. */
export function suggestedName(tab: Tab): string {
  const base = stripPdfExtension(tab.filePath ? basename(tab.filePath) : tab.title || t("save.untitled"));
  return `${base}.pdf`;
}
