/**
 * Champs de formulaire modifiables, posés sur la page. Le rendu de la page (PDF.js) affiche
 * l'apparence d'origine ; les champs HTML, opaques, la recouvrent et reflètent la saisie.
 */
import { useEffect, useState, type CSSProperties } from "react";
import { useT } from "../../i18n";
import { CSS_UNITS, baseToDisplayMatrix } from "../../lib/geometry";
import { useApp } from "../../state/store";
import type { FormValue, PageModel } from "../../state/types";
import { fieldValue, pageWidgets, type FormWidget } from "./forms";

interface Props {
  tabId: string;
  page: PageModel;
  zoom: number;
  active: boolean;
}

function setValue(tabId: string, name: string, value: FormValue) {
  useApp.getState().edit(tabId, (m) => ({ ...m, formValues: { ...m.formValues, [name]: value } }), { coalesceKey: `form:${name}` });
}

export function FormLayer({ tabId, page, zoom, active }: Props) {
  const t = useT();
  const [widgets, setWidgets] = useState<FormWidget[]>([]);
  const values = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.model.formValues);
  const locked = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.encrypted ?? false);

  useEffect(() => {
    let alive = true;
    void pageWidgets(tabId, page).then((list) => alive && setWidgets(list));
    return () => {
      alive = false;
    };
  }, [tabId, page]);

  if (widgets.length === 0 || !values) return null;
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
          <Field key={w.id} tabId={tabId} widget={w} value={fieldValue(values, w)} disabled={locked} active={active} label={t("form.field", { name: w.fieldName })} />
        ))}
      </div>
    </div>
  );
}

function Field({ tabId, widget: w, value, disabled, active, label }: { tabId: string; widget: FormWidget; value: FormValue; disabled: boolean; active: boolean; label: string }) {
  const style: CSSProperties = {
    left: w.rect.x,
    top: w.rect.y,
    width: w.rect.w,
    height: w.rect.h,
    fontSize: w.fontSize,
    textAlign: w.align,
    pointerEvents: active ? "auto" : "none",
  };
  const stop = (e: React.KeyboardEvent) => e.stopPropagation();
  switch (w.kind) {
    case "text":
      return w.multiline ? (
        <textarea
          aria-label={label}
          style={style}
          value={String(value ?? "")}
          maxLength={w.maxLen ?? undefined}
          disabled={disabled}
          onKeyDown={stop}
          onChange={(e) => setValue(tabId, w.fieldName, e.target.value)}
        />
      ) : (
        <input
          aria-label={label}
          style={style}
          type={w.password ? "password" : "text"}
          value={String(value ?? "")}
          maxLength={w.maxLen ?? undefined}
          disabled={disabled}
          onKeyDown={stop}
          onChange={(e) => setValue(tabId, w.fieldName, e.target.value)}
        />
      );
    case "checkbox": {
      const checked = value === true || (typeof value === "string" && value !== "Off" && value !== "");
      return (
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          aria-label={label}
          className="form-check"
          style={{ ...style, fontSize: Math.min(w.rect.h, w.rect.w) * 0.8 }}
          disabled={disabled}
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
          type="button"
          role="radio"
          aria-checked={checked}
          aria-label={`${label} — ${w.onValue}`}
          className="form-check radio"
          style={{ ...style, fontSize: Math.min(w.rect.h, w.rect.w) * 0.6 }}
          disabled={disabled}
          onClick={() => setValue(tabId, w.fieldName, checked ? "Off" : w.onValue)}
        >
          {checked ? "●" : ""}
        </button>
      );
    }
    case "combo":
      return (
        <select
          aria-label={label}
          style={style}
          value={Array.isArray(value) ? (value[0] ?? "") : String(value ?? "")}
          disabled={disabled}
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
          aria-label={label}
          multiple
          style={{ ...style, fontSize: Math.min(w.fontSize, 11) }}
          value={Array.isArray(value) ? value : value ? [String(value)] : []}
          disabled={disabled}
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
