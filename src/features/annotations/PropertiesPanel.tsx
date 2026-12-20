/**
 * Panneau de propriétés : couleur, épaisseur, police… de l'outil actif ou des annotations
 * sélectionnées.
 */
import { BringToFront, Copy, Info, Radical, TextAlignCenter, TextAlignEnd, TextAlignJustify, TextAlignStart, Trash } from "lucide-react";
import type { ReactNode } from "react";
import { t as translate, useT, type MessageKey } from "../../i18n";
import { HIGHLIGHT_PALETTE, PALETTE } from "../../lib/color";
import { usePrefs } from "../../state/prefs";
import { setToolStyle, toolStyle, useApp } from "../../state/store";
import type { Annotation, BoxAlign, FontFamily, LengthUnit, MeasureScale, Tab, Tool, ToolStyle } from "../../state/types";
import { Button, ColorPicker, cx, IconButton, inputClass, PropertyRow as Row } from "../../components/ui";
import { FieldProperties } from "../forms/FieldProperties";
import { mathSize, openMath, resizeMath } from "../math/actions";
import { isField } from "../forms/fields";
import { bringToFront, deleteSelection, duplicateSelection, updateAnnotations } from "./actions";
import { annotationLabel } from "./labels";
import { LENGTH_UNITS, sanitizeScale } from "./measure";
import { CUSTOM_STAMP, STAMP_PRESETS, stampDetail, stampPreset } from "./stamps";

type Field =
  | "color"
  | "width"
  | "opacity"
  | "fill"
  | "font"
  | "size"
  | "bold"
  | "italic"
  | "align"
  | "background"
  | "border"
  | "noteText"
  | "comment"
  | "stamp"
  | "scale"
  | "matchFont"
  | "label";

/** Caches de caviardage : noir pur d'abord. */
const COVER_PALETTE = ["#000000", "#ffffff", ...PALETTE.slice(2)];

const TEXT_FIELDS: Field[] = ["font", "size", "color", "bold", "italic"];

const TOOL_FIELDS: Partial<Record<Tool, Field[]>> = {
  highlight: ["color", "opacity"],
  underline: ["color"],
  strikeout: ["color"],
  note: ["color"],
  ink: ["color", "width", "opacity"],
  rect: ["color", "fill", "width", "opacity"],
  ellipse: ["color", "fill", "width", "opacity"],
  arrow: ["color", "width", "opacity"],
  line: ["color", "width", "opacity"],
  polygon: ["color", "fill", "width", "opacity"],
  cloud: ["color", "fill", "width", "opacity"],
  polyline: ["color", "width", "opacity"],
  text: TEXT_FIELDS,
  textbox: [...TEXT_FIELDS, "border"],
  callout: [...TEXT_FIELDS, "border"],
  editText: TEXT_FIELDS,
  stamp: ["stamp", "opacity"],
  place: TEXT_FIELDS,
  check: ["color", "size"],
  cross: ["color", "size"],
  dot: ["color", "size"],
  fillBlank: TEXT_FIELDS,
  caret: ["color"],
  replace: ["color"],
  eraser: [],
  measureDistance: ["scale", "color", "width", "opacity"],
  measurePerimeter: ["scale", "color", "width", "opacity"],
  measureArea: ["scale", "color", "width", "opacity"],
  redact: ["color", "label"],
  formEdit: [],
  formText: [],
  formCheck: [],
  formRadio: [],
  formCombo: [],
  formList: [],
};

function fieldsFor(a: Annotation): Field[] {
  switch (a.type) {
    case "highlight":
    case "underline":
    case "strikeout":
      return ["color", "opacity", "comment"];
    case "ink":
    case "arrow":
    case "line":
    case "polyline":
      return ["color", "width", "opacity", "comment"];
    case "rect":
    case "ellipse":
    case "polygon":
    case "cloud":
      return ["color", "fill", "width", "opacity", "comment"];
    case "measure":
      return ["scale", "color", "width", "opacity", "comment"];
    case "note":
      return ["color", "noteText"];
    case "text":
      return a.cover ? [...TEXT_FIELDS, "matchFont", "align", "background"] : [...TEXT_FIELDS, "align", "background", "border"];
    case "image":
      return ["opacity"];
    case "math":
      return ["size", "color", "opacity"];
    case "stamp":
      // Le libellé d'une note vient du barème.
      return a.grade !== undefined ? ["color", "opacity", "comment"] : ["stamp", "opacity", "comment"];
    case "mark":
      return ["color"];
    case "caret":
      return ["color", "comment"];
    case "redact":
      return ["color", "label"];
    case "field":
      return []; // panneau dédié : FieldProperties
  }
}

