/**
 * Accès au système. Dans l'application, toutes les lectures et écritures de fichiers passent
 * par les commandes Rust (permissions limitées aux fichiers choisis par l'utilisateur). Dans
 * un navigateur (développement de l'interface), un repli minimal utilise un sélecteur de
 * fichiers et le téléchargement.
 */
import { invoke } from "@tauri-apps/api/core";
import { basename } from "../../lib/bytes";
import { isTauri } from "../../lib/platform";
import type { CatalogEntry } from "../palette/palette";

export interface FileInfo {
  path: string;
  name: string;
  size: number;
  readOnly: boolean;
  modifiedMs: number | null;
}

/** PDF d'un dossier de copies ; `folder` : sous-dossier, s'il n'est pas à la racine. */
export interface FolderPdf {
  path: string;
  name: string;
  folder: string | null;
}

export interface RecentFile {
  path: string;
  name: string;
  openedMs: number;
  exists: boolean;
}

export interface SessionSummary {
  id: string;
  modifiedMs: number;
  meta: Record<string, unknown>;
}

export interface AppPaths {
  dataDir: string;
  backupsDir: string;
  autosaveDir: string;
  defaultDocumentsDir: string | null;
}

/** Erreur renvoyée par une commande Rust (`CoreError`). */
export class BackendError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "BackendError";
  }
}

function toError(err: unknown): Error {
  if (err instanceof Error) return err;
  if (err && typeof err === "object" && "code" in err) {
    const e = err as { code: string; message?: string };
    return new BackendError(e.code, e.message ?? e.code);
  }
  return new BackendError("IO", String(err));
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    throw toError(err);
  }
}

async function callBinary<T>(cmd: string, body: Uint8Array, headers: Record<string, string>): Promise<T> {
  const encoded = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, encodeURIComponent(v)]));
  try {
    return await invoke<T>(cmd, body, { headers: encoded });
  } catch (err) {
    throw toError(err);
  }
}

async function bytesOf(result: ArrayBuffer | Uint8Array | number[]): Promise<Uint8Array> {
  if (result instanceof Uint8Array) return result;
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  return new Uint8Array(result);
}

// ---------------------------------------------------------------------------------------------
// Repli navigateur
// ---------------------------------------------------------------------------------------------

const browserFiles = new Map<string, Uint8Array>();

function pickBrowserFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}

async function registerBrowserFiles(files: File[]): Promise<string[]> {
  const paths: string[] = [];
  for (const file of files) {
    const path = `browser:${Date.now().toString(36)}/${file.name}`;
    browserFiles.set(path, new Uint8Array(await file.arrayBuffer()));
    paths.push(path);
  }
  return paths;
}

/** Rend un fichier déposé dans la page accessible au repli navigateur. */
export async function registerDroppedFiles(files: File[]): Promise<{ pdfs: string[]; images: string[] }> {
  const isPdf = (f: File) => /\.pdf$/i.test(f.name) || f.type === "application/pdf";
  return {
    pdfs: await registerBrowserFiles(files.filter(isPdf)),
    images: await registerBrowserFiles(files.filter((f) => !isPdf(f) && f.type.startsWith("image/"))),
  };
}

function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function notFound(path: string): never {
  throw new BackendError("NOT_FOUND", `Fichier introuvable : ${path}`);
}

// ---------------------------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------------------------

