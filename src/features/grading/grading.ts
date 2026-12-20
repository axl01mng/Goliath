/**
 * Correction de copies : barème, total et note finale. Calcul pur, partagé entre le panneau, les
 * notes posées sur les pages et la relecture d'un fichier enregistré.
 */
import { uid } from "../../lib/id";
import type { DocModel, Grading, GradingRow, SkillLevel, SkillRow, StampAnnotation } from "../../state/types";

/** Cible d'une note posée sur la page : la note finale, ou une question (son identifiant). */
export const GRADE_TOTAL = "total";
/** Modèle des tampons de note : ils ne figurent pas dans la liste des tampons. */
export const GRADE_STAMP = "grade";
export const GRADE_COLOR = "#dc2626";
/** Cible d'une compétence posée sur la page : « skill: » suivi de son identifiant. */
export const SKILL_TARGET = "skill:";
export const SKILL_LEVELS: readonly SkillLevel[] = [1, 2, 3, 4];
/** Abréviations du livret scolaire (et leur équivalent anglais). */
export const SKILL_CODES: Record<"fr" | "en", readonly string[]> = { fr: ["MI", "MF", "MS", "TB"], en: ["I", "F", "S", "VG"] };
/** Rouge, orange, vert clair, vert foncé. */
export const SKILL_COLORS: readonly string[] = ["#dc2626", "#d97706", "#65a30d", "#15803d"];
const MAX_SKILLS = 60;

export const skillCode = (level: SkillLevel | null, lang: "fr" | "en") => (level ? SKILL_CODES[lang][level - 1] : "–");
const skillOf = (g: Grading, target: string): SkillRow | undefined => (target.startsWith(SKILL_TARGET) ? g.skills?.find((s) => s.id === target.slice(SKILL_TARGET.length)) : undefined);

/** Arrondis proposés ; 0,01 revient à ne pas arrondir. */
export const GRADE_STEPS = [0.01, 0.1, 0.25, 0.5, 1] as const;

const MAX_POINTS = 9999;
const MAX_ROWS = 300;
const MAX_LABEL = 200;
export const MAX_STUDENT = 120;

const tidy = (n: number) => Number(n.toFixed(2)) + 0;

/** Barème réutilisable : les questions et leurs points, sans les résultats d'une copie. */
export interface GradingTemplate {
  id: string;
  name: string;
  rows: { label: string; max: number }[];
  outOf: number | null;
  step: number;
  /** Intitulés des compétences évaluées. */
  skills?: string[];
}

export const emptyGrading = (): Grading => ({ rows: [], outOf: null, step: 0.01 });

/**
 * Points saisis : virgule ou point décimal, au centième. Champ vide : null (pas encore noté).
 * Saisie illisible ou hors limites : undefined.
 */
export function parsePoints(text: string, allowNegative = true): number | null | undefined {
  const s = text.trim().replace(/[−–]/, "-").replace(",", ".");
  if (!s) return null;
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return undefined;
  const n = Number(s);
  if (!Number.isFinite(n) || Math.abs(n) > MAX_POINTS || (n < 0 && !allowNegative)) return undefined;
  return tidy(n);
}

export function formatPoints(n: number, lang: "fr" | "en"): string {
  const s = String(tidy(n));
  return lang === "fr" ? s.replace(".", ",") : s;
}

export interface GradingTotals {
  points: number;
  max: number;
  /** Questions notées et questions restantes. */
  graded: number;
  missing: number;
  /** Note finale, ramenée sur `outOf` et arrondie. */
  grade: number;
  outOf: number;
}

export function gradingTotals(g: Grading): GradingTotals {
  const points = tidy(g.rows.reduce((sum, r) => sum + (r.points ?? 0), 0));
  const max = tidy(g.rows.reduce((sum, r) => sum + r.max, 0));
  const graded = g.rows.filter((r) => r.points !== null).length;
  const outOf = g.outOf ?? max;
  const raw = outOf === max ? points : max > 0 ? (points / max) * outOf : 0;
  // Un résultat tombant pile entre deux pas est arrondi vers le haut, malgré l'arithmétique flottante.
  const grade = tidy(Math.floor(raw / g.step + 0.5 + 1e-9) * g.step);
  return { points, max, graded, missing: g.rows.length - graded, grade, outOf };
}

