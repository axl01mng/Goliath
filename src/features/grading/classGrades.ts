/**
 * Mode classe, calculs purs : noms des élèves tirés des fichiers, barème commun à toutes les
 * copies, statistiques et tableau pour un tableur.
 */
import type { Grading, GradingRow, SkillRow } from "../../state/types";
import { formatPoints, gradingTotals, skillCode } from "./grading";

type Lang = "fr" | "en";

/** PDF trouvé dans le dossier de la classe ; `folder` : sous-dossier, s'il n'est pas à la racine. */
export interface CopyFile {
  path: string;
  name: string;
  folder: string | null;
}

// ---------------------------------------------------------------------------------------------
// Noms
// ---------------------------------------------------------------------------------------------

/** Mots d'un nom de fichier, avec leur position. */
function words(name: string) {
  return [...name.matchAll(/[^\s\-–—_.,()]+/g)].map((m) => ({ text: m[0].toLowerCase(), from: m.index, to: m.index + m[0].length }));
}

/**
 * Noms affichés : le nom du fichier sans son extension, ou celui du sous-dossier quand chaque
 * élève a le sien (export d'un ENT). Ce qui est répété sur toutes les copies (« DM3 - … ») est
 * retiré, sauf s'il ne resterait plus de nom.
 */
export function studentNames(files: CopyFile[]): string[] {
  const perFolder = new Map<string, number>();
  for (const f of files) if (f.folder) perFolder.set(f.folder, (perFolder.get(f.folder) ?? 0) + 1);
  const clean = (s: string) =>
    s
      .replace(/_\d+_assignsubmission_.*$/i, "")
      .replace(/_/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const full = files.map((f) => {
    const file = clean(f.name.replace(/\.pdf$/i, ""));
    if (!f.folder) return file || f.name;
    const folder = clean(f.folder) || f.folder;
    return perFolder.get(f.folder)! > 1 ? `${folder} – ${file}` : folder;
  });
  // À deux copies, une partie commune peut très bien être le nom de famille.
  if (files.length < 3) return full;
  const parts = full.map(words);
  const shortest = Math.min(...parts.map((p) => p.length));
  const same = (at: (p: ReturnType<typeof words>) => { text: string }) => parts.every((p) => at(p).text === at(parts[0]).text);
  let head = 0;
  while (head < shortest - 1 && same((p) => p[head])) head++;
  let tail = 0;
  while (head + tail < shortest - 1 && same((p) => p[p.length - 1 - tail])) tail++;
  if (!head && !tail) return full;
  const short = full.map((name, i) => {
    const p = parts[i];
    return name.slice(head ? p[head].from : 0, tail ? p[p.length - 1 - tail].to : name.length).trim();
  });
  return short.every((s) => /\p{L}/u.test(s)) && new Set(short).size === new Set(full).size ? short : full;
}

/** Ordre alphabétique, « copie 2 » avant « copie 10 ». */
export function sortCopies<T extends { student: string }>(copies: T[], lang: Lang): T[] {
  const collator = new Intl.Collator(lang, { numeric: true, sensitivity: "base" });
  return copies.slice().sort((a, b) => collator.compare(a.student, b.student));
}

// ---------------------------------------------------------------------------------------------
// Barème commun
// ---------------------------------------------------------------------------------------------

/** Barème d'une copie, sans ses résultats ni le nom de l'élève. */
export function schemeOf(g: Grading): Grading {
  const skills = g.skills?.map((s) => ({ ...s, level: null }));
  return { rows: g.rows.map((r) => ({ ...r, points: null })), outOf: g.outOf, step: g.step, ...(skills?.length ? { skills } : {}) };
}

/** Vrai si deux barèmes donnent la même note : questions, points et arrondi identiques. Les intitulés peuvent différer. */
export function sameScheme(a: Grading, b: Grading): boolean {
  if (a.rows.length !== b.rows.length || a.outOf !== b.outOf || a.step !== b.step) return false;
  const max = new Map(b.rows.map((r) => [r.id, r.max]));
  return a.rows.every((r) => max.get(r.id) === r.max);
}

/** Vrai si rien ne diffère, intitulés et ordre compris (les points ne comptent pas). */
export function identicalScheme(a: Grading, b: Grading): boolean {
  const [sa, sb] = [a.skills ?? [], b.skills ?? []];
  return (
    sameScheme(a, b) &&
    a.rows.every((r, i) => r.id === b.rows[i].id && r.label === b.rows[i].label) &&
    sa.length === sb.length &&
    sa.every((s, i) => s.id === sb[i].id && s.label === sb[i].label)
  );
}

const labelKey = (label: string) => label.trim().toLowerCase();

/**
 * Applique le barème de la classe à une copie. Les points déjà mis sont gardés pour les questions
 * communes, reconnues à leur identifiant, sinon à leur intitulé.
 */
export function withScheme(copy: Grading | undefined, scheme: Grading): Grading {
  const known = new Set(scheme.rows.map((r) => r.id));
  const byId = new Map(copy?.rows.map((r) => [r.id, r]));
  const byLabel = new Map<string, GradingRow>();
  for (const r of copy?.rows ?? []) if (!known.has(r.id) && r.label.trim() && !byLabel.has(labelKey(r.label))) byLabel.set(labelKey(r.label), r);
  // Compétences : les niveaux déjà donnés sont gardés de la même façon.
  const skillIds = new Set(scheme.skills?.map((s) => s.id));
  const skillById = new Map(copy?.skills?.map((s) => [s.id, s]));
  const skillByLabel = new Map<string, SkillRow>();
  for (const s of copy?.skills ?? []) if (!skillIds.has(s.id) && s.label.trim() && !skillByLabel.has(labelKey(s.label))) skillByLabel.set(labelKey(s.label), s);
  const skills = scheme.skills?.map((s) => ({ ...s, level: (skillById.get(s.id) ?? skillByLabel.get(labelKey(s.label)))?.level ?? null }));
  return {
    rows: scheme.rows.map((r) => ({ ...r, points: (byId.get(r.id) ?? byLabel.get(labelKey(r.label)))?.points ?? null })),
    outOf: scheme.outOf,
    step: scheme.step,
    ...(copy?.student ? { student: copy.student } : {}),
    ...(skills?.length ? { skills } : {}),
  };
}

/** Questions notées d'une copie que le barème de la classe ferait disparaître. */
export function lostRows(copy: Grading, scheme: Grading): GradingRow[] {
  const ids = new Set(scheme.rows.map((r) => r.id));
  const labels = new Set(scheme.rows.map((r) => labelKey(r.label)));
  return copy.rows.filter((r) => r.points !== null && !ids.has(r.id) && !labels.has(labelKey(r.label)));
}

/** Barème le plus répandu parmi les copies déjà notées. */
export function commonScheme(gradings: (Grading | undefined)[]): Grading | null {
  const groups: { scheme: Grading; n: number }[] = [];
  for (const g of gradings) {
    if (!g?.rows.length && !g?.skills?.length) continue;
    const weight = gradingTotals(g).graded ? 1000 : 1;
    const group = groups.find((x) => sameScheme(x.scheme, g));
    if (group) group.n += weight;
    else groups.push({ scheme: schemeOf(g), n: weight });
  }
  return groups.sort((a, b) => b.n - a.n)[0]?.scheme ?? null;
}

// ---------------------------------------------------------------------------------------------
// Avancement et statistiques
// ---------------------------------------------------------------------------------------------

export type CopyStatus = "todo" | "partial" | "done";

export function copyStatus(g: Grading | undefined): CopyStatus {
  const skills = g?.skills ?? [];
  if (!g || (!g.rows.length && !skills.length)) return "todo";
  const totals = gradingTotals(g);
  const evaluated = skills.filter((s) => s.level !== null).length;
  const graded = totals.graded + evaluated;
  const missing = totals.missing + skills.length - evaluated;
  return graded === 0 ? "todo" : missing ? "partial" : "done";
}

/** Vrai si la copie est notée avec un autre barème que celui de la classe. */
export function otherScheme(g: Grading | undefined, scheme: Grading | null): boolean {
  return !!scheme && !!g && copyStatus(g) !== "todo" && !sameScheme(g, scheme);
}

export interface RowStats {
  id: string;
  label: string;
  max: number;
  /** Moyenne des points, et part des points obtenus (null : question bonus, ou jamais notée). */
  mean: number | null;
  rate: number | null;
}

export interface ClassStats {
  /** Copies entièrement corrigées : elles seules comptent dans la moyenne. */
  done: number;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
  outOf: number;
  rows: RowStats[];
  /** Questions où la classe a obtenu moins de la moitié des points, de la moins réussie à la mieux réussie. */
  hardest: RowStats[];
  skills: SkillStats[];
}

export interface SkillStats {
  id: string;
  label: string;
  /** Nombre de copies à chaque niveau, de « insuffisante » à « très bonne ». */
  counts: [number, number, number, number];
  /** Part des copies évaluées où la compétence est acquise (satisfaisante ou très bonne). */
  rate: number | null;
}

const average = (values: number[]) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : null);

