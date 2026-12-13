/**
 * Plages de pages saisies par l'utilisateur : « 1-3, 5, 8- ». Les numéros affichés commencent
 * à 1 ; les index renvoyés commencent à 0.
 */

export type RangeResult = { ok: true; groups: number[][] } | { ok: false; token: string };

/**
 * Analyse une liste de plages. Chaque élément séparé par une virgule (ou un point-virgule)
 * forme un groupe : « 1-3, 5 » donne [[0, 1, 2], [4]]. Formes acceptées : « 4 », « 2-6 »,
 * « 6-2 » (ordre décroissant), « 8- » (jusqu'à la fin), « -3 » (depuis le début).
 */
export function parsePageRanges(text: string, pageCount: number): RangeResult {
  const tokens = text
    .split(/[,;]/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return { ok: false, token: "" };
  const groups: number[][] = [];
  for (const token of tokens) {
    const normalized = token.replace(/[‐-―−]/g, "-").replace(/\s+/g, "");
    const match = /^(\d*)(-?)(\d*)$/.exec(normalized);
    if (!match || (!match[1] && !match[3])) return { ok: false, token };
    const [, a, dash, b] = match;
    let from: number;
    let to: number;
    if (!dash) {
      if (b) return { ok: false, token };
      from = to = Number(a);
    } else {
      from = a ? Number(a) : 1;
      to = b ? Number(b) : pageCount;
    }
    if (from < 1 || to < 1 || from > pageCount || to > pageCount) return { ok: false, token };
    const group: number[] = [];
    const step = from <= to ? 1 : -1;
    for (let n = from; step > 0 ? n <= to : n >= to; n += step) group.push(n - 1);
    groups.push(group);
  }
  return { ok: true, groups };
}

/** Pages d'une liste de plages, sans doublon, dans l'ordre de saisie. */
export function flattenGroups(groups: number[][]): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const group of groups) {
    for (const i of group) {
      if (!seen.has(i)) {
        seen.add(i);
        out.push(i);
      }
    }
  }
  return out;
}

/** Découpe un document en groupes de `size` pages. */
export function chunkPages(pageCount: number, size: number): number[][] {
  const n = Math.max(1, Math.floor(size));
  const groups: number[][] = [];
  for (let start = 0; start < pageCount; start += n) {
    groups.push(Array.from({ length: Math.min(n, pageCount - start) }, (_, k) => start + k));
  }
  return groups;
}

/** Écrit des index (0…) sous forme compacte : [0, 1, 2, 4] → « 1-3, 5 ». */
export function formatPageRanges(indices: number[]): string {
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(i === j ? `${sorted[i] + 1}` : `${sorted[i] + 1}-${sorted[j] + 1}`);
    i = j + 1;
  }
  return parts.join(", ");
}
