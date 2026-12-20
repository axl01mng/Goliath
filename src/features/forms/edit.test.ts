/**
 * Préparation d'un formulaire dans un onglet : création des champs, reprise des champs du
 * fichier, renommage, groupes de boutons radio et alignement. Les fonctions pures et l'export
 * sont testés dans `export/formFields.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFormPdf, makePdf } from "../../test/pdfFixtures";
import { fake } from "../../test/fakeBackend";
import { usePrefs } from "../../state/prefs";
import { disposeResources, resources } from "../../state/registry";
import { activeTab, getTab, isDirty, useApp } from "../../state/store";
import type { FieldAnnotation, FieldKind, Tab } from "../../state/types";
import { AnnotationMode } from "../viewer/pdfjs";
import { openPath } from "../system/documents";
import { adoptFields, arrangeFields, createField, newRadioGroup, renameChoice, renameField } from "./edit";
import { fieldsOf } from "./fields";
import { fieldRenderMode, loadFileFields, nameInFile } from "./forms";

vi.mock("../system/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../system/backend")>()),
  backend: (await import("../../test/fakeBackend")).fake.backend,
}));
vi.mock("../viewer/pdfjs", () => import("../../test/fakePdfjs"));

async function open(bytes: Uint8Array, path = "C:/Formulaire.pdf"): Promise<string> {
  fake.files.set(path, bytes);
  await openPath(path);
  const tab = activeTab();
  expect(tab?.status).toBe("ready");
  return tab!.id;
}

const tab = (id: string): Tab => getTab(id)!;
const fields = (id: string): FieldAnnotation[] => fieldsOf(tab(id).model);
const noLabel = { own: "", group: "" };

function add(id: string, kind: FieldKind, labels = noLabel, at = { x: 100, y: 100 }) {
  createField(id, tab(id).model.pages[0], kind, at, null, labels);
  return fields(id).at(-1)!;
}

beforeEach(() => {
  // Noms par défaut des champs en français, quelle que soit la langue de la machine.
  usePrefs.setState({ language: "fr" });
  fake.reset();
  useApp.setState({ tabs: [], activeTabId: null, dialog: null, dialogStack: [], toasts: [] });
});

afterEach(async () => {
  for (const t of useApp.getState().tabs) await disposeResources(t.id);
});

describe("création de champs", () => {
  it("nomme un champ d'après son libellé, et numérote les doublons", async () => {
    const id = await open(await makePdf(1));
    expect(add(id, "text", { own: "Nom", group: "" }).name).toBe("Nom");
    expect(add(id, "text", { own: "Nom", group: "" }).name).toBe("Nom 2");
    expect(add(id, "text").name).toBe("Texte");
    // Le nouveau champ est sélectionné, et sa création s'annule.
    expect(tab(id).selection).toEqual([fields(id).at(-1)!.id]);
    useApp.getState().undo(id);
    expect(fields(id)).toHaveLength(2);
  });

  it("évite les noms des champs déjà présents dans le fichier", async () => {
    const id = await open(await makeFormPdf(1));
    await loadFileFields(id);
    expect(add(id, "text", { own: "nom", group: "" }).name).toBe("nom 2");
  });

  it("propose des choix dans une liste, et une valeur pour chaque bouton radio", async () => {
    const id = await open(await makePdf(1));
    expect(add(id, "combo").options).toEqual(["Choix 1", "Choix 2", "Choix 3"]);
    const radio = add(id, "radio", { own: "Oui", group: "Réponse" });
    expect(radio.name).toBe("Réponse");
    expect(radio.onValue).toBe("Oui");
  });

  it("ajoute un bouton radio au groupe sélectionné", async () => {
    const id = await open(await makePdf(1));
    const first = add(id, "radio", { own: "Oui", group: "Réponse" });
    useApp.getState().updateTab(id, { selection: [first.id] });
    const second = add(id, "radio", { own: "Oui", group: "Autre question" }, { x: 140, y: 100 });
    expect(second.name).toBe("Réponse");
    // Deux boutons d'un groupe n'ont jamais la même valeur.
    expect(second.onValue).toBe("Oui 2");
    // Il prend la taille du bouton précédent.
    expect(second.rect.w).toBe(first.rect.w);
  });

  it("reprend l'aspect du dernier champ du même type", async () => {
    const id = await open(await makePdf(1));
    const first = add(id, "text");
    useApp.getState().edit(id, (m) => ({ ...m, annotations: m.annotations.map((a) => (a.id === first.id ? { ...a, color: "#1d4ed8", border: null } : a)) }));
    const second = add(id, "text", noLabel, { x: 100, y: 200 });
    expect(second.color).toBe("#1d4ed8");
    expect(second.border).toBeNull();
  });
});

describe("renommage", () => {
  it("garde la valeur saisie sous le nouveau nom", async () => {
    const id = await open(await makePdf(1));
    const field = add(id, "text", { own: "Nom", group: "" });
    useApp.getState().edit(id, (m) => ({ ...m, formValues: { Nom: "Durand" } }));
    renameField(id, field.id, "  Nom   de famille ");
    expect(fields(id)[0].name).toBe("Nom de famille");
    expect(tab(id).model.formValues).toEqual({ "Nom de famille": "Durand" });
  });

  it("renomme tout le groupe d'un bouton radio", async () => {
    const id = await open(await makePdf(1));
    const a = add(id, "radio", { own: "Oui", group: "Q1" });
    useApp.getState().updateTab(id, { selection: [a.id] });
    add(id, "radio", { own: "Non", group: "" }, { x: 140, y: 100 });
    renameField(id, a.id, "Question 1");
    expect(fields(id).map((f) => f.name)).toEqual(["Question 1", "Question 1"]);
  });

  it("numérote un nom déjà pris par un champ d'un autre type", async () => {
    const id = await open(await makePdf(1));
    add(id, "checkbox", { own: "Accord", group: "" });
    const text = add(id, "text", { own: "Texte", group: "" }, { x: 100, y: 200 });
    renameField(id, text.id, "Accord");
    expect(fields(id)[1].name).toBe("Accord 2");
  });

  it("ignore un nom vide ou inchangé", async () => {
    const id = await open(await makePdf(1));
    const field = add(id, "text", { own: "Nom", group: "" });
    const before = tab(id).model;
    renameField(id, field.id, " . ");
    renameField(id, field.id, "Nom");
    expect(tab(id).model).toBe(before);
  });

  it("change la valeur d'un bouton radio, et la sélection suit", async () => {
    const id = await open(await makePdf(1));
    const yes = add(id, "radio", { own: "Oui", group: "Q" });
    useApp.getState().edit(id, (m) => ({ ...m, formValues: { Q: "Oui" } }));
    renameChoice(id, yes.id, "Vrai");
    expect(fields(id)[0].onValue).toBe("Vrai");
    expect(tab(id).model.formValues).toEqual({ Q: "Vrai" });
    // « Off » est réservé par la norme PDF (bouton décoché).
    renameChoice(id, yes.id, "Off");
    expect(fields(id)[0].onValue).toBe("Off 2");
  });

  it("sépare des boutons radio dans un nouveau groupe", async () => {
    const id = await open(await makePdf(1));
    const a = add(id, "radio", { own: "A", group: "Q" });
    useApp.getState().updateTab(id, { selection: [a.id] });
    const b = add(id, "radio", { own: "B", group: "" }, { x: 140, y: 100 });
    newRadioGroup(id, [b.id]);
    const [first, second] = fields(id);
    expect(first.name).toBe("Q");
    expect(second.name).toBe("Groupe");
  });
});

describe("alignement", () => {
  it("aligne et met à la taille du premier champ sélectionné", async () => {
    const id = await open(await makePdf(1));
    const a = add(id, "text", noLabel, { x: 50, y: 50 });
    const b = add(id, "text", noLabel, { x: 120, y: 200 });
    arrangeFields(id, [a.id, b.id], "left");
    arrangeFields(id, [a.id, b.id], "width");
    const [first, second] = fields(id);
    expect(second.rect.x).toBe(first.rect.x);
    expect(second.rect.w).toBe(first.rect.w);
    expect(second.rect.y).not.toBe(first.rect.y);
  });
});

describe("champs du fichier", () => {
  it("liste les champs du fichier par nom", async () => {
    const id = await open(await makeFormPdf(2));
    const names = await loadFileFields(id);
    expect([...names.keys()].sort()).toEqual(["accord", "choix", "nom", "pays", "remarque"]);
    expect(nameInFile(id, "nom", [])).toBe("text");
    expect(nameInFile(id, "accord", [])).toBe("checkbox");
    expect(nameInFile(id, "choix", [])).toBe("radio");
    expect(nameInFile(id, "pays", [])).toBe("combo");
    expect(nameInFile(id, "absent", [])).toBeUndefined();
  });

  it("reprend un champ dans le calque sans modifier le document", async () => {
    const id = await open(await makeFormPdf(2));
    const refs = await adoptFields(id, ["nom", "choix"]);
    // Le champ texte et les deux boutons radio.
    expect(refs.size).toBe(3);
    const adopted = fields(id);
    expect(adopted.map((f) => f.name).sort()).toEqual(["choix", "choix", "nom"]);
    expect(adopted.every((f) => f.adopted)).toBe(true);
    expect(tab(id).model.takenFields).toHaveLength(3);
    // Rien à enregistrer, rien à annuler.
    expect(isDirty(tab(id))).toBe(false);
    expect(tab(id).past).toHaveLength(0);
    // Un champ repris n'est plus compté comme champ du fichier.
    expect(nameInFile(id, "nom", tab(id).model.takenFields)).toBeUndefined();
    // Le reprendre une seconde fois ne le duplique pas.
    await adoptFields(id, ["nom"]);
    expect(fields(id)).toHaveLength(3);
  });

  it("masque dans le rendu de PDF.js les champs repris, et les rend s'ils sont rendus", async () => {
    const id = await open(await makeFormPdf(1));
    const base = resources(id).baseKey!;
    expect(fieldRenderMode(id, base, [])).toBe(AnnotationMode.ENABLE);
    await adoptFields(id, ["nom"]);
    expect(fieldRenderMode(id, base, tab(id).model.takenFields)).toBe(AnnotationMode.ENABLE_STORAGE);
    expect(resources(id).hiddenFields?.size).toBe(1);
    expect(fieldRenderMode(id, base, [])).toBe(AnnotationMode.ENABLE);
    expect(resources(id).hiddenFields?.size).toBe(0);
  });

  it("ne reprend rien dans un document verrouillé", async () => {
    const id = await open(await makeFormPdf(1));
    useApp.getState().updateTab(id, { locked: true });
    expect((await adoptFields(id, ["nom"])).size).toBe(0);
    expect(fields(id)).toEqual([]);
  });
});
