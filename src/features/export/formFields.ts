/**
 * Écriture des champs de formulaire du calque : création de vrais champs AcroForm, et
 * reconstruction des champs du fichier que l'utilisateur a modifiés ou supprimés.
 */
import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFTextField,
  TextAlignment,
  degrees,
  rgb,
  type Color,
  type PDFDocument,
  type PDFField,
  type PDFForm,
  type PDFObject,
  type PDFPage,
  type PDFWidgetAnnotation,
  type Rotation as PDFRotation,
} from "pdf-lib";
import { hexToRgb01 } from "../../lib/color";
import type { DocModel, FieldAnnotation, FieldKind, FormValue, PageModel } from "../../state/types";
import { cleanFieldName, fieldsOf, isChoice, isUnchanged, uniqueName } from "../forms/fields";
import { pageMatrix, rectToPdf, rotatedBounds } from "./coords";
import { pruneOrphanFields } from "./fields";

/** Drapeaux de champ (ISO 32000, tableaux 221 à 230) que Goliath gère lui-même. */
const READ_ONLY = 1 << 0;
const REQUIRED = 1 << 1;
const MULTILINE = 1 << 12;
const COMBO = 1 << 17;
const RADIO = 1 << 15;
const PUSH_BUTTON = 1 << 16;
const MANAGED = READ_ONLY | REQUIRED | MULTILINE | COMBO | RADIO | PUSH_BUTTON;

/** Méthodes de pdf-lib qui existent mais ne sont pas déclarées publiques. */
interface FieldInternals {
  createWidget(options: {
    x: number;
    y: number;
    width: number;
    height: number;
    textColor?: Color;
    backgroundColor?: Color;
    borderColor?: Color;
    borderWidth: number;
    rotate: PDFRotation;
    page: PDFRef;
  }): PDFWidgetAnnotation;
  updateWidgetAppearance(widget: PDFWidgetAnnotation, onValue: PDFName): void;
}

const internals = (field: PDFField) => field as unknown as FieldInternals;

const color = (hex: string): Color => {
  const c = hexToRgb01(hex);
  return rgb(c.r, c.g, c.b);
};

function kindOf(field: PDFField): FieldKind | null {
  if (field instanceof PDFTextField) return "text";
  if (field instanceof PDFCheckBox) return "checkbox";
  if (field instanceof PDFRadioGroup) return "radio";
  if (field instanceof PDFDropdown) return "combo";
  if (field instanceof PDFOptionList) return "list";
  return null;
}

function createField(form: PDFForm, kind: FieldKind, name: string): PDFField {
  switch (kind) {
    case "text":
      return form.createTextField(name);
    case "checkbox":
      return form.createCheckBox(name);
    case "radio":
      return form.createRadioGroup(name);
    case "combo":
      return form.createDropdown(name);
    case "list":
      return form.createOptionList(name);
  }
}

/** Référence telle que PDF.js l'écrit : « 12R » ou « 12R3 ». */
export function parseRef(id: string): PDFRef | null {
  const m = /^(\d+)R(\d*)$/.exec(id);
  return m ? PDFRef.of(Number(m[1]), m[2] ? Number(m[2]) : 0) : null;
}

/** Ce que Goliath ne gère pas dans un champ, et qu'il faut garder quand on le réécrit. */
interface Kept {
  fieldRef: PDFRef;
  flags: number;
  field: Map<string, PDFObject>;
  widgets: Map<string, Map<string, PDFObject>>;
}

const FIELD_KEYS = ["AA", "TM", "DV"];
const WIDGET_KEYS = ["A", "AA", "F", "H"];

const pick = (dict: PDFDict, keys: string[]) => {
  const out = new Map<string, PDFObject>();
  for (const key of keys) {
    const value = dict.get(PDFName.of(key));
    if (value) out.set(key, value);
  }
  return out;
};

function keepUnmanaged(doc: PDFDocument, field: PDFField): Kept {
  const widgets = new Map<string, Map<string, PDFObject>>();
  for (const w of field.acroField.getWidgets()) {
    const ref = doc.context.getObjectRef(w.dict);
    // Champ et widget confondus : les actions restent sur le champ.
    if (ref) widgets.set(ref.toString(), pick(w.dict, w.dict === field.acroField.dict ? ["A", "F", "H"] : WIDGET_KEYS));
  }
  return { fieldRef: field.ref, flags: field.acroField.getFlags(), field: pick(field.acroField.dict, FIELD_KEYS), widgets };
}

/** Retire des pages les widgets indiqués, puis de l'AcroForm les champs devenus vides. */
function detachWidgets(doc: PDFDocument, refs: Set<string>) {
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const ref = annots.get(i);
      if (ref instanceof PDFRef && refs.has(ref.toString())) annots.remove(i);
    }
  }
  pruneOrphanFields(doc);
}

/** Boîte et rotation d'un champ dans l'espace de la page PDF. */
function placement(a: FieldAnnotation, page: PageModel) {
  const [x0, y0, x1, y1] = rectToPdf(pageMatrix(page), rotatedBounds(a.rect, a.rotation));
  // /MK /R tourne dans le sens inverse des aiguilles d'une montre, dans la page non pivotée.
  const angle = (((page.baseRotation - a.rotation) % 360) + 360) % 360;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0, angle };
}

