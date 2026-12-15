import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, degrees } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { makePdf, modelFor, openPdf, pageTexts } from "../../test/pdfFixtures";
import type { DocModel, FieldAnnotation, PageModel } from "../../state/types";
import { arrangeRect, cleanFieldName, fieldState, isUnchanged, labelToName, uniqueName } from "../forms/fields";
import { fieldFromWidget, toWidget, type FormWidget, type RawWidget } from "../forms/widgets";
import { blankModel, DEFAULT_NEW_DOCUMENT } from "../pages/newDocument";
import { duplicatePages } from "../pages/pageOps";
import { exportPdf, type ExportInput } from "./exportPdf";

function input(sources: Record<string, Uint8Array>, model: DocModel, extra: Partial<ExportInput["options"]> = {}): ExportInput {
  return { sources, baseKey: Object.keys(sources)[0] ?? null, model, assets: {}, options: { flatten: false, ...extra } };
}

let count = 0;
function field(pageId: string, patch: Partial<FieldAnnotation>): FieldAnnotation {
  return {
    id: `f${++count}`,
    pageId,
    type: "field",
    kind: "text",
    rect: { x: 100, y: 100, w: 160, h: 20 },
    rotation: 0,
    name: "Texte",
    size: 12,
    align: "left",
    color: "#111827",
    options: [],
    border: "#6b7280",
    background: null,
    ...patch,
  };
}

/** Champs d'un PDF tels que Goliath les relit avec PDF.js. */
async function widgets(bytes: Uint8Array, page: PageModel, index = 0): Promise<FormWidget[]> {
  const pdf = await openPdf(bytes);
  const raw = (await (await pdf.getPage(index + 1)).getAnnotations()) as unknown as RawWidget[];
  await pdf.loadingTask.destroy();
  return raw.flatMap((r) => toWidget(r, page) ?? []);
}

/** Reprend dans le calque les champs d'une page, comme le fait l'interface. */
function adopt(model: DocModel, list: FormWidget[], page = model.pages[0]): DocModel {
  return {
    ...model,
    annotations: [...model.annotations, ...list.map((w) => fieldFromWidget(w, page, `a-${w.id}`))],
    takenFields: [...(model.takenFields ?? []), ...list.map((w) => w.id)],
  };
}

const change = (model: DocModel, name: string, patch: Partial<FieldAnnotation>): DocModel => ({
  ...model,
  annotations: model.annotations.map((a) => (a.type === "field" && a.name === name ? { ...a, ...patch } : a)),
});