type Values = Partial<ToolStyle> & { align?: BoxAlign; background?: string | null; noteText?: string; comment?: string; matchFont?: boolean };

function ScaleEditor({ scale, onChange }: { scale: MeasureScale; onChange: (scale: MeasureScale) => void }) {
  const t = useT();
  const unitSelect = (value: LengthUnit, key: "pageUnit" | "realUnit", label: string) => (
    <select aria-label={label} value={value} onChange={(e) => onChange({ ...scale, [key]: e.target.value as LengthUnit })} className={cx(inputClass, "w-[58px]")}>
      {LENGTH_UNITS.map((u) => (
        <option key={u} value={u}>
          {u}
        </option>
      ))}
    </select>
  );
  const numberInput = (value: number, key: "page" | "real", label: string) => (
    <input
      type="number"
      aria-label={label}
      min={0.0001}
      step="any"
      value={value}
      onChange={(e) => {
        const v = Number(e.target.value);
        if (v > 0 && Number.isFinite(v)) onChange({ ...scale, [key]: v });
      }}
      className={cx(inputClass, "w-[58px] px-1.5")}
    />
  );
  return (
    <div className="flex items-center gap-1">
      {numberInput(scale.page, "page", t("props.scalePage"))}
      {unitSelect(scale.pageUnit, "pageUnit", t("props.scalePageUnit"))}
      <span aria-hidden="true">=</span>
      {numberInput(scale.real, "real", t("props.scaleReal"))}
      {unitSelect(scale.realUnit, "realUnit", t("props.scaleRealUnit"))}
    </div>
  );
}

function StampEditor({ preset, label, onChange }: { preset: string; label: string; onChange: (patch: Values) => void }) {
  const t = useT();
  return (
    <>
      <select
        aria-label={t("props.stamp")}
        value={stampPreset(preset) ? preset : CUSTOM_STAMP}
        onChange={(e) => onChange({ stampPreset: e.target.value })}
        className={cx(inputClass, "w-full")}
      >
        {STAMP_PRESETS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.dated ? t("stamp.datedName", { name: t(p.label) }) : t(p.label)}
          </option>
        ))}
        <option value={CUSTOM_STAMP}>{t("stamp.custom")}</option>
      </select>
      {!stampPreset(preset) && (
        <input
          aria-label={t("props.stampText")}
          placeholder={t("props.stampText")}
          value={label}
          maxLength={60}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => onChange({ stampPreset: CUSTOM_STAMP, stampLabel: e.target.value })}
          className={cx(inputClass, "mt-2 w-full px-2")}
        />
      )}
    </>
  );
}

