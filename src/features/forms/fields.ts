/**
 * Champs de formulaire créés ou modifiés dans Goliath : fonctions pures, partagées par
 * l'interface et par l'export (qui tourne dans un worker).
 *
 * Un champ est une annotation « field » du calque. À l'enregistrement, il devient un vrai champ
 * AcroForm, remplissable dans tous les lecteurs. Un champ déjà présent dans le fichier est
 * « repris » dans le calque quand on veut le modifier : sa référence est notée dans
 * `model.takenFields`, et l'annotation garde son état d'origine pour que l'export ne réécrive
 * que les champs vraiment changés.
 */
import type { Annotation, DocModel, FieldAnnotation, FieldKind, Rect, Tool } from "../../state/types";

/** Outils de création de formulaire, avec le champ qu'ils créent (null : modification seule). */
const FORM_TOOLS: Partial<Record<Tool, FieldKind | null>> = {
  formEdit: null,
  formText: "text",
  formCheck: "checkbox",
  formRadio: "radio",
  formCombo: "combo",
  formList: "list",
};

/** Vrai pendant la préparation d'un formulaire : les champs se déplacent au lieu de se remplir. */
export const isFormTool = (tool: Tool): boolean => tool in FORM_TOOLS;

export const fieldKindOf = (tool: Tool): FieldKind | null => FORM_TOOLS[tool] ?? null;

export const isField = (a: Annotation): a is FieldAnnotation => a.type === "field";

export const fieldsOf = (model: Pick<DocModel, "annotations">): FieldAnnotation[] => model.annotations.filter(isField);

/** Taille d'un champ posé d'un simple clic. */
export const DEFAULT_SIZES: Record<FieldKind, { w: number; h: number }> = {
  text: { w: 160, h: 20 },
  checkbox: { w: 13, h: 13 },
  radio: { w: 13, h: 13 },
  combo: { w: 150, h: 20 },
  list: { w: 160, h: 62 },
};

export const isChoice = (kind: FieldKind) => kind === "combo" || kind === "list";
export const isToggle = (kind: FieldKind) => kind === "checkbox" || kind === "radio";

const round = (v: number) => Math.round(v * 100) / 100;
const roundRect = (r: Rect) => [r.x, r.y, r.w, r.h].map(round);

/** État d'un champ, pour savoir s'il a changé depuis sa reprise dans le fichier. */
export function fieldState(a: Omit<FieldAnnotation, "adopted">): string {
  return JSON.stringify([
    a.kind,
    roundRect(a.rect),
    a.rotation,
    a.name,
    a.tooltip ?? "",
    !!a.required,
    !!a.readOnly,
    !!a.multiline,
    a.maxLen ?? 0,
    a.size,
    a.align,
    a.color,
    a.options,
    a.onValue ?? "",
    a.border,
    a.background,
  ]);
}

export const isUnchanged = (a: FieldAnnotation) => !!a.adopted && a.adopted.state === fieldState(a);

/**
 * Nom utilisable pour un champ. Le point sépare les niveaux d'un nom complet (« adresse.ville ») :
 * un niveau ne peut pas être vide.
 */
export function cleanFieldName(name: string): string {
  return name
    .replace(/\s+/g, " ")
    .split(".")
    .map((part) => part.trim())
    .filter(Boolean)
    .join(".")
    .slice(0, 120);
}

/** `base`, ou « base 2 », « base 3 »… si le nom est déjà pris. */
export function uniqueName(base: string, taken: (name: string) => boolean): string {
  if (!taken(base)) return base;
  const stem = base.replace(/ \d+$/, "");
  for (let n = 2; ; n++) {
    const candidate = `${stem} ${n}`;
    if (!taken(candidate)) return candidate;
  }
}

/** Libellé trouvé à côté d'un champ, nettoyé pour servir de nom : « Nom : ______ » → « Nom ». */
export function labelToName(text: string): string {
  const parts = text.split(/_{2,}|\.{3,}|…+|\s{3,}/).map((p) => p.trim());
  const last = parts.filter(Boolean).pop() ?? "";
  const clean = last
    .replace(/[:*.\s ]+$/u, "")
    .replace(/^[\s •·▪□☐○◯–—-]+/u, "")
    .replace(/[.\s ]+/gu, " ")
    .trim();
  if (clean.length <= 40) return clean;
  const cut = clean.slice(0, 40);
  const space = cut.lastIndexOf(" ");
  return (space > 15 ? cut.slice(0, space) : cut).trim();
}

/** Aligne ou met à la même taille plusieurs champs, sur le premier de la liste. */
export type Arrange = "left" | "top" | "width" | "height";

export function arrangeRect(rect: Rect, model: Rect, how: Arrange): Rect {
  switch (how) {
    case "left":
      return { ...rect, x: model.x };
    case "top":
      return { ...rect, y: model.y };
    case "width":
      return { ...rect, w: model.w };
    case "height":
      return { ...rect, h: model.h };
  }
}

/** Copie d'un champ : jamais liée au champ du fichier dont il vient. */
export function detachedField(a: FieldAnnotation): FieldAnnotation {
  const { adopted: _adopted, ...rest } = a;
  void _adopted;
  return rest;
}