describe("champs de formulaire — création", () => {
  it("crée des champs de chaque type dans un document vierge, avec leur valeur", async () => {
    const model = blankModel(DEFAULT_NEW_DOCUMENT);
    const p = model.pages[0];
    model.annotations = [
      field(p.id, { name: "Nom", required: true, tooltip: "Votre nom", maxLen: 30, align: "center" }),
      field(p.id, { name: "Avis", rect: { x: 100, y: 130, w: 160, h: 60 }, multiline: true, size: 10 }),
      field(p.id, { kind: "checkbox", name: "Accord", rect: { x: 100, y: 200, w: 14, h: 14 } }),
      field(p.id, { kind: "radio", name: "Civilité", onValue: "Madame", rect: { x: 100, y: 230, w: 14, h: 14 } }),
      field(p.id, { kind: "radio", name: "Civilité", onValue: "Monsieur", rect: { x: 180, y: 230, w: 14, h: 14 } }),
      field(p.id, { kind: "combo", name: "Pays", options: ["France", " Belgique ", "", "France"], rect: { x: 100, y: 260, w: 120, h: 20 } }),
      field(p.id, { kind: "list", name: "Langues", options: ["Français", "Anglais", "Espagnol"], rect: { x: 100, y: 290, w: 120, h: 50 } }),
    ];
    model.formValues = { Nom: "Élodie", Accord: true, Civilité: "Monsieur", Pays: "Belgique", Langues: ["Anglais"] };
    const { bytes, warnings } = await exportPdf(input({}, model));
    expect(warnings).toEqual([]);

    const list = await widgets(bytes, p);
    const byName = (name: string) => list.filter((w) => w.fieldName === name);
    expect(list.map((w) => w.kind)).toEqual(["text", "text", "checkbox", "radio", "radio", "combo", "list"]);
    const [nom] = byName("Nom");
    expect(nom).toMatchObject({ initial: "Élodie", required: true, tooltip: "Votre nom", maxLen: 30, align: "center", fontSize: 12, color: "#111827", border: "#6b7280", background: null });
    expect(nom.rect.x).toBeCloseTo(100);
    expect(nom.rect.y).toBeCloseTo(100);
    expect(nom.rect.w).toBeCloseTo(160);
    expect(byName("Avis")[0].multiline).toBe(true);
    expect(byName("Accord")[0].initial).toBe(true);
    expect(byName("Civilité").map((w) => [w.onValue, w.initial])).toEqual([["Madame", "Monsieur"], ["Monsieur", "Monsieur"]]);
    expect(byName("Pays")[0]).toMatchObject({ initial: "Belgique", options: [{ value: "France", label: "France" }, { value: "Belgique", label: "Belgique" }] });
    expect(byName("Langues")[0].initial).toEqual(["Anglais"]);
  });

  it("garde les champs remplissables quand on aplatit les annotations, et les fond dans la page à l'impression", async () => {
    const model = blankModel(DEFAULT_NEW_DOCUMENT);
    model.annotations = [field(model.pages[0].id, { name: "Ville" })];
    model.formValues = { Ville: "Rouen" };
    const flat = await exportPdf(input({}, model, { flatten: true }));
    expect((await widgets(flat.bytes, model.pages[0])).map((w) => w.initial)).toEqual(["Rouen"]);
    const printed = await exportPdf(input({}, model, { flatten: true, flattenForms: true }));
    expect(await widgets(printed.bytes, model.pages[0])).toEqual([]);
    expect((await pageTexts(printed.bytes))[0]).toContain("Rouen");
  });

  it("réunit les champs de même nom et de même type, renomme en cas de conflit", async () => {
    const src = await makePdf(1);
    const doc = await PDFDocument.load(src);
    doc.getForm().createTextField("Nom").addToPage(doc.getPage(0), { x: 10, y: 10, width: 80, height: 16 });
    const bytes = await doc.save();
    const model = await modelFor(bytes);
    const p = model.pages[0];
    model.annotations = [
      field(p.id, { name: "Nom" }),
      field(p.id, { kind: "checkbox", name: "Nom", rect: { x: 10, y: 60, w: 12, h: 12 } }),
      field(p.id, { name: "adresse.ville", rect: { x: 10, y: 80, w: 100, h: 16 } }),
      field(p.id, { name: "adresse", rect: { x: 10, y: 110, w: 100, h: 16 } }),
    ];
    model.formValues = { Nom: "Durand", "adresse.ville": "Lyon" };
    const out = await PDFDocument.load((await exportPdf(input({ base: bytes }, model))).bytes);
    const form = out.getForm();
    expect(form.getFields().map((f) => f.getName()).sort()).toEqual(["Nom", "Nom 2", "adresse 2", "adresse.ville"]);
    expect(form.getTextField("Nom").acroField.getWidgets()).toHaveLength(2);
    expect(form.getTextField("Nom").getText()).toBe("Durand");
    expect(form.getTextField("adresse.ville").getText()).toBe("Lyon");
  });

  it("place les champs droits sur une page pivotée", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([400, 600]).setRotation(degrees(90));
    const bytes = await doc.save();
    const model = await modelFor(bytes);
    const p = model.pages[0];
    // Page tournée de 90° dans le fichier : l'espace de base est déjà celui de l'affichage.
    expect([p.width, p.height]).toEqual([600, 400]);
    model.annotations = [
      field(p.id, { name: "Droit", rect: { x: 50, y: 40, w: 120, h: 20 } }),
      field(p.id, { name: "Tourné", rect: { x: 250, y: 140, w: 120, h: 20 }, rotation: 270 }),
    ];
    const { bytes: out } = await exportPdf(input({ base: bytes }, model));
    const [droit, tourne] = await widgets(out, p);
    expect(droit.rotation).toBe(0);
    expect(droit.rect.x).toBeCloseTo(50);
    expect(droit.rect.w).toBeCloseTo(120);
    expect(tourne.rotation).toBe(270);
    expect(tourne.rect.h).toBeCloseTo(120);
    expect(fieldFromWidget(tourne, p, "x").rect.w).toBeCloseTo(120);
  });

  it("partage la valeur sur une page dupliquée, sans toucher au champ du fichier", async () => {
    const model = blankModel(DEFAULT_NEW_DOCUMENT);
    model.annotations = [field(model.pages[0].id, { name: "Nom" })];
    const { model: twice } = duplicatePages(model, [model.pages[0].id]);
    const doc = await PDFDocument.load((await exportPdf(input({}, { ...twice, formValues: { Nom: "Ali" } }))).bytes);
    expect(doc.getForm().getTextField("Nom").acroField.getWidgets()).toHaveLength(2);
  });
});

