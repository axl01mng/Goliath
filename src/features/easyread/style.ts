/** Réglages de la lecture facile (police, taille, espacement, papier) et de la règle de lecture. */

export const EASY_FONTS = ["lexend", "opendyslexic", "simple"] as const;
export const EASY_SPACINGS = ["normal", "large", "xlarge"] as const;
export const EASY_PAPERS = ["cream", "white", "blue", "dark"] as const;
export const EASY_SIZES = [14, 16, 18, 20, 22, 25, 28, 32, 37, 43, 50] as const;

export interface EasyReadStyle {
  font: (typeof EASY_FONTS)[number];
  /** Taille du texte, en pixels. */
  size: number;
  spacing: (typeof EASY_SPACINGS)[number];
  paper: (typeof EASY_PAPERS)[number];
}

export const DEFAULT_EASY_READ: EasyReadStyle = { font: "lexend", size: 22, spacing: "large", paper: "cream" };

export const RULER_HEIGHTS = { min: 36, max: 320, step: 14, default: 92 } as const;

/** Taille suivante (1) ou précédente (-1) parmi les tailles proposées. */
export function nextSize(size: number, direction: 1 | -1): number {
  return direction > 0 ? EASY_SIZES.find((s) => s > size + 0.5) ?? EASY_SIZES[EASY_SIZES.length - 1] : [...EASY_SIZES].reverse().find((s) => s < size - 0.5) ?? EASY_SIZES[0];
}

/** Hauteur de la règle ramenée dans ses limites. */
export const clampRuler = (height: number): number => Math.round(Math.min(RULER_HEIGHTS.max, Math.max(RULER_HEIGHTS.min, height)));

const one = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);

/** Réglages relus du disque : toute valeur inattendue reprend celle d'origine. */
export function normalizeEasyRead(raw: unknown): EasyReadStyle {
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof EasyReadStyle, unknown>>;
  const size = typeof value.size === "number" && Number.isFinite(value.size) ? value.size : DEFAULT_EASY_READ.size;
  return {
    font: one(value.font, EASY_FONTS, DEFAULT_EASY_READ.font),
    size: Math.min(EASY_SIZES[EASY_SIZES.length - 1], Math.max(EASY_SIZES[0], Math.round(size))),
    spacing: one(value.spacing, EASY_SPACINGS, DEFAULT_EASY_READ.spacing),
    paper: one(value.paper, EASY_PAPERS, DEFAULT_EASY_READ.paper),
  };
}
