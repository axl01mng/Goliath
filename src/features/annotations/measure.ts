/**
 * Outils de mesure : distances, périmètres et aires, à l'échelle choisie (plans, cartes).
 * Les coordonnées sont en points PDF (1 pt = 1/72 de pouce).
 */
import type { LengthUnit, MeasureAnnotation, MeasureKind, MeasureScale, Point } from "../../state/types";

/** Points PDF par unité. */
export const POINTS_PER_UNIT: Record<LengthUnit, number> = {
  pt: 1,
  mm: 72 / 25.4,
  cm: 72 / 2.54,
  m: 7200 / 2.54,
  km: 7_200_000 / 2.54,
  in: 72,
  ft: 864,
  yd: 2592,
  mi: 4_561_920,
};

export const LENGTH_UNITS: LengthUnit[] = ["mm", "cm", "m", "km", "pt", "in", "ft", "yd", "mi"];

export const DEFAULT_SCALE: MeasureScale = { page: 1, pageUnit: "cm", real: 1, realUnit: "cm" };

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Longueur d'une ligne brisée (fermée si `closed`). */
export function pathLength(points: Point[], closed = false): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i]);
  if (closed && points.length > 2) total += distance(points[points.length - 1], points[0]);
  return total;
}

/** Aire d'un polygone (formule du lacet), toujours positive. */
export function polygonArea(points: Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** Centre de gravité d'un polygone (moyenne des sommets si l'aire est nulle). */
export function polygonCentroid(points: Point[]): Point {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const cross = p.x * q.y - q.x * p.y;
    a += cross;
    cx += (p.x + q.x) * cross;
    cy += (p.y + q.y) * cross;
  }
  if (Math.abs(a) < 1e-9) {
    const n = points.length || 1;
    return { x: points.reduce((s, p) => s + p.x, 0) / n, y: points.reduce((s, p) => s + p.y, 0) / n };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** Rapport « unités réelles par point PDF ». */
export function realPerPoint(scale: MeasureScale): number {
  return 1 / POINTS_PER_UNIT[scale.pageUnit] * (scale.real / scale.page);
}

/** Valeur mesurée, dans l'unité réelle de l'échelle (au carré pour une aire). */
export function measureValue(kind: MeasureKind, points: Point[], scale: MeasureScale): number {
  const k = realPerPoint(scale);
  switch (kind) {
    case "distance":
      return points.length >= 2 ? distance(points[0], points[points.length - 1]) * k : 0;
    case "perimeter":
      return pathLength(points) * k;
    case "area":
      return polygonArea(points) * k * k;
  }
}

export function formatNumber(value: number, lang: "fr" | "en"): string {
  const digits = value >= 1000 ? 0 : value >= 100 ? 1 : 2;
  return new Intl.NumberFormat(lang === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: digits }).format(value);
}

/** Libellé d'une mesure : « 12,5 cm », « 48,3 m² ». */
export function measureLabel(a: Pick<MeasureAnnotation, "kind" | "points" | "scale">, lang: "fr" | "en"): string {
  const value = measureValue(a.kind, a.points, a.scale);
  const unit = a.kind === "area" ? `${a.scale.realUnit}²` : a.scale.realUnit;
  return `${formatNumber(value, lang)} ${unit}`;
}

/** Échelle sous forme de texte : « 1 cm = 2 m ». */
export function scaleLabel(scale: MeasureScale, lang: "fr" | "en"): string {
  return `${formatNumber(scale.page, lang)} ${scale.pageUnit} = ${formatNumber(scale.real, lang)} ${scale.realUnit}`;
}

/** Point où écrire le libellé : milieu d'une distance, centre d'une aire, fin d'un périmètre. */
export function labelAnchor(a: Pick<MeasureAnnotation, "kind" | "points">): Point {
  const pts = a.points;
  if (pts.length === 0) return { x: 0, y: 0 };
  if (a.kind === "distance") {
    const p = pts[0];
    const q = pts[pts.length - 1];
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  }
  if (a.kind === "area" && pts.length >= 3) return polygonCentroid(pts);
  return pts[pts.length - 1];
}

/** Taille du texte des libellés de mesure (points). */
export const MEASURE_FONT_SIZE = 9;

function positive(n: unknown, fallback: number): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 && n < 1e9 ? n : fallback;
}

function lengthUnit(u: unknown, fallback: LengthUnit): LengthUnit {
  return typeof u === "string" && Object.hasOwn(POINTS_PER_UNIT, u) ? (u as LengthUnit) : fallback;
}

/** Échelle valide à partir d'une valeur quelconque (préférences, fichier). */
export function sanitizeScale(raw: unknown): MeasureScale {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof MeasureScale, unknown>>;
  return {
    page: positive(s.page, DEFAULT_SCALE.page),
    pageUnit: lengthUnit(s.pageUnit, DEFAULT_SCALE.pageUnit),
    real: positive(s.real, DEFAULT_SCALE.real),
    realUnit: lengthUnit(s.realUnit, DEFAULT_SCALE.realUnit),
  };
}
