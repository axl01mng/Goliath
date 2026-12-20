// @vitest-environment jsdom
/**
 * Commandes et raccourcis clavier : le menu natif, le clavier et les boutons passent tous par
 * `runCommand`. Un même raccourci peut arriver deux fois (menu natif puis clavier de la vue).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePdf } from "../../test/pdfFixtures";
import { fake } from "../../test/fakeBackend";
import { usePrefs } from "../../state/prefs";
import { disposeResources } from "../../state/registry";
import { activeTab, getTab, useApp } from "../../state/store";
import { useCompare } from "../compare/session";
import { removePages, runCommand } from "./commands";
import { openPath } from "./documents";
import { formatKeys, handleKeyDown, SHORTCUTS } from "./shortcuts";

vi.mock("./backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./backend")>()),
  backend: (await import("../../test/fakeBackend")).fake.backend,
}));
vi.mock("../viewer/pdfjs", () => import("../../test/fakePdfjs"));

async function open(pages = 3): Promise<string> {
  fake.files.set("C:/doc.pdf", await makePdf(pages));
  await openPath("C:/doc.pdf");
  return activeTab()!.id;
}

/** Touche pressée hors de tout champ de saisie. */
function press(key: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean; code?: string } = {}, target: EventTarget = document.body) {
  const event = new KeyboardEvent("keydown", { key, code: mods.code ?? "", ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: !!mods.meta, bubbles: true, cancelable: true });
  Object.defineProperty(event, "target", { value: target });
  handleKeyDown(event);
  return event;
}

beforeEach(() => {
  fake.reset();
  useApp.setState({ tabs: [], activeTabId: null, dialog: null, dialogStack: [], toasts: [], tool: "select", presentation: false });
  useCompare.setState({ session: null } as never);
});

afterEach(async () => {
  for (const tab of useApp.getState().tabs) await disposeResources(tab.id);
  vi.useRealTimers();
});

describe("runCommand", () => {
  it("ignore le doublon d'un raccourci reçu par le menu puis par le clavier", async () => {
    await open();
    runCommand("tool_cloud", "menu");
    expect(useApp.getState().tool).toBe("cloud");
    useApp.getState().setTool("select");
    runCommand("tool_cloud", "key");
    expect(useApp.getState().tool).toBe("select");
  });

  it("laisse passer une répétition volontaire de la même source", async () => {
    const id = await open();
    runCommand("zoom_in", "key");
    const once = getTab(id)!.view.zoom;
    runCommand("zoom_in", "key");
    expect(getTab(id)!.view.zoom).toBeGreaterThan(once);
  });

  it("n'active pas un outil d'annotation sur un document verrouillé", async () => {
    const id = await open();
    useApp.getState().updateTab(id, { locked: true, restrictions: 0 });
    runCommand("tool_ink");
    expect(useApp.getState().tool).toBe("select");
    // Les outils de consultation restent permis.
    runCommand("tool_hand");
    expect(useApp.getState().tool).toBe("hand");
  });

  it("ouvre les boîtes de dialogue sans document quand elles n'en ont pas besoin", () => {
    runCommand("new_document");
    expect(useApp.getState().dialog).toEqual({ type: "newDocument" });
    useApp.getState().closeDialog();
    runCommand("doc_properties");
    expect(useApp.getState().dialog).toBeNull();
  });

  it("ne touche pas au document caché par une comparaison", async () => {
    const id = await open();
    useCompare.setState({ session: {} } as never);
    runCommand("rotate_cw");
    expect(getTab(id)!.model.pages[0].rotation).toBe(0);
    useCompare.setState({ session: null } as never);
    runCommand("rotate_cw");
    expect(getTab(id)!.model.pages[0].rotation).toBe(90);
  });

  it("signale une commande inconnue sans planter", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    runCommand("n_existe_pas");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("refuse de supprimer toutes les pages, et propose d'annuler une suppression", async () => {
    const id = await open(2);
    removePages(id, getTab(id)!.model.pages.map((p) => p.id));
    expect(getTab(id)!.model.pages).toHaveLength(2);
    expect(useApp.getState().toasts.at(-1)?.kind).toBe("error");

    removePages(id, [getTab(id)!.model.pages[0].id]);
    expect(getTab(id)!.model.pages).toHaveLength(1);
    useApp.getState().toasts.at(-1)!.action!.run();
    expect(getTab(id)!.model.pages).toHaveLength(2);
  });
});

describe("raccourcis clavier", () => {
  it("choisit un outil d'une seule lettre, hors des champs de saisie", async () => {
    await open();
    press("h");
    expect(useApp.getState().tool).toBe("highlight");
    const input = document.createElement("input");
    press("p", {}, input);
    expect(useApp.getState().tool).toBe("highlight");
  });

  it("garde les raccourcis globaux dans un champ de saisie", async () => {
    await open();
    const input = document.createElement("input");
    const event = press("s", { ctrl: true }, input);
    expect(event.defaultPrevented).toBe(true);
  });

  it("n'envoie rien au document pendant qu'une boîte de dialogue est ouverte, sauf l'aide", async () => {
    await open();
    useApp.getState().openDialog({ type: "prefs" });
    press("h");
    expect(useApp.getState().tool).toBe("select");
    press("F1");
    expect(useApp.getState().dialog).toEqual({ type: "shortcuts" });
  });

  it("Échap repose l'outil, puis vide la sélection de pages", async () => {
    const id = await open();
    useApp.getState().setTool("ink");
    useApp.getState().updateTab(id, { selectedPages: [getTab(id)!.model.pages[0].id] });
    press("Escape");
    expect(useApp.getState().tool).toBe("select");
    expect(getTab(id)!.selectedPages).toHaveLength(1);
    press("Escape");
    expect(getTab(id)!.selectedPages).toHaveLength(0);
  });

  it("neutralise les raccourcis du navigateur intégré (recharger, imprimer la page web…)", () => {
    expect(press("F5").defaultPrevented).toBe(true);
    expect(press("j", { ctrl: true }).defaultPrevented).toBe(true);
    expect(press("b").defaultPrevented).toBe(false);
  });

  it("reconnaît Ctrl et + sur le pavé numérique ou avec Maj", async () => {
    const id = await open();
    const before = getTab(id)!.view.zoom;
    press("+", { ctrl: true, shift: true, code: "Equal" });
    expect(getTab(id)!.view.zoom).toBeGreaterThan(before);
  });

  it("a une combinaison et un libellé uniques pour chaque raccourci", () => {
    const seen = new Map<string, string>();
    for (const s of SHORTCUTS) {
      for (const k of s.keys) {
        if (k.includes(" ")) continue;
        expect(seen.get(k), `${k} : ${s.id} et ${seen.get(k)}`).toBeUndefined();
        seen.set(k, s.id);
      }
    }
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length);
  });

  it("affiche les touches à la française", () => {
    usePrefs.setState({ language: "fr" });
    expect(formatKeys("Mod+Shift+S")).toBe("Ctrl+Maj+S");
    expect(formatKeys("Escape")).toBe("Échap");
    expect(formatKeys("↑ ↓ ← →")).toBe("↑ ↓ ← →");
  });
});
