/** Propriétés des champs de formulaire sélectionnés : nom, règles de saisie, choix, aspect. */
import {
  AlignStartHorizontal,
  AlignStartVertical,
  Copy,
  Info,
  MoveHorizontal,
  MoveVertical,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  Trash,
  Ungroup,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT, type MessageKey } from "../../i18n";
import { PALETTE } from "../../lib/color";
import type { FieldAnnotation, Tab } from "../../state/types";
import { Button, ColorPicker, cx, IconButton, inputClass, PropertyRow } from "../../components/ui";
import { deleteSelection, duplicateSelection, updateAnnotations } from "../annotations/actions";
import { arrangeFields, newRadioGroup, renameChoice, renameField } from "./edit";
import { isChoice, isField, isToggle } from "./fields";

/** Champ de texte validé en quittant le champ ou avec Entrée (pas à chaque frappe). */
function CommitInput({ id, value, onCommit, placeholder }: { id: string; value: string; onCommit: (value: string) => void; placeholder?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  // Un clic sur un autre champ peut retirer cette saisie avant son « blur » : on la valide alors.
  const pending = useRef(() => undefined as void);
  pending.current = () => {
    if (draft !== value) onCommit(draft);
  };
  useEffect(() => () => pending.current(), []);
  return (
    <input
      id={id}
      value={draft}
      maxLength={120}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(value);
      }}
      onBlur={() => {
        pending.current();
        // Nom refusé (vide, par exemple) : on réaffiche l'ancien.
        setDraft(value);
      }}
      className={cx(inputClass, "w-full px-2")}
    />
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="mb-2 flex items-center gap-2 text-[12.5px]">
      <input type="checkbox" className="accent-accent-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** Liste des choix, un par ligne. */
function OptionsEditor({ options, onChange }: { options: string[]; onChange: (options: string[]) => void }) {
  const t = useT();
  return (
    <PropertyRow label={t("form.options")} htmlFor="field-options">
      <textarea
        id="field-options"
        value={options.join("\n")}
        onKeyDown={(e) => e.stopPropagation()}
        onChange={(e) => onChange(e.target.value.split("\n"))}
        className="h-28 w-full resize-none rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] p-2"
      />
      <p className="mt-1 text-[11.5px] text-[var(--text-muted)]">{t("form.optionsHint")}</p>
    </PropertyRow>
  );
}

export function FieldProperties({ tab, fields }: { tab: Tab; fields: FieldAnnotation[] }) {
  const t = useT();
  const first = fields[0];
  const single = fields.length === 1;
  const ids = fields.map((a) => a.id);
  const all = (test: (a: FieldAnnotation) => boolean) => fields.every(test);
  const patch = (change: Partial<FieldAnnotation>, key: string) =>
    updateAnnotations(tab.id, ids, (a) => (isField(a) ? { ...a, ...change, modifiedAt: Date.now() } : a), `field:${key}:${ids.join(",")}`);
  const sharedName = single && first.kind !== "radio" && tab.model.annotations.some((a) => isField(a) && a.id !== first.id && a.name === first.name);
  const texts = all((a) => a.kind === "text");

  return (
    <>
      <h3 className="mb-4 font-semibold">{single ? t(`form.kind.${first.kind}` as MessageKey) : t("form.selection", { n: fields.length })}</h3>

      {single && (
        <PropertyRow label={t(first.kind === "radio" ? "form.group" : "form.fieldName")} htmlFor="field-name">
          <CommitInput key={first.id} id="field-name" value={first.name} onCommit={(name) => renameField(tab.id, first.id, name)} />
          {sharedName && (
            <p className="mt-1.5 flex gap-1.5 text-[11.5px] leading-snug text-[var(--text-muted)]">
              <Info size={13} className="mt-px shrink-0" aria-hidden="true" />
              {t("form.sharedName")}
            </p>
          )}
        </PropertyRow>
      )}
      {single && first.kind === "radio" && (
        <PropertyRow label={t("form.choiceValue")} htmlFor="field-choice">
          <CommitInput key={first.id} id="field-choice" value={first.onValue ?? ""} onCommit={(value) => renameChoice(tab.id, first.id, value)} />
        </PropertyRow>
      )}
      {all((a) => a.kind === "radio") && (
        <Button className="mb-4" onClick={() => newRadioGroup(tab.id, ids)}>
          <Ungroup size={14} aria-hidden="true" /> {t("form.newGroup")}
        </Button>
      )}
      {single && (
        <PropertyRow label={t("form.tooltip")} htmlFor="field-tooltip">
          <input
            id="field-tooltip"
            value={first.tooltip ?? ""}
            maxLength={200}
            placeholder={t("form.tooltipPlaceholder")}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => patch({ tooltip: e.target.value }, "tooltip")}
            className={cx(inputClass, "w-full px-2")}
          />
        </PropertyRow>
      )}
      {single && isChoice(first.kind) && <OptionsEditor options={first.options} onChange={(options) => patch({ options }, "options")} />}

      <div className="mb-4">
        <Toggle label={t("form.required")} checked={all((a) => !!a.required)} onChange={(required) => patch({ required }, "required")} />
        <Toggle label={t("form.readOnly")} checked={all((a) => !!a.readOnly)} onChange={(readOnly) => patch({ readOnly }, "readOnly")} />
        {texts && <Toggle label={t("form.multiline")} checked={all((a) => !!a.multiline)} onChange={(multiline) => patch({ multiline }, "multiline")} />}
      </div>
      {texts && (
        <PropertyRow label={t("form.maxLen")} htmlFor="field-max">
          <input
            id="field-max"
            type="number"
            min={1}
            max={5000}
            value={first.maxLen ?? ""}
            placeholder={t("form.noLimit")}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              const n = Math.round(Number(e.target.value));
              patch({ maxLen: n > 0 ? Math.min(n, 5000) : undefined }, "maxLen");
            }}
            className={cx(inputClass, "w-28 px-2")}
          />
        </PropertyRow>
      )}

      {!all((a) => isToggle(a.kind)) && (
        <PropertyRow label={`${t("props.size")} (pt)`} htmlFor="field-size">
          <div className="flex items-center gap-2">
            <input
              id="field-size"
              type="number"
              min={4}
              max={72}
              step={0.5}
              value={first.size}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v >= 4 && v <= 72) patch({ size: v }, "size");
              }}
              className={cx(inputClass, "w-20 px-2")}
            />
            {texts &&
              (
                [
                  ["left", "props.alignLeft", TextAlignStart],
                  ["center", "props.alignCenter", TextAlignCenter],
                  ["right", "props.alignRight", TextAlignEnd],
                ] as const
              ).map(([align, label, Icon]) => (
                <IconButton key={align} label={t(label)} active={first.align === align} onClick={() => patch({ align }, "align")}>
                  <Icon size={16} />
                </IconButton>
              ))}
          </div>
        </PropertyRow>
      )}
      <PropertyRow label={t("props.color")}>
        <ColorPicker label={t("props.color")} value={first.color} colors={PALETTE} onChange={(c) => c && patch({ color: c }, "color")} />
      </PropertyRow>
      <PropertyRow label={t("props.border")}>
        <ColorPicker label={t("props.border")} value={first.border} colors={PALETTE} allowNone noneLabel={t("props.noBorder")} onChange={(border) => patch({ border }, "border")} />
      </PropertyRow>
      <PropertyRow label={t("props.background")}>
        <ColorPicker
          label={t("props.background")}
          value={first.background}
          colors={["#ffffff", "#f3f4f6", "#eef2ff", "#fef9c3"]}
          allowNone
          noneLabel={t("props.transparent")}
          onChange={(background) => patch({ background }, "background")}
        />
      </PropertyRow>

      {fields.length > 1 && (
        <PropertyRow label={t("form.arrange")}>
          <div className="flex gap-1">
            {(
              [
                ["left", "form.alignLeft", AlignStartVertical],
                ["top", "form.alignTop", AlignStartHorizontal],
                ["width", "form.sameWidth", MoveHorizontal],
                ["height", "form.sameHeight", MoveVertical],
              ] as const
            ).map(([how, label, Icon]) => (
              <IconButton key={how} label={t(label)} onClick={() => arrangeFields(tab.id, ids, how)}>
                <Icon size={16} />
              </IconButton>
            ))}
          </div>
        </PropertyRow>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button onClick={() => duplicateSelection(tab.id)}>
          <Copy size={14} aria-hidden="true" /> {t("props.duplicate")}
        </Button>
        <Button variant="danger" onClick={() => deleteSelection(tab.id)}>
          <Trash size={14} aria-hidden="true" /> {t("props.delete")}
        </Button>
      </div>
    </>
  );
}