function addToPage(page: PDFPage, ref: PDFRef) {
  // Pas de page.node.addAnnot : il « normalise » la page à chaque enregistrement.
  const annots = page.node.Annots();
  if (annots) annots.push(ref);
  else page.node.set(PDFName.of("Annots"), page.doc.context.obj([ref]));
  // Ordre de tabulation : de haut en bas et de gauche à droite.
  if (!page.node.get(PDFName.of("Tabs"))) page.node.set(PDFName.of("Tabs"), PDFName.of("R"));
}

function addWidget(doc: PDFDocument, field: PDFField, a: FieldAnnotation, page: PDFPage, model: PageModel, kept?: Map<string, PDFObject>) {
  const box = placement(a, model);
  const widget = internals(field).createWidget({
    x: 0,
    y: 0,
    width: box.width,
    height: box.height,
    backgroundColor: a.background ? color(a.background) : undefined,
    borderColor: a.border ? color(a.border) : undefined,
    borderWidth: a.border ? 1 : 0,
    rotate: degrees(box.angle),
    page: page.ref,
  });
  widget.setRectangle({ x: box.x, y: box.y, width: box.width, height: box.height });
  const c = hexToRgb01(a.color);
  widget.setDefaultAppearance(`/Helv ${a.size} Tf ${c.r} ${c.g} ${c.b} rg`);
  for (const [key, value] of kept ?? []) widget.dict.set(PDFName.of(key), value);
  // Répétée sur le widget : certains lecteurs, dont PDF.js, ne la cherchent pas sur le champ.
  if (a.tooltip?.trim()) widget.dict.set(PDFName.of("TU"), PDFHexString.fromText(a.tooltip.trim()));
  const ref = doc.context.register(widget.dict);
  if (field instanceof PDFRadioGroup) {
    const state = field.acroField.addWidgetWithOpt(ref, PDFHexString.fromText(a.onValue || a.name), !field.isMutuallyExclusive());
    widget.setAppearanceState(PDFName.of("Off"));
    internals(field).updateWidgetAppearance(widget, state);
  } else {
    (field as PDFTextField).acroField.addWidget(ref);
    if (field instanceof PDFCheckBox) {
      widget.setAppearanceState(PDFName.of("Off"));
      internals(field).updateWidgetAppearance(widget, PDFName.of(a.onValue && a.onValue !== "Off" ? a.onValue : "Yes"));
    }
  }
  addToPage(page, ref);
}

const ALIGNMENT = { left: TextAlignment.Left, center: TextAlignment.Center, right: TextAlignment.Right };

/** Réglages communs à tous les widgets d'un champ. */
function configure(field: PDFField, a: FieldAnnotation, kept?: Kept) {
  const acro = field.acroField;
  const own = acro.getFlags() & (RADIO | PUSH_BUTTON | COMBO);
  acro.setFlags(
    own |
      (a.required ? REQUIRED : 0) |
      (a.readOnly ? READ_ONLY : 0) |
      (a.kind === "text" && a.multiline ? MULTILINE : 0) |
      ((kept?.flags ?? acro.getFlags()) & ~MANAGED),
  );
  for (const [key, value] of kept?.field ?? []) acro.dict.set(PDFName.of(key), value);
  if (a.tooltip?.trim()) acro.dict.set(PDFName.of("TU"), PDFHexString.fromText(a.tooltip.trim()));
  if (field instanceof PDFTextField) {
    field.setAlignment(ALIGNMENT[a.align]);
    if (a.maxLen && a.maxLen > 0) acro.dict.set(PDFName.of("MaxLen"), PDFNumber.of(Math.round(a.maxLen)));
  }
  const c = hexToRgb01(a.color);
  acro.setDefaultAppearance(`/Helv ${a.size} Tf ${c.r} ${c.g} ${c.b} rg`);
}

/** Choix d'une liste, sans lignes vides ni doublons. */
function optionsOf(list: FieldAnnotation[]): string[] {
  return [...new Set(list.flatMap((a) => a.options.map((o) => o.trim())).filter(Boolean))];
}

function updateAppearances(form: PDFForm, field: PDFField) {
  const font = form.getDefaultFont();
  if (field instanceof PDFTextField || field instanceof PDFDropdown || field instanceof PDFOptionList) {
    field.updateAppearances(font);
    // La police des champs doit figurer dans les ressources du formulaire pour que les autres
    // lecteurs puissent la réutiliser pendant la saisie.
    const dict = form.acroForm.dict;
    const ctx = dict.context;
    let dr = dict.lookupMaybe(PDFName.of("DR"), PDFDict);
    if (!dr) dict.set(PDFName.of("DR"), (dr = ctx.obj({}) as PDFDict));
    let fonts = dr.lookupMaybe(PDFName.of("Font"), PDFDict);
    if (!fonts) dr.set(PDFName.of("Font"), (fonts = ctx.obj({}) as PDFDict));
    fonts.set(PDFName.of(font.name), font.ref);
    if (!fonts.get(PDFName.of("Helv"))) fonts.set(PDFName.of("Helv"), font.ref);
  }
}

