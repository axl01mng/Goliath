/**
 * Système de fichiers en mémoire, à la place des commandes Rust, pour tester l'ouverture,
 * l'enregistrement et la sauvegarde automatique sans application Tauri.
 *
 * Utilisation dans un fichier de test :
 *
 *   vi.mock("./backend", async (importOriginal) => ({
 *     ...(await importOriginal<typeof import("./backend")>()),
 *     backend: (await import("../../test/fakeBackend")).fake.backend,
 *   }));
 */

const name = (path: string) => path.split(/[\\/]/).pop() ?? path;

/**
 * Erreur telle que la renvoie une commande Rust. La classe est chargée au moment de l'appel : le
 * module `backend` est lui-même remplacé par ce faux dans les tests.
 */
async function backendError(code: string, message: string): Promise<Error> {
  const { BackendError } = await import("../features/system/backend");
  return new BackendError(code, message);
}

/** Opérations qu'un test peut faire échouer. */
export type FakeOp = "readPdf" | "savePdf" | "backupFile" | "autosaveWrite" | "exportFile";

function createFake() {
  /** Fichiers « sur le disque », par chemin. */
  const files = new Map<string, Uint8Array>();
  const readOnly = new Set<string>();
  /** Sessions de sauvegarde automatique : fichiers de chaque session. */
  const sessions = new Map<string, Map<string, Uint8Array>>();
  const claimed = new Set<string>();
  const keys = new Map<string, Uint8Array>();
  const backups: string[] = [];
  const exported = new Map<string, Uint8Array>();
  /** Journal des appels, dans l'ordre. */
  const log: string[] = [];
  const failures = new Map<FakeOp, () => Error>();
  /** Réponse de la boîte « Enregistrer sous » (null : l'utilisateur annule). */
  const dialog = { savePath: null as string | null, openPaths: [] as string[] };

  const check = (op: FakeOp) => {
    const failure = failures.get(op);
    if (failure) throw failure();
  };
  const info = (path: string) => ({ path, name: name(path), size: files.get(path)?.length ?? 0, readOnly: readOnly.has(path), modifiedMs: 0 });

  const backend = {
    async openPdfDialog(): Promise<string[]> {
      log.push("openPdfDialog");
      return dialog.openPaths;
    },
    async savePdfDialog(defaultName: string): Promise<string | null> {
      log.push(`savePdfDialog ${defaultName}`);
      return dialog.savePath;
    },
    async readPdf(path: string): Promise<Uint8Array> {
      log.push(`readPdf ${path}`);
      check("readPdf");
      const bytes = files.get(path);
      if (!bytes) throw await backendError("NOT_FOUND", `Fichier introuvable : ${path}`);
      return bytes.slice();
    },
    async fileInfo(path: string) {
      return info(path);
    },
    async savePdf(path: string, bytes: Uint8Array) {
      log.push(`savePdf ${path}`);
      check("savePdf");
      if (readOnly.has(path)) throw await backendError("READ_ONLY", `Fichier en lecture seule : ${path}`);
      files.set(path, bytes.slice());
      return info(path);
    },
    async backupFile(path: string): Promise<string | null> {
      log.push(`backupFile ${path}`);
      check("backupFile");
      backups.push(path);
      return `backups/${name(path)}`;
    },
    async exportFile(fileName: string, bytes: Uint8Array): Promise<string | null> {
      log.push(`exportFile ${fileName}`);
      check("exportFile");
      exported.set(fileName, bytes.slice());
      return `exports/${fileName}`;
    },
    autosave: {
      async write(session: string, file: string, bytes: Uint8Array) {
        check("autosaveWrite");
        log.push(`autosave.write ${session}/${file}`);
        if (!sessions.has(session)) sessions.set(session, new Map());
        sessions.get(session)!.set(file, bytes.slice());
      },
      async read(session: string, file: string): Promise<Uint8Array> {
        const bytes = sessions.get(session)?.get(file);
        if (!bytes) throw await backendError("NOT_FOUND", `${session}/${file}`);
        return bytes.slice();
      },
      async list() {
        return [...sessions.keys()].filter((id) => !claimed.has(id)).map((id) => ({ id, modifiedMs: 0, meta: {} }));
      },
      async claim(session: string) {
        claimed.add(session);
      },
      async release(session: string) {
        log.push(`autosave.release ${session}`);
        claimed.delete(session);
      },
      async remove(session: string) {
        log.push(`autosave.remove ${session}`);
        sessions.delete(session);
        claimed.delete(session);
      },
      async stashKey(session: string, key: Uint8Array) {
        keys.set(session, key);
      },
      async takeKey(session: string): Promise<Uint8Array | null> {
        const key = keys.get(session) ?? null;
        keys.delete(session);
        return key;
      },
      async releaseWindow() {},
    },
    async recentList() {
      return [];
    },
    async recentClear() {},
    async recentRemove() {},
    async newWindow() {},
    async openSessionWindow(session: string) {
      log.push(`openSessionWindow ${session}`);
    },
    async setPresenting() {
      return false;
    },
    async setLanguage() {},
    async appPaths() {
      return null;
    },
  };

  return {
    backend,
    files,
    readOnly,
    sessions,
    claimed,
    keys,
    backups,
    exported,
    log,
    failures,
    dialog,
    /** Remet tout à zéro entre deux tests. */
    reset() {
      for (const store of [files, readOnly, sessions, claimed, keys, failures, exported] as { clear(): void }[]) store.clear();
      backups.length = 0;
      log.length = 0;
      dialog.savePath = null;
      dialog.openPaths = [];
    },
    /** Noms des fichiers d'une session. */
    sessionFiles(session: string): string[] {
      return [...(sessions.get(session)?.keys() ?? [])].sort();
    },
    text(session: string, file: string): string {
      return new TextDecoder().decode(sessions.get(session)!.get(file)!);
    },
  };
}

export const fake = createFake();
