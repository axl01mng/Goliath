/**
 * Photo d'une feuille → page propre : recherche des bords, redressement de la perspective et
 * correction de l'éclairage. Calcul pur sur des tableaux de pixels, sans dépendance ni réseau.
 */
import type { Point } from "../../state/types";

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Coins de la feuille (haut gauche, haut droit, bas droit, bas gauche), en fractions de la photo. */
export type Quad = [Point, Point, Point, Point];

/** Rendu : photo telle quelle, couleurs nettoyées ou noir et blanc. */
export type ScanMode = "photo" | "color" | "bw";

export const FULL_QUAD: Quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

// ---------------------------------------------------------------------------------------------
// Recherche de la feuille
// ---------------------------------------------------------------------------------------------

/** Clarté d'un papier : une feuille est claire ET peu colorée, contrairement à un bureau en bois. */
function paperness({ width, height, data }: RgbaImage): Float32Array {
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const [r, g, b] = [data[p], data[p + 1], data[p + 2]];
    out[i] = 0.5 * (0.299 * r + 0.587 * g + 0.114 * b) + 0.5 * Math.min(r, g, b);
  }
  return out;
}

/** Applique une opération glissante (maximum, minimum ou moyenne) en ligne puis en colonne. */
function slide(src: Float32Array, w: number, h: number, radius: number, op: "max" | "min" | "mean"): Float32Array {
  const pass = (input: Float32Array, out: Float32Array, count: number, length: number, at: (line: number, i: number) => number) => {
    for (let line = 0; line < count; line++) {
      for (let i = 0; i < length; i++) {
        let acc = op === "max" ? -Infinity : op === "min" ? Infinity : 0;
        let n = 0;
        for (let k = Math.max(0, i - radius); k <= Math.min(length - 1, i + radius); k++) {
          const v = input[at(line, k)];
          if (op === "max") acc = v > acc ? v : acc;
          else if (op === "min") acc = v < acc ? v : acc;
          else acc += v;
          n++;
        }
        out[at(line, i)] = op === "mean" ? acc / n : acc;
      }
    }
  };
  const mid = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  pass(src, mid, h, w, (y, x) => y * w + x);
  pass(mid, out, w, h, (x, y) => y * w + x);
  return out;
}

interface Edges {
  w: number;
  h: number;
  gx: Float32Array;
  gy: Float32Array;
  mag: Float32Array;
  threshold: number;
}

function findEdges(img: RgbaImage): Edges {
  const { width: w, height: h } = img;
  const r = Math.max(2, Math.round(Math.max(w, h) / 110));
  let v = slide(paperness(img), w, h, 1, "mean");
  // Fermeture : l'écriture et les lignes du cahier s'effacent, les bords de la feuille restent.
  v = slide(slide(v, w, h, r, "max"), w, h, r, "min");
  v = slide(v, w, h, 1, "mean");
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = v[i - w - 1], b = v[i - w], c = v[i - w + 1], d = v[i - 1], e = v[i + 1], f = v[i + w - 1], g = v[i + w], k = v[i + w + 1];
      gx[i] = (c + 2 * e + k - a - 2 * d - f) / 8;
      gy[i] = (f + 2 * g + k - a - 2 * b - c) / 8;
      mag[i] = Math.hypot(gx[i], gy[i]);
    }
  }
  const sorted = Float32Array.from(mag).sort();
  return { w, h, gx, gy, mag, threshold: Math.max(1.6, sorted[Math.floor(sorted.length * 0.985)] * 0.22) };
}

/** Droite : points tels que x·cos + y·sin = rho. `border` : bord de la photo. */
interface Line {
  cos: number;
  sin: number;
  rho: number;
  angle: number;
  border?: boolean;
}

const angleGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 180;
  return Math.min(d, 180 - d);
};