export function classStats(gradings: (Grading | undefined)[], scheme: Grading | null): ClassStats {
  const usable = gradings.filter((g): g is Grading => !!g && !!scheme && sameScheme(g, scheme));
  const grades = usable
    .filter((g) => copyStatus(g) === "done")
    .map((g) => gradingTotals(g).grade)
    .sort((a, b) => a - b);
  const middle = grades.length >> 1;
  const rows = (scheme?.rows ?? []).map(({ id, label, max }): RowStats => {
    const points = usable.flatMap((g) => g.rows.find((r) => r.id === id)?.points ?? []);
    const mean = average(points);
    return { id, label, max, mean, rate: mean === null || max === 0 ? null : mean / max };
  });
  return {
    done: grades.length,
    mean: average(grades),
    median: grades.length ? (grades.length % 2 ? grades[middle] : (grades[middle - 1] + grades[middle]) / 2) : null,
    min: grades[0] ?? null,
    max: grades.at(-1) ?? null,
    outOf: scheme ? gradingTotals(scheme).outOf : 0,
    rows,
    hardest: rows
      .filter((r) => r.rate !== null && r.rate < 0.5)
      .sort((a, b) => a.rate! - b.rate!)
      .slice(0, 3),
    skills: (scheme?.skills ?? []).map(({ id, label }): SkillStats => {
      const counts: SkillStats["counts"] = [0, 0, 0, 0];
      for (const g of usable) {
        const level = g.skills?.find((s) => s.id === id)?.level;
        if (level) counts[level - 1]++;
      }
      const evaluated = counts.reduce((a, b) => a + b, 0);
      return { id, label, counts, rate: evaluated ? (counts[2] + counts[3]) / evaluated : null };
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// Tableau pour un tableur
// ---------------------------------------------------------------------------------------------

export interface CsvLabels {
  student: string;
  total: string;
  grade: string;
  remark: string;
  todo: string;
  partial: string;
  other: string;
  mean: string;
  rate: string;
}

/**
 * Tableau CSV : séparateur et virgule décimale selon la langue, marque d'ordre des octets pour
 * qu'Excel lise les accents. Un texte qui commencerait une formule est neutralisé.
 */
export function classCsv(copies: { student: string; grading?: Grading }[], scheme: Grading, labels: CsvLabels, lang: Lang): string {
  const separator = lang === "fr" ? ";" : ",";
  const text = (value: string) => {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /["\r\n;,]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const number = (n: number | null) => {
    if (n === null) return "";
    const s = formatPoints(n, lang);
    return s.includes(separator) ? `"${s}"` : s;
  };
  const { max, outOf } = gradingTotals(scheme);
  const stats = classStats(copies.map((c) => c.grading), scheme);
  // Évaluation par compétences seulement : pas de colonnes de points vides.
  const points = scheme.rows.length > 0;
  const skills = scheme.skills ?? [];
  const percent = (rate: number | null) => (rate === null ? "" : `${Math.round(rate * 100)} %`);
  const lines = [
    [
      text(labels.student),
      ...scheme.rows.map((r) => text(r.max ? `${r.label} (/${formatPoints(r.max, lang)})` : r.label)),
      ...(points ? [text(`${labels.total} (/${formatPoints(max, lang)})`), text(`${labels.grade} (/${formatPoints(outOf, lang)})`)] : []),
      ...skills.map((k) => text(k.label)),
      text(labels.remark),
    ],
    ...copies.map(({ student, grading }) => {
      const other = otherScheme(grading, scheme);
      const status = copyStatus(grading);
      const totals = grading && gradingTotals(grading);
      const complete = status === "done";
      return [
        text(student),
        ...scheme.rows.map((r) => number(other ? null : (grading?.rows.find((x) => x.id === r.id)?.points ?? null))),
        ...(points ? [number(complete && !other ? totals!.points : null), number(complete && !other ? totals!.grade : null)] : []),
        ...skills.map((k) => {
          const level = other ? null : (grading?.skills?.find((x) => x.id === k.id)?.level ?? null);
          return level ? skillCode(level, lang) : "";
        }),
        text(other ? `${labels.other}${complete && points ? ` : ${formatPoints(totals!.grade, lang)} / ${formatPoints(totals!.outOf, lang)}` : ""}` : complete ? "" : labels[status]),
      ];
    }),
    [text(labels.mean), ...stats.rows.map((r) => number(r.mean)), ...(points ? ["", number(stats.mean)] : []), ...skills.map(() => ""), ""],
    [text(labels.rate), ...stats.rows.map((r) => percent(r.rate)), ...(points ? ["", ""] : []), ...stats.skills.map((k) => percent(k.rate)), ""],
  ];
  return `\uFEFF${lines.map((l) => l.join(separator)).join("\r\n")}\r\n`;
}