describe("champs de formulaire — modification d'un fichier existant", () => {
  async function source(): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 600]);
    const form = doc.getForm();
    const nom = form.createTextField("Nom");
    nom.setText("Durand");
    nom.addToPage(page, { x: 50, y: 500, width: 100, height: 18 });
    nom.acroField.dict.set(PDFName.of("AA"), doc.context.obj({ K: { S: "JavaScript", JS: PDFString.of("AFNumber_Keystroke(2)") } }));
    form.acroForm.dict.set(PDFName.of("CO"), doc.context.obj([nom.ref]));
    const ville = form.createTextField("Ville");
    ville.setText("Paris");
    ville.addToPage(page, { x: 50, y: 460, width: 100, height: 18 });
    const choix = form.createRadioGroup("Choix");
    for (const [i, o] of ["A", "B", "C"].entries()) choix.addOptionToPage(o, page, { x: 50 + 30 * i, y: 420, width: 12, height: 12 });
    choix.select("B");
    const pays = form.createDropdown("Pays");
    pays.acroField.setOptions([
      { value: PDFString.of("FR"), display: PDFString.of("France") },
      { value: PDFString.of("BE"), display: PDFString.of("Belgique") },
    ]);
    pays.addToPage(page, { x: 50, y: 380, width: 100, height: 18 });
    return doc.save();
  }

  it("ne réécrit pas les champs repris mais inchangés", async () => {
    const bytes = await source();
    const base = await modelFor(bytes);
    const model = adopt(base, await widgets(bytes, base.pages[0]));
    expect(model.annotations.every((a) => a.type === "field" && isUnchanged(a))).toBe(true);
    const before = await exportPdf(input({ base: bytes }, base));
    const after = await exportPdf(input({ base: bytes }, model));
    const names = async (b: Uint8Array) => (await PDFDocument.load(b)).getForm().getFields().map((f) => [f.getName(), f.ref.toString()]);
    expect(await names(after.bytes)).toEqual(await names(before.bytes));
  });

  it("déplace, renomme et garde la valeur, les actions et l'ordre de calcul", async () => {
    const bytes = await source();
    const base = await modelFor(bytes);
    let model = adopt(base, await widgets(bytes, base.pages[0]));
    model = change(model, "Nom", { name: "Montant", rect: { x: 200, y: 50, w: 90, h: 22 }, required: true });
    const out = (await exportPdf(input({ base: bytes }, model))).bytes;
    const list = await widgets(out, base.pages[0]);
    expect(list.map((w) => w.fieldName).sort()).toEqual(["Choix", "Choix", "Choix", "Montant", "Pays", "Ville"]);
    const montant = list.find((w) => w.fieldName === "Montant")!;
    expect(montant.initial).toBe("Durand");
    expect(montant.required).toBe(true);
    expect(montant.rect.x).toBeCloseTo(200);
    expect(montant.rect.y).toBeCloseTo(50);
    const doc = await PDFDocument.load(out);
    const acro = doc.getForm().getTextField("Montant").acroField;
    const js = acro.dict.lookup(PDFName.of("AA"), PDFDict).lookup(PDFName.of("K"), PDFDict).lookup(PDFName.of("JS"));
    expect((js as PDFString).asString()).toContain("AFNumber_Keystroke");
    expect(doc.getForm().acroForm.dict.lookup(PDFName.of("CO"))!.toString()).toContain(acro.ref.toString());
  });

  it("supprime un champ, ou un seul bouton d'un groupe", async () => {
    const bytes = await source();
    const base = await modelFor(bytes);
    const full = adopt(base, await widgets(bytes, base.pages[0]));
    const model = {
      ...full,
      annotations: full.annotations.filter((a) => !(a.type === "field" && (a.name === "Ville" || (a.name === "Choix" && a.onValue === "C")))),
    };
    const out = (await exportPdf(input({ base: bytes }, model))).bytes;
    const list = await widgets(out, base.pages[0]);
    expect(list.filter((w) => w.kind === "radio").map((w) => [w.onValue, w.initial])).toEqual([["A", "B"], ["B", "B"]]);
    expect(list.some((w) => w.fieldName === "Ville")).toBe(false);
    expect((await PDFDocument.load(out)).getForm().getFields().map((f) => f.getName()).sort()).toEqual(["Choix", "Nom", "Pays"]);
  });

  it("garde la valeur d'export d'une liste et affiche son libellé", async () => {
    const bytes = await source();
    const base = await modelFor(bytes);
    // Sans reprise : remplissage simple.
    const filled = (await exportPdf(input({ base: bytes }, { ...base, formValues: { Pays: "BE" } }))).bytes;
    const doc = await PDFDocument.load(filled);
    const v = doc.getForm().getDropdown("Pays").acroField.dict.lookup(PDFName.of("V"));
    expect((v as PDFString | PDFHexString).decodeText()).toBe("BE");
    const flat = (await exportPdf(input({ base: bytes }, { ...base, formValues: { Pays: "BE" } }, { flattenForms: true }))).bytes;
    expect((await pageTexts(flat))[0]).toContain("Belgique");
    // Avec reprise et ajout d'un choix.
    let model = adopt(base, await widgets(bytes, base.pages[0]));
    model = { ...change(model, "Pays", { options: ["France", "Belgique", "Suisse"] }), formValues: { Pays: "BE" } };
    const pays = (await widgets((await exportPdf(input({ base: bytes }, model))).bytes, base.pages[0])).find((w) => w.fieldName === "Pays")!;
    expect(pays.options).toEqual([{ value: "FR", label: "France" }, { value: "BE", label: "Belgique" }, { value: "Suisse", label: "Suisse" }]);
    expect(pays.initial).toBe("BE");
  });
});

