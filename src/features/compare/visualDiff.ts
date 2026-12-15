/** Différences visibles entre deux images de page (dessins, photos, numérisations). */
import type { Rect } from "../../state/types";

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Côté d'une case de comparaison, en pixels. */
const CELL = 6;
/** Écart de luminosité (0 à 255) à partir duquel une case compte comme différente. */
const THRESHOLD = 22;

/** Luminosité moyenne de chaque case. La moyenne absorbe le lissage et le bruit d'une numérisation. */
function cells(p: Pixels, cols: number, rows: number): Float32Array {
  const sum = new Float32Array(cols * rows);
  const count = new Uint16Array(cols * rows);
  for (let y = 0; y < p.height; y++) {
    const row = Math.floor(y / CELL) * cols;
    for (let x = 0; x < p.width; x++) {
      const k = (y * p.width + x) * 4;
      const c = row + Math.floor(x / CELL);
      sum[c] += p.data[k] * 0.3 + p.data[k + 1] * 0.59 + p.data[k + 2] * 0.11;
      count[c]++;
    }
  }
  for (let i = 0; i < sum.length; i++) sum[i] = count[i] ? sum[i] / count[i] : 255;
  return sum;
}

/**
 * Zones qui diffèrent, en fractions de la page. `ignored` (fractions aussi) exclut le texte, déjà
 * comparé mot à mot. Les deux images doivent avoir la même taille.
 */
export function visualDifferences(a: Pixels, b: Pixels, ignored: Rect[]): Rect[] {
  if (a.width !== b.width || a.height !== b.height) return [{ x: 0, y: 0, w: 1, h: 1 }];
  const cols = Math.ceil(a.width / CELL);
  const rows = Math.ceil(a.height / CELL);
  const [ca, cb] = [cells(a, cols, rows), cells(b, cols, rows)];
  const different = new Uint8Array(cols * rows);
  for (let i = 0; i < different.length; i++) different[i] = Math.abs(ca[i] - cb[i]) > THRESHOLD ? 1 : 0;
  for (const r of ignored) {
    const x1 = Math.min(cols - 1, Math.floor(((r.x + r.w) * a.width + 1) / CELL));
    const y1 = Math.min(rows - 1, Math.floor(((r.y + r.h) * a.height + 1) / CELL));
    for (let y = Math.max(0, Math.floor((r.y * a.height - 1) / CELL)); y <= y1; y++) {
      for (let x = Math.max(0, Math.floor((r.x * a.width - 1) / CELL)); x <= x1; x++) different[y * cols + x] = 0;
    }
  }
  // Cases voisines (à deux cases près) réunies en une seule zone.
  const out: Rect[] = [];
  const REACH = 2;
  for (let start = 0; start < different.length; start++) {
    if (different[start] !== 1) continue;
    different[start] = 2;
    const queue = [start];
    let [x0, y0, x1, y1, n] = [cols, rows, 0, 0, 0];
    while (queue.length) {
      const i = queue.pop()!;
      const x = i % cols;
      const y = (i - x) / cols;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      n++;
      for (let dy = -REACH; dy <= REACH; dy++) {
        for (let dx = -REACH; dx <= REACH; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const k = ny * cols + nx;
          if (different[k] === 1) {
            different[k] = 2;
            queue.push(k);
          }
        }
      }
    }
    // Une case isolée n'est qu'un défaut de lissage.
    if (n < 2) continue;
    out.push({ x: (x0 * CELL) / a.width, y: (y0 * CELL) / a.height, w: Math.min(1, ((x1 - x0 + 1) * CELL) / a.width), h: Math.min(1, ((y1 - y0 + 1) * CELL) / a.height) });
  }
  return out;
}
