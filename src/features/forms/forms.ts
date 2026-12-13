/** Champs de formulaire AcroForm d'une page, lus avec PDF.js. */
import { getPdfPage, resources } from "../../state/registry";
import type { FormValue, PageModel, Rect } from "../../state/types";
import { applyMatrix, pageMatrix, type Matrix } from "../export/coords";

export type WidgetKind = "text" | "checkbox" | "radio" | "combo" | "list";

export interface FormWidget {
  id: string;
  fieldName: string;
  kind: WidgetKind;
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
}

interface RawWidget {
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
  defaultAppearanceData?: { fontSize?: number };
}

const WIDGET = 20;

function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

function pdfRectToBase(rect: number[], page: PageModel): Rect {
  const inv = invert(pageMatrix(page));
  const p1 = applyMatrix(inv, { x: rect[0], y: rect[1] });
  const p2 = applyMatrix(inv, { x: rect[2], y: rect[3] });
  return { x: Math.min(p1.x, p2.x), y: Math.min(p1.y, p2.y), w: Math.abs(p2.x - p1.x), h: Math.abs(p2.y - p1.y) };
}

function toWidget(raw: RawWidget, page: PageModel): FormWidget | null {
  if (raw.annotationType !== WIDGET || !raw.fieldName || raw.readOnly || raw.hidden) return null;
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

/** Champs modifiables d'une page (mis en cache). */
export function pageWidgets(tabId: string, page: PageModel): Promise<FormWidget[]> {
  if (page.kind !== "pdf" || !page.source) return Promise.resolve([]);
  const res = resources(tabId);
  const key = `${page.source}:${page.index}`;
  let cached = res.widgets.get(key) as Promise<RawWidget[]> | undefined;
  if (!cached) {
    cached = getPdfPage(tabId, page.source, page.index)
      .then((p) => p.getAnnotations({ intent: "display" }) as Promise<RawWidget[]>)
      .catch(() => []);
    res.widgets.set(key, cached);
  }
  return cached.then((list) => list.map((raw) => toWidget(raw, page)).filter((w): w is FormWidget => !!w));
}

/** Valeur courante d'un champ : modification de l'utilisateur, sinon valeur du fichier. */
export function fieldValue(values: Record<string, FormValue>, widget: FormWidget): FormValue {
  return widget.fieldName in values ? values[widget.fieldName] : widget.initial;
}
