/**
 * Panneau de propriétés : couleur, épaisseur, police… de l'outil actif ou des annotations
 * sélectionnées.
 */
import { BringToFront, Copy, Info, TextAlignCenter, TextAlignEnd, TextAlignStart, Trash } from "lucide-react";
import type { ReactNode } from "react";
import { useT, type MessageKey } from "../../i18n";
import { HIGHLIGHT_PALETTE, PALETTE } from "../../lib/color";
import { usePrefs } from "../../state/prefs";
import { setToolStyle, toolStyle, useApp } from "../../state/store";
import type { Annotation, FontFamily, Tab, TextAlign, Tool, ToolStyle } from "../../state/types";
import { Button, ColorPicker, cx, IconButton } from "../../components/ui";
import { bringToFront, deleteSelection, duplicateSelection, updateAnnotations } from "./actions";

type Field = "color" | "width" | "opacity" | "fill" | "font" | "size" | "bold" | "italic" | "align" | "background" | "noteText";

const TOOL_FIELDS: Partial<Record<Tool, Field[]>> = {
  highlight: ["color", "opacity"],
  underline: ["color"],
  strikeout: ["color"],
  note: ["color"],
  ink: ["color", "width", "opacity"],
  rect: ["color", "fill", "width", "opacity"],
  ellipse: ["color", "fill", "width", "opacity"],
  arrow: ["color", "width", "opacity"],
  text: ["font", "size", "color", "bold", "italic"],
  editText: ["font", "size", "color", "bold", "italic"],
};

function fieldsFor(a: Annotation): Field[] {
  switch (a.type) {
    case "highlight":
      return ["color", "opacity"];
    case "underline":
    case "strikeout":
      return ["color", "opacity"];
    case "ink":
    case "arrow":
      return ["color", "width", "opacity"];
    case "rect":
    case "ellipse":
      return ["color", "fill", "width", "opacity"];
    case "note":
      return ["color", "noteText"];
    case "text":
      return ["font", "size", "color", "bold", "italic", "align", "background"];
    case "image":
      return ["opacity"];
  }
}

function Row({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="mb-4">
      <label htmlFor={htmlFor} className="mb-1.5 block text-[11.5px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
        {label}
      </label>
      {children}
    </div>
  );
}

type Values = Partial<ToolStyle> & { align?: TextAlign; background?: string | null; noteText?: string };

function Editor({ fields, values, onChange, highlight }: { fields: Field[]; values: Values; onChange: (patch: Values, key: string) => void; highlight: boolean }) {
  const t = useT();
  const has = (f: Field) => fields.includes(f);
  return (
    <>
      {has("color") && (
        <Row label={t("props.color")}>
          <ColorPicker label={t("props.color")} value={values.color ?? null} colors={highlight ? HIGHLIGHT_PALETTE : PALETTE} onChange={(c) => c && onChange({ color: c }, "color")} />
        </Row>
      )}
      {has("fill") && (
        <Row label={t("props.fill")}>
          <ColorPicker label={t("props.fill")} value={values.fill ?? null} colors={PALETTE} allowNone noneLabel={t("props.noFill")} onChange={(c) => onChange({ fill: c }, "fill")} />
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
            </>
          )}
        </div>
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
  if (a.type === "note") v.noteText = a.text;
  return v;
}

function applyPatch(a: Annotation, patch: Values): Annotation {
  const next: Record<string, unknown> = { ...a };
  const allowed = fieldsFor(a);
  for (const [key, value] of Object.entries(patch)) {
    if (key === "noteText") {
      if (a.type === "note") next.text = value;
      continue;
    }
    if (allowed.includes(key as Field)) next[key] = value;
  }
  return next as unknown as Annotation;
}

const TYPE_LABEL: Record<Annotation["type"], MessageKey> = {
  highlight: "annot.highlight",
  underline: "annot.underline",
  strikeout: "annot.strikeout",
  ink: "annot.ink",
  rect: "annot.rect",
  ellipse: "annot.ellipse",
  arrow: "annot.arrow",
  note: "annot.note",
  text: "annot.text",
  image: "annot.image",
};

export function PropertiesPanel({ tab }: { tab: Tab }) {
  const t = useT();
  const tool = useApp((s) => s.tool);
  usePrefs((s) => s.toolStyles); // rafraîchit l'affichage quand le style d'un outil change
  const selected = tab.model.annotations.filter((a) => tab.selection.includes(a.id));
  const locked = tab.encrypted;

  let body: ReactNode;
  if (selected.length > 0) {
    const first = selected[0];
    const fields = selected.map(fieldsFor).reduce((acc, f) => acc.filter((x) => f.includes(x)));
    const cover = selected.some((a) => a.type === "text" && a.cover);
    const title =
      selected.length === 1
        ? first.type === "text" && first.cover
          ? t("annot.textEdit")
          : first.type === "image" && first.signature
            ? t("annot.signature")
            : t(TYPE_LABEL[first.type])
        : t("props.selection", { n: selected.length });
    body = (
      <>
        <h3 className="mb-4 font-semibold">{title}</h3>
        {cover && (
          <p className="mb-4 flex gap-2 rounded-md bg-amber-50 p-2.5 text-[12px] leading-snug text-amber-900 dark:bg-amber-950/60 dark:text-amber-100">
            <Info size={15} className="mt-px shrink-0" aria-hidden="true" />
            {t("props.overlayNote")}
          </p>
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
            {t("props.overlayNote")}
          </p>
        )}
        <Editor fields={TOOL_FIELDS[tool]!} values={style} highlight={tool === "highlight"} onChange={(patch) => setToolStyle(tool, patch)} />
      </>
    );
  } else {
    body = <p className="leading-relaxed text-[var(--text-muted)]">{t("props.empty")}</p>;
  }

  return (
    <aside aria-label={t("props.title")} className="scroll-thin flex w-[244px] shrink-0 flex-col overflow-y-auto border-l border-[var(--panel-border)] bg-[var(--panel-bg)]">
      <div className="border-b border-[var(--panel-border)] px-4 py-2.5 text-[12px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">{t("props.title")}</div>
      <div className={cx("p-4")}>{body}</div>
    </aside>
  );
}
