import type { PageModel, Point, Rect, Rotation, ViewBox } from "../../state/types";

/** Matrice affine [a, b, c, d, e, f] : x' = a·x + c·y + e ; y' = b·x + d·y + f. */
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/**
 * Matrice qui passe de l'espace de base d'une page (points, origine en haut à gauche, Y vers le
 * bas, rotation intrinsèque appliquée) à l'espace utilisateur PDF (Y vers le haut). Elle est
 * l'inverse exact de la transformation de PDF.js pour une échelle de 1.
 */
export function baseToPdfMatrix(view: ViewBox, baseRotation: Rotation): Matrix {
  const [x0, y0, x1, y1] = view;
  switch (baseRotation) {
    case 90:
      return [0, 1, 1, 0, x0, y0];
    case 180:
      return [-1, 0, 0, 1, x1, y0];
    case 270:
      return [0, -1, -1, 0, x1, y1];
    default:
      return [1, 0, 0, -1, x0, y1];
  }
}

export function pageMatrix(page: Pick<PageModel, "view" | "baseRotation">): Matrix {
  return baseToPdfMatrix(page.view, page.baseRotation);
}

export function applyMatrix(m: Matrix, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** Produit m1 ∘ m2 (applique m2, puis m1). */
export function multiply(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/** Boîte englobante, dans l'espace PDF, d'un rectangle de l'espace de base. */
export function rectToPdf(m: Matrix, r: Rect): [number, number, number, number] {
  const pts = [
    applyMatrix(m, { x: r.x, y: r.y }),
    applyMatrix(m, { x: r.x + r.w, y: r.y }),
    applyMatrix(m, { x: r.x, y: r.y + r.h }),
    applyMatrix(m, { x: r.x + r.w, y: r.y + r.h }),
  ];
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * Repère local d'une boîte pivotée (Y vers le haut, origine en bas à gauche de la boîte non
 * pivotée), exprimé dans l'espace de base. `rotation` est la rotation horaire à l'écran.
 */
export function boxLocalMatrix(rect: Rect, rotation: number): Matrix {
  const t = (rotation * Math.PI) / 180;
  const cos = Math.round(Math.cos(t) * 1e9) / 1e9;
  const sin = Math.round(Math.sin(t) * 1e9) / 1e9;
  const ex = { x: cos, y: sin };
  const ey = { x: -sin, y: cos };
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  return [
    ex.x,
    ex.y,
    -ey.x,
    -ey.y,
    cx - (rect.w / 2) * ex.x + (rect.h / 2) * ey.x,
    cy - (rect.w / 2) * ex.y + (rect.h / 2) * ey.y,
  ];
}

/** Boîte englobante (espace de base) d'une boîte pivotée autour de son centre. */
export function rotatedBounds(rect: Rect, rotation: number): Rect {
  if (rotation % 180 === 0) return rect;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  if (rotation % 90 === 0) return { x: cx - rect.h / 2, y: cy - rect.w / 2, w: rect.h, h: rect.w };
  const m = boxLocalMatrix(rect, rotation);
  const pts = [
    applyMatrix(m, { x: 0, y: 0 }),
    applyMatrix(m, { x: rect.w, y: 0 }),
    applyMatrix(m, { x: 0, y: rect.h }),
    applyMatrix(m, { x: rect.w, y: rect.h }),
  ];
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Matrice inverse (identité si `m` n'est pas inversible). */
export function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (!det) return IDENTITY;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
