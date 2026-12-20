/**
 * Enregistrer, Enregistrer sous et ouverture des documents, de bout en bout : le vrai export
 * pdf-lib tourne (dans le fil principal, faute de worker sous Node), seules les commandes Rust
 * sont remplacées par un disque en mémoire.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePdf, pageAnnotations } from "../../test/pdfFixtures";
import { fake } from "../../test/fakeBackend";
import { disposeResources } from "../../state/registry";
import { activeTab, getTab, isDirty, useApp } from "../../state/store";
import type { NoteAnnotation, StampAnnotation } from "../../state/types";
import { DEFAULT_NEW_DOCUMENT } from "../pages/newDocument";
import { persistSession } from "./autosave";
import { addGeneratedPdf, closeTab, discardTab, newDocument, openPath, suggestedName } from "./documents";
import { saveAll, saveInPlace, saveTab } from "./save";

vi.mock("./backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./backend")>()),
  backend: (await import("../../test/fakeBackend")).fake.backend,
}));
vi.mock("../viewer/pdfjs", () => import("../../test/fakePdfjs"));

const PATH = "C:/Copies/Durand.pdf";

function note(pageId: string, text: string): NoteAnnotation {
  return { id: `n-${text}`, pageId, type: "note", at: { x: 40, y: 40 }, text, color: "#facc15" };
}

async function open(path = PATH, pages = 2): Promise<string> {
  if (!fake.files.has(path)) fake.files.set(path, await makePdf(pages));
  await openPath(path);
  const tab = activeTab();
  expect(tab?.status).toBe("ready");
  return tab!.id;
}

function addNote(tabId: string, text: string) {
  useApp.getState().edit(tabId, (m) => ({ ...m, annotations: [...m.annotations, note(m.pages[0].id, text)] }));
}

const toasts = () => useApp.getState().toasts.map((t) => `${t.kind}: ${t.message}`);

beforeEach(() => {
  fake.reset();
  useApp.setState({ tabs: [], activeTabId: null, dialog: null, dialogStack: [], toasts: [] });
  // Sous Node, l'export tourne sans worker : l'avertissement est attendu.
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  for (const tab of useApp.getState().tabs) await disposeResources(tab.id);
  vi.restoreAllMocks();
});

describe("Enregistrer", () => {
  it("fait une copie de secours de l'original, puis le remplace", async () => {
    const original = await makePdf(2);
    fake.files.set(PATH, original);
    const id = await open();
    addNote(id, "Très bien");

    expect(await saveTab(id)).toBe(true);
    const backup = fake.log.indexOf(`backupFile ${PATH}`);
    expect(backup).toBeGreaterThanOrEqual(0);
    expect(fake.log.indexOf(`savePdf ${PATH}`)).toBeGreaterThan(backup);
    expect(fake.files.get(PATH)).not.toEqual(original);
    const tab = getTab(id)!;
    expect(isDirty(tab)).toBe(false);
    expect(tab.backupFor).toBe(PATH);
    expect(toasts().some((t) => t.startsWith("success:") && t.includes("Durand.pdf"))).toBe(true);
  });

  it("garde les annotations modifiables : on les retrouve à la réouverture", async () => {
    const id = await open();
    addNote(id, "À revoir");
    expect(await saveTab(id)).toBe(true);
    await discardTab(id);

    // Les autres lecteurs voient une vraie note PDF…
    const [first] = await pageAnnotations(fake.files.get(PATH)!);
    expect(first.some((a) => a.subtype === "Text")).toBe(true);
    // … et Goliath la recrée dans son calque, modifiable.
    const again = await open();
    const annotations = getTab(again)!.model.annotations;
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toMatchObject({ type: "note", text: "À revoir" });
    expect(isDirty(getTab(again)!)).toBe(false);
  });

  it("supprime la sauvegarde automatique une fois le fichier écrit", async () => {
    const id = await open();
    addNote(id, "x");
    await persistSession(getTab(id)!);
    expect(fake.sessions.has(id)).toBe(true);
    await saveTab(id);
    expect(fake.sessions.has(id)).toBe(false);
  });

  it("retient l'état exporté, même si l'on a continué à modifier pendant l'écriture", async () => {
    const id = await open();
    addNote(id, "un");
    const saving = saveTab(id);
    addNote(id, "deux");
    expect(await saving).toBe(true);
    const tab = getTab(id)!;
    expect(tab.savedModel?.annotations).toHaveLength(1);
    expect(tab.model.annotations).toHaveLength(2);
    expect(isDirty(tab)).toBe(true);
  });

  it("n'enregistre pas deux fois en même temps", async () => {
    const id = await open();
    addNote(id, "un");
    const [a, b] = await Promise.all([saveTab(id), saveTab(id)]);
    expect([a, b]).toEqual([true, false]);
    expect(fake.log.filter((l) => l.startsWith("savePdf"))).toHaveLength(1);
  });

  it("signale un échec d'écriture et garde les modifications", async () => {
    const id = await open();
    addNote(id, "x");
    await persistSession(getTab(id)!);
    fake.failures.set("savePdf", () => new Error("disque plein"));
    expect(await saveTab(id)).toBe(false);
    expect(isDirty(getTab(id)!)).toBe(true);
    expect(fake.sessions.has(id)).toBe(true);
    expect(toasts().some((t) => t.startsWith("error:") && t.includes("disque plein"))).toBe(true);
  });

  it("enregistre quand même si la copie de secours échoue", async () => {
    const id = await open();
    addNote(id, "x");
    fake.failures.set("backupFile", () => new Error("pas de place"));
    expect(await saveTab(id)).toBe(true);
  });

  it("refuse d'écrire un document protégé que Goliath ne sait pas réécrire", async () => {
    const id = await open();
    useApp.getState().updateTab(id, { locked: true, restrictions: null });
    expect(await saveTab(id)).toBe(false);
    expect(fake.log.some((l) => l.startsWith("savePdf"))).toBe(false);
  });
});

describe("Enregistrer sous", () => {
  it("demande où écrire un nouveau document, et n'écrit rien si l'on annule", async () => {
    const id = newDocument(DEFAULT_NEW_DOCUMENT);
    addNote(id, "brouillon");
    expect(await saveTab(id)).toBe(false);
    expect(fake.files.size).toBe(0);

    fake.dialog.savePath = "C:/Docs/Fiche.pdf";
    expect(await saveTab(id)).toBe(true);
    const tab = getTab(id)!;
    expect(tab.filePath).toBe("C:/Docs/Fiche.pdf");
    expect(tab.title).toBe("Fiche.pdf");
    expect(fake.files.has("C:/Docs/Fiche.pdf")).toBe(true);
    // Rien à sauvegarder : il n'y avait pas d'original.
    expect(fake.backups).toEqual([]);
  });

  it("propose un autre emplacement quand le fichier est devenu en lecture seule", async () => {
    const id = await open();
    addNote(id, "x");
    fake.readOnly.add(PATH);
    fake.dialog.savePath = "C:/Copies/Durand (corrigé).pdf";
    expect(await saveTab(id)).toBe(true);
    expect(fake.log.some((l) => l.startsWith("savePdfDialog"))).toBe(true);
    expect(getTab(id)!.filePath).toBe("C:/Copies/Durand (corrigé).pdf");
    expect(getTab(id)!.readOnly).toBe(false);
  });

  it("ouvre directement la boîte de dialogue pour un fichier déjà en lecture seule", async () => {
    fake.files.set(PATH, await makePdf(1));
    fake.readOnly.add(PATH);
    const id = await open();
    expect(getTab(id)!.readOnly).toBe(true);
    addNote(id, "x");
    expect(await saveTab(id)).toBe(false);
    expect(fake.log.some((l) => l.startsWith("savePdfDialog"))).toBe(true);
    expect(fake.log.some((l) => l.startsWith("savePdf "))).toBe(false);
  });

  it("propose le nom du fichier", async () => {
    const id = await open("C:/Copies/Martin.PDF");
    expect(suggestedName(getTab(id)!)).toBe("Martin.pdf");
  });
});

describe("enregistrement de plusieurs onglets", () => {
  it("s'arrête au premier échec", async () => {
    const a = await open("C:/a.pdf");
    const b = await open("C:/b.pdf");
    addNote(a, "a");
    addNote(b, "b");
    fake.readOnly.add("C:/a.pdf");
    expect(await saveAll([a, b])).toBe(false);
    expect(fake.log.some((l) => l === "savePdf C:/b.pdf")).toBe(false);
  });

  it("enregistre une copie à sa place, sans boîte de dialogue ni repli", async () => {
    const id = await open();
    addNote(id, "x");
    fake.readOnly.add(PATH);
    expect(await saveInPlace(id)).toBe(false);
    expect(fake.log.some((l) => l.startsWith("savePdfDialog"))).toBe(false);
  });
});

describe("ouverture et fermeture", () => {
  it("active l'onglet déjà ouvert au lieu de relire le fichier", async () => {
    const id = await open();
    await open();
    expect(useApp.getState().tabs).toHaveLength(1);
    expect(useApp.getState().activeTabId).toBe(id);
    expect(fake.log.filter((l) => l === `readPdf ${PATH}`)).toHaveLength(1);
  });

  it("explique pourquoi un fichier ne s'ouvre pas", async () => {
    await openPath("C:/absent.pdf");
    expect(activeTab()?.status).toBe("error");
    expect(activeTab()?.error?.code).toBe("NOT_FOUND");

    fake.files.set("C:/abime.pdf", new TextEncoder().encode("%PDF-1.7\nn'importe quoi"));
    await openPath("C:/abime.pdf");
    expect(activeTab()?.status).toBe("error");
    expect(activeTab()?.error?.code).toBe("CORRUPT");
  });

  it("demande confirmation avant de fermer un document modifié", async () => {
    const id = await open();
    addNote(id, "x");
    await closeTab(id);
    expect(getTab(id)).toBeDefined();
    expect(useApp.getState().dialog).toEqual({ type: "closeTab", tabId: id });
  });

  it("ferme sans question un document intact, et efface sa session", async () => {
    const id = await open();
    await closeTab(id);
    expect(getTab(id)).toBeUndefined();
    expect(fake.log).toContain(`autosave.remove ${id}`);
  });

  it("ajoute des pages produites par Goliath à la place voulue", async () => {
    const id = await open(PATH, 2);
    const { tabId, pages } = await addGeneratedPdf(await makePdf(3), "Photos", id, { at: 1 });
    expect(tabId).toBe(id);
    expect(pages).toBe(3);
    const model = getTab(id)!.model;
    expect(model.pages.map((p) => p.source === "base")).toEqual([true, false, false, false, true]);
  });

  it("refuse d'ajouter des pages à un document verrouillé", async () => {
    const id = await open();
    useApp.getState().updateTab(id, { locked: true });
    await expect(addGeneratedPdf(await makePdf(1), "Photos", id)).rejects.toThrow();
    expect(getTab(id)!.model.pages).toHaveLength(2);
  });

  it("retrouve le barème et les notes d'une copie corrigée", async () => {
    const id = await open();
    useApp.getState().edit(id, (m) => {
      const stamp: StampAnnotation = { id: "g", pageId: m.pages[0].id, type: "stamp", rect: { x: 300, y: 20, w: 80, h: 30 }, rotation: 0, preset: "grade", label: "15/20", color: "#dc2626", opacity: 1, grade: "total" };
      return { ...m, annotations: [stamp], grading: { rows: [{ id: "q1", label: "Exercice 1", max: 20, points: 15 }], outOf: null, step: 0.5 } };
    });
    expect(await saveTab(id)).toBe(true);
    await discardTab(id);
    const again = await open();
    const model = getTab(again)!.model;
    expect(model.grading?.rows).toEqual([{ id: "q1", label: "Exercice 1", max: 20, points: 15 }]);
    expect(model.annotations[0]).toMatchObject({ type: "stamp", grade: "total" });
  });
});
