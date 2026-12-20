/**
 * Panneau de correction de copies : barème et total, barèmes gardés d'une copie à l'autre, et
 * commentaires réutilisables à poser sur la page.
 */
import { Ellipsis, FileDown, FileUp, MapPin, Pencil, Plus, Trash } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useT } from "../../i18n";
import { usePrefs } from "../../state/prefs";
import { toast, useApp } from "../../state/store";
import type { Grading, SkillRow, Tab } from "../../state/types";
import { MenuButton } from "../../components/Menu";
import { Button, cx, IconButton, inputClass } from "../../components/ui";
import { ClassBar } from "./ClassBar";
import { exportShared, importShared, remarksOf, samePlacing, saveRemarks, startPlacing, updateGrading } from "./actions";
import { emptyGrading, formatPoints, fromTemplate, GRADE_STEPS, GRADE_TOTAL, gradingTotals, nextRow, nextSkill, parsePoints, SKILL_COLORS, SKILL_LEVELS, SKILL_TARGET, skillCode, toTemplate } from "./grading";

const heading = "text-[11.5px] font-semibold tracking-wide text-[var(--text-muted)] uppercase";
const iconClass = "inline-flex h-6 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-black/5 hover:text-[var(--text)] disabled:opacity-35 dark:hover:bg-white/10";

/** Champ de points : accepte la virgule ou le point, et garde la saisie telle quelle tant qu'on y est. */
function PointsInput({
  value,
  label,
  placeholder,
  disabled,
  allowNegative,
  required,
  over,
  className,
  onChange,
  onEnter,
}: {
  value: number | null;
  label: string;
  placeholder?: string;
  disabled?: boolean;
  allowNegative?: boolean;
  /** Un champ vidé reprend sa valeur en quittant. */
  required?: boolean;
  over?: boolean;
  className?: string;
  onChange: (value: number | null) => void;
  onEnter?: (input: HTMLInputElement, back: boolean) => void;
}) {
  const lang = usePrefs((s) => s.language);
  const shown = value === null ? "" : formatPoints(value, lang);
  const [draft, setDraft] = useState<string | null>(null);
  const parsed = draft === null ? value : parsePoints(draft, allowNegative);
  const invalid = draft !== null && parsed === undefined;
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      aria-invalid={invalid || undefined}
      title={label}
      placeholder={placeholder}
      disabled={disabled}
      value={draft ?? shown}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = parsePoints(e.target.value, allowNegative);
        if (n !== undefined && !(required && n === null)) onChange(n);
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          // Sans quoi la même frappe activerait le bouton qui reçoit le focus.
          e.preventDefault();
          onEnter?.(e.currentTarget, e.shiftKey);
        }
        if (e.key === "Escape") e.currentTarget.blur();
      }}
      className={cx(inputClass, "px-1 text-center tabular-nums", (invalid || over) && "border-amber-500 text-amber-800 dark:text-amber-300", className)}
    />
  );
}

