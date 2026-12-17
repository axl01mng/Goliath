/** Encre et taches d'une page en niveaux de gris : bases communes à la recherche des pointillés et des QCM. */

/** Encre ou papier : seuil local, pour les ombres d'une photo ou d'un papier teinté. */
export function binarize(gray: Uint8Array, W: number, H: number): Uint8Array {
  const ink = new Uint8Array(W * H);
  const size = 48;
  const histogram = new Uint32Array(256);
  for (let by = 0; by < H; by += size) {
    for (let bx = 0; bx < W; bx += size) {
      const [ex, ey] = [Math.min(W, bx + size), Math.min(H, by + size)];
      histogram.fill(0);
      for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) histogram[gray[y * W + x]]++;
      let paper = 256;
      const quarter = ((ex - bx) * (ey - by)) / 4;
      for (let seen = 0; paper > 0 && seen < quarter; ) seen += histogram[--paper];
      const limit = Math.max(90, paper) * 0.8;
      for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) if (gray[y * W + x] < limit) ink[y * W + x] = 1;
    }
  }
  return ink;
}

/** Tache d'encre : pixels qui se touchent, diagonales comprises. */
export interface Blob {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
  /** Centre de gravité. */
  cx: number;
  cy: number;
}

/** Taches d'une image binaire, et numéro de la tache de chaque pixel (0 : papier). */
export function blobs(ink: Uint8Array, W: number, H: number): { labels: Int32Array; list: Map<number, Blob> } {
  const labels = new Int32Array(W * H);
  const parent: number[] = [0];
  const find = (a: number) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  const join = (a: number, b: number) => {
    const [p, q] = [find(a), find(b)];
    if (p !== q) parent[Math.max(p, q)] = Math.min(p, q);
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!ink[i]) continue;
      let label = 0;
      const touch = (n: number) => {
        if (!n) return;
        if (label) join(label, n);
        else label = n;
      };
      if (x) touch(labels[i - 1]);
      if (y) {
        touch(labels[i - W]);
        if (x) touch(labels[i - W - 1]);
        if (x < W - 1) touch(labels[i - W + 1]);
      }
      if (!label) {
        label = parent.length;
        parent.push(label);
      }
      labels[i] = label;
    }
  }
  const list = new Map<number, Blob>();
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i]) continue;
    const id = (labels[i] = find(labels[i]));
    const [x, y] = [i % W, (i / W) | 0];
    const b = list.get(id);
    if (!b) list.set(id, { x0: x, y0: y, x1: x, y1: y, area: 1, cx: x, cy: y });
    else {
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      b.y1 = y;
      b.area++;
      b.cx += x;
      b.cy += y;
    }
  }
  for (const b of list.values()) {
    b.cx /= b.area;
    b.cy /= b.area;
  }
  return { labels, list };
}