/** Transformée de Hough : chaque point de contour vote pour les droites perpendiculaires à son gradient. */
function houghLines(e: Edges, max: number): Line[] {
  const diag = Math.ceil(Math.hypot(e.w, e.h));
  const size = 2 * diag + 1;
  const votes = new Float32Array(180 * size);
  const cos = Array.from({ length: 180 }, (_, t) => Math.cos((t * Math.PI) / 180));
  const sin = Array.from({ length: 180 }, (_, t) => Math.sin((t * Math.PI) / 180));
  for (let y = 1; y < e.h - 1; y++) {
    for (let x = 1; x < e.w - 1; x++) {
      const i = y * e.w + x;
      const m = e.mag[i];
      if (m < e.threshold) continue;
      const phi = Math.round((Math.atan2(e.gy[i], e.gx[i]) * 180) / Math.PI) + 360;
      const weight = Math.min(m / e.threshold, 3);
      for (let d = -5; d <= 5; d++) {
        const t = (phi + d) % 180;
        votes[t * size + Math.round(x * cos[t] + y * sin[t]) + diag] += weight;
      }
    }
  }
  const lines: Line[] = [];
  const gapRho = Math.max(4, diag * 0.025);
  while (lines.length < max) {
    let best = 0;
    let at = -1;
    for (let i = 0; i < votes.length; i++) if (votes[i] > best) [best, at] = [votes[i], i];
    if (at < 0 || best < Math.min(e.w, e.h) * 0.3) break;
    const t = Math.floor(at / size);
    const rho = (at % size) - diag;
    lines.push({ cos: cos[t], sin: sin[t], rho, angle: t });
    for (let dt = -7; dt <= 7; dt++) {
      // Au-delà de 180°, la même droite change de signe.
      const wrapped = (t + dt + 180) % 180;
      const sign = t + dt < 0 || t + dt >= 180 ? -1 : 1;
      for (let dr = -gapRho; dr <= gapRho; dr++) {
        const k = Math.round(sign * rho + dr) + diag;
        if (k >= 0 && k < size) votes[wrapped * size + k] = 0;
      }
    }
  }
  return lines;
}

function crossing(a: Line, b: Line): Point | null {
  const det = a.cos * b.sin - a.sin * b.cos;
  if (Math.abs(det) < 1e-6) return null;
  return { x: (a.rho * b.sin - b.rho * a.sin) / det, y: (a.cos * b.rho - b.cos * a.rho) / det };
}

/** Coins dans l'ordre : haut gauche, haut droit, bas droit, bas gauche. */
export function orderCorners(points: Point[]): Quad {
  const c = { x: points.reduce((s, p) => s + p.x, 0) / points.length, y: points.reduce((s, p) => s + p.y, 0) / points.length };
  const around = [...points].sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x));
  // Le tour part du coin le plus proche de l'angle supérieur gauche.
  let start = 0;
  around.forEach((p, i) => {
    if (p.x + p.y < around[start].x + around[start].y) start = i;
  });
  return [0, 1, 2, 3].map((i) => around[(start + i) % 4]) as Quad;
}

const area = (q: Point[]) => Math.abs(q.reduce((s, p, i) => s + p.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * p.y, 0)) / 2;

/** Part du côté qui suit un vrai contour, plus clair à l'intérieur de la feuille. */
function sideSupport(e: Edges, from: Point, to: Point): number {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const samples = Math.max(16, Math.round(length / 6));
  // Coins dans le sens horaire (axe Y vers le bas) : l'intérieur est à droite du côté parcouru.
  const nx = -(to.y - from.y) / length;
  const ny = (to.x - from.x) / length;
  let sum = 0;
  for (let k = 0; k < samples; k++) {
    const f = 0.04 + (0.92 * (k + 0.5)) / samples;
    let best = 0;
    for (let d = -2; d <= 2; d++) {
      const x = Math.round(from.x + (to.x - from.x) * f + nx * d);
      const y = Math.round(from.y + (to.y - from.y) * f + ny * d);
      if (x < 0 || y < 0 || x >= e.w || y >= e.h) continue;
      const i = y * e.w + x;
      if (e.mag[i] < e.threshold) continue;
      const along = (e.gx[i] * nx + e.gy[i] * ny) / e.mag[i];
      best = Math.max(best, along > 0.8 ? 1 : along < -0.8 ? 0.35 : 0);
    }
    sum += best;
  }
  return sum / samples;
}

