/** Langues de la reconnaissance de texte livrées avec l'application. */

export const OCR_LANGS = ["fra", "eng", "spa", "deu"] as const;
export type OcrLangCode = (typeof OCR_LANGS)[number];

/** Une ou plusieurs langues, réunies par « + » (« fra+spa ») ; la première est la principale. */
export type OcrLang = string;

const codes = (lang: OcrLang): OcrLangCode[] => OCR_LANGS.filter((code) => lang.split("+").includes(code));

export const isOcrLang = (value: unknown): value is OcrLang => typeof value === "string" && value !== "" && value === codes(value).join("+");

export const hasLang = (lang: OcrLang, code: OcrLangCode): boolean => codes(lang).includes(code);

/** Ajoute ou retire une langue ; la dernière ne peut pas être retirée. */
export function toggleLang(lang: OcrLang, code: OcrLangCode): OcrLang {
  const chosen = hasLang(lang, code) ? codes(lang).filter((c) => c !== code) : OCR_LANGS.filter((c) => c === code || hasLang(lang, c));
  return chosen.length ? chosen.join("+") : lang;
}
