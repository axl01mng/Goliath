/** Corrigé d'un QCM et points obtenus. */
import type { Grading } from "../../state/types";
import { CHOICES, letterOf, MAX_QUESTIONS, type SheetSpec } from "./sheet";

export interface Mcq {
  id: number;
  title: string;
  questions: number;
  choices: number;
  /** Bonnes réponses de chaque question ; vide : la question ne compte pas. */
  key: number[][];
  /** Points d'une bonne réponse, et d'une mauvaise (zéro ou moins). */
  good: number;
  bad: number;
  /** Plusieurs bonnes réponses : une réponse incomplète mais juste rapporte une partie des points. */
  partial: boolean;
  outOf: number | null;
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));

export function pointsFor(marks: number[], key: number[], { good, bad, partial }: Pick<Mcq, "good" | "bad" | "partial">): number {
  if (!marks.length) return 0;
  if (same(marks, key)) return good;
  if (partial && marks.every((m) => key.includes(m))) return Math.round((good * marks.length * 100) / key.length) / 100;
  return bad;
}

/** Barème d'une copie : une ligne par question, pour savoir lesquelles la classe a ratées. */
export function mcqGrading(mcq: Mcq, answers: number[][], label: (n: number) => string, student?: string): Grading {
  const rows = mcq.key.flatMap((key, q) => (key.length ? [{ id: `qcm${mcq.id}-${q + 1}`, label: label(q + 1), max: mcq.good, points: pointsFor(answers[q] ?? [], key, mcq) }] : []));
  return { rows, outOf: mcq.outOf, step: 0.01, ...(student ? { student } : {}) };
}

export const lettersOf = (marks: number[]) => [...marks].sort((a, b) => a - b).map(letterOf).join("");

/** Adapte le corrigé quand le nombre de questions ou de choix change. */
export function resizeKey(key: number[][], questions: number, choices: number): number[][] {
  return Array.from({ length: questions }, (_, q) => (key[q] ?? []).filter((c) => c < choices));
}

/** Corrigé tapé au clavier : « 1B 2AC 3D », « BADC », une réponse par ligne ou par mot. */
export function parseKey(text: string, questions: number, choices: number): number[][] | null {
  const clean = text.toUpperCase().trim();
  if (!clean) return null;
  const letters = (s: string) => [...new Set([...s].map((ch) => ch.charCodeAt(0) - 65))].sort((a, b) => a - b);
  const numbered = [...clean.matchAll(/(\d+)\s*[.):=-]?\s*([A-Z]+(?:\s*[,+/]\s*[A-Z]+)*)/g)];
  const out: number[][] = Array.from({ length: questions }, () => []);
  if (numbered.length) {
    for (const [, n, list] of numbered) if (out[Number(n) - 1]) out[Number(n) - 1] = letters(list.replace(/[^A-Z]/g, ""));
  } else {
    const words = clean.split(/[^A-Z]+/).filter(Boolean);
    // Un seul mot : une lettre par question.
    (words.length === 1 && questions > 1 ? [...words[0]] : words).forEach((w, q) => {
      if (out[q]) out[q] = letters(w);
    });
  }
  return out.every((k) => k.every((c) => c >= 0 && c < choices)) && out.some((k) => k.length) ? out : null;
}

/** Même feuille de réponses : même numéro, et même nombre de questions et de choix. */
export const sameSheet = (a: SheetSpec, b: SheetSpec) => a.id === b.id && a.questions === b.questions && a.choices === b.choices;

const number = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : fallback);

/** QCM gardés dans les préférences, vérifiés un à un. */
export function normalizeMcqs(value: unknown): Mcq[] {
  if (!Array.isArray(value)) return [];
  const seen: SheetSpec[] = [];
  return value.flatMap((v): Mcq[] => {
    const raw = v as Partial<Mcq> | null;
    if (!raw || typeof raw !== "object" || !Number.isInteger(raw.id) || raw.id! < 0 || raw.id! > 255) return [];
    const questions = Math.round(number(raw.questions, 1, MAX_QUESTIONS, 20));
    const choices = Math.round(number(raw.choices, CHOICES.min, CHOICES.max, 4));
    const spec = { id: raw.id!, questions, choices };
    if (seen.some((s) => sameSheet(s, spec))) return [];
    seen.push(spec);
    const key = Array.isArray(raw.key) ? raw.key.map((k) => (Array.isArray(k) ? k.filter((c): c is number => Number.isInteger(c) && c >= 0) : [])) : [];
    return [{
      id: raw.id!,
      title: typeof raw.title === "string" ? raw.title.slice(0, 120) : "",
      questions,
      choices,
      key: resizeKey(key, questions, choices),
      good: number(raw.good, 0.25, 100, 1),
      bad: number(raw.bad, -100, 0, 0),
      partial: raw.partial === true,
      outOf: typeof raw.outOf === "number" && raw.outOf > 0 && raw.outOf <= 1000 ? raw.outOf : null,
    }];
  });
}

/**
 * Numéro libre pour un nouveau QCM ; s'il n'y en a plus, celui du plus ancien. Il est tiré au hasard :
 * deux enseignants qui commencent chacun leur premier QCM n'ont pas le même.
 */
export function freeId(list: Pick<Mcq, "id">[], random = Math.random): number {
  const free = Array.from({ length: 256 }, (_, id) => id).filter((id) => !list.some((m) => m.id === id));
  return free.length ? free[Math.floor(random() * free.length)] : list[list.length - 1].id;
}