/** Recale un côté sur les contours voisins : droite des moindres carrés, points aberrants écartés. */
function refineSide(e: Edges, from: Point, to: Point): Line | null {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const nx = -(to.y - from.y) / length;
  const ny = (to.x - from.x) / length;
  let points: Point[] = [];
  for (let k = 0; k < 60; k++) {
    const f = 0.06 + (0.88 * k) / 59;
    let best = 0;
    let found: Point | null = null;
    for (let d = -5; d <= 5; d++) {
      const x = Math.round(from.x + (to.x - from.x) * f + nx * d);
      const y = Math.round(from.y + (to.y - from.y) * f + ny * d);
      if (x < 1 || y < 1 || x >= e.w - 1 || y >= e.h - 1) continue;
      const i = y * e.w + x;
      const along = Math.abs(e.gx[i] * nx + e.gy[i] * ny);
      if (along > e.threshold && along > best) [best, found] = [along, { x, y }];
    }
    if (found) points.push(found);
  }
  for (let round = 0; round < 3; round++) {
    if (points.length < 12) return null;
    const mx = points.reduce((s, p) => s + p.x, 0) / points.length;
    const my = points.reduce((s, p) => s + p.y, 0) / points.length;
    let [xx, xy, yy] = [0, 0, 0];
    for (const p of points) {
      xx += (p.x - mx) ** 2;
      xy += (p.x - mx) * (p.y - my);
      yy += (p.y - my) ** 2;
    }
    // Direction principale du nuage de points ; la normale lui est perpendiculaire.
    const dir = 0.5 * Math.atan2(2 * xy, xx - yy);
    const [cos, sin] = [-Math.sin(dir), Math.cos(dir)];
    const rho = mx * cos + my * sin;
    if (round === 2) return { cos, sin, rho, angle: 0 };
    const off = points.map((p) => Math.abs(p.x * cos + p.y * sin - rho));
    const limit = Math.max(0.8, 2 * [...off].sort((a, b) => a - b)[Math.floor(off.length / 2)]);
    points = points.filter((_, i) => off[i] <= limit);
  }
  return null;
}

/**
 * Cherche la feuille dans une photo réduite (environ 480 pixels de grand côté). Renvoie null si
 * aucun contour n'est assez net : on garde alors toute la photo.
 */
export function detectPage(img: RgbaImage): Quad | null {
  const { width: w, height: h } = img;
  if (w < 60 || h < 60) return null;
  const e = findEdges(img);
  const borders: Line[] = [
    { cos: 1, sin: 0, rho: 0, angle: 0, border: true },
    { cos: 1, sin: 0, rho: w - 1, angle: 0, border: true },
    { cos: 0, sin: 1, rho: 0, angle: 90, border: true },
    { cos: 0, sin: 1, rho: h - 1, angle: 90, border: true },
  ];
  const lines = [...houghLines(e, 16), ...borders];
  const minGap = Math.min(w, h) * 0.2;
  const pairs: { a: Line; b: Line }[] = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const [a, b] = [lines[i], lines[j]];
      if (angleGap(a.angle, b.angle) > 35 || (a.border && b.border)) continue;
      const c = { x: w / 2, y: h / 2 };
      const dist = (l: Line) => c.x * l.cos + c.y * l.sin - l.rho;
      const sign = a.cos * b.cos + a.sin * b.sin < 0 ? -1 : 1;
      if (Math.abs(dist(a) - sign * dist(b)) < minGap) continue;
      pairs.push({ a, b });
    }
  }

  let best: { score: number; quad: Quad } | null = null;
  const support = new Map<string, number>();
  for (let i = 0; i < pairs.length; i++) {
    for (let j = i + 1; j < pairs.length; j++) {
      const [p, q] = [pairs[i], pairs[j]];
      if ([p.a, p.b].some((l) => [q.a, q.b].some((m) => angleGap(l.angle, m.angle) < 50))) continue;
      const raw = [crossing(p.a, q.a), crossing(p.a, q.b), crossing(p.b, q.b), crossing(p.b, q.a)];
      if (raw.some((c) => !c || c.x < -0.03 * w || c.x > 1.03 * w || c.y < -0.03 * h || c.y > 1.03 * h)) continue;
      const quad = orderCorners(raw as Point[]);
      const share = area(quad) / (w * h);
      if (share < 0.12) continue;
      const len = quad.map((c, k) => Math.hypot(quad[(k + 1) % 4].x - c.x, quad[(k + 1) % 4].y - c.y));
      if (Math.min(len[0], len[2]) < 0.45 * Math.max(len[0], len[2]) || Math.min(len[1], len[3]) < 0.45 * Math.max(len[1], len[3])) continue;
      let total = 0;
      let weakest = 1;
      let onBorder = 0;
      for (let k = 0; k < 4; k++) {
        const [from, to] = [quad[k], quad[(k + 1) % 4]];
        const near = (pt: Point) => [pt.x, pt.y, w - 1 - pt.x, h - 1 - pt.y].map((v) => v < 2);
        const sides = near(from).map((v, n) => v && near(to)[n]);
        let s: number;
        if (sides.some(Boolean)) {
          // Feuille coupée par le bord de la photo : ni preuve ni contre-preuve.
          s = 0.45;
          onBorder++;
        } else {
          const key = [from.x, from.y, to.x, to.y].map(Math.round).join();
          s = support.get(key) ?? sideSupport(e, from, to);
          support.set(key, s);
        }
        weakest = Math.min(weakest, s);
        total += s * len[k];
      }
      const mean = total / len.reduce((a, b) => a + b, 0);
      if (weakest < 0.3 || onBorder > 2 || mean < (onBorder ? 0.6 : 0.5)) continue;
      const score = mean * (0.62 + 0.38 * Math.sqrt(share));
      if (!best || score > best.score) best = { score, quad };
    }
  }
  if (!best) return null;

  // Recalage au plus près des contours, puis coins recalculés.
  const rough = best.quad;
  const sides = rough.map((c, k) => refineSide(e, c, rough[(k + 1) % 4]));
  const refined = rough.map((c, k) => {
    const [prev, next] = [sides[(k + 3) % 4], sides[k]];
    const p = prev && next ? crossing(prev, next) : null;
    return p && Math.hypot(p.x - c.x, p.y - c.y) < Math.max(w, h) * 0.04 ? p : c;
  });
  const cx = refined.reduce((s, p) => s + p.x, 0) / 4;
  const cy = refined.reduce((s, p) => s + p.y, 0) / 4;
  // Léger retrait : le bord de la table ne laisse pas de liseré autour de la page.
  const trim = (v: number, c: number) => v + (c - v) * 0.006;
  return refined.map((p) => ({ x: clamp((trim(p.x, cx) + 0.5) / w, 0, 1), y: clamp((trim(p.y, cy) + 0.5) / h, 0, 1) })) as Quad;
}

