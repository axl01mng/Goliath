/**
 * Champs de formulaire d'une page : lecture des champs du fichier (données de PDF.js) et passage
 * d'un champ à remplir à un champ du calque, dans les deux sens. Fonctions pures.
 */
import type { FieldAnnotation, FieldKind, FormValue, PageModel, Rect, Rotation } from "../../state/types";
import { applyMatrix, invert, pageMatrix, rotatedBounds } from "../export/coords";
import { fieldState } from "./fields";

export interface FormWidget {
  id: string;
  fieldName: string;
  kind: FieldKind;
  /** Zone dans l'espace de base de la page. */
  rect: Rect;
  multiline: boolean;
  maxLen: number | null;
  /** Valeur d'export d'une case à cocher ou d'un bouton radio. */
  onValue: string;
  options: { value: string; label: string }[];
  initial: FormValue;
  fontSize: number;
  align: "left" | "center" | "right";
  password: boolean;
  required: boolean;
  readOnly: boolean;
  tooltip: string;
  /** Rotation du contenu dans l'espace de base (le champ saisi, lui, reste droit à l'écran). */
  rotation: Rotation;
  color: string;
  border: string | null;
  background: string | null;
}

/** Couleur PDF.js : trois octets, ou null (transparent). */
type RawColor = ArrayLike<number> | null | undefined;

export interface RawWidget {
  id: string;
  annotationType: number;
  fieldType?: string;
  fieldName?: string;
  rect: number[];
  readOnly?: boolean;
  hidden?: boolean;
  multiLine?: boolean;
  maxLen?: number;
  fieldValue?: unknown;
  checkBox?: boolean;
  radioButton?: boolean;
  pushButton?: boolean;
  exportValue?: string;
  buttonValue?: string;
  options?: { exportValue?: string; displayValue?: string }[];
  combo?: boolean;
  textAlignment?: number;
  password?: boolean;
  required?: boolean;
  rotation?: number;
  alternativeText?: string;
  borderColor?: RawColor;
  backgroundColor?: RawColor;
  borderStyle?: { width?: number };
  defaultAppearanceData?: { fontSize?: number; fontColor?: RawColor };
}

const WIDGET = 20;

function pdfRectToBase(rect: number[], page: PageModel): Rect {
  const inv = invert(pageMatrix(page));
  const p1 = applyMatrix(inv, { x: rect[0], y: rect[1] });
  const p2 = applyMatrix(inv, { x: rect[2], y: rect[3] });
  return { x: Math.min(p1.x, p2.x), y: Math.min(p1.y, p2.y), w: Math.abs(p2.x - p1.x), h: Math.abs(p2.y - p1.y) };
}

const hex = (c: RawColor): string | null => (c && c.length >= 3 ? `#${[c[0], c[1], c[2]].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}` : null);

