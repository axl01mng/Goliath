/**
 * Différences entre deux suites de mots. Les mots uniques communs servent de points d'appui
 * (« patience diff »), ce qui reste rapide et lisible sur de longs documents ; les petits
 * intervalles restants sont comparés exactement (plus longue sous-suite commune).
 */

/** Intervalle modifié : `a` remplacé par `b` (l'un des deux peut être vide). */
export interface DiffBlock {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
}

/** Taille maximale du tableau de la comparaison exacte. */
const MAX_CELLS = 4_000_000;

/** Paires d'indices (a, b) des mots communs, dans l'ordre des deux suites. */
export function matchWords(a: readonly string[], b: readonly string[]): [number, number][] {
  const out: [number, number][] = [];
  const stack: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (stack.length) {
    let [a0, a1, b0, b1] = stack.pop()!;
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out.push([a0++, b0++]);
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) out.push([--a1, --b1]);
    if (a0 === a1 || b0 === b1) continue;
    const anchors = uniqueAnchors(a, b, a0, a1, b0, b1);
    if (anchors.length) {
      let [pa, pb] = [a0, b0];
      for (const [x, y] of anchors) {
        out.push([x, y]);
        stack.push([pa, x, pb, y]);
        [pa, pb] = [x + 1, y + 1];
      }
      stack.push([pa, a1, pb, b1]);
    } else if ((a1 - a0) * (b1 - b0) <= MAX_CELLS) {
      out.push(...longestCommon(a, b, a0, a1, b0, b1));
    }
    // Au-delà, l'intervalle n'a rien d'unique en commun : il est considéré comme remplacé.
  }
  return out.sort((x, y) => x[0] - y[0]);
}

/** Mots présents une seule fois de chaque côté, réduits à la plus longue suite croissante. */
function uniqueAnchors(a: readonly string[], b: readonly string[], a0: number, a1: number, b0: number, b1: number): [number, number][] {
  const seen = new Map<string, { a: number; b: number }>();
  for (let i = a0; i < a1; i++) {
    const e = seen.get(a[i]);
    if (e) e.a = -2;
    else seen.set(a[i], { a: i, b: -1 });
  }
  for (let j = b0; j < b1; j++) {
    const e = seen.get(b[j]);
    if (e) e.b = e.b === -1 ? j : -2;
  }
  const pairs = [...seen.values()].filter((e) => e.a >= 0 && e.b >= 0);
  // Les paires sont déjà triées par position dans `a`.
  const tails: number[] = [];
  const previous = new Array<number>(pairs.length).fill(-1);
  for (let i = 0; i < pairs.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]].b < pairs[i].b) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) previous[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out: [number, number][] = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = previous[i]) out.push([pairs[i].a, pairs[i].b]);
  return out.reverse();
}

function longestCommon(a: readonly string[], b: readonly string[], a0: number, a1: number, b0: number, b1: number): [number, number][] {
  const n = a1 - a0;
  const m = b1 - b0;
  const w = m + 1;
  const table = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * w + j] = a[a0 + i] === b[b0 + j] ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
    }
  }
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[a0 + i] === b[b0 + j]) out.push([a0 + i++, b0 + j++]);
    else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) i++;
    else j++;
  }
  return out;
}

/**
 * Intervalles modifiés. Quelques mots communs isolés entre deux grandes modifications (« de »,
 * « la »…) ne sont que des coïncidences : ils sont rattachés aux modifications voisines.
 */
export function diffWords(a: readonly string[], b: readonly string[]): DiffBlock[] {
  const blocks: DiffBlock[] = [];
  let [pa, pb] = [0, 0];
  for (const [x, y] of [...matchWords(a, b), [a.length, b.length] as [number, number]]) {
    if (x > pa || y > pb) blocks.push({ a0: pa, a1: x, b0: pb, b1: y });
    [pa, pb] = [x + 1, y + 1];
  }
  const size = (k: DiffBlock) => k.a1 - k.a0 + (k.b1 - k.b0);
  const out: DiffBlock[] = [];
  for (const block of blocks) {
    const last = out[out.length - 1];
    if (last) {
      const common = a.slice(last.a1, block.a0);
      const chars = common.reduce((n, word) => n + word.length, 0);
      if (common.length <= 2 && chars <= 6 && Math.min(size(last), size(block)) >= 3 * common.length) {
        last.a1 = block.a1;
        last.b1 = block.b1;
        continue;
      }
    }
    out.push({ ...block });
  }
  return out.map((block, i) => settle(a, b, block, out[i + 1]));
}

const SENTENCE_END = /[.;:!?…]$/;

/**
 * « … ans[. Un dépôt est demandé]. » et « … ans.[ Un dépôt est demandé.] » décrivent le même
 * ajout : la seconde forme, qui suit les phrases, est préférée.
 */
function settle(a: readonly string[], b: readonly string[], block: DiffBlock, next: DiffBlock | undefined): DiffBlock {
  const added = block.a0 === block.a1;
  if (!added && block.b0 !== block.b1) return block;
  const list = added ? b : a;
  const [start, end] = added ? [block.b0, block.b1] : [block.a0, block.a1];
  const limit = next ? (added ? next.b0 : next.a0) : list.length;
  for (let k = 0; end + k <= limit; k++) {
    if (SENTENCE_END.test(list[end + k - 1])) return { a0: block.a0 + k, a1: block.a1 + k, b0: block.b0 + k, b1: block.b1 + k };
    if (end + k >= limit || list[start + k] !== list[end + k]) break;
  }
  return block;
}