function Editor({ fields, values, onChange, highlight }: { fields: Field[]; values: Values; onChange: (patch: Values, key: string) => void; highlight: boolean }) {
  const t = useT();
  const has = (f: Field) => fields.includes(f);
  return (
    <>
      {has("color") && (
        <Row label={t("props.color")}>
          <ColorPicker label={t("props.color")} value={values.color ?? null} colors={highlight ? HIGHLIGHT_PALETTE : has("label") ? COVER_PALETTE : PALETTE} onChange={(c) => c && onChange({ color: c }, "color")} />
        </Row>
      )}
      {has("fill") && (
        <Row label={t("props.fill")}>
          <ColorPicker label={t("props.fill")} value={values.fill ?? null} colors={PALETTE} allowNone noneLabel={t("props.noFill")} onChange={(c) => onChange({ fill: c }, "fill")} />
        </Row>
      )}
      {has("stamp") && (
        <Row label={t("props.stamp")}>
          <StampEditor preset={values.stampPreset ?? ""} label={values.stampLabel ?? ""} onChange={(patch) => onChange(patch, "stamp")} />
        </Row>
      )}
      {has("scale") && (
        <Row label={t("props.scale")}>
          <ScaleEditor scale={sanitizeScale(values.scale)} onChange={(scale) => onChange({ scale }, "scale")} />
        </Row>
      )}
      {has("border") && (
        <Row label={t("props.border")}>
          <ColorPicker label={t("props.border")} value={values.border ?? null} colors={PALETTE} allowNone noneLabel={t("props.noBorder")} onChange={(c) => onChange({ border: c }, "border")} />
        </Row>
      )}
      {has("background") && (
        <Row label={t("props.background")}>
          <ColorPicker
            label={t("props.background")}
            value={values.background ?? null}
            colors={["#ffffff", "#f3f4f6", "#fef9c3", "#111827"]}
            allowNone
            noneLabel={t("props.transparent")}
            onChange={(c) => onChange({ background: c }, "background")}
          />
        </Row>
      )}
      {has("label") && (
        <Row label={t("props.redactLabel")} htmlFor="prop-label">
          <input
            id="prop-label"
            value={values.label ?? ""}
            maxLength={40}
            placeholder={t("props.redactLabelPlaceholder")}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => onChange({ label: e.target.value }, "label")}
            className={cx(inputClass, "w-full px-2")}
          />
        </Row>
      )}
      {has("width") && (
        <Row label={`${t("props.width")} — ${values.width ?? 1} pt`} htmlFor="prop-width">
          <input id="prop-width" type="range" min={0.5} max={16} step={0.5} value={values.width ?? 1} onChange={(e) => onChange({ width: Number(e.target.value) }, "width")} className="w-full accent-accent-600" />
        </Row>
      )}
      {has("opacity") && (
        <Row label={`${t("props.opacity")} — ${Math.round((values.opacity ?? 1) * 100)} %`} htmlFor="prop-opacity">
          <input id="prop-opacity" type="range" min={0.1} max={1} step={0.05} value={values.opacity ?? 1} onChange={(e) => onChange({ opacity: Number(e.target.value) }, "opacity")} className="w-full accent-accent-600" />
        </Row>
      )}
      {has("font") && (
        <Row label={t("props.font")} htmlFor="prop-font">
          <select id="prop-font" value={values.font} onChange={(e) => onChange({ font: e.target.value as FontFamily }, "font")} className="h-8 w-full rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-1.5">
            {(["helvetica", "times", "courier"] as const).map((f) => (
              <option key={f} value={f}>
                {t(`props.font.${f}` as MessageKey)}
              </option>
            ))}
          </select>
        </Row>
      )}
      {has("size") && (
        <Row label={`${t("props.size")} (pt)`} htmlFor="prop-size">
          <input
            id="prop-size"
            type="number"
            min={4}
            max={144}
            step={0.5}
            value={values.size ?? 12}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (v >= 4 && v <= 144) onChange({ size: v }, "size");
            }}
            className="h-8 w-24 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2"
          />
        </Row>
      )}
      {(has("bold") || has("align")) && (
        <div className="mb-4 flex items-center gap-1">
          {has("bold") && (
            <IconButton label={t("props.bold")} active={!!values.bold} onClick={() => onChange({ bold: !values.bold }, "bold")} className="font-bold">
              B
            </IconButton>
          )}
          {has("italic") && (
            <IconButton label={t("props.italic")} active={!!values.italic} onClick={() => onChange({ italic: !values.italic }, "italic")} className="font-serif italic">
              I
            </IconButton>
          )}
          {has("align") && (
            <>
              <div className="mx-1 h-5 w-px bg-[var(--panel-border)]" />
              <IconButton label={t("props.alignLeft")} active={values.align === "left"} onClick={() => onChange({ align: "left" }, "align")}>
                <TextAlignStart size={16} />
              </IconButton>
              <IconButton label={t("props.alignCenter")} active={values.align === "center"} onClick={() => onChange({ align: "center" }, "align")}>
                <TextAlignCenter size={16} />
              </IconButton>
              <IconButton label={t("props.alignRight")} active={values.align === "right"} onClick={() => onChange({ align: "right" }, "align")}>
                <TextAlignEnd size={16} />
              </IconButton>
              <IconButton label={t("props.alignJustify")} active={values.align === "justify"} onClick={() => onChange({ align: "justify" }, "align")}>
                <TextAlignJustify size={16} />
              </IconButton>
            </>
          )}
        </div>
      )}
      {has("matchFont") && (
        <label className="mb-4 flex gap-2 text-[12.5px] leading-snug">
          <input
            type="checkbox"
            className="mt-0.5 shrink-0 accent-accent-600"
            checked={values.matchFont !== false}
            onChange={(e) => onChange({ matchFont: e.target.checked }, "matchFont")}
          />
          <span>
            {t("props.matchFont")}
            <span className="mt-0.5 block text-[11.5px] text-[var(--text-muted)]">{t("props.matchFontHint")}</span>
          </span>
        </label>
      )}
      {has("noteText") && (
        <Row label={t("props.noteText")} htmlFor="prop-note">
          <textarea
            id="prop-note"
            value={values.noteText ?? ""}
            placeholder={t("annot.notePlaceholder")}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => onChange({ noteText: e.target.value }, "noteText")}
            className="h-28 w-full resize-none rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] p-2"
          />
        </Row>
      )}
      {has("comment") && (
        <Row label={t("props.comment")} htmlFor="prop-comment">
          <textarea
            id="prop-comment"
            value={values.comment ?? ""}
            placeholder={t("props.commentPlaceholder")}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => onChange({ comment: e.target.value }, "comment")}
            className="h-24 w-full resize-none rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] p-2"
          />
        </Row>
      )}
    </>
  );
}

