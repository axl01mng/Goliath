/**
 * Endroits à compléter sur une fiche : pointillés, lignes, cases et cadres vides. Ils sont cherchés
 * dans l'image de la page : cela marche donc aussi sur une feuille numérisée ou photographiée.
 *
 * Une ligne à compléter est fine, droite, rattachée à rien en hauteur (le haut d'une lettre tient à
 * la lettre), et rien n'est écrit juste au-dessus.
 */
import { binarize, blobs, type Blob } from "../../lib/ink";

/** Lignes à compléter : `y` est la hauteur de la (première) ligne, `w` sa longueur. */
export interface LineBlank {
  kind: "line";
  x: number;
  y: number;
  w: number;
  /** Place libre au-dessus de la ligne. */
  above: number;
  /** Lignes qui se suivent pour une même réponse, et leur écart. */
  lines: number;
  leading: number;
}

export interface BoxBlank {
  /** Case à cocher, ou cadre où écrire. */
  kind: "check" | "box";
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Blank = LineBlank | BoxBlank;

// Dimensions en points.
const THIN = 2.6;
const CLEAR_ABOVE = 7;
const DOT_GAP = 5.5;
/** Jambages de la ligne du dessus (« p », « g ») tolérés en travers d'une ligne. */
const NEUTRAL = 14;
const MIN_LINE = 18;
const ABOVE_MAX = 40;
/** Au-delà, les petites cases qui se touchent sont du papier quadrillé. */
const MAX_CELLS = 150;

/** Pixels qui appartiennent à une tache plate : un point, un tiret ou un trait, pas une lettre. */
function flatInk(ink: Uint8Array, W: number, H: number, thin: number): Uint8Array {
  const { labels, list } = blobs(ink, W, H);
  const flat = new Uint8Array(W * H);
  // Une longue ligne numérisée un peu de travers est plus haute qu'épaisse ; un mot aux lettres
  // attachées aussi, mais il a plus d'encre par colonne.
  const isFlat = ({ x0, y0, x1, y1, area }: Blob) => {
    const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
    return h <= thin || (h <= thin + 0.04 * w && area <= w * thin * 0.7);
  };
  const kept = new Set([...list].filter(([, b]) => isFlat(b)).map(([id]) => id));
  for (let i = 0; i < labels.length; i++) if (labels[i] && kept.has(labels[i])) flat[i] = 1;
  return flat;
}

interface Run {
  /** Milieu du trait dans la colonne. */
  y: number;
  clear: boolean;
}

/** Traits fins de chaque colonne (`turned` : de chaque ligne). `flat` : pixels des taches plates. */
function thinRuns(ink: Uint8Array, flat: Uint8Array, W: number, H: number, k: number, turned: boolean): Run[][] {
  const [columns, length] = turned ? [H, W] : [W, H];
  const at = (x: number, y: number) => (turned ? ink[x * W + y] : ink[y * W + x]);
  const thin = Math.round(THIN * k);
  const above = CLEAR_ABOVE * k;
  return Array.from({ length: columns }, (_, x) => {
    const runs: [from: number, to: number][] = [];
    for (let y = 0; y < length; y++) {
      if (!at(x, y)) continue;
      const from = y;
      while (y < length && at(x, y)) y++;
      // Un pixel isolé est une poussière de numérisation, s'il n'a pas de voisin.
      const speck = y - from === 1 && !(x && (at(x - 1, from) || (from && at(x - 1, from - 1)) || at(x - 1, from + 1))) && !(x < columns - 1 && (at(x + 1, from) || (from && at(x + 1, from - 1)) || at(x + 1, from + 1)));
      if (!speck || runs.length === 0 || from - runs[runs.length - 1][1] > above) runs.push([from, y]);
    }
    return runs.flatMap(([from, to], i): Run[] => {
      if (to - from > thin) return [];
      const free = !turned && !!flat[from * W + x] && (i === 0 || from - runs[i - 1][1] >= above);
      return [{ y: (from + to - 1) / 2, clear: free }];
    });
  });
}

interface Segment {
  from: number;
  to: number;
  /** Position en travers, à l'endroit `x` du trait (les numérisations sont un peu de travers). */
  at(x: number): number;
}

interface TraceOptions {
  gap: number;
  neutral: number;
  least: number;
  /** Seules les colonnes dégagées comptent (ligne où écrire), ou toutes (bord d'un cadre). */
  onlyClear: boolean;
}

/** Suit les traits fins de colonne en colonne et garde ceux qui sont droits. */
function trace(columns: Run[][], { gap, neutral, least, onlyClear }: TraceOptions): Segment[] {
  interface Chain {
    from: number;
    last: number;
    lastY: number;
    good: number;
    n: number;
    other: number;
    pending: number;
    sx: number;
    sy: number;
    sxx: number;
    sxy: number;
    syy: number;
  }
  const out: Segment[] = [];
  const close = (c: Chain) => {
    const length = c.good - c.from + 1;
    if (length < least || c.n < length * 0.1 || c.n < (c.n + c.other) * 0.7) return;
    const spread = c.n * c.sxx - c.sx * c.sx;
    const b = spread ? (c.n * c.sxy - c.sx * c.sy) / spread : 0;
    const a = (c.sy - b * c.sx) / c.n;
    const error = Math.max(0, (c.syy - a * c.sy - b * c.sxy) / c.n);
    // Le haut d'une suite de lettres rondes ondule ; une ligne, non.
    if (Math.sqrt(error) > 0.8 || Math.abs(b) > 0.04) return;
    out.push({ from: c.from, to: c.good, at: (x) => a + b * x });
  };
  let active: Chain[] = [];
  columns.forEach((runs, x) => {
    active = active.filter((c) => {
      const alive = x - c.last <= gap && x - c.good <= neutral;
      if (!alive) close(c);
      return alive;
    });
    const taken = new Set<Chain>();
    for (const run of runs) {
      const good = run.clear || !onlyClear;
      let best: Chain | null = null;
      let distance = 1.6;
      for (const c of active) {
        const d = Math.abs(c.lastY - run.y) - 0.04 * (x - c.last);
        if (d < distance && !taken.has(c)) {
          distance = d;
          best = c;
        }
      }
      if (!best) {
        if (!good) continue;
        best = { from: x, last: x, lastY: run.y, good: x, n: 0, other: 0, pending: 0, sx: 0, sy: 0, sxx: 0, sxy: 0, syy: 0 };
        active.push(best);
      }
      taken.add(best);
      best.last = x;
      best.lastY = run.y;
      if (!good) {
        best.pending++;
        continue;
      }
      best.other += best.pending;
      best.pending = 0;
      best.good = x;
      best.n++;
      best.sx += x;
      best.sy += run.y;
      best.sxx += x * x;
      best.sxy += x * run.y;
      best.syy += run.y * run.y;
    }
  });
  active.forEach(close);
  return out;
}

/** Cherche les endroits à compléter dans une image en niveaux de gris, à `k` pixels par point. */
export function findBlanks(gray: Uint8Array, W: number, H: number, k: number): Blank[] {
  const ink = binarize(gray, W, H);
  const sums = new Uint32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += ink[y * W + x];
      sums[(y + 1) * (W + 1) + x + 1] = sums[y * (W + 1) + x + 1] + row;
    }
  }
  /** Part d'encre d'un rectangle. */
  const inkIn = (x0: number, y0: number, x1: number, y1: number) => {
    const [l, t, r, b] = [Math.max(0, Math.round(x0)), Math.max(0, Math.round(y0)), Math.min(W, Math.round(x1)), Math.min(H, Math.round(y1))];
    if (r <= l || b <= t) return 0;
    return (sums[b * (W + 1) + r] - sums[t * (W + 1) + r] - sums[b * (W + 1) + l] + sums[t * (W + 1) + l]) / ((r - l) * (b - t));
  };

  const alone = flatInk(ink, W, H, Math.round(THIN * k));
  const across = thinRuns(ink, alone, W, H, k, false);
  const solid: Omit<TraceOptions, "least"> = { gap: Math.round(THIN * k) + 1, neutral: Math.round(THIN * k) + 1, onlyClear: false };
  const flat = trace(across, { ...solid, least: 5 * k });
  const upright = trace(thinRuns(ink, alone, W, H, k, true), { ...solid, least: 5 * k });

  // --- Cadres et cases
  const near = 2.5 * k;
  const borders = new Set<Segment>();
  const boxes: BoxBlank[] = [];
  let cells = 0;
  for (const top of flat) {
    const sides = upright
      .map((v) => ({ v, x: v.at(top.at((top.from + top.to) / 2)) }))
      .filter(({ v, x }) => x >= top.from - near && x <= top.to + near && v.from <= top.at(x) + near && v.to >= top.at(x) + 5 * k)
      .sort((a, b) => a.x - b.x);
    for (let i = 0; i + 1 < sides.length; i++) {
      const [left, right] = [sides[i], sides[i + 1]];
      if (right.x - left.x < 4 * k) continue;
      const middle = (left.x + right.x) / 2;
      const y = top.at(middle);
      let bottom: Segment | null = null;
      for (const h of flat) {
        const z = h.at(middle);
        if (z < y + 4 * k || h.from > left.v.at(z) + near || h.to < right.v.at(z) - near || left.v.to < h.at(left.x) - near || right.v.to < h.at(right.x) - near) continue;
        if (!bottom || z < bottom.at(middle)) bottom = h;
      }
      if (!bottom) continue;
      borders.add(top).add(bottom);
      const [w, h] = [right.x - left.x, bottom.at(middle) - y];
      // Un grand cadre numérisé de travers : ses bords entrent un peu dans le rectangle droit.
      const lean = Math.abs(top.at(left.x) - top.at(right.x)) / 2 + Math.abs(left.v.at(y) - left.v.at(y + h)) / 2;
      const inset = Math.min(2 * k, w * 0.15, h * 0.15) + 1 + lean;
      if (w * h > 0.5 * W * H || inkIn(left.x + inset, y + inset, right.x - inset, y + h - inset) > 0.004) continue;
      const small = w <= 24 * k && h <= 24 * k && w >= 5 * k && h >= 5 * k;
      if (small) cells++;
      const square = small && Math.abs(w - h) <= 0.25 * Math.max(w, h);
      if (square || (w >= 14 * k && h >= 9 * k)) boxes.push({ kind: square ? "check" : "box", x: left.x / k, y: y / k, w: w / k, h: h / k });
    }
  }
  const found: Blank[] = boxes.filter((b) => cells <= MAX_CELLS || b.w > 24 || b.h > 24);

  // --- Lignes : pas le bord d'un tableau, ni le papier réglé ou quadrillé
  const lines = trace(across, { gap: Math.round(DOT_GAP * k), neutral: Math.round(NEUTRAL * k), least: Math.round(MIN_LINE * k), onlyClear: true })
    .filter((l) => {
      const x = (l.from + l.to) / 2;
      return ![...borders].some((b) => Math.abs(b.at(x) - l.at(x)) <= 2 * k && Math.min(b.to, l.to) - Math.max(b.from, l.from) > 0.6 * (l.to - l.from));
    })
    .map((l) => {
      const y = l.at((l.from + l.to) / 2);
      let above = CLEAR_ABOVE * k;
      while (above < ABOVE_MAX * k && y - above > 0 && inkIn(l.from, y - above - k, l.to, y - above) < 0.02) above += k;
      return { x: l.from / k, y: y / k, w: (l.to - l.from + 1) / k, above: above / k, used: false };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);

  // Lignes de même longueur qui se suivent : une seule réponse.
  for (const first of lines) {
    if (first.used) continue;
    let count = 1;
    let leading = 0;
    let last = first;
    for (;;) {
      const next = lines.find((l) => !l.used && l.y > last.y + 9 && Math.abs(l.x - first.x) < 6 && Math.abs(l.x + l.w - first.x - first.w) < 12);
      if (!next) break;
      const step = next.y - last.y;
      // Rien d'écrit entre les deux lignes, et un écart régulier.
      if (step > 45 || (leading && Math.abs(step - leading) > 0.12 * leading) || next.above < Math.min(ABOVE_MAX, step) - 4) break;
      leading = leading ? (leading * (count - 1) + step) / count : step;
      count++;
      next.used = true;
      last = next;
    }
    found.push({ kind: "line", x: first.x, y: first.y, w: first.w, above: first.above, lines: count, leading });
  }
  return readingOrder(found);
}

const topOf = (b: Blank) => (b.kind === "line" ? b.y - Math.min(12, b.above) : b.y);
const bottomOf = (b: Blank) => (b.kind === "line" ? b.y : b.y + b.h);

/** De haut en bas, puis de gauche à droite parmi ceux qui sont sur une même ligne. */
function readingOrder(blanks: Blank[]): Blank[] {
  const rest = [...blanks].sort((a, b) => topOf(a) - topOf(b));
  const out: Blank[] = [];
  while (rest.length) {
    const first = rest[0];
    const limit = topOf(first) + Math.min(14, (bottomOf(first) - topOf(first)) / 2);
    const row = rest.filter((b) => topOf(b) <= limit).sort((a, b) => a.x - b.x);
    out.push(...row);
    for (const b of row) rest.splice(rest.indexOf(b), 1);
  }
  return out;
}
