/**
 * Reconnaissance des informations personnelles dans un texte (caviardage par recherche). Chaque
 * motif renvoie des positions dans la chaîne fournie. Les numéros à clé de contrôle (IBAN, carte
 * bancaire, sécurité sociale) ne sont retenus que si leur clé est juste.
 */
export const PATTERN_IDS = ["email", "phone", "iban", "card", "nir", "date"] as const;
export type PatternId = (typeof PATTERN_IDS)[number];

export interface Span {
  start: number;
  end: number;
}

function spans(text: string, re: RegExp, accept: (match: string) => string | null = (m) => m): Span[] {
  const out: Span[] = [];
  for (const m of text.matchAll(re)) {
    const kept = accept(m[0]);
    if (kept) out.push({ start: m.index, end: m.index + kept.length });
  }
  return out;
}

const digitsOf = (s: string) => s.replace(/\D/g, "");

/** Clé de Luhn (cartes bancaires). */
export function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return digits.length > 0 && sum % 10 === 0;
}

/** Reste modulo 97 d'un IBAN (1 si la clé est juste). */
function iban97(compact: string): number {
  let rest = 0;
  for (const ch of compact.slice(4) + compact.slice(0, 4)) {
    const value = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of value) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest;
}

/** Plus long début de `raw` qui forme un IBAN valide (le texte qui suit peut y être collé). */
function ibanPrefix(raw: string): string | null {
  for (let end = raw.length; end > 0; end--) {
    if (/\s/.test(raw[end - 1])) continue;
    const compact = raw.slice(0, end).replace(/\s/g, "");
    if (compact.length < 15) return null;
    if (compact.length <= 34 && iban97(compact) === 1) return raw.slice(0, end);
  }
  return null;
}

/** Numéro de sécurité sociale : la clé est vérifiée quand elle est écrite. */
function validNir(raw: string): boolean {
  const compact = raw.replace(/\s/g, "");
  if (compact.length < 15) return true;
  const base = Number(compact.slice(0, 13).replace("2A", "19").replace("2B", "18"));
  return 97 - (base % 97) === Number(compact.slice(13));
}

const MONTHS =
  "janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre|janv\\.?|févr\\.?|avr\\.?|juil\\.?|sept\\.?|oct\\.?|nov\\.?|déc\\.?|" +
  "january|february|march|april|may|june|july|august|september|october|november|december|jan\\.?|feb\\.?|mar\\.?|apr\\.?|jun\\.?|jul\\.?|aug\\.?|dec\\.?";

const FINDERS: Record<PatternId, (text: string) => Span[]> = {
  email: (text) => spans(text, /[\p{L}\p{N}][\p{L}\p{N}._%+'-]*@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu),
  phone: (text) => [
    // France : 01 23 45 67 89, +33 1 23 45 67 89, 0033 (0)1…
    ...spans(text, /(?<![\d+])(?:(?:\+|00)\s?33[\s.-]?(?:\(0\)[\s.-]?)?[1-9]|0[1-9])(?:[\s.-]?\d{2}){4}(?!\d)/g),
    // Autres pays, avec l'indicatif international.
    ...spans(text, /(?<![\d+])\+\d{1,3}(?:[\s.-]?\(?\d{1,4}\)?){2,6}(?!\d)/g, (m) => {
      const n = digitsOf(m).length;
      return n >= 8 && n <= 15 ? m : null;
    }),
  ],
  iban: (text) => spans(text, /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,40}/g, ibanPrefix),
  card: (text) =>
    spans(text, /(?<![\d.,])\d(?:[ -]?\d){12,18}(?![\d])/g, (m) => {
      const digits = digitsOf(m);
      return luhn(digits) && !/^0+$/.test(digits) ? m : null;
    }),
  nir: (text) =>
    spans(text, /(?<!\d)[1-478]\s?\d{2}\s?(?:0[1-9]|1[0-2]|[2-9]\d)\s?(?:\d{2}|2[AB])\s?\d{3}\s?\d{3}(?:\s?\d{2})?(?!\d)/g, (m) => (validNir(m) ? m : null)),
  date: (text) => [
    ...spans(text, /(?<![\d/.-])(?:0?[1-9]|[12]\d|3[01])[/.-](?:0?[1-9]|1[0-2])[/.-](?:\d{4}|\d{2})(?![\d/-])/g),
    ...spans(text, /(?<!\d)(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/g),
    ...spans(text, new RegExp(`(?<!\\d)(?:1er|[12]\\d|3[01]|0?[1-9])\\s(?:${MONTHS})\\s\\d{4}(?!\\d)`, "giu")),
    ...spans(text, new RegExp(`(?<!\\p{L})(?:${MONTHS})\\s(?:[12]\\d|3[01]|0?[1-9])(?:st|nd|rd|th)?,?\\s\\d{4}(?!\\d)`, "giu")),
  ],
};

/** Positions trouvées par un motif, sans chevauchement, dans l'ordre du texte. */
export function findPattern(id: PatternId, text: string): Span[] {
  const out: Span[] = [];
  for (const s of FINDERS[id](text).sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = out[out.length - 1];
    if (last && s.start < last.end) {
      if (s.end > last.end) last.end = s.end;
    } else out.push({ ...s });
  }
  return out;
}