function valuesOf(a: Annotation): Values {
  const v: Values = {};
  if ("color" in a) v.color = a.color;
  if ("width" in a) v.width = a.width;
  if ("opacity" in a) v.opacity = a.opacity;
  if ("fill" in a) v.fill = a.fill;
  if (a.type === "text") Object.assign(v, { font: a.font, size: a.size, bold: a.bold, italic: a.italic, align: a.align, background: a.background });
  if (a.type === "text") v.border = a.border ?? null;
  if (a.type === "text" && a.cover) v.matchFont = a.matchFont !== false;
  if (a.type === "math") v.size = mathSize(a);
  if (a.type === "note") v.noteText = a.text;
  else v.comment = a.comment ?? "";
  if (a.type === "stamp") Object.assign(v, { stampPreset: a.preset, stampLabel: a.label });
  if (a.type === "measure") v.scale = a.scale;
  if (a.type === "redact") v.label = a.label ?? "";
  return v;
}

/** Nouveau contenu d'un tampon quand on change de modèle ou de libellé. */
function stampPatch(a: Extract<Annotation, { type: "stamp" }>, patch: Values): Partial<Extract<Annotation, { type: "stamp" }>> {
  const id = patch.stampPreset ?? a.preset;
  const preset = stampPreset(id);
  if (preset) {
    const prefs = usePrefs.getState();
    return {
      preset: preset.id,
      label: translate(preset.label),
      color: preset.color,
      detail: preset.dated ? (a.preset === preset.id && a.detail ? a.detail : stampDetail(prefs.author, new Date(), prefs.language)) : undefined,
    };
  }
  const label = patch.stampLabel ?? (stampPreset(a.preset) ? "" : a.label);
  return { preset: CUSTOM_STAMP, label: label || translate("stamp.custom"), detail: undefined };
}

function applyPatch(a: Annotation, patch: Values): Annotation {
  const next: Record<string, unknown> = { ...a };
  const allowed = fieldsFor(a);
  for (const [key, value] of Object.entries(patch)) {
    if (key === "noteText") {
      if (a.type === "note") next.text = value;
      continue;
    }
    if (key === "stampPreset" || key === "stampLabel") {
      if (a.type === "stamp") Object.assign(next, stampPatch(a, patch));
      continue;
    }
    if (key === "scale") {
      if (a.type === "measure") next.scale = sanitizeScale(value);
      continue;
    }
    if (key === "size" && a.type === "math") {
      next.rect = resizeMath(a, Number(value)).rect;
      continue;
    }
    if (key === "border") {
      if (a.type === "text") Object.assign(next, { border: value, borderWidth: a.borderWidth ?? 1 });
      continue;
    }
    if (allowed.includes(key as Field)) next[key] = value;
  }
  // Texte modifié : choisir une police, le gras ou l'italique, c'est renoncer à la police d'origine.
  if (a.type === "text" && a.cover && !("matchFont" in patch) && ("font" in patch || "bold" in patch || "italic" in patch)) next.matchFont = false;
  next.modifiedAt = Date.now();
  return next as unknown as Annotation;
}

/** Réglages du stylet, avec l'outil Dessin. */
function PenOptions() {
  const t = useT();
  const prefs = usePrefs();
  return (
    <Row label={t("props.pen")}>
      {(["penPressure", "palmRejection"] as const).map((key) => (
        <label key={key} className="mb-2 flex gap-2 text-[12.5px] leading-snug">
          <input type="checkbox" className="mt-0.5 shrink-0 accent-accent-600" checked={prefs[key]} onChange={(e) => prefs.set({ [key]: e.target.checked })} />
          <span>{t(`props.${key}`)}</span>
        </label>
      ))}
    </Row>
  );
}

