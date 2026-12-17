/** État du mode classe : le dossier ouvert, ses copies et le barème commun. Rien n'est gardé ailleurs que dans les copies. */
import { create } from "zustand";
import { useApp } from "../../state/store";
import type { Grading, Tab } from "../../state/types";
import type { CopyFile } from "./classGrades";

export interface ClassCopy extends CopyFile {
  /** Nom tiré du fichier ; celui saisi par l'enseignant est dans le barème de la copie. */
  student: string;
  state: "waiting" | "ready" | "protected" | "error";
  /** Barème et points tels qu'enregistrés dans la copie. */
  grading?: Grading;
}

/** Endroit de la note finale : page, et centre en fraction de la page affichée. */
export interface GradeSpot {
  page: number;
  x: number;
  y: number;
}

interface ClassState {
  folder: string | null;
  title: string;
  copies: ClassCopy[];
  scheme: Grading | null;
  /** Copies en cours de lecture. */
  reading: boolean;
  /** Travail sur plusieurs copies (mise à jour du barème, copies à rendre). */
  busy: { done: number; total: number } | null;
  /** Passage d'une copie à l'autre en cours. */
  moving: boolean;
  spot: GradeSpot | null;
}

export const NO_CLASS: ClassState = { folder: null, title: "", copies: [], scheme: null, reading: false, busy: null, moving: false, spot: null };

export const useClass = create<ClassState>(() => NO_CLASS);

const norm = (path: string) => (/Mac|Win/.test(navigator.userAgent) ? path.replace(/\\/g, "/").toLowerCase() : path);

export function copyAt(path: string | null | undefined): ClassCopy | undefined {
  if (!path) return undefined;
  const key = norm(path);
  return useClass.getState().copies.find((c) => norm(c.path) === key);
}

export const isClassCopy = (path: string | null | undefined): boolean => !!copyAt(path);

/** Onglet où une copie est ouverte. */
export function tabOfCopy(copy: ClassCopy, tabs: Tab[] = useApp.getState().tabs): Tab | undefined {
  const key = norm(copy.path);
  return tabs.find((tab) => tab.filePath && norm(tab.filePath) === key);
}

/** Barème et points à jour : ceux de l'onglet si la copie est ouverte, sinon ceux du fichier. */
export function liveGrading(copy: ClassCopy, tabs: Tab[]): Grading | undefined {
  const tab = tabOfCopy(copy, tabs);
  return tab?.status === "ready" ? tab.model.grading : copy.grading;
}

/** Nom de l'élève : celui qui a été saisi, sinon celui du fichier. */
export const studentOf = (copy: ClassCopy, grading: Grading | undefined = copy.grading): string => grading?.student || copy.student;

export function patchCopy(path: string, patch: Partial<ClassCopy>) {
  const key = norm(path);
  useClass.setState((s) => ({ copies: s.copies.map((c) => (norm(c.path) === key ? { ...c, ...patch } : c)) }));
}
