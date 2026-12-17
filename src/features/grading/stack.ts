/**
 * Paquet de copies numérisé d'un coup : où commence chaque copie, et à qui elle est. Fonctions
 * pures ; l'image des pages est lue dans `stackPages.ts`.
 */

export interface CutOptions {
  /** Même nombre de pages pour tous, ou feuille blanche entre les copies. */
  mode: "every" | "blank";
  every: number;
  /** Nombre de pages corrigé à la main, par première page de la copie. */
  sizes: Record<number, number>;
  /** Laisse de côté les pages blanches. */
  dropBlank: boolean;
}

export interface StackCopy {
  first: number;
  /** Pages numérisées de la copie, blanches comprises. */
  scanned: number[];
  /** Pages gardées. */
  pages: number[];
}

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);

/**
 * Pages qui séparent deux copies. Une feuille blanche numérisée recto verso donne deux pages
 * blanches de suite : s'il y en a, une page blanche seule est le dos d'une copie, pas une séparation.
 */
export function separators(blanks: boolean[]): boolean[] {
  const runs: [from: number, to: number][] = [];
  for (let i = 0; i < blanks.length; i++) {
    if (!blanks[i]) continue;
    let to = i;
    while (blanks[to]) to++;
    runs.push([i, to]);
    i = to;
  }
  // Un dos blanc juste avant la feuille de séparation en fait trois.
  const inner = runs.filter(([from, to]) => from > 0 && to < blanks.length);
  const least = inner.some(([from, to]) => to - from > 1) ? 2 : 1;
  const out = blanks.map(() => false);
  for (const [from, to] of runs) if (to - from >= least || from === 0 || to === blanks.length) for (const i of range(from, to)) out[i] = true;
  return out;
}

export function cutStack(blanks: boolean[], { mode, every, sizes, dropBlank }: CutOptions): StackCopy[] {
  const count = blanks.length;
  const between = mode === "blank" ? separators(blanks) : blanks.map(() => false);
  const copies: StackCopy[] = [];
  let at = 0;
  while (at < count) {
    if (between[at]) {
      at++;
      continue;
    }
    let size = sizes[at];
    if (!size) {
      const next = between.indexOf(true, at);
      size = mode === "every" ? Math.max(1, Math.floor(every)) : (next < 0 ? count : next) - at;
    }
    const scanned = range(at, Math.min(count, at + size));
    const pages = dropBlank ? scanned.filter((i) => !blanks[i]) : scanned;
    if (pages.length) copies.push({ first: at, scanned, pages });
    at += scanned.length;
  }
  return copies;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
export const sameName = (a: string, b: string) => squash(a).localeCompare(squash(b), undefined, { sensitivity: "base" }) === 0;

const HEADER = /^(n°|num[ée]ro|[ée]l[èe]ves?|noms?|pr[ée]noms?|students?|names?|first name|last name|surname)(\b|\s|$)/i;
export const MAX_CLASS = 200;

/** Noms collés depuis un tableur ou un ENT : un élève par ligne, nom et prénom parfois séparés. */
export function parseNames(text: string): string[] {
  const out: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const cells = line.split(/[\t;]/).map((c) => squash(c.replace(/^"|"$/g, "")));
    if (i === 0 && HEADER.test(cells.find(Boolean) ?? "")) return;
    const name = squash(
      cells
        .filter((c) => /\p{L}/u.test(c))
        .slice(0, 2)
        .join(" ")
        .replace(/^\d+\s*[.)°-]?\s+/, ""),
    ).slice(0, 80);
    if (name && !out.some((n) => sameName(n, name))) out.push(name);
  });
  return out.slice(0, MAX_CLASS);
}

/**
 * Nom de chaque copie. Dans l'ordre de la liste, un nom choisi à la main recale les suivants : un
 * élève absent se corrige en une fois. `chosen` : noms choisis, par première page de la copie.
 */
export function nameCopies(copies: StackCopy[], list: string[], chosen: Record<number, string>, inOrder: boolean): string[] {
  const taken = copies.map((c) => chosen[c.first]).filter((n): n is string => !!n);
  let next = 0;
  return copies.map(({ first }) => {
    const name = chosen[first];
    if (name !== undefined) {
      const at = list.findIndex((n) => sameName(n, name));
      if (at >= next) next = at + 1;
      return squash(name);
    }
    if (!inOrder) return "";
    while (next < list.length && taken.some((n) => sameName(n, list[next]))) next++;
    return list[next++] ?? "";
  });
}

/** Élèves de la liste dont aucune copie ne porte le nom. */
export const missingNames = (list: string[], names: string[]) => list.filter((n) => !names.some((x) => sameName(x, n)));

/** Nombre de pages par copie le plus probable. */
export const guessEvery = (pages: number, students: number) => (students > 1 && pages % students === 0 ? pages / students : pages < 2 ? 1 : 2);

/** Nom de fichier de chaque copie ; les copies sans nom sont numérotées. */
export const copyFiles = (title: string, names: string[], fallback: (n: number) => string) => names.map((name, i) => `${squash(title)} - ${name || fallback(i + 1)}.pdf`);

/**
 * Page blanche ou non, d'après ses pixels. Les bords (agrafe, perforations, ombre du scanner) et le
 * verso vu par transparence ne comptent pas.
 */
export function isBlankPage(data: Uint8ClampedArray, width: number, height: number): boolean {
  const [mx, my] = [Math.round(width * 0.07), Math.round(height * 0.05)];
  const histogram = new Uint32Array(256);
  const light = (i: number) => (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  let total = 0;
  for (let y = my; y < height - my; y++) {
    for (let x = mx; x < width - mx; x++) {
      histogram[light((y * width + x) * 4)]++;
      total++;
    }
  }
  if (!total) return true;
  let paper = 255;
  for (let seen = histogram[255]; paper > 0 && seen < total / 2; ) seen += histogram[--paper];
  let ink = 0;
  for (let v = 0; v < paper - 45; v++) ink += histogram[v];
  return ink / total < 0.0004;
}