/** Mode d'emploi affiché pour les outils qui en ont besoin. */
const TOOL_NOTES: Partial<Record<Tool, MessageKey>> = {
  eraser: "tool.hint.eraser",
  polygon: "tool.hint.poly",
  polyline: "tool.hint.poly",
  cloud: "tool.hint.poly",
  measurePerimeter: "tool.hint.poly",
  measureArea: "tool.hint.poly",
  measureDistance: "tool.hint.measureDistance",
  redact: "tool.hint.redact",
  formEdit: "form.note",
  formText: "form.note",
  formCheck: "form.note",
  formRadio: "form.note",
  formCombo: "form.note",
  formList: "form.note",
};

export function PropertiesPanel({ tab }: { tab: Tab }) {
  const t = useT();
  const tool = useApp((s) => s.tool);
  usePrefs((s) => s.toolStyles); // rafraîchit l'affichage quand le style d'un outil change
  const selected = tab.model.annotations.filter((a) => tab.selection.includes(a.id));
  const locked = tab.locked;

  let body: ReactNode;
  if (selected.length > 0 && selected.every(isField)) {
    body = <FieldProperties tab={tab} fields={selected} />;
  } else if (selected.length > 0) {
    const first = selected[0];
    const fields = selected.map(fieldsFor).reduce((acc, f) => acc.filter((x) => f.includes(x)));
    const cover = selected.some((a) => a.type === "text" && a.cover);
    const title = selected.length === 1 ? t(annotationLabel(first)) : t("props.selection", { n: selected.length });
    body = (
      <>
        <h3 className="mb-4 font-semibold">{title}</h3>
        {cover && (
          <p className="mb-4 flex gap-2 rounded-md bg-amber-50 p-2.5 text-[12px] leading-snug text-amber-900 dark:bg-amber-950/60 dark:text-amber-100">
            <Info size={15} className="mt-px shrink-0" aria-hidden="true" />
            {t("props.editTextNote")}
          </p>
        )}
        {selected.length === 1 && first.type === "math" && (
          <Button className="mb-4 w-full" onClick={() => openMath(tab.id, first.id)} disabled={locked}>
            <Radical size={14} aria-hidden="true" /> {t("math.edit")}
          </Button>
        )}
        <Editor
          fields={fields}
          values={valuesOf(first)}
          highlight={first.type === "highlight"}
          onChange={(patch, key) => {
            if (locked) return;
            updateAnnotations(tab.id, tab.selection, (a) => applyPatch(a, patch), `props:${key}:${tab.selection.join(",")}`);
          }}
        />
        <div className="mt-2 flex flex-wrap gap-2">
          <Button onClick={() => duplicateSelection(tab.id)} disabled={locked}>
            <Copy size={14} aria-hidden="true" /> {t("props.duplicate")}
          </Button>
          <Button onClick={() => bringToFront(tab.id)} disabled={locked}>
            <BringToFront size={14} aria-hidden="true" /> {t("props.bringFront")}
          </Button>
          <Button variant="danger" onClick={() => deleteSelection(tab.id)} disabled={locked}>
            <Trash size={14} aria-hidden="true" /> {t("props.delete")}
          </Button>
        </div>
      </>
    );
  } else if (TOOL_FIELDS[tool]) {
    const style = toolStyle(tool);
    body = (
      <>
        <h3 className="mb-4 font-semibold">{t("props.tool", { name: t(`tool.${tool}` as MessageKey) })}</h3>
        {tool === "editText" && (
          <p className="mb-4 flex gap-2 rounded-md bg-amber-50 p-2.5 text-[12px] leading-snug text-amber-900 dark:bg-amber-950/60 dark:text-amber-100">
            <Info size={15} className="mt-px shrink-0" aria-hidden="true" />
            {t("props.editTextNote")}
          </p>
        )}
        {TOOL_NOTES[tool] && <p className="mb-4 text-[12px] leading-snug text-[var(--text-muted)]">{t(TOOL_NOTES[tool])}</p>}
        <Editor fields={TOOL_FIELDS[tool]!} values={style} highlight={tool === "highlight"} onChange={(patch) => setToolStyle(tool, patch)} />
        {tool === "ink" && <PenOptions />}
      </>
    );
  } else {
    body = <p className="leading-relaxed text-[var(--text-muted)]">{t("props.empty")}</p>;
  }

  return <div className={cx("scroll-thin min-h-0 flex-1 overflow-y-auto p-4")}>{body}</div>;
}
