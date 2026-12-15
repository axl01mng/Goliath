/**
 * Champs de formulaire à remplir, posés sur la page. Le rendu de la page (PDF.js) affiche
 * l'apparence d'origine ; les champs HTML, opaques, la recouvrent et reflètent la saisie.
 * Les champs du calque (créés ou modifiés dans Goliath) s'y ajoutent.
 */
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useT } from "../../i18n";
import { CSS_UNITS, baseToDisplayMatrix } from "../../lib/geometry";
import { useApp } from "../../state/store";
import { can } from "../security/access";
import type { FormValue, PageModel } from "../../state/types";
import { isField } from "./fields";
import { pageWidgets } from "./forms";
import { fieldValue, widgetFromField, type FormWidget } from "./widgets";

interface Props {
  tabId: string;
  page: PageModel;
  zoom: number;
  active: boolean;
  /** Afficher les champs du fichier (pas sur les doublons d'une page). */
  fromFile: boolean;
}

function setValue(tabId: string, name: string, value: FormValue) {
  useApp.getState().edit(tabId, (m) => ({ ...m, formValues: { ...m.formValues, [name]: value } }), { coalesceKey: `form:${name}`, fill: true });
}

export function FormLayer({ tabId, page, zoom, active, fromFile }: Props) {
  const t = useT();
  const [file, setFile] = useState<FormWidget[]>([]);
  const model = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.model);
  // Remplir les champs reste souvent permis sur un document que son auteur a verrouillé.
  const locked = useApp((s) => {
    const tab = s.tabs.find((x) => x.id === tabId);
    return !tab || !can(tab, "fill");
  });

  useEffect(() => {
    if (!fromFile) return;
    let alive = true;
    void pageWidgets(tabId, page).then((list) => alive && setFile(list));
    return () => {
      alive = false;
      setFile([]);
    };
  }, [tabId, page, fromFile]);

  const annotations = model?.annotations;
  const takenFields = model?.takenFields;
  const widgets = useMemo(() => {
    const taken = new Set(takenFields);
    const own = (annotations ?? []).filter(isField).filter((a) => a.pageId === page.id);
    // Les champs en lecture seule du fichier sont déjà dessinés par PDF.js.
    const list = file.filter((w) => !taken.has(w.id) && !w.readOnly);
    if (!own.length) return list;
    // Ordre de tabulation : de haut en bas, puis de gauche à droite.
    return [...list, ...own.map(widgetFromField)].sort((a, b) => (Math.abs(a.rect.y - b.rect.y) > 6 ? a.rect.y - b.rect.y : a.rect.x - b.rect.x));
  }, [file, annotations, takenFields, page.id]);

  if (widgets.length === 0 || !model) return null;
  const matrix = baseToDisplayMatrix(page.width, page.height, page.rotation, zoom * CSS_UNITS);

  return (
    <div className="form-layer">
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: page.width,
          height: page.height,
          transformOrigin: "0 0",
          transform: `matrix(${matrix.join(",")})`,
          pointerEvents: "none",
        }}
      >
        {widgets.map((w) => (
          <Field
            key={w.id}
            tabId={tabId}
            widget={w}
            value={fieldValue(model.formValues, w)}
            disabled={locked || w.readOnly}
            active={active}
            label={w.tooltip || t("form.field", { name: w.fieldName })}
            own={!file.includes(w)}
          />
        ))}
      </div>
    </div>
  );
}

interface FieldProps {
  tabId: string;
  widget: FormWidget;
  value: FormValue;
  disabled: boolean;
  active: boolean;
  label: string;
  /** Champ du calque : il a son propre aspect (bordure, fond, sens). */
  own: boolean;
}

function Field({ tabId, widget: w, value, disabled, active, label, own }: FieldProps) {
  const style: CSSProperties = {
    left: w.rect.x,
    top: w.rect.y,
    width: w.rect.w,
    height: w.rect.h,
    fontSize: w.fontSize,
    textAlign: w.align,
    pointerEvents: active ? "auto" : "none",
    ...(own
      ? {
          color: w.color,
          ...(w.border ? { borderColor: w.border } : {}),
          ...(w.background ? { background: w.background } : {}),
          ...(w.rotation ? { transform: `rotate(${w.rotation}deg)` } : {}),
        }
      : {}),
  };
  const stop = (e: React.KeyboardEvent) => e.stopPropagation();
  const common = { "aria-label": label, "aria-required": w.required || undefined, title: w.tooltip || undefined, disabled };
  const missing = w.required && (value === "" || value === false || value === "Off" || (Array.isArray(value) && value.length === 0));
  const flag = missing ? " form-missing" : "";
  switch (w.kind) {
    case "text":
      return w.multiline ? (
        <textarea
          {...common}
          className={flag.trim() || undefined}
          style={style}
          value={String(value ?? "")}
          maxLength={w.maxLen ?? undefined}
          onKeyDown={stop}
          onChange={(e) => setValue(tabId, w.fieldName, e.target.value)}
        />
      ) : (
        <input
          {...common}
          className={flag.trim() || undefined}
          style={style}
          type={w.password ? "password" : "text"}
          value={String(value ?? "")}
          maxLength={w.maxLen ?? undefined}
          onKeyDown={stop}
          onChange={(e) => setValue(tabId, w.fieldName, e.target.value)}
        />
      );
    case "checkbox": {
      const checked = value === true || (typeof value === "string" && value !== "Off" && value !== "");
      return (
        <button
          {...common}
          type="button"
          role="checkbox"
          aria-checked={checked}
          className={`form-check${flag}`}
          style={{ ...style, fontSize: Math.min(w.rect.h, w.rect.w) * 0.8 }}
          onClick={() => setValue(tabId, w.fieldName, !checked)}
        >
          {checked ? "✓" : ""}
        </button>
      );
    }
    case "radio": {
      const checked = value === w.onValue;
      return (
        <button
          {...common}
          type="button"
          role="radio"
          aria-checked={checked}
          aria-label={`${label} — ${w.onValue}`}
          className={`form-check radio${flag}`}
          style={style}
          onClick={() => setValue(tabId, w.fieldName, checked ? "Off" : w.onValue)}
        >
          {checked && <span className="radio-dot" />}
        </button>
      );
    }
    case "combo":
      return (
        <select
          {...common}
          className={flag.trim() || undefined}
          style={style}
          value={Array.isArray(value) ? (value[0] ?? "") : String(value ?? "")}
          onKeyDown={stop}
          onChange={(e) => setValue(tabId, w.fieldName, e.target.value)}
        >
          <option value="" />
          {w.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "list":
      return (
        <select
          {...common}
          className={flag.trim() || undefined}
          multiple
          style={{ ...style, fontSize: Math.min(w.fontSize, 11) }}
          value={Array.isArray(value) ? value : value ? [String(value)] : []}
          onKeyDown={stop}
          onChange={(e) => setValue(tabId, w.fieldName, [...e.target.selectedOptions].map((o) => o.value))}
        >
          {w.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
  }
}
