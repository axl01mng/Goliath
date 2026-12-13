import { useCallback } from "react";
import { en } from "./en";
import { fr, type MessageKey } from "./fr";
import { usePrefs } from "../state/prefs";

export type Lang = "fr" | "en";
export type { MessageKey };

const dictionaries: Record<Lang, Record<MessageKey, string>> = { fr, en };

export function detectLanguage(): Lang {
  const nav = typeof navigator !== "undefined" ? navigator.language || "" : "";
  return nav.toLowerCase().startsWith("fr") ? "fr" : nav ? "en" : "fr";
}

export type Params = Record<string, string | number>;

export function translate(lang: Lang, key: MessageKey, params?: Params): string {
  let text: string = dictionaries[lang][key] ?? fr[key] ?? key;
  if (params) {
    text = text.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
  }
  return text;
}

/** Traduction hors composant React (langue courante des préférences). */
export function t(key: MessageKey, params?: Params): string {
  return translate(usePrefs.getState().language, key, params);
}

export function useT() {
  const lang = usePrefs((s) => s.language);
  return useCallback((key: MessageKey, params?: Params) => translate(lang, key, params), [lang]);
}

export function formatDate(ms: number, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(ms));
}