/** Met à jour l'ordre de calcul (/CO) après la réécriture d'un champ. */
function replaceInCalculationOrder(form: PDFForm, from: PDFRef, to: PDFRef | null) {
  const order = form.acroForm.dict.lookupMaybe(PDFName.of("CO"), PDFArray);
  if (!order) return;
  for (let i = order.size() - 1; i >= 0; i--) {
    if (order.get(i) !== from) continue;
    if (to) order.set(i, to);
    else order.remove(i);
  }
}

/**
 * Écrit les champs du calque dans le document, dont les pages sont déjà en place.
 * Renvoie les valeurs à appliquer aux champs écrits (par nom).
 */
export function writeFields(doc: PDFDocument, model: DocModel, pages: PDFPage[], warnings: Set<string>): Record<string, FormValue> {
  const fields = fieldsOf(model);
  const taken = new Set((model.takenFields ?? []).flatMap((id) => parseRef(id)?.toString() ?? []));
  if (!fields.length && !taken.size) return {};
  const form = doc.getForm();
  const pageIndex = new Map(model.pages.map((p, i) => [p.id, i]));
  const originOf = (a: FieldAnnotation) => (a.adopted ? parseRef(a.adopted.ref)?.toString() : undefined);

  // 1. Champs du fichier repris dans le calque : seuls ceux qui ont changé sont réécrits.
  const untouched = new Set<string>();
  const keptByOrigin = new Map<string, Kept>();
  if (taken.size) {
    const byOrigin = new Map<string, FieldAnnotation>();
    for (const a of fields) {
      const origin = originOf(a);
      if (origin && pageIndex.has(a.pageId) && !byOrigin.has(origin)) byOrigin.set(origin, a);
    }
    const detached = new Set<string>();
    for (const field of form.getFields()) {
      const refs = field.acroField
        .getWidgets()
        .flatMap((w) => doc.context.getObjectRef(w.dict)?.toString() ?? [])
        .filter((ref) => taken.has(ref));
      if (!refs.length) continue;
      const list = refs.map((ref) => byOrigin.get(ref));
      if (list.every((a) => a && isUnchanged(a))) {
        for (const a of list) untouched.add(a!.id);
        continue;
      }
      const kept = keepUnmanaged(doc, field);
      for (const ref of refs) {
        detached.add(ref);
        keptByOrigin.set(ref, kept);
      }
    }
    if (detached.size) detachWidgets(doc, detached);
  }

  // 2. Création, un champ par nom (plusieurs widgets de même nom partagent leur valeur).
  const groups = new Map<string, FieldAnnotation[]>();
  for (const a of fields) {
    if (untouched.has(a.id) || !pageIndex.has(a.pageId)) continue;
    const key = `${a.kind}|${cleanFieldName(a.name)}`;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  const values: Record<string, FormValue> = {};
  const rewritten = new Map<PDFRef, PDFRef>();
  for (const list of groups.values()) {
    const first = list[0];
    const wanted = cleanFieldName(first.name) || first.kind;
    const keptRef = list.map(originOf).find((ref) => ref && keptByOrigin.has(ref));
    const kept = keptRef ? keptByOrigin.get(keptRef) : undefined;
    let field = form.getFieldMaybe(wanted);
    let name = wanted;
    if (!field || kindOf(field) !== first.kind) {
      // Nom déjà pris par un champ d'un autre type, ou par un groupe de champs.
      const refused = new Set<string>();
      field = undefined;
      for (let attempt = 0; !field && attempt < 50; attempt++) {
        name = uniqueName(wanted, (n) => refused.has(n) || !!form.getFieldMaybe(n));
        try {
          field = createField(form, first.kind, name);
        } catch {
          refused.add(name);
        }
      }
      if (!field) {
        warnings.add("form");
        continue;
      }
      configure(field, first, kept);
      if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
        const codes = Object.assign({}, ...list.map((a) => a.optionValues)) as Record<string, string>;
        field.acroField.setOptions(optionsOf(list).map((o) => ({ value: PDFHexString.fromText(codes[o] ?? o), display: PDFHexString.fromText(o) })));
      }
    }
    for (const a of list) {
      const i = pageIndex.get(a.pageId)!;
      const origin = originOf(a);
      addWidget(doc, field, a, pages[i], model.pages[i], origin ? kept?.widgets.get(origin) : undefined);
    }
    if (kept) rewritten.set(kept.fieldRef, field.ref);
    try {
      updateAppearances(form, field);
    } catch (err) {
      // Texte impossible à écrire avec la police du formulaire : voir l'enregistrement final.
      console.warn("Apparence du champ non créée", err);
      warnings.add("form");
    }
    const value = model.formValues[first.name] ?? list.find((a) => a.initial !== undefined)?.initial;
    if (value !== undefined && !(isChoice(first.kind) && value === "")) values[name] = value;
  }
  for (const kept of new Set(keptByOrigin.values())) replaceInCalculationOrder(form, kept.fieldRef, rewritten.get(kept.fieldRef) ?? null);
  return values;
}