export function toWidget(raw: RawWidget, page: PageModel): FormWidget | null {
  if (raw.annotationType !== WIDGET || !raw.fieldName || raw.hidden) return null;
  const rect = pdfRectToBase(raw.rect, page);
  const fontSize = raw.defaultAppearanceData?.fontSize || 0;
  const common = {
    id: raw.id,
    fieldName: raw.fieldName,
    rect,
    multiline: !!raw.multiLine,
    maxLen: raw.maxLen && raw.maxLen > 0 ? raw.maxLen : null,
    onValue: "",
    options: [] as FormWidget["options"],
    fontSize: fontSize > 0 ? fontSize : Math.max(6, Math.min(12, rect.h * 0.62)),
    align: (["left", "center", "right"] as const)[raw.textAlignment ?? 0] ?? "left",
    password: !!raw.password,
    required: !!raw.required,
    readOnly: !!raw.readOnly,
    tooltip: raw.alternativeText ?? "",
    rotation: ((((page.baseRotation - (raw.rotation ?? 0)) % 360) + 360) % 360) as Rotation,
    color: hex(raw.defaultAppearanceData?.fontColor) ?? "#000000",
    border: raw.borderStyle?.width === 0 ? null : hex(raw.borderColor),
    background: hex(raw.backgroundColor),
  };
  switch (raw.fieldType) {
    case "Tx":
      return { ...common, kind: "text", initial: typeof raw.fieldValue === "string" ? raw.fieldValue : "" };
    case "Btn":
      if (raw.pushButton) return null;
      if (raw.radioButton) {
        return { ...common, kind: "radio", onValue: raw.buttonValue ?? "", initial: typeof raw.fieldValue === "string" ? raw.fieldValue : "Off" };
      }
      return {
        ...common,
        kind: "checkbox",
        onValue: raw.exportValue ?? "Yes",
        initial: raw.fieldValue !== undefined && raw.fieldValue !== null && raw.fieldValue !== "Off" && raw.fieldValue !== "",
      };
    case "Ch": {
      const options = (raw.options ?? []).map((o) => ({ value: o.exportValue ?? o.displayValue ?? "", label: o.displayValue ?? o.exportValue ?? "" }));
      const value = Array.isArray(raw.fieldValue) ? (raw.fieldValue as string[]) : typeof raw.fieldValue === "string" ? [raw.fieldValue] : [];
      return { ...common, kind: raw.combo ? "combo" : "list", options, initial: raw.combo ? (value[0] ?? "") : value };
    }
    default:
      return null;
  }
}

/** Valeur courante d'un champ : modification de l'utilisateur, sinon valeur du fichier. */
export function fieldValue(values: Record<string, FormValue>, widget: FormWidget): FormValue {
  return widget.fieldName in values ? values[widget.fieldName] : widget.initial;
}

/** Champ du calque correspondant à un champ du fichier (pas encore ajouté au modèle). */
export function fieldFromWidget(w: FormWidget, page: PageModel, id: string): FieldAnnotation {
  // La boîte de PDF.js est celle de la page ; le champ a la sienne dans son propre sens.
  const rect = rotatedBounds(w.rect, w.rotation);
  const field: Omit<FieldAnnotation, "adopted"> = {
    id,
    pageId: page.id,
    type: "field",
    kind: w.kind,
    rect,
    rotation: w.rotation,
    name: w.fieldName,
    ...(w.tooltip ? { tooltip: w.tooltip } : {}),
    ...(w.required ? { required: true } : {}),
    ...(w.readOnly ? { readOnly: true } : {}),
    ...(w.multiline ? { multiline: true } : {}),
    ...(w.maxLen ? { maxLen: w.maxLen } : {}),
    size: Math.round(w.fontSize * 10) / 10,
    align: w.align,
    color: w.color,
    options: w.options.map((o) => o.label),
    ...(w.options.some((o) => o.value !== o.label) ? { optionValues: Object.fromEntries(w.options.map((o) => [o.label, o.value])) } : {}),
    ...(w.onValue ? { onValue: w.onValue } : {}),
    border: w.border,
    background: w.background,
    initial: w.initial,
  };
  return { ...field, adopted: { ref: w.id, state: fieldState(field) } };
}

const EMPTY: Record<FieldKind, FormValue> = { text: "", checkbox: false, radio: "Off", combo: "", list: [] };

/** Champ à remplir correspondant à un champ du calque. */
export function widgetFromField(a: FieldAnnotation): FormWidget {
  return {
    id: a.id,
    fieldName: a.name,
    kind: a.kind,
    rect: a.rect,
    multiline: !!a.multiline,
    maxLen: a.maxLen ?? null,
    onValue: a.onValue ?? "",
    options: a.options.filter((o) => o.trim()).map((o) => ({ value: a.optionValues?.[o.trim()] ?? o.trim(), label: o.trim() })),
    initial: a.initial ?? EMPTY[a.kind],
    fontSize: a.size,
    align: a.align,
    password: false,
    required: !!a.required,
    readOnly: !!a.readOnly,
    tooltip: a.tooltip ?? "",
    rotation: a.rotation,
    color: a.color,
    border: a.border,
    background: a.background,
  };
}