/** Coins utilisables : quadrilatère convexe, pas trop petit. */
export function validQuad(q: Quad): boolean {
  if (area(q) < 0.005) return false;
  return q.every((b, i) => {
    const [a, c] = [q[(i + 3) % 4], q[(i + 1) % 4]];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 1e-5;
  });
}

// ---------------------------------------------------------------------------------------------
// Redressement
// ---------------------------------------------------------------------------------------------

const A4_RATIO = Math.SQRT2;

/**
 * Proportions réelles (largeur / hauteur) de la feuille photographiée, d'après la perspective
 * (Zhang et He, « Whiteboard scanning »), sinon d'après la longueur des côtés.
 */
export function pageRatio(quad: Quad, width: number, height: number): number {
  const px = quad.map((p) => [(p.x - 0.5) * width, (p.y - 0.5) * height, 1]);
  const [m1, m2, m4, m3] = px;
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const flat = (dist(m1, m2) + dist(m3, m4)) / (dist(m1, m3) + dist(m2, m4));
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]);
  const n3 = m3.map((v, i) => k3 * v - m1[i]);
  const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  const size = Math.max(width, height);
  // Photo presque de face : la focale ne peut pas être estimée, les côtés suffisent.
  if (!Number.isFinite(f2) || f2 < (0.4 * size) ** 2 || f2 > (6 * size) ** 2) return flat;
  const norm = (n: number[]) => (n[0] ** 2 + n[1] ** 2) / f2 + n[2] ** 2;
  const ratio = Math.sqrt(norm(n2) / norm(n3));
  return Number.isFinite(ratio) && ratio > flat / 1.5 && ratio < flat * 1.5 ? ratio : flat;
}

export interface PageShape {
  /** Taille de la page du PDF, en points. */
  pageWidth: number;
  pageHeight: number;
  /** Taille de l'image redressée, en pixels. */
  width: number;
  height: number;
}

