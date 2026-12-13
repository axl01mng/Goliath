import { create } from "zustand";
import type { Lang } from "../i18n";
import { isTauri } from "../lib/platform";
import type { Tool, ToolStyle } from "./types";

export type ThemePref = "system" | "light" | "dark";
export type ZoomPref = "width" | "page" | number;

export interface Prefs {
  theme: ThemePref;
  language: Lang;
  defaultZoom: ZoomPref;
  /** Dossier proposé par « Enregistrer sous » (null : dossier du document). */
  saveFolder: string | null;
  /** Aplatir les annotations à l'enregistrement (sinon : annotations PDF modifiables). */
  flattenOnSave: boolean;
  autoUpdate: boolean;
  author: string;
  sidebarOpen: boolean;
  propertiesOpen: boolean;
  toolStyles: Partial<Record<Tool, Partial<ToolStyle>>>;
}

const initialLanguage = (): Lang => {
  const nav = typeof navigator !== "undefined" ? navigator.language || "" : "";
  return nav.toLowerCase().startsWith("fr") || !nav ? "fr" : "en";
};

export const DEFAULT_PREFS: Prefs = {
  theme: "system",
  language: initialLanguage(),
  defaultZoom: "width",
  saveFolder: null,
  flattenOnSave: false,
  autoUpdate: true,
  author: "",
  sidebarOpen: true,
  propertiesOpen: true,
  toolStyles: {},
};

interface PrefsStore extends Prefs {
  loaded: boolean;
  set: (patch: Partial<Prefs>) => void;
}

export const usePrefs = create<PrefsStore>((set) => ({
  ...DEFAULT_PREFS,
  loaded: false,
  set: (patch) => set(patch),
}));

const STORE_FILE = "settings.json";
const LOCAL_KEY = "goliath.prefs";
const PERSISTED_KEYS = Object.keys(DEFAULT_PREFS) as (keyof Prefs)[];

type StoreHandle = { get<T>(key: string): Promise<T | undefined>; set(key: string, v: unknown): Promise<void>; save(): Promise<void> };
let storePromise: Promise<StoreHandle> | null = null;

async function tauriStore(): Promise<StoreHandle> {
  if (!storePromise) {
    storePromise = import("@tauri-apps/plugin-store").then(({ load }) =>
      load(STORE_FILE, { autoSave: false, defaults: {} }),
    ) as Promise<StoreHandle>;
  }
  return storePromise;
}

function sanitize(raw: Partial<Prefs>): Partial<Prefs> {
  const out: Partial<Prefs> = {};
  if (raw.theme === "system" || raw.theme === "light" || raw.theme === "dark") out.theme = raw.theme;
  if (raw.language === "fr" || raw.language === "en") out.language = raw.language;
  if (raw.defaultZoom === "width" || raw.defaultZoom === "page") out.defaultZoom = raw.defaultZoom;
  else if (typeof raw.defaultZoom === "number" && raw.defaultZoom >= 0.25 && raw.defaultZoom <= 4) out.defaultZoom = raw.defaultZoom;
  if (typeof raw.saveFolder === "string" || raw.saveFolder === null) out.saveFolder = raw.saveFolder;
  for (const key of ["flattenOnSave", "autoUpdate", "sidebarOpen", "propertiesOpen"] as const) {
    if (typeof raw[key] === "boolean") out[key] = raw[key];
  }
  if (typeof raw.author === "string") out.author = raw.author.slice(0, 120);
  if (raw.toolStyles && typeof raw.toolStyles === "object") out.toolStyles = raw.toolStyles;
  return out;
}

/** Charge les préférences (store Tauri, ou localStorage dans un navigateur). */
export async function loadPrefs(): Promise<void> {
  let raw: Partial<Prefs> = {};
  try {
    if (isTauri()) {
      const store = await tauriStore();
      for (const key of PERSISTED_KEYS) {
        const value = await store.get(key);
        if (value !== undefined) (raw as Record<string, unknown>)[key] = value;
      }
    } else {
      raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}");
    }
  } catch (err) {
    console.warn("Préférences illisibles, valeurs par défaut utilisées", err);
  }
  usePrefs.setState({ ...sanitize(raw), loaded: true });
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Enregistre les préférences à chaque modification (regroupées sur 400 ms). */
export function startPrefsPersistence(): () => void {
  return usePrefs.subscribe((state, prev) => {
    if (!state.loaded) return;
    const changed = PERSISTED_KEYS.some((k) => state[k] !== prev[k]);
    if (!changed) return;
    try {
      localStorage.setItem("goliath.theme", state.theme);
    } catch {
      /* stockage indisponible */
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const snapshot = Object.fromEntries(PERSISTED_KEYS.map((k) => [k, usePrefs.getState()[k]]));
      try {
        if (isTauri()) {
          const store = await tauriStore();
          for (const [k, v] of Object.entries(snapshot)) await store.set(k, v);
          await store.save();
        } else {
          localStorage.setItem(LOCAL_KEY, JSON.stringify(snapshot));
        }
      } catch (err) {
        console.warn("Préférences non enregistrées", err);
      }
    }, 400);
  });
}
