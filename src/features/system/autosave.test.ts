/**
 * Sauvegarde automatique et récupération : c'est elle qui évite de perdre une copie corrigée si
 * l'ordinateur s'éteint. Les commandes Rust sont remplacées par un disque en mémoire.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePdf } from "../../test/pdfFixtures";
import { fake } from "../../test/fakeBackend";
import { addAsset, disposeResources, resources } from "../../state/registry";
import { activeTab, getTab, isDirty, useApp } from "../../state/store";
import type { Annotation, DocModel, NoteAnnotation } from "../../state/types";
import { ALL_PERMISSIONS, createSecurity } from "../security/security";
import { fromJson } from "../security/vault";
import { detachTab, flushAll, persistSession, recoverableSessions, restoreSession, sessionSaved, startAutosave, type SessionMeta } from "./autosave";
import { openPath, submitPassword } from "./documents";

vi.mock("./backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./backend")>()),
  backend: (await import("../../test/fakeBackend")).fake.backend,
}));
vi.mock("../viewer/pdfjs", () => import("../../test/fakePdfjs"));

const PATH = "C:/Copies/Durand.pdf";

function note(pageId: string, text: string): NoteAnnotation {
  return { id: `n-${text}`, pageId, type: "note", at: { x: 40, y: 40 }, text, color: "#facc15" };
}

/** Ouvre le fichier de test et renvoie son onglet. */
async function open(path = PATH): Promise<string> {
  if (!fake.files.has(path)) fake.files.set(path, await makePdf(2));
  await openPath(path);
  const tab = activeTab();
  expect(tab?.status).toBe("ready");
  return tab!.id;
}

function addNote(tabId: string, text: string) {
  useApp.getState().edit(tabId, (m) => ({ ...m, annotations: [...m.annotations, note(m.pages[0].id, text)] }));
}

/** Simule un plantage : l'onglet disparaît, mais la session reste sur le disque. */
async function crash(tabId: string) {
  useApp.getState().removeTab(tabId);
  await disposeResources(tabId);
  fake.claimed.clear();
}

function meta(tabId: string): SessionMeta {
  return fromJson<SessionMeta>(fake.text(tabId, "meta.json"));
}

const writes = (tabId: string, file: string) => fake.log.filter((line) => line === `autosave.write ${tabId}/${file}`).length;

beforeEach(() => {
  fake.reset();
  useApp.setState({ tabs: [], activeTabId: null, dialog: null, dialogStack: [], toasts: [] });
});

afterEach(async () => {
  vi.useRealTimers();
  for (const tab of useApp.getState().tabs) await disposeResources(tab.id);
});

describe("session de sauvegarde automatique", () => {
  it("écrit le modèle, le document d'origine et l'état de l'onglet", async () => {
    const id = await open();
    addNote(id, "Bien vu");
    await persistSession(getTab(id)!);

    expect(fake.sessionFiles(id)).toEqual(["meta.json", "source-base.pdf"]);
    const m = meta(id);
    expect(m.version).toBe(1);
    expect(m.filePath).toBe(PATH);
    expect(m.dirty).toBe(true);
    expect(m.model.annotations).toHaveLength(1);
    expect(m.sources).toEqual([{ key: "base", name: "Durand.pdf" }]);
    // Le document d'origine est écrit tel quel.
    expect(new TextDecoder().decode(fake.sessions.get(id)!.get("source-base.pdf")!.slice(0, 5))).toBe("%PDF-");
  });

  it("n'écrit chaque document source qu'une fois", async () => {
    const id = await open();
    addNote(id, "un");
    await persistSession(getTab(id)!);
    addNote(id, "deux");
    await persistSession(getTab(id)!);
    expect(writes(id, "source-base.pdf")).toBe(1);
    expect(writes(id, "meta.json")).toBe(2);
    expect(meta(id).model.annotations).toHaveLength(2);
  });

  it("n'écrit que les images encore utilisées", async () => {
    const id = await open();
    const png = (n: number) => ({ id: `img${n}`, mime: "image/png" as const, bytes: new Uint8Array([n]), width: 1, height: 1 });
    addAsset(id, png(1));
    addAsset(id, png(2));
    useApp.getState().edit(id, (m) => {
      const image: Annotation = { id: "a1", pageId: m.pages[0].id, type: "image", rect: { x: 0, y: 0, w: 10, h: 10 }, rotation: 0, assetId: "img2", signature: false, opacity: 1 };
      return { ...m, annotations: [image] };
    });
    await persistSession(getTab(id)!);
    expect(fake.sessionFiles(id)).toEqual(["asset-img2.bin", "meta.json", "source-base.pdf"]);
    expect(meta(id).assets).toEqual([{ id: "img2", mime: "image/png", width: 1, height: 1 }]);
  });
});