/** Page et image obtenues : format A4 si les proportions en sont proches, sinon page aux mêmes proportions. */
export function pageShape(quad: Quad, width: number, height: number, maxPixels = 2600): PageShape {
  let ratio = pageRatio(quad, width, height);
  for (const r of [1 / A4_RATIO, A4_RATIO]) if (Math.abs(Math.log(ratio / r)) < Math.log(1.1)) ratio = r;
  const [boxW, boxH] = ratio > 1 ? [841.89, 595.28] : [595.28, 841.89];
  const pageWidth = Math.min(boxW, boxH * ratio);
  const px = quad.map((p) => ({ x: p.x * width, y: p.y * height }));
  const len = px.map((p, i) => Math.hypot(px[(i + 1) % 4].x - p.x, px[(i + 1) % 4].y - p.y));
  const w = Math.max(len[0], len[2]);
  const h = Math.max(len[1], len[3]);
  // Autant de pixels que la photo en contient, sans en inventer.
  const long = Math.min(maxPixels, Math.max(w, h));
  return {
    pageWidth,
    pageHeight: pageWidth / ratio,
    width: Math.max(16, Math.round(ratio > 1 ? long : long * ratio)),
    height: Math.max(16, Math.round(ratio > 1 ? long / ratio : long)),
  };
}

/** Projection du carré unité vers le quadrilatère (Heckbert). */
export function projection(q: Quad, width: number, height: number) {
  const [p0, p1, p2, p3] = q.map((p) => ({ x: p.x * width, y: p.y * height }));
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
  const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  return {
    a: p1.x - p0.x + g * p1.x, b: p3.x - p0.x + h * p3.x, c: p0.x,
    d: p1.y - p0.y + g * p1.y, e: p3.y - p0.y + h * p3.y, f: p0.y,
    g, h,
  };
}

/** Redresse la feuille délimitée par `quad` (interpolation bilinéaire). */
export function straighten(img: RgbaImage, quad: Quad, width: number, height: number): RgbaImage {
  const m = projection(quad, img.width, img.height);
  const out = new Uint8ClampedArray(width * height * 4);
  const src = img.data;
  const [maxX, maxY] = [img.width - 1, img.height - 1];
  const stride = img.width * 4;
  for (let y = 0, o = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++, o += 4) {
      const u = (x + 0.5) / width;
      const z = m.g * u + m.h * v + 1;
      const sx = clamp((m.a * u + m.b * v + m.c) / z - 0.5, 0, maxX);
      const sy = clamp((m.d * u + m.e * v + m.f) / z - 0.5, 0, maxY);
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const fx = sx - x0, fy = sy - y0;
      const i = y0 * stride + x0 * 4;
      const right = x0 < maxX ? 4 : 0;
      const down = y0 < maxY ? stride : 0;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      out[o] = src[i] * w00 + src[i + right] * w10 + src[i + down] * w01 + src[i + down + right] * w11;
      out[o + 1] = src[i + 1] * w00 + src[i + right + 1] * w10 + src[i + down + 1] * w01 + src[i + down + right + 1] * w11;
      out[o + 2] = src[i + 2] * w00 + src[i + right + 2] * w10 + src[i + down + 2] * w01 + src[i + down + right + 2] * w11;
      out[o + 3] = 255;
    }
  }
  return { width, height, data: out };
}

// ---------------------------------------------------------------------------------------------
// Éclairage
// ---------------------------------------------------------------------------------------------

/** Couleur du papier, estimée case par case : ombres et reflets compris, écriture exclue. */
function paperColor(img: RgbaImage) {
  const { width, height, data } = img;
  const cell = Math.max(8, Math.round(Math.max(width, height) / 44));
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const step = Math.max(1, Math.floor(cell / 12));
  const grids = [0, 1, 2].map(() => new Float32Array(cols * rows));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const list: [number[], number[], number[]] = [[], [], []];
      for (let y = r * cell; y < Math.min(height, (r + 1) * cell); y += step) {
        for (let x = c * cell; x < Math.min(width, (c + 1) * cell); x += step) {
          const i = (y * width + x) * 4;
          for (let k = 0; k < 3; k++) list[k].push(data[i + k]);
        }
      }
      // Les pixels les plus clairs de la case sont ceux du papier.
      for (let k = 0; k < 3; k++) grids[k][r * cols + c] = list[k].sort((a, b) => a - b)[Math.floor(list[k].length * 0.8)];
    }
  }
  // Case sombre au milieu de cases claires (photo collée, dessin plein) : elle prend la couleur du papier voisin.
  const luma = Float32Array.from(grids[0], (v, i) => 0.3 * v + 0.59 * grids[1][i] + 0.11 * grids[2][i]);
  const around = slide(slide(luma, cols, rows, 2, "max"), cols, rows, 3, "mean");
  return {
    cell,
    cols,
    rows,
    grids: grids.map((g) => {
      const near = slide(slide(g, cols, rows, 2, "max"), cols, rows, 3, "mean");
      const fixed = g.map((v, i) => (luma[i] < around[i] * 0.72 ? near[i] : v));
      return slide(slide(fixed, cols, rows, 1, "mean"), cols, rows, 1, "mean");
    }),
  };
}