export const backend = {
  async openPdfDialog(multiple = false, title?: string): Promise<string[]> {
    if (!isTauri()) return registerBrowserFiles(await pickBrowserFiles("application/pdf,.pdf", multiple));
    return call("open_pdf_dialog", { multiple, title });
  },

  async savePdfDialog(defaultName: string, defaultDir?: string | null, title?: string): Promise<string | null> {
    if (!isTauri()) return `browser-save:${defaultName}`;
    return call("save_pdf_dialog", { defaultName, defaultDir: defaultDir ?? null, title });
  },

  async pickFolderDialog(title?: string, defaultDir?: string | null): Promise<string | null> {
    if (!isTauri()) return "browser-folder";
    return call("pick_folder_dialog", { title, defaultDir: defaultDir ?? null });
  },

  /** PDF du dossier choisi, ou de ses sous-dossiers s'il n'en contient aucun directement. */
  async listPdfs(dir: string): Promise<FolderPdf[]> {
    if (!isTauri()) {
      if (!browserFiles.size) await registerBrowserFiles(await pickBrowserFiles("application/pdf,.pdf", true));
      return [...browserFiles.keys()].filter((p) => /\.pdf$/i.test(p)).map((path) => ({ path, name: basename(path), folder: null }));
    }
    return call("list_pdfs", { dir });
  },

  /** Crée un dossier dans un dossier choisi, sous un nom libre. Renvoie son chemin. */
  async createFolder(parent: string, name: string): Promise<string> {
    if (!isTauri()) return `${parent}/${name}`;
    return call("create_folder", { parent, name });
  },

  async pickImageDialog(title?: string): Promise<string | null> {
    if (!isTauri()) {
      const [path] = await registerBrowserFiles(await pickBrowserFiles("image/*", false));
      return path ?? null;
    }
    return call("pick_image_dialog", { title });
  },

  async pickImagesDialog(title?: string): Promise<string[]> {
    if (!isTauri()) return registerBrowserFiles(await pickBrowserFiles("image/*", true));
    return call("pick_images_dialog", { title });
  },

  async readPdf(path: string, remember = true): Promise<Uint8Array> {
    if (!isTauri()) return browserFiles.get(path)?.slice() ?? notFound(path);
    return bytesOf(await call<ArrayBuffer>("read_pdf", { path, remember }));
  },

  async readImage(path: string): Promise<Uint8Array> {
    if (!isTauri()) return browserFiles.get(path)?.slice() ?? notFound(path);
    return bytesOf(await call<ArrayBuffer>("read_image", { path }));
  },

  async fileInfo(path: string): Promise<FileInfo> {
    if (!isTauri()) {
      const bytes = browserFiles.get(path);
      return { path, name: basename(path), size: bytes?.length ?? 0, readOnly: false, modifiedMs: null };
    }
    return call("file_info", { path });
  },

  async savePdf(path: string, bytes: Uint8Array, remember = true): Promise<FileInfo> {
    if (!isTauri()) {
      const name = basename(path.replace(/^browser(-save)?:/, ""));
      download(bytes, name);
      if (path.startsWith("browser:")) browserFiles.set(path, bytes.slice());
      return { path, name, size: bytes.length, readOnly: false, modifiedMs: Date.now() };
    }
    return callBinary("save_pdf", bytes, { "x-goliath-path": path, ...(remember ? {} : { "x-goliath-remember": "false" }) });
  },

  async writePdfInFolder(dir: string, name: string, bytes: Uint8Array): Promise<string> {
    if (!isTauri()) {
      download(bytes, name);
      return name;
    }
    return callBinary("write_pdf_in_folder", bytes, { "x-goliath-dir": dir, "x-goliath-name": name });
  },

  async backupFile(path: string): Promise<string | null> {
    if (!isTauri()) return null;
    // Nom de la copie à l'heure locale.
    return call("backup_file", { path, utcOffsetMinutes: -new Date().getTimezoneOffset() });
  },

  async takeLaunchFiles(): Promise<string[]> {
    if (!isTauri()) return [];
    return call("take_launch_files");
  },

  autosave: {
    async write(session: string, name: string, bytes: Uint8Array): Promise<void> {
      if (!isTauri()) return;
      await callBinary("autosave_write", bytes, { "x-goliath-session": session, "x-goliath-name": name });
    },
    async read(session: string, name: string): Promise<Uint8Array> {
      if (!isTauri()) throw new BackendError("NOT_FOUND", name);
      return bytesOf(await call<ArrayBuffer>("autosave_read", { session, name }));
    },
    async list(): Promise<SessionSummary[]> {
      if (!isTauri()) return [];
      return call("autosave_list");
    },
    async claim(session: string): Promise<void> {
      if (isTauri()) await call("autosave_claim", { session });
    },
    async release(session: string): Promise<void> {
      if (isTauri()) await call("autosave_release", { session });
    },
    async remove(session: string): Promise<void> {
      if (isTauri()) await call("autosave_delete", { session });
    },
    /** Confie à Rust, en mémoire seulement, la clé d'une session destinée à une autre fenêtre. */
    async stashKey(session: string, key: Uint8Array): Promise<void> {
      if (isTauri()) await call("session_key_put", { session, key: [...key] });
    },
    /** Récupère (une seule fois) la clé transmise par `stashKey`. */
    async takeKey(session: string): Promise<Uint8Array | null> {
      if (!isTauri()) return null;
      const key = await call<number[] | null>("session_key_take", { session });
      return key ? Uint8Array.from(key) : null;
    },
    /** Libère les sessions encore réservées par cette fenêtre (page rechargée). */
    async releaseWindow(): Promise<void> {
      if (isTauri()) await call("autosave_release_window");
    },
  },

  async recentList(): Promise<RecentFile[]> {
    if (!isTauri()) return [];
    return call("recent_list");
  },
  async recentClear(): Promise<void> {
    if (isTauri()) await call("recent_clear");
  },
  async recentRemove(path: string): Promise<void> {
    if (isTauri()) await call("recent_remove", { path });
  },

  async newWindow(): Promise<void> {
    if (isTauri()) await call("new_window");
    else window.open(window.location.href, "_blank");
  },
  async openSessionWindow(session: string): Promise<void> {
    if (isTauri()) await call("open_session_window", { session });
  },
  /** Passe la fenêtre en plein écran, sans barre de menus, ou l'en sort. Faux dans un navigateur. */
  async setPresenting(on: boolean): Promise<boolean> {
    if (!isTauri()) return false;
    await call("set_presenting", { on });
    return true;
  },

  async printWindow(): Promise<void> {
    if (isTauri()) await call("print_window");
    else window.print();
  },
  async requestQuit(): Promise<void> {
    if (isTauri()) await call("request_quit");
  },
  async cancelQuit(): Promise<void> {
    if (isTauri()) await call("cancel_quit");
  },
  async setLanguage(language: string): Promise<void> {
    if (isTauri()) await call("set_language", { language });
  },
  async restartApp(): Promise<void> {
    if (isTauri()) await call("restart_app");
    else window.location.reload();
  },
  async updaterConfigured(): Promise<boolean> {
    if (!isTauri()) return false;
    return call("updater_configured");
  },
  async openDefaultAppsSettings(): Promise<boolean> {
    if (!isTauri()) return false;
    return call("open_default_apps_settings");
  },
  /** Commandes du menu natif, dans la langue de l'interface (palette de commandes). Null dans un navigateur. */
  async menuCatalog(): Promise<CatalogEntry[] | null> {
    if (!isTauri()) return null;
    return call("menu_catalog");
  },
  async appPaths(): Promise<AppPaths | null> {
    if (!isTauri()) return null;
    return call("app_paths");
  },
  /** Ouvre un lien web ou de messagerie dans l'application du système. */
  async openUrl(url: string): Promise<void> {
    if (!isTauri()) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    await call("open_url", { url });
  },
  /**
   * Enregistre des données (texte, pièce jointe, image) dans un fichier choisi par
   * l'utilisateur. Renvoie le chemin écrit, ou null si l'utilisateur annule.
   */
  /** Choisit un fichier texte à importer et le lit (null : annulé). */
  async importTextFile(extensions: string[], filterName: string, title?: string): Promise<{ name: string; text: string } | null> {
    if (!isTauri()) {
      const [file] = await pickBrowserFiles(extensions.map((e) => `.${e}`).join(","), false);
      return file ? { name: file.name.replace(/\.[^.]+$/, ""), text: await file.text() } : null;
    }
    return call("import_text_file", { extensions, filterName, title });
  },

  async exportFile(name: string, bytes: Uint8Array, mime = "application/octet-stream", dir: string | null = null): Promise<string | null> {
    if (!isTauri()) {
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return name;
    }
    return callBinary("export_file", bytes, { "x-goliath-name": name, ...(dir ? { "x-goliath-dir": dir } : {}) });
  },
};