describe("champs de formulaire — outils", () => {
  it("nettoie et numérote les noms", () => {
    expect(cleanFieldName("  Nom   de famille ")).toBe("Nom de famille");
    expect(cleanFieldName("..adresse. .ville.")).toBe("adresse.ville");
    const taken = new Set(["Texte", "Texte 2"]);
    expect(uniqueName("Texte", (n) => taken.has(n))).toBe("Texte 3");
    expect(uniqueName("Texte 2", (n) => taken.has(n))).toBe("Texte 3");
    expect(uniqueName("Ville", (n) => taken.has(n))).toBe("Ville");
  });

  it("tire un nom du libellé voisin", () => {
    expect(labelToName("Nom : ")).toBe("Nom");
    expect(labelToName("Nom : ________ Prénom :")).toBe("Prénom");
    expect(labelToName("• N° de téléphone*")).toBe("N° de téléphone");
    expect(labelToName("........")).toBe("");
    expect(labelToName("Je soussigné certifie sur l'honneur l'exactitude des renseignements").length).toBeLessThanOrEqual(40);
  });

  it("aligne les champs et reconnaît un champ changé", () => {
    expect(arrangeRect({ x: 5, y: 6, w: 7, h: 8 }, { x: 1, y: 2, w: 3, h: 4 }, "left")).toEqual({ x: 1, y: 6, w: 7, h: 8 });
    expect(arrangeRect({ x: 5, y: 6, w: 7, h: 8 }, { x: 1, y: 2, w: 3, h: 4 }, "width")).toEqual({ x: 5, y: 6, w: 3, h: 8 });
    const a = field("p", { name: "Nom" });
    const b = { ...a, adopted: { ref: "1R", state: fieldState(a) } };
    expect(isUnchanged(b)).toBe(true);
    expect(isUnchanged({ ...b, required: true })).toBe(false);
    expect(isUnchanged(a)).toBe(false);
  });
});