describe("récupération après un plantage", () => {
  it("rouvre le travail non enregistré, toujours marqué comme modifié", async () => {
    const id = await open();
    addNote(id, "À revoir");
    useApp.getState().updateTab(id, (t) => ({ view: { ...t.view, page: 1, zoom: 1.5, fit: null } }));
    await persistSession(getTab(id)!);
    const model = getTab(id)!.model;
    await crash(id);
    expect(getTab(id)).toBeUndefined();

    expect((await recoverableSessions()).map((s) => s.id)).toEqual([id]);
    expect(await restoreSession(id)).toBe(true);
    const tab = getTab(id)!;
    expect(tab.status).toBe("ready");
    expect(tab.model).toEqual(model);
    expect(tab.filePath).toBe(PATH);
    expect(isDirty(tab)).toBe(true);
    expect(tab.view.page).toBe(1);
    expect(tab.view.zoom).toBe(1.5);
    // La session est réservée par cette fenêtre : elle n'est plus proposée ailleurs.
    expect(fake.claimed.has(id)).toBe(true);
    expect(await recoverableSessions()).toEqual([]);
    // Le document d'origine est rechargé depuis la session, pas depuis le disque.
    expect(fake.log.filter((l) => l === `readPdf ${PATH}`)).toHaveLength(1);
  });

  it("ignore une session illisible sans ouvrir d'onglet", async () => {
    fake.sessions.set("abime", new Map([["meta.json", new TextEncoder().encode("{pas du json")]]));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await restoreSession("abime")).toBe(false);
    expect(useApp.getState().tabs).toEqual([]);
  });

  it("signale une session dont le document a disparu", async () => {
    const id = await open();
    addNote(id, "x");
    await persistSession(getTab(id)!);
    await crash(id);
    fake.sessions.get(id)!.delete("source-base.pdf");
    expect(await restoreSession(id)).toBe(false);
    expect(getTab(id)?.status).toBe("error");
  });
});

describe("document protégé par mot de passe", () => {
  const protect = (id: string) => {
    const security = createSecurity({ userPassword: "secret", ownerPassword: "", allowed: ALL_PERMISSIONS });
    resources(id).vault = security;
    return security;
  };

  it("ne laisse rien de lisible sur le disque", async () => {
    const id = await open();
    protect(id);
    addNote(id, "Note très confidentielle");
    await persistSession(getTab(id)!);

    expect(fake.sessionFiles(id)).toEqual(["meta.json", "source-base.pdf", "state.bin"]);
    const clear = fake.text(id, "meta.json");
    expect(clear).not.toContain("confidentielle");
    expect(clear).not.toContain('"model"');
    expect(clear).not.toContain('"key"');
    const source = fake.sessions.get(id)!.get("source-base.pdf")!;
    expect(new TextDecoder().decode(source.slice(0, 5))).not.toBe("%PDF-");
    expect(new TextDecoder().decode(fake.sessions.get(id)!.get("state.bin")!)).not.toContain("confidentielle");
  });

  it("efface la session en clair quand une protection est ajoutée", async () => {
    const id = await open();
    addNote(id, "avant");
    await persistSession(getTab(id)!);
    expect(fake.sessionFiles(id)).toEqual(["meta.json", "source-base.pdf"]);
    protect(id);
    await persistSession(getTab(id)!);
    expect(fake.log).toContain(`autosave.remove ${id}`);
    expect(fake.sessionFiles(id)).toEqual(["meta.json", "source-base.pdf", "state.bin"]);
  });

  it("demande le mot de passe pour récupérer le travail", async () => {
    const id = await open();
    protect(id);
    addNote(id, "secret");
    await persistSession(getTab(id)!);
    const model = getTab(id)!.model;
    await crash(id);

    expect(await restoreSession(id)).toBe(true);
    expect(getTab(id)?.status).toBe("password");
    await submitPassword(id, "mauvais");
    expect(getTab(id)?.status).toBe("password");
    expect(getTab(id)?.passwordRetry).toBe(true);
    await submitPassword(id, "secret");
    expect(getTab(id)?.status).toBe("ready");
    expect(getTab(id)?.model).toEqual(model);
    // La session reste chiffrée par la suite.
    expect(resources(id).vault?.key).toBeDefined();
  });
});