/** Texte d'une note posée sur la page (« 13,5 / 20 »), ou null si la question n'existe plus. */
export function gradeLabel(g: Grading, target: string, lang: "fr" | "en"): string | null {
  const show = (points: number | null, outOf: number) => `${points === null ? "–" : formatPoints(points, lang)} / ${formatPoints(outOf, lang)}`;
  if (target === GRADE_TOTAL) {
    const totals = gradingTotals(g);
    return show(totals.graded ? totals.grade : null, totals.outOf);
  }
  if (target.startsWith(SKILL_TARGET)) {
    const skill = skillOf(g, target);
    return skill ? `${skill.label.trim() || "?"} : ${skillCode(skill.level, lang)}` : null;
  }
  const row = g.rows.find((r) => r.id === target);
  if (!row) return null;
  // Question bonus, sans maximum : les points seuls.
  return row.max === 0 ? (row.points === null ? "–" : `${row.points > 0 ? "+" : ""}${formatPoints(row.points, lang)}`) : show(row.points, row.max);
}

/** Libellé le plus large qu'une note puisse prendre : sa boîte est dimensionnée pour lui. */
export function widestGradeLabel(g: Grading, target: string, lang: "fr" | "en"): string {
  const skill = skillOf(g, target);
  if (skill) return `${skill.label.trim() || "?"} : ${[...SKILL_CODES[lang]].sort((a, b) => b.length - a.length)[0]}`;
  const max = target === GRADE_TOTAL ? gradingTotals(g).outOf : (g.rows.find((r) => r.id === target)?.max ?? 0);
  return `${formatPoints(Math.floor(Math.max(max, 1)) - 0.25, lang)} / ${formatPoints(max, lang)}`;
}

/** Couleur d'une note posée : rouge, ou celle du niveau d'une compétence (gris : pas encore évaluée). */
export function gradeColor(g: Grading, target: string): string {
  const skill = skillOf(g, target);
  if (!skill) return GRADE_COLOR;
  return skill.level ? SKILL_COLORS[skill.level - 1] : "#6b7280";
}

/** Barème à garder dans le document : il contient au moins une question ou une compétence, ou le nom de l'élève. */
export const keptGrading = (g: Grading | undefined): Grading | undefined => (g && (g.rows.length || g.skills?.length || g.student) ? g : undefined);

/** Remplace le barème et met à jour les notes déjà posées ; celles d'une question supprimée partent avec elle. */
export function withGrading(model: DocModel, grading: Grading | undefined, lang: "fr" | "en"): DocModel {
  const annotations = model.annotations.flatMap((a) => {
    if (a.type !== "stamp" || a.grade === undefined) return [a];
    const label = grading?.rows.length || grading?.skills?.length ? gradeLabel(grading, a.grade, lang) : null;
    if (label === null) return [];
    const color = gradeColor(grading!, a.grade);
    return [label === a.label && color === a.color ? a : ({ ...a, label, color } satisfies StampAnnotation)];
  });
  const next: DocModel = { ...model, annotations };
  if (grading) next.grading = grading;
  else delete next.grading;
  return next;
}

/** Question suivante : « Question 3 », avec le même nombre de points que la précédente. */
export function nextRow(g: Grading, label: (n: number) => string): GradingRow {
  const names = new Set(g.rows.map((r) => r.label));
  let n = g.rows.length + 1;
  while (names.has(label(n))) n++;
  return { id: uid("q"), label: label(n), max: g.rows[g.rows.length - 1]?.max ?? 2, points: null };
}

/** Compétence suivante : « Compétence 3 ». */
export function nextSkill(g: Grading, label: (n: number) => string): SkillRow {
  const names = new Set(g.skills?.map((s) => s.label));
  let n = (g.skills?.length ?? 0) + 1;
  while (names.has(label(n))) n++;
  return { id: uid("c"), label: label(n), level: null };
}

