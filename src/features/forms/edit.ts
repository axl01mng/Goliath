/**
 * Préparation d'un formulaire : création de champs, reprise des champs du fichier pour les
 * modifier, renommage et alignement. Tout est annulable.
 */
import { t } from "../../i18n";
import { CSS_UNITS, baseToDisplay, rectFromPoints } from "../../lib/geometry";
import { uid } from "../../lib/id";
import { getTab, useApp } from "../../state/store";
import { resources } from "../../state/registry";
import type { FieldAnnotation, FieldKind, PageModel, Point, Rect, Tab } from "../../state/types";
import { addAnnotation, boxFromDisplayCorner, keepInPage, newAnnotationBase, updateAnnotations, uprightRotation } from "../annotations/actions";
import { arrangeRect, cleanFieldName, DEFAULT_SIZES, fieldsOf, isField, isToggle, labelToName, uniqueName, type Arrange } from "./fields";
import { loadFileFields, nameInFile, pageWidgets } from "./forms";
import { fieldFromWidget } from "./widgets";

/** Nom déjà utilisé, par un champ du calque ou par un champ du fichier. */
function nameTaken(tab: Tab, name: string, except?: ReadonlySet<string>): boolean {
  return fieldsOf(tab.model).some((a) => a.name === name && !except?.has(a.id)) || !!nameInFile(tab.id, name, tab.model.takenFields);
}

/** Dernier champ du même type : un nouveau champ reprend son aspect. */
function lastLike(tab: Tab, kind: FieldKind): FieldAnnotation | undefined {
  return fieldsOf(tab.model).filter((a) => a.kind === kind).pop();
}

/** Libellés imprimés à côté d'un champ : le sien, et celui du groupe pour un bouton radio. */
export interface NearbyLabels {
  own: string;
  group: string;
}

/** Ajoute un champ. `rect` null : champ de taille standard posé au point `at`. */
export function createField(tabId: string, page: PageModel, kind: FieldKind, at: Point, rect: Rect | null, labels: NearbyLabels) {
  const tab = getTab(tabId);
  if (!tab) return;
  const label = labels.own;
  const rotation = uprightRotation(page);
  const like = lastLike(tab, kind);
  const toggle = isToggle(kind);
  // Un bouton radio créé alors qu'un autre est sélectionné rejoint son groupe.
  const group = kind === "radio" ? fieldsOf(tab.model).find((a) => a.kind === "radio" && tab.selection.includes(a.id)) : undefined;
  let box = rect;
  if (!box) {
    const size = toggle && like ? { w: like.rect.w, h: like.rect.h } : DEFAULT_SIZES[kind];
    box = toggle ? { x: at.x - size.w / 2, y: at.y - size.h / 2, ...size } : boxFromDisplayCorner(at, size.w, size.h, rotation);
  }
  box = keepInPage(box, rotation, page);
  const multiline = kind === "text" && box.h > 34;
  const single = kind === "text" || kind === "combo";
  const fitted = single && !multiline ? Math.max(6, Math.min(12, Math.round(box.h * 0.6))) : toggle ? 12 : 11;
  const base = group ? group.name : (kind === "radio" ? labels.group : label) || t(`form.name.${kind}`);
  const values = group ? new Set(fieldsOf(tab.model).filter((a) => a.name === group.name).map((a) => a.onValue)) : new Set<string | undefined>();
  const field: FieldAnnotation = {
    ...newAnnotationBase(page.id),
    type: "field",
    kind,
    rect: box,
    rotation,
    name: group ? base : uniqueName(base, (n) => nameTaken(tab, n)),
    ...(kind === "radio" ? { onValue: uniqueName(label || t("form.choice", { n: 1 }), (v) => values.has(v)) } : {}),
    ...(multiline ? { multiline: true } : {}),
    size: single && !multiline && like && like.size < fitted ? like.size : fitted,
    align: like?.align ?? "left",
    color: like?.color ?? "#111827",
    options: kind === "combo" || kind === "list" ? [1, 2, 3].map((n) => t("form.choice", { n })) : [],
    border: like ? like.border : "#9ca3af",
    background: like ? like.background : null,
  };
  addAnnotation(tabId, field);
}

/**
 * Reprend des champs du fichier dans le calque, pour les modifier. Cette étape ne change rien au
 * document : elle n'entre pas dans l'historique et ne demande pas d'enregistrement.
 * Renvoie, pour chaque widget repris, l'identifiant de son annotation.
 */
