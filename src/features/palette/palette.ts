/**
 * Palette de commandes (Ctrl+K) : on tape quelques lettres, Goliath propose les commandes du menu,
 * les onglets ouverts et les fichiers récents. La liste des commandes vient du menu natif
 * (`menu_catalog` côté Rust) : la palette propose exactement ce que propose le menu.
 *
 * Ce module ne contient que des fonctions pures : recherche, classement, disponibilité.
 */

/** Commande telle que la décrit le menu. */
export interface CatalogEntry {
  id: string;
  label: string;
  /** Titres des menus qui y mènent (« Outils », « QCM »). */
  path: string[];
  /** Raccourci du menu natif (« CmdOrCtrl+Shift+S »), au format de Tauri. */
  accelerator: string | null;
}

export type PaletteKind = "command" | "tab" | "recent";

export interface PaletteItem {
  /** Clé unique : identifiant de commande, « tab:… » ou « recent:… ». */
  key: string;
  kind: PaletteKind;
  label: string;
  /** Texte secondaire : chemin dans le menu, dossier du fichier. */
  detail: string;
  /** Raccourci à afficher (format de `formatKeys`). */
  keys?: string;
  /** Mots qui ne s'affichent pas mais qui trouvent la commande. */
  keywords?: string;
}

/**
 * Commandes utiles sans document ouvert. Les autres n'agissent que sur un document : elles ne
 * sont pas proposées tant qu'aucun n'est prêt.
 */
const WITHOUT_DOCUMENT = new Set([
  "new_document",
  "photos",
  "open_class",
  "split_stack",
  "qcm_create",
  "qcm_grade",
  "new_window",
  "open",
  "close_window",
  "quit",
  "preferences",
  "about",
  "shortcuts",
  "check_updates",
  "set_default",
  "merge",
  "compare",
  "cards",
  "scroll_continuous",
  "scroll_page",
  "spread_none",
  "spread_pairs",
  "spread_cover",
  "page_theme_normal",
  "page_theme_sepia",
  "page_theme_night",
  "toggle_grid",
  "reading_ruler",
]);

/** La palette ne se propose pas elle-même. */
const HIDDEN = new Set(["command_palette"]);

export function availableWithoutDocument(id: string): boolean {
  return WITHOUT_DOCUMENT.has(id);
}

/**
 * Mots-clés supplémentaires (français et anglais) : les mots qu'on cherche spontanément et qui ne
 * figurent pas dans le libellé du menu.
 */
export const KEYWORDS: Record<string, string> = {
  compress: "compresser alleger poids taille compress shrink",
  protect: "chiffrer securite verrouiller crypter encrypt security lock",
  ocr: "numerisation scan scanner texte reconnaissance",
  split_stack: "numeriser scanner paquet eleves copies",
  open_class: "copies eleves notes correction classe",
  toggle_grading: "noter bareme notes correction copie",
  tool_redact: "anonymiser masquer cacher rgpd anonymize hide",
  redact_search: "anonymiser rgpd email telephone iban",
  qcm_create: "quiz questionnaire mcq feuille reponses",
  qcm_grade: "quiz questionnaire mcq corriger",
  add_signature: "signature parapher sign",
  tool_fill_blank: "exercice fiche remplir trous pointilles worksheet",
  tool_edit_text: "corriger texte modifier edit",
  merge: "assembler combiner joindre combine",
  split: "separer couper diviser",
  extract: "exporter pages",
  decor: "numeroter pagination numero entete pied filigrane watermark",
  print: "imprimante papier livret affiche",
  photos: "camera image scanner photographie",
  easy_read: "dyslexie dys lecture police opendyslexic lexend",
  reading_ruler: "dyslexie dys ligne lecture",
  read_page: "voix haute audio parler tts speech",
  read_document: "voix haute audio parler tts speech",
  cards: "flashcards memoriser reviser anki",
  revision: "resume synthese surlignage reviser",
  quiz: "reviser memoriser cacher surlignage",
  geo_ruler: "geometrie mesurer tracer",
  geo_compass: "geometrie cercle arc",
  geo_protractor: "geometrie angle degres",
  geo_square: "geometrie angle droit perpendiculaire",
  add_math: "formule maths latex fraction racine",
  page_theme_night: "sombre dark noir",
  doc_properties: "informations metadonnees auteur titre",
  save_text: "txt exporter texte",
  presentation: "diaporama projeter plein ecran tableau",
  compare: "difference versions diff",
  toggle_outline: "signets table des matieres bookmarks",
  add_bookmark: "signet sommaire marque-page table des matieres",
  insert_blank: "ajouter page vierge",
  tool_stamp: "approuve tampon cachet",
  tool_ink: "stylo crayon dessiner ecrire pen",
  tool_highlight: "fluo stabilo marquer",
};