export function toTemplate(g: Grading, name: string): GradingTemplate {
  const skills = g.skills?.map((s) => s.label);
  return { id: uid("b"), name, rows: g.rows.map(({ label, max }) => ({ label, max })), outOf: g.outOf, step: g.step, ...(skills?.length ? { skills } : {}) };
}

export function fromTemplate(tpl: GradingTemplate): Grading {
  const skills = tpl.skills?.map((label): SkillRow => ({ id: uid("c"), label, level: null }));
  return { rows: tpl.rows.map((r) => ({ id: uid("q"), label: r.label, max: r.max, points: null })), outOf: tpl.outOf, step: tpl.step, ...(skills?.length ? { skills } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Vérification des données lues (fichier PDF, préférences)
// ---------------------------------------------------------------------------------------------

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const positive = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_POINTS ? tidy(v) : null);

function scaleOf(raw: Record<string, unknown>): Pick<Grading, "outOf" | "step"> {
  const outOf = positive(raw.outOf);
  return { outOf: outOf || null, step: (GRADE_STEPS as readonly unknown[]).includes(raw.step) ? (raw.step as number) : 0.01 };
}

/** Barème lu dans un fichier : entrées vérifiées une à une, identifiants uniques. */
export function normalizeGrading(value: unknown): Grading | undefined {
  const raw = record(value);
  if (!raw || !Array.isArray(raw.rows)) return undefined;
  const seen = new Set<string>([GRADE_TOTAL]);
  const rows = raw.rows.slice(0, MAX_ROWS).flatMap((r): GradingRow[] => {
    const row = record(r);
    const max = positive(row?.max);
    if (!row || max === null || typeof row.id !== "string" || seen.has(row.id)) return [];
    seen.add(row.id);
    const points = typeof row.points === "number" && Number.isFinite(row.points) && Math.abs(row.points) <= MAX_POINTS ? tidy(row.points) : null;
    return [{ id: row.id, label: typeof row.label === "string" ? row.label.slice(0, MAX_LABEL) : "", max, points }];
  });
  const student = typeof raw.student === "string" ? raw.student.trim().slice(0, MAX_STUDENT) : "";
  const skills = normalizeSkills(raw.skills, seen);
  return rows.length || student || skills.length ? { rows, ...scaleOf(raw), ...(student ? { student } : {}), ...(skills.length ? { skills } : {}) } : undefined;
}

/** Compétences lues dans un fichier : identifiants uniques, niveau de 1 à 4 ou aucun. */
function normalizeSkills(value: unknown, seen: Set<string>): SkillRow[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_SKILLS).flatMap((v): SkillRow[] => {
    const raw = record(v);
    if (!raw || typeof raw.id !== "string" || !raw.id || seen.has(raw.id)) return [];
    seen.add(raw.id);
    const level = (SKILL_LEVELS as readonly unknown[]).includes(raw.level) ? (raw.level as SkillLevel) : null;
    return [{ id: raw.id, label: typeof raw.label === "string" ? raw.label.slice(0, MAX_LABEL) : "", level }];
  });
}

export function normalizeTemplates(value: unknown): GradingTemplate[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 200).flatMap((v): GradingTemplate[] => {
    const raw = record(v);
    if (!raw || typeof raw.id !== "string" || typeof raw.name !== "string" || !Array.isArray(raw.rows)) return [];
    const rows = raw.rows.slice(0, MAX_ROWS).flatMap((r) => {
      const row = record(r);
      const max = positive(row?.max);
      return row && max !== null ? [{ label: typeof row.label === "string" ? row.label.slice(0, MAX_LABEL) : "", max }] : [];
    });
    const skills = Array.isArray(raw.skills) ? raw.skills.filter((s): s is string => typeof s === "string").map((s) => s.slice(0, MAX_LABEL)).slice(0, MAX_SKILLS) : [];
    return rows.length || skills.length ? [{ id: raw.id, name: raw.name.slice(0, 120), rows, ...scaleOf(raw), ...(skills.length ? { skills } : {}) }] : [];
  });
}

/** Commentaires réutilisables : textes non vides, sans doublon. */
export function normalizeRemarks(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.filter((v): v is string => typeof v === "string").map((v) => v.trim().slice(0, 2000)))].filter(Boolean).slice(0, 500);
}