export async function adoptFields(tabId: string, names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || tab.locked) return out;
  const res = resources(tabId);
  const wanted = new Set(names);
  const inFile = await loadFileFields(tabId);
  const indices = new Set([...wanted].flatMap((name) => (inFile.get(name) ?? []).map((f) => f.page)));
  const fields: FieldAnnotation[] = [];
  for (const index of indices) {
    // Seule la première occurrence d'une page du fichier porte ses champs.
    const page = tab.model.pages.find((p) => p.kind === "pdf" && p.source === res.baseKey && p.index === index);
    if (!page) continue;
    for (const w of await pageWidgets(tabId, page)) {
      if (wanted.has(w.fieldName)) fields.push(fieldFromWidget(w, page, uid("a")));
    }
  }
  useApp.getState().updateTab(tabId, (cur) => {
    const taken = new Set(cur.model.takenFields);
    const fresh = fields.filter((f) => !taken.has(f.adopted!.ref));
    if (!fresh.length) return {};
    const model = {
      ...cur.model,
      annotations: [...cur.model.annotations, ...fresh],
      takenFields: [...taken, ...fresh.map((f) => f.adopted!.ref)],
    };
    return { model, savedModel: cur.savedModel === cur.model ? model : cur.savedModel, lastEdit: undefined };
  });
  for (const a of fieldsOf(getTab(tabId)?.model ?? { annotations: [] })) if (a.adopted && wanted.has(a.name)) out.set(a.adopted.ref, a.id);
  return out;
}

/**
 * Renomme un champ ; la valeur saisie le suit. Pour un bouton radio, tout le groupe est renommé.
 * Un nom déjà pris par un champ d'un autre type est numéroté.
 */
export function renameField(tabId: string, id: string, wanted: string) {
  const tab = getTab(tabId);
  const field = tab && fieldsOf(tab.model).find((a) => a.id === id);
  const clean = cleanFieldName(wanted);
  if (!tab || !field || !clean || clean === field.name) return;
  const members = fieldsOf(tab.model).filter((a) => a.id === id || (field.kind === "radio" && a.kind === "radio" && a.name === field.name));
  const ids = new Set(members.map((a) => a.id));
  const conflict = (name: string) =>
    fieldsOf(tab.model).some((a) => a.name === name && !ids.has(a.id) && a.kind !== field.kind) ||
    ![undefined, field.kind as string].includes(nameInFile(tabId, name, tab.model.takenFields));
  const name = uniqueName(clean, conflict);
  useApp.getState().edit(tabId, (m) => {
    const annotations = m.annotations.map((a) => (ids.has(a.id) ? { ...a, name, modifiedAt: Date.now() } : a));
    const orphan = field.name in m.formValues && !annotations.some((a) => isField(a) && a.name === field.name) && !nameInFile(tabId, field.name, m.takenFields);
    if (!orphan) return { ...m, annotations };
    const { [field.name]: value, ...formValues } = m.formValues;
    return { ...m, annotations, formValues: name in formValues ? formValues : { ...formValues, [name]: value } };
  });
}

/** Change la valeur d'un bouton radio (unique dans son groupe) ; la sélection suit. */
export function renameChoice(tabId: string, id: string, wanted: string) {
  const tab = getTab(tabId);
  const field = tab && fieldsOf(tab.model).find((a) => a.id === id);
  const value = wanted.replace(/\s+/g, " ").trim();
  if (!tab || !field || !value || value === field.onValue) return;
  const others = new Set(fieldsOf(tab.model).filter((a) => a.name === field.name && a.id !== id).map((a) => a.onValue));
  const onValue = uniqueName(value === "Off" ? "Off 2" : value, (v) => others.has(v));
  useApp.getState().edit(tabId, (m) => ({
    ...m,
    annotations: m.annotations.map((a) => {
      if (!isField(a) || a.name !== field.name || a.kind !== "radio") return a;
      const initial = a.initial === field.onValue ? { initial: onValue } : {};
      return a.id === id ? { ...a, onValue, ...initial, modifiedAt: Date.now() } : { ...a, ...initial };
    }),
    formValues: m.formValues[field.name] === field.onValue ? { ...m.formValues, [field.name]: onValue } : m.formValues,
  }));
}