function Scheme({ tab, grading }: { tab: Tab; grading: Grading }) {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const placing = useApp((s) => s.placing);
  const locked = tab.locked;
  const totals = gradingTotals(grading);
  const list = useRef<HTMLUListElement>(null);
  const focusNew = useRef(false);

  const patchRow = (id: string, patch: Partial<Grading["rows"][number]>, key: string) =>
    updateGrading(tab.id, (g) => ({ ...g, rows: g.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }), `grading:${key}:${id}`);

  // Entrée passe aux points de la question suivante (Maj + Entrée : la précédente).
  const step = (input: HTMLInputElement, back: boolean) => {
    const all = [...(list.current?.querySelectorAll<HTMLInputElement>("[data-points] input") ?? [])];
    // Après la dernière question d'une copie de la classe : le bouton de la copie suivante.
    const next = all[all.indexOf(input) + (back ? -1 : 1)] ?? (back ? null : document.querySelector<HTMLElement>("[data-next-copy]"));
    next?.focus();
  };

  useEffect(() => {
    if (!focusNew.current) return;
    focusNew.current = false;
    const labels = list.current?.querySelectorAll<HTMLInputElement>("[data-label]");
    labels?.[labels.length - 1]?.focus();
  }, [grading.rows.length]);

  const add = () => {
    focusNew.current = true;
    updateGrading(tab.id, (g) => ({ ...g, rows: [...g.rows, nextRow(g, (n) => t("grading.rowName", { n }))] }));
  };

  return (
    <>
      {grading.rows.length === 0 ? (
        <p className="mb-3 leading-relaxed text-[var(--text-muted)]">{t("grading.empty")}</p>
      ) : (
        <ul ref={list} className="mb-2 space-y-1">
          {grading.rows.map((row, i) => {
            const name = row.label || t("grading.rowName", { n: i + 1 });
            const armed = samePlacing(placing, { kind: "grade", target: row.id });
            return (
              <li key={row.id} className="flex items-center gap-1">
                <input
                  data-label
                  aria-label={t("grading.rowLabel", { n: i + 1 })}
                  value={row.label}
                  maxLength={200}
                  title={row.label}
                  disabled={locked}
                  onFocus={(e) => e.target.select()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") e.currentTarget.closest("li")?.querySelector<HTMLInputElement>("[data-points] input")?.focus();
                  }}
                  onChange={(e) => patchRow(row.id, { label: e.target.value }, "label")}
                  className={cx(inputClass, "min-w-0 flex-1 text-[12.5px]")}
                />
                <span data-points className="contents">
                  <PointsInput
                    value={row.points}
                    label={t("grading.rowPoints", { name })}
                    placeholder="–"
                    disabled={locked}
                    allowNegative
                    over={row.max > 0 && (row.points ?? 0) > row.max}
                    className="w-10"
                    onChange={(points) => patchRow(row.id, { points }, "points")}
                    onEnter={step}
                  />
                </span>
                <span aria-hidden="true" className="text-[var(--text-muted)]">
                  /
                </span>
                <PointsInput value={row.max} label={t("grading.rowMax", { name })} disabled={locked} required className="w-9" onChange={(max) => max !== null && patchRow(row.id, { max }, "max")} />
                <button
                  type="button"
                  aria-label={t("grading.rowPlace", { name })}
                  title={t("grading.rowPlace", { name })}
                  aria-pressed={armed}
                  disabled={locked}
                  onClick={() => startPlacing(armed ? null : { kind: "grade", target: row.id })}
                  className={cx(iconClass, armed && "bg-accent-100 text-accent-800 dark:bg-accent-900/60 dark:text-accent-200")}
                >
                  <MapPin size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={t("grading.rowDelete", { name })}
                  title={t("grading.rowDelete", { name })}
                  disabled={locked}
                  onClick={() => updateGrading(tab.id, (g) => ({ ...g, rows: g.rows.filter((r) => r.id !== row.id) }))}
                  className={cx(iconClass, "-ml-1")}
                >
                  <Trash size={13} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Button onClick={add} disabled={locked} className="w-full">
        <Plus size={14} aria-hidden="true" /> {t("grading.addRow")}
      </Button>

      {grading.rows.length > 0 && (
        <div className="mt-4 rounded-lg border border-[var(--panel-border)] p-2.5">
          <dl className="mb-2 flex items-baseline justify-between gap-2 text-[12.5px]">
            <dt className="text-[var(--text-muted)]">{t("grading.sum")}</dt>
            <dd className="tabular-nums">
              {formatPoints(totals.points, lang)} / {formatPoints(totals.max, lang)}
            </dd>
          </dl>
          <div className="mb-2 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-[12.5px]">
            <span className="text-[var(--text-muted)]">{t("grading.outOf")}</span>
            <PointsInput
              value={grading.outOf}
              label={t("grading.outOf")}
              placeholder={formatPoints(totals.max, lang)}
              disabled={locked}
              className="w-[72px] justify-self-end"
              onChange={(outOf) => updateGrading(tab.id, (g) => ({ ...g, outOf: outOf || null }), "grading:outOf")}
            />
            <label className="text-[var(--text-muted)]" htmlFor="grading-step">
              {t("grading.step")}
            </label>
            <select
              id="grading-step"
              value={grading.step}
              disabled={locked}
              onChange={(e) => updateGrading(tab.id, (g) => ({ ...g, step: Number(e.target.value) }))}
              className={cx(inputClass, "w-[72px] justify-self-end px-1")}
            >
              {GRADE_STEPS.map((s) => (
                <option key={s} value={s}>
                  {s === 0.01 ? t("grading.stepNone") : formatPoints(s, lang)}
                </option>
              ))}
            </select>
          </div>
          <p className="flex items-baseline justify-between border-t border-[var(--panel-border)] pt-2" aria-live="polite">
            <span className="font-semibold">{t("grading.grade")}</span>
            <span className="text-[20px] font-bold text-red-600 tabular-nums dark:text-red-400">
              {totals.graded ? formatPoints(totals.grade, lang) : "–"} / {formatPoints(totals.outOf, lang)}
            </span>
          </p>
          {totals.missing > 0 && totals.graded > 0 && (
            <p className="mt-0.5 text-right text-[11.5px] text-[var(--text-muted)]">{totals.missing === 1 ? t("grading.missing1") : t("grading.missing", { n: totals.missing })}</p>
          )}
          <Button
            variant={samePlacing(placing, { kind: "grade", target: GRADE_TOTAL }) ? "primary" : "secondary"}
            aria-pressed={samePlacing(placing, { kind: "grade", target: GRADE_TOTAL })}
            className="mt-2 w-full"
            disabled={locked}
            onClick={() => startPlacing(samePlacing(placing, { kind: "grade", target: GRADE_TOTAL }) ? null : { kind: "grade", target: GRADE_TOTAL })}
          >
            <MapPin size={14} aria-hidden="true" /> {t("grading.placeTotal")}
          </Button>
        </div>
      )}
    </>
  );
}

/** Compétences : un niveau de maîtrise chacune, posable sur la copie comme une note. */
function Skills({ tab, grading }: { tab: Tab; grading: Grading }) {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const placing = useApp((s) => s.placing);
  const locked = tab.locked;
  const skills = grading.skills ?? [];
  const list = useRef<HTMLUListElement>(null);
  const focusNew = useRef(false);

  useEffect(() => {
    if (!focusNew.current) return;
    focusNew.current = false;
    const labels = list.current?.querySelectorAll<HTMLInputElement>("[data-skill]");
    labels?.[labels.length - 1]?.focus();
  }, [skills.length]);

  const patch = (id: string, change: Partial<SkillRow>, key?: string) =>
    updateGrading(tab.id, (g) => ({ ...g, skills: (g.skills ?? []).map((s) => (s.id === id ? { ...s, ...change } : s)) }), key && `skill:${id}:${key}`);
  const add = () => {
    focusNew.current = true;
    updateGrading(tab.id, (g) => ({ ...g, skills: [...(g.skills ?? []), nextSkill(g, (n) => t("skills.name", { n }))] }));
  };
  const remove = (id: string) =>
    updateGrading(tab.id, (g) => {
      const rest = (g.skills ?? []).filter((s) => s.id !== id);
      const { skills: _gone, ...other } = g;
      return rest.length ? { ...g, skills: rest } : other;
    });

  return (
    <section aria-label={t("skills.title")} className="mt-5">
      <h3 className={cx(heading, "mb-1.5")}>{t("skills.title")}</h3>
      {skills.length === 0 ? (
        <p className="mb-2 text-[12px] leading-relaxed text-[var(--text-muted)]">{t("skills.empty")}</p>
      ) : (
        <ul ref={list} className="mb-2 space-y-2.5">
          {skills.map((skill, i) => {
            const name = skill.label || t("skills.name", { n: i + 1 });
            const target = SKILL_TARGET + skill.id;
            const armed = samePlacing(placing, { kind: "grade", target });
            return (
              <li key={skill.id}>
                <div className="flex items-center gap-1">
                  <input
                    data-skill
                    aria-label={t("skills.label", { n: i + 1 })}
                    value={skill.label}
                    maxLength={200}
                    title={skill.label}
                    disabled={locked}
                    onFocus={(e) => e.target.select()}
                    onKeyDown={(e) => e.stopPropagation()}
                    onChange={(e) => patch(skill.id, { label: e.target.value }, "label")}
                    className={cx(inputClass, "min-w-0 flex-1 text-[12.5px]")}
                  />
                  <button
                    type="button"
                    aria-label={t("skills.place", { name })}
                    title={t("skills.place", { name })}
                    aria-pressed={armed}
                    disabled={locked}
                    onClick={() => startPlacing(armed ? null : { kind: "grade", target })}
                    className={cx(iconClass, armed && "bg-accent-100 text-accent-800 dark:bg-accent-900/60 dark:text-accent-200")}
                  >
                    <MapPin size={14} aria-hidden="true" />
                  </button>
                  <button type="button" aria-label={t("skills.delete", { name })} title={t("skills.delete", { name })} disabled={locked} onClick={() => remove(skill.id)} className={cx(iconClass, "-ml-1")}>
                    <Trash size={13} aria-hidden="true" />
                  </button>
                </div>
                <div role="group" aria-label={t("skills.levelOf", { name })} className="mt-1 grid grid-cols-4 gap-1">
                  {SKILL_LEVELS.map((level) => {
                    const on = skill.level === level;
                    const color = SKILL_COLORS[level - 1];
                    return (
                      <button
                        key={level}
                        type="button"
                        aria-pressed={on}
                        title={t(`skills.level${level}`)}
                        aria-label={t(`skills.level${level}`)}
                        disabled={locked}
                        onClick={() => patch(skill.id, { level: on ? null : level })}
                        style={on ? { background: color, borderColor: color, color: "#fff" } : { borderColor: color, color }}
                        className="h-6 rounded border text-[11.5px] font-semibold disabled:opacity-40"
                      >
                        {skillCode(level, lang)}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Button onClick={add} disabled={locked} className="w-full">
        <Plus size={14} aria-hidden="true" /> {t("skills.add")}
      </Button>
    </section>
  );
}

/** Barèmes gardés dans les préférences, pour la copie suivante. */
function Templates({ tab }: { tab: Tab }) {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const templates = usePrefs((s) => s.gradingTemplates);
  if (!templates.length) return null;
  return (
    <section aria-label={t("grading.templates")} className="mt-5">
      <h3 className={cx(heading, "mb-1.5")}>{t("grading.templates")}</h3>
      <ul className="space-y-0.5">
        {templates.map((tpl) => {
          const max = tpl.rows.reduce((n, r) => n + r.max, 0);
          return (
            <li key={tpl.id} className="flex items-center gap-1 rounded-md hover:bg-black/5 dark:hover:bg-white/5">
              <button
                type="button"
                title={t("grading.templateUse", { name: tpl.name })}
                disabled={tab.locked}
                onClick={() => updateGrading(tab.id, (g) => ({ ...fromTemplate(tpl), ...(g.student ? { student: g.student } : {}) }))}
                className="min-w-0 flex-1 px-2 py-1.5 text-left disabled:opacity-40"
              >
                <span className="block truncate text-[12.5px]">{tpl.name}</span>
                <span className="block text-[11.5px] text-[var(--text-muted)]">{[tpl.rows.length ? t("grading.templateDetail", { n: tpl.rows.length, max: formatPoints(max, lang) }) : "", tpl.skills?.length ? t("skills.count", { n: tpl.skills.length }) : ""].filter(Boolean).join(" · ")}</span>
              </button>
              <button
                type="button"
                aria-label={t("grading.templateDelete", { name: tpl.name })}
                title={t("grading.templateDelete", { name: tpl.name })}
                onClick={() => usePrefs.getState().set({ gradingTemplates: templates.filter((x) => x.id !== tpl.id) })}
                className={iconClass}
              >
                <Trash size={13} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Échange avec les collègues : barèmes gardés et commentaires, dans un fichier. */
function Sharing() {
  const t = useT();
  const nothing = usePrefs((s) => !s.gradingTemplates.length && s.remarks === null);
  return (
    <section aria-label={t("grading.share")} className="mt-5 border-t border-[var(--panel-border)] pt-3">
      <h3 className={cx(heading, "mb-1.5")}>{t("grading.share")}</h3>
      <div className="flex flex-col gap-1">
        <Button variant="ghost" className="justify-start" disabled={nothing} title={t("grading.shareExportHint")} onClick={() => void exportShared()}>
          <FileDown size={14} aria-hidden="true" /> {t("grading.shareExport")}
        </Button>
        <Button variant="ghost" className="justify-start" title={t("grading.shareImportHint")} onClick={() => void importShared()}>
          <FileUp size={14} aria-hidden="true" /> {t("grading.shareImport")}
        </Button>
      </div>
    </section>
  );
}

const keepKeys = (e: KeyboardEvent) => e.stopPropagation();

function Remarks({ tab }: { tab: Tab }) {
  const t = useT();
  const saved = usePrefs((s) => s.remarks);
  usePrefs((s) => s.language); // la liste proposée suit la langue
  const placing = useApp((s) => s.placing);
  const remarks = remarksOf(saved);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const locked = tab.locked;

  const add = (value: string) => {
    if (!value.trim()) return;
    saveRemarks([...remarks, value]);
    setText("");
  };
  const finishEdit = () => {
    if (editing === null) return;
    saveRemarks(remarks.map((r, i) => (i === editing ? draft : r)));
    setEditing(null);
  };

  // Un texte écrit sur la copie peut rejoindre la liste.
  const selected = tab.selection.length === 1 ? tab.model.annotations.find((a) => a.id === tab.selection[0]) : undefined;
  const written = selected && (selected.type === "note" || (selected.type === "text" && !selected.cover)) ? selected.text.trim() : "";
  const keepable = written && !remarks.includes(written) ? written : "";

  return (
    <section aria-label={t("grading.remarks")} className="mt-5">
      <h3 className={cx(heading, "mb-1")}>{t("grading.remarks")}</h3>
      <p className="mb-1.5 text-[11.5px] leading-snug text-[var(--text-muted)]">{t("grading.remarksHint")}</p>
      <ul className="mb-2 space-y-0.5">
        {remarks.map((remark, i) =>
          editing === i ? (
            <li key={i}>
              <textarea
                autoFocus
                aria-label={t("grading.remarkEdit", { text: remark })}
                value={draft}
                rows={2}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={finishEdit}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    finishEdit();
                  } else if (e.key === "Escape") setEditing(null);
                }}
                className="w-full resize-none rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] p-1.5 text-[12.5px]"
              />
            </li>
          ) : (
            <li
              key={i}
              className={cx(
                "group flex items-start rounded-md",
                samePlacing(placing, { kind: "remark", text: remark }) ? "bg-accent-100 text-accent-900 dark:bg-accent-900/60 dark:text-accent-100" : "hover:bg-black/5 dark:hover:bg-white/5",
              )}
            >
              <button
                type="button"
                aria-pressed={samePlacing(placing, { kind: "remark", text: remark })}
                disabled={locked}
                onClick={() => startPlacing(samePlacing(placing, { kind: "remark", text: remark }) ? null : { kind: "remark", text: remark })}
                className="min-w-0 flex-1 px-2 py-1 text-left text-[12.5px] leading-snug whitespace-pre-wrap disabled:opacity-40"
              >
                {remark}
              </button>
              <span className="flex shrink-0 pt-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
                <button
                  type="button"
                  aria-label={t("grading.remarkEdit", { text: remark })}
                  title={t("grading.remarkEdit", { text: remark })}
                  onClick={() => {
                    setDraft(remark);
                    setEditing(i);
                  }}
                  className={iconClass}
                >
                  <Pencil size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={t("grading.remarkDelete", { text: remark })}
                  title={t("grading.remarkDelete", { text: remark })}
                  onClick={() => saveRemarks(remarks.filter((_, j) => j !== i))}
                  className={iconClass}
                >
                  <Trash size={13} aria-hidden="true" />
                </button>
              </span>
            </li>
          ),
        )}
      </ul>
      {keepable && (
        <Button className="mb-2 w-full" onClick={() => add(keepable)} title={keepable}>
          <Plus size={14} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{t("grading.remarkKeep", { text: keepable })}</span>
        </Button>
      )}
      <div className="flex items-start gap-1">
        <textarea
          aria-label={t("grading.remarkAdd")}
          placeholder={t("grading.remarkAdd")}
          value={text}
          rows={2}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              add(text);
            }
          }}
          className="min-w-0 flex-1 resize-none rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] p-1.5 text-[12.5px]"
        />
        <IconButton label={t("grading.remarkAddButton")} disabled={!text.trim()} onClick={() => add(text)}>
          <Plus size={15} />
        </IconButton>
      </div>
    </section>
  );
}

export function GradingPanel({ tab }: { tab: Tab }) {
  const t = useT();
  const placing = useApp((s) => s.placing);
  const grading = tab.model.grading ?? emptyGrading();
  const [naming, setNaming] = useState<string | null>(null);
  const started = grading.rows.length > 0 || !!grading.skills?.length;

  const keep = () => {
    const name = naming?.trim();
    if (!name) return;
    const others = usePrefs.getState().gradingTemplates.filter((x) => x.name !== name);
    usePrefs.getState().set({ gradingTemplates: [...others, toTemplate(grading, name)].sort((a, b) => a.name.localeCompare(b.name)) });
    setNaming(null);
    toast("success", t("grading.kept", { name }));
  };

  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-3">
      <ClassBar tab={tab} />
      {tab.locked && <p className="mb-3 rounded-md bg-black/5 p-2 text-[12px] leading-snug dark:bg-white/10">{t("grading.locked")}</p>}
      {placing && (
        <p role="status" className="sticky top-0 z-10 mb-3 rounded-md bg-accent-100 p-2 text-[12px] leading-snug text-accent-900 shadow-sm dark:bg-accent-900 dark:text-accent-100">
          {t("grading.placeHint")}
        </p>
      )}
      <section aria-label={t("grading.scheme")}>
        <div className="mb-1 flex min-h-8 items-center justify-between">
          <h3 className={heading}>{t("grading.scheme")}</h3>
          {started && (
            <MenuButton
              label={t("grading.options")}
              icon={<Ellipsis size={15} />}
              disabled={tab.locked}
              width="w-60"
              items={[
                { id: "keep", label: t("grading.keep"), onSelect: () => setNaming("") },
                {
                  id: "clear",
                  label: t("grading.clear"),
                  disabled: grading.rows.every((r) => r.points === null) && !grading.skills?.some((s) => s.level !== null),
                  onSelect: () =>
                    updateGrading(tab.id, (g) => ({ ...g, rows: g.rows.map((r) => ({ ...r, points: null })), ...(g.skills ? { skills: g.skills.map((s) => ({ ...s, level: null })) } : {}) })),
                },
                { id: "remove", label: t("grading.remove"), separator: true, onSelect: () => updateGrading(tab.id, () => undefined) },
              ]}
            />
          )}
        </div>
        {naming !== null && (
          <form
            className="mb-3 flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              keep();
            }}
          >
            <input
              autoFocus
              aria-label={t("grading.keepName")}
              placeholder={t("grading.keepName")}
              value={naming}
              maxLength={120}
              onChange={(e) => setNaming(e.target.value)}
              onKeyDown={(e) => {
                keepKeys(e);
                if (e.key === "Escape") setNaming(null);
              }}
              className={cx(inputClass, "min-w-0 flex-1 px-2")}
            />
            <Button type="submit" variant="primary" disabled={!naming.trim()}>
              {t("toolbar.save")}
            </Button>
          </form>
        )}
        <Scheme tab={tab} grading={grading} />
      </section>
      <Skills tab={tab} grading={grading} />
      <Templates tab={tab} />
      <Remarks tab={tab} />
      <Sharing />
    </div>
  );
}