describe("surveillance des onglets", () => {
  it("attend une pause pour écrire, et fait une seule copie de secours de l'original", async () => {
    const stop = startAutosave();
    try {
      const id = await open();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      addNote(id, "un");
      addNote(id, "deux");
      await vi.advanceTimersByTimeAsync(500);
      expect(fake.sessionFiles(id)).toEqual([]);
      await vi.advanceTimersByTimeAsync(1500);
      expect(meta(id).model.annotations).toHaveLength(2);
      expect(fake.backups).toEqual([PATH]);
      expect(getTab(id)?.backupFor).toBe(PATH);

      addNote(id, "trois");
      await vi.advanceTimersByTimeAsync(2000);
      expect(fake.backups).toEqual([PATH]);
      expect(meta(id).model.annotations).toHaveLength(3);
    } finally {
      stop();
    }
  });

  it("efface la session quand on revient à l'état enregistré", async () => {
    const stop = startAutosave();
    try {
      const id = await open();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      addNote(id, "un");
      await vi.advanceTimersByTimeAsync(2000);
      expect(fake.sessionFiles(id)).not.toEqual([]);
      useApp.getState().undo(id);
      await vi.advanceTimersByTimeAsync(2000);
      expect(fake.sessions.has(id)).toBe(false);
    } finally {
      stop();
    }
  });

  it("écrit tout de suite les sessions en attente avant une fermeture", async () => {
    const stop = startAutosave();
    try {
      const id = await open();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      addNote(id, "vite");
      await flushAll();
      expect(meta(id).model.annotations).toHaveLength(1);
    } finally {
      stop();
    }
  });

  it("oublie la session d'un onglet enregistré", async () => {
    const id = await open();
    addNote(id, "un");
    await persistSession(getTab(id)!);
    await sessionSaved(id);
    expect(fake.sessions.has(id)).toBe(false);
  });

  it("n'écrit rien pour un document ouvert sans modification", async () => {
    const stop = startAutosave();
    try {
      const id = await open();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await vi.advanceTimersByTimeAsync(3000);
      expect(fake.sessions.has(id)).toBe(false);
      expect(fake.backups).toEqual([]);
    } finally {
      stop();
    }
  });
});

describe("onglet détaché dans une nouvelle fenêtre", () => {
  it("confie la session (et la clé d'un document protégé) à la nouvelle fenêtre", async () => {
    const id = await open();
    const security = createSecurity({ userPassword: "pw", ownerPassword: "", allowed: ALL_PERMISSIONS });
    resources(id).vault = security;
    addNote(id, "suite");
    await detachTab(id);

    expect(getTab(id)).toBeUndefined();
    expect(fake.log).toContain(`openSessionWindow ${id}`);
    expect(fake.sessions.has(id)).toBe(true);
    expect(fake.keys.get(id)).toEqual(security.key);

    // La nouvelle fenêtre reprend la session sans redemander le mot de passe.
    expect(await restoreSession(id)).toBe(true);
    const tab = getTab(id)!;
    expect(tab.status).toBe("ready");
    expect((tab.model as DocModel).annotations).toHaveLength(1);
  });
});