/** Minuscules, sans accents ni ponctuation : « Créer un QCM… » → « creer un qcm ». */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Raccourci de Tauri (« CmdOrCtrl+Shift+S ») au format des raccourcis de l'interface (« Mod+Shift+S »). */
export function fromAccelerator(accelerator: string, mac: boolean): string {
  return accelerator
    .split("+")
    .map((part) => (part === "CmdOrCtrl" || part === "CommandOrControl" ? "Mod" : part === "Cmd" || part === "Command" ? (mac ? "Mod" : "Ctrl") : part))
    .join("+");
}

/** Entrées de la palette pour les commandes du menu. */
export function commandItems(catalog: CatalogEntry[], options: { hasDocument: boolean; keysFor: (entry: CatalogEntry) => string | undefined }): PaletteItem[] {
  return catalog
    .filter((entry) => !HIDDEN.has(entry.id) && (options.hasDocument || availableWithoutDocument(entry.id)))
    .map((entry) => ({
      key: entry.id,
      kind: "command",
      label: entry.label.replace(/…$/, ""),
      detail: entry.path.join(" › "),
      keys: options.keysFor(entry),
      keywords: KEYWORDS[entry.id],
    }));
}

/**
 * Note d'une entrée pour une recherche, ou null si elle ne correspond pas. Chaque mot tapé doit se
 * trouver dans le libellé, le chemin ou les mots-clés ; le libellé compte plus que le reste, et un
 * début de mot plus qu'un morceau de mot.
 */
export function scoreItem(item: PaletteItem, query: string): number | null {
  const words = normalize(query).split(" ").filter(Boolean);
  if (!words.length) return 0;
  const label = normalize(item.label);
  const labelWords = label.split(" ");
  const other = normalize(`${item.detail} ${item.keywords ?? ""}`);
  const otherWords = other.split(" ");
  let score = 0;
  for (const word of words) {
    if (label.startsWith(word)) score += 40;
    else if (labelWords.some((w) => w.startsWith(word))) score += 28;
    else if (label.includes(word)) score += 14;
    else if (otherWords.some((w) => w.startsWith(word))) score += 8;
    else if (word.length >= 3 && other.includes(word)) score += 4;
    else return null;
  }
  // À égalité, un libellé court (plus proche de ce qu'on a tapé) passe devant.
  return score - label.length / 100;
}

/**
 * Résultats d'une recherche, les meilleurs en tête. Sans recherche : les commandes récentes, puis
 * les onglets, puis tout le reste dans l'ordre du menu.
 */
export function searchItems(items: PaletteItem[], query: string, recent: string[], limit = 60): PaletteItem[] {
  const recency = (item: PaletteItem) => {
    const index = recent.indexOf(item.key);
    return index < 0 ? 0 : 12 - index;
  };
  if (!normalize(query)) {
    const used = recent.map((key) => items.find((item) => item.key === key)).filter((x): x is PaletteItem => !!x);
    const rest = items.filter((item) => !recent.includes(item.key));
    const order: PaletteKind[] = ["tab", "command", "recent"];
    rest.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    return [...used, ...rest].slice(0, limit);
  }
  return items
    .map((item, index) => ({ item, index, score: scoreItem(item, query) }))
    .filter((x): x is { item: PaletteItem; index: number; score: number } => x.score !== null)
    .sort((a, b) => b.score + recency(b.item) - (a.score + recency(a.item)) || a.index - b.index)
    .slice(0, limit)
    .map((x) => x.item);
}

/** Liste des commandes récentes après en avoir lancé une. */
export function remember(recent: string[], key: string, max = 12): string[] {
  return [key, ...recent.filter((k) => k !== key)].slice(0, max);
}