/** Sépare les boutons radio sélectionnés dans un nouveau groupe. */
export function newRadioGroup(tabId: string, ids: string[]) {
  const tab = getTab(tabId);
  if (!tab) return;
  const name = uniqueName(t("form.name.radio"), (n) => nameTaken(tab, n));
  updateAnnotations(tabId, ids, (a) => {
    if (!isField(a) || a.kind !== "radio") return a;
    const { initial: _initial, ...rest } = a;
    void _initial;
    return { ...rest, name, modifiedAt: Date.now() };
  });
}

/** Aligne ou redimensionne les champs sélectionnés sur le premier. */
export function arrangeFields(tabId: string, ids: string[], how: Arrange) {
  const tab = getTab(tabId);
  const model = tab && fieldsOf(tab.model).find((a) => a.id === ids[0]);
  if (!model) return;
  updateAnnotations(tabId, ids, (a) => (isField(a) && a.id !== model.id ? { ...a, rect: arrangeRect(a.rect, model.rect, how), modifiedAt: Date.now() } : a));
}

/** Texte d'un élément situé avant l'abscisse `limit` (pixels d'écran). */
function textBefore(span: HTMLElement, limit: number): string {
  const node = span.firstChild;
  const text = node?.textContent ?? "";
  if (!node || node.nodeType !== Node.TEXT_NODE || span.getBoundingClientRect().right <= limit) return text;
  const range = document.createRange();
  let end = 0;
  for (let i = 1; i <= text.length; i++) {
    range.setStart(node, i - 1);
    range.setEnd(node, i);
    if (range.getBoundingClientRect().right > limit + 1) break;
    end = i;
  }
  return text.slice(0, end);
}

/**
 * Libellé imprimé à côté d'un champ, pour lui donner un nom parlant : à droite d'une case, à
 * gauche (ou juste au-dessus) des autres champs. Chaînes vides si rien ne convient.
 */
export function nearbyLabels(pageEl: HTMLElement | null, page: PageModel, zoom: number, rect: Rect, kind: FieldKind): NearbyLabels {
  if (!pageEl) return { own: "", group: "" };
  const s = zoom * CSS_UNITS;
  const display = rectFromPoints(
    baseToDisplay({ x: rect.x, y: rect.y }, page.width, page.height, page.rotation),
    baseToDisplay({ x: rect.x + rect.w, y: rect.y + rect.h }, page.width, page.height, page.rotation),
  );
  const origin = pageEl.getBoundingClientRect();
  const box = { left: origin.left + display.x * s, top: origin.top + display.y * s, right: origin.left + (display.x + display.w) * s, bottom: origin.top + (display.y + display.h) * s };
  const spans = [...pageEl.querySelectorAll<HTMLElement>(".textLayer span:not(.markedContent)")]
    .filter((el) => el.textContent?.trim())
    .map((el) => ({ el, r: el.getBoundingClientRect() }));
  const sameLine = spans.filter(({ r }) => Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top) > Math.min(r.height, box.bottom - box.top) * 0.45);
  const right = () =>
    sameLine
      .filter(({ r }) => r.left >= box.right - 3 * s && r.left - box.right < 40 * s)
      .sort((a, b) => a.r.left - b.r.left)
      .map(({ el }) => labelToName(el.textContent ?? ""))
      .find(Boolean);
  const before = () =>
    sameLine
      .filter(({ r }) => r.left < box.left && box.left - r.right < 200 * s)
      .sort((a, b) => b.r.right - a.r.right)
      .map(({ el }) => textBefore(el, box.left + 2));
  const left = () => before().map(labelToName).find(Boolean);
  // Intitulé d'une question : le texte le plus proche, à gauche, qui finit par deux points ou « ? ».
  const question = () => before().filter((text) => /[:?]\s*$/.test(text)).map(labelToName).find(Boolean);
  const above = () =>
    spans
      .filter(({ r }) => r.bottom <= box.top + 4 * s && box.top - r.bottom < 12 * s && r.left < box.right && r.right > box.left && Math.abs(r.left - box.left) < 60 * s)
      .sort((a, b) => b.r.bottom - a.r.bottom)
      .map(({ el }) => labelToName(el.textContent ?? ""))
      .find(Boolean);
  const own = isToggle(kind) ? (right() ?? left()) : (left() ?? above());
  return { own: cleanFieldName(own ?? ""), group: kind === "radio" ? cleanFieldName(question() ?? "") : "" };
}
