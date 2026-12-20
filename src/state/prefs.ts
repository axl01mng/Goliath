import { create } from "zustand";
import { clampRuler, DEFAULT_EASY_READ, normalizeEasyRead, RULER_HEIGHTS, type EasyReadStyle } from "../features/easyread/style";
import { normalizeRemarks, normalizeTemplates, type GradingTemplate } from "../features/grading/grading";
import { normalizeMcqs, type Mcq } from "../features/qcm/score";
import { isOcrLang, type OcrLang } from "../features/ocr/langs";
import type { Lang } from "../i18n";
import { isTauri } from "../lib/platform";
import type { Tool, ToolStyle } from "./types";

export type ThemePref = "system" | "light" | "dark";
export type ZoomPref = "width" | "page" | number;
export type ScrollModePref = "continuous" | "page";
export type SpreadModePref = "none" | "pairs" | "cover";
/** Couleurs des pages : d'origine, sépia (lecture douce) ou nuit (inversées). */
export type PageThemePref = "normal" | "sepia" | "night";
/** Contenu du panneau de droite. */
export type RightPanelPref = "properties" | "comments" | "grading";
/** Contenu du panneau de gauche. */
export type SidebarPanelPref = "thumbs" | "outline" | "attachments" | "layers";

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
  rightPanel: RightPanelPref;
  sidebarPanel: SidebarPanelPref;
  toolStyles: Partial<Record<Tool, Partial<ToolStyle>>>;
  /** Affichage des pages : défilement continu ou page par page. */
  scrollMode: ScrollModePref;
  /** Pages simples, en vis-à-vis, ou en vis-à-vis avec page de couverture. */
  spreadMode: SpreadModePref;
  pageTheme: PageThemePref;
  /** Grille de mise en page (1 cm) sur les pages. */
  showGrid: boolean;
  /** Sites dont les liens s'ouvrent sans confirmation. */
  trustedLinkHosts: string[];
  /** Voix de lecture à voix haute (nom de la voix du système). */
  speechVoice: string | null;
  speechRate: number;
  /** Langue de la reconnaissance de texte (null : celle de l'interface). */
  ocrLang: OcrLang | null;
  /** Stylet : épaisseur selon la pression ; doigts et paume ignorés pendant l'écriture. */
  penPressure: boolean;
  palmRejection: boolean;
  /** Lecture facile (police, taille, espacement, papier) et règle de lecture. */
  easyRead: EasyReadStyle;
  readingRuler: boolean;
  rulerHeight: number;
  /** Correction : barèmes gardés, et commentaires réutilisables (null : liste proposée). */
  gradingTemplates: GradingTemplate[];
  remarks: string[] | null;
  /** Mode classe : dernier dossier de copies, et note posée d'office sur chaque copie corrigée. */
  classFolder: string | null;
  classAutoGrade: boolean;
  /** Dernière liste d'élèves saisie (paquet de copies). Elle reste sur l'ordinateur. */
  classList: string[];
  /** QCM créés ou corrigés, avec leur corrigé. */
  mcqs: Mcq[];
  /** Fiche de révision : sens donné à chaque couleur de surligneur (« Définitions »). */
  highlightNames: Record<string, string>;
  /** Palette de commandes : dernières commandes lancées, la plus récente en tête. */
  paletteRecent: string[];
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
  rightPanel: "properties",
  sidebarPanel: "thumbs",
  toolStyles: {},
  scrollMode: "continuous",
  spreadMode: "none",
  pageTheme: "normal",
  showGrid: false,
  trustedLinkHosts: [],
  speechVoice: null,
  speechRate: 1,
  ocrLang: null,
  penPressure: true,
  palmRejection: true,
  easyRead: DEFAULT_EASY_READ,
  readingRuler: false,
  rulerHeight: RULER_HEIGHTS.default,
  gradingTemplates: [],
  remarks: null,
  classFolder: null,
  classAutoGrade: true,
  classList: [],
  mcqs: [],
  highlightNames: {},
  paletteRecent: [],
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
  else if (typeof raw.defaultZoom === "number" && raw.defaultZoom >= 0.25 && raw.defaultZoom <= 6) out.defaultZoom = raw.defaultZoom;
  if (typeof raw.saveFolder === "string" || raw.saveFolder === null) out.saveFolder = raw.saveFolder;
  for (const key of ["flattenOnSave", "autoUpdate", "sidebarOpen", "propertiesOpen", "penPressure", "palmRejection", "readingRuler", "classAutoGrade"] as const) {
    if (typeof raw[key] === "boolean") out[key] = raw[key];
  }
  if (raw.rightPanel === "properties" || raw.rightPanel === "comments" || raw.rightPanel === "grading") out.rightPanel = raw.rightPanel;
  if (raw.sidebarPanel === "thumbs" || raw.sidebarPanel === "outline" || raw.sidebarPanel === "attachments" || raw.sidebarPanel === "layers") out.sidebarPanel = raw.sidebarPanel;
  if (typeof raw.author === "string") out.author = raw.author.slice(0, 120);
  if (raw.toolStyles && typeof raw.toolStyles === "object") out.toolStyles = raw.toolStyles;
  if (raw.scrollMode === "continuous" || raw.scrollMode === "page") out.scrollMode = raw.scrollMode;
  if (raw.spreadMode === "none" || raw.spreadMode === "pairs" || raw.spreadMode === "cover") out.spreadMode = raw.spreadMode;
  if (raw.pageTheme === "normal" || raw.pageTheme === "sepia" || raw.pageTheme === "night") out.pageTheme = raw.pageTheme;
  if (typeof raw.showGrid === "boolean") out.showGrid = raw.showGrid;
  if (Array.isArray(raw.trustedLinkHosts)) {
    out.trustedLinkHosts = raw.trustedLinkHosts.filter((h): h is string => typeof h === "string" && h.length < 256).slice(0, 200);
  }
  if (typeof raw.speechVoice === "string" || raw.speechVoice === null) out.speechVoice = raw.speechVoice;
  if (typeof raw.speechRate === "number" && raw.speechRate >= 0.5 && raw.speechRate <= 2) out.speechRate = raw.speechRate;
  if (isOcrLang(raw.ocrLang)) out.ocrLang = raw.ocrLang;
  if (raw.easyRead !== undefined) out.easyRead = normalizeEasyRead(raw.easyRead);
  if (typeof raw.rulerHeight === "number" && Number.isFinite(raw.rulerHeight)) out.rulerHeight = clampRuler(raw.rulerHeight);
  out.gradingTemplates = normalizeTemplates(raw.gradingTemplates);
  out.remarks = normalizeRemarks(raw.remarks);
  if (typeof raw.classFolder === "string") out.classFolder = raw.classFolder;
  if (Array.isArray(raw.classList)) out.classList = raw.classList.filter((n): n is string => typeof n === "string").map((n) => n.slice(0, 80)).slice(0, 200);
  out.mcqs = normalizeMcqs(raw.mcqs).slice(0, 60);
  if (raw.highlightNames && typeof raw.highlightNames === "object") {
    const names = Object.entries(raw.highlightNames).filter(([key, name]) => /^_?#[0-9a-f]{6}$/.test(key) && typeof name === "string");
    out.highlightNames = Object.fromEntries(names.slice(0, 100).map(([key, name]) => [key, name.slice(0, 60)]));
  }
  if (Array.isArray(raw.paletteRecent)) out.paletteRecent = raw.paletteRecent.filter((id): id is string => typeof id === "string" && /^[a-z_:0-9]{1,60}$/.test(id)).slice(0, 12);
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