/** Table de tons : `lo` et au-dessous devient noir, `hi` et au-dessus devient blanc. */
function toneTable(lo: number, hi: number, smooth: boolean): Uint8Array {
  return Uint8Array.from({ length: 1025 }, (_, i) => {
    const x = clamp((i / 800 - lo) / (hi - lo), 0, 1);
    return Math.round(255 * (smooth ? x * x * (3 - 2 * x) : x));
  });
}

/** Papier blanc et encre nette, quelles que soient les ombres de la photo. */
export function cleanUp(img: RgbaImage, mode: ScanMode): RgbaImage {
  if (mode === "photo") return img;
  const { width, height, data } = img;
  const bg = paperColor(img);
  const out = new Uint8ClampedArray(data.length);
  const tones = mode === "bw" ? toneTable(0.42, 0.86, true) : toneTable(0.08, 0.9, false);
  const line = [0, 1, 2].map(() => new Float32Array(width));
  for (let y = 0; y < height; y++) {
    // Couleur du papier interpolée entre les centres des cases.
    const gy = clamp((y + 0.5) / bg.cell - 0.5, 0, bg.rows - 1);
    const r0 = Math.min(Math.floor(gy), bg.rows - 1);
    const r1 = Math.min(r0 + 1, bg.rows - 1);
    const fy = gy - r0;
    for (let k = 0; k < 3; k++) {
      const g = bg.grids[k];
      for (let x = 0; x < width; x++) {
        const gx = clamp((x + 0.5) / bg.cell - 0.5, 0, bg.cols - 1);
        const c0 = Math.floor(gx);
        const c1 = Math.min(c0 + 1, bg.cols - 1);
        const fx = gx - c0;
        const top = g[r0 * bg.cols + c0] * (1 - fx) + g[r0 * bg.cols + c1] * fx;
        const bottom = g[r1 * bg.cols + c0] * (1 - fx) + g[r1 * bg.cols + c1] * fx;
        line[k][x] = 800 / Math.max(24, top * (1 - fy) + bottom * fy);
      }
    }
    for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
      const r = Math.min(1024, data[i] * line[0][x]);
      const g = Math.min(1024, data[i + 1] * line[1][x]);
      const b = Math.min(1024, data[i + 2] * line[2][x]);
      if (mode === "bw") {
        const v = tones[Math.round(0.5 * (0.299 * r + 0.587 * g + 0.114 * b) + 0.5 * Math.min(r, g, b))];
        out[i] = out[i + 1] = out[i + 2] = v;
      } else {
        out[i] = tones[Math.round(r)];
        out[i + 1] = tones[Math.round(g)];
        out[i + 2] = tones[Math.round(b)];
      }
      out[i + 3] = 255;
    }
  }
  return { width, height, data: out };
}

/** Tourne les coins d'un quart de tour : le haut de la page passe au côté suivant. */
export function turnQuad(q: Quad, quarters: number): Quad {
  const n = ((quarters % 4) + 4) % 4;
  // Quart de tour horaire : le coin bas gauche devient le coin haut gauche.
  return [0, 1, 2, 3].map((i) => q[(i + 4 - n) % 4]) as Quad;
}

export interface RenderRequest {
  image: RgbaImage;
  quad: Quad;
  /** Quarts de tour horaires appliqués au résultat. */
  turns: number;
  mode: ScanMode;
  maxPixels: number;
}

/** Page complète : redressement, rotation et nettoyage. */
export function renderPage({ image, quad, turns, mode, maxPixels }: RenderRequest): RgbaImage & PageShape {
  const turned = turnQuad(quad, turns);
  const shape = pageShape(turned, image.width, image.height, maxPixels);
  return { ...shape, ...cleanUp(straighten(image, turned, shape.width, shape.height), mode) };
}
