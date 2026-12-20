/**
 * Modèle de données de Goliath.
 *
 * Le document d'origine n'est jamais modifié pendant l'édition : toutes les modifications
 * vivent dans un calque séparé (`DocModel`) qui est intégré au PDF avec pdf-lib au moment de
 * l'enregistrement.
 *
 * Coordonnées : chaque page a un « espace de base » exprimé en points PDF, origine en haut à
 * gauche, axe Y vers le bas, avec la rotation intrinsèque de la page (/Rotate) déjà appliquée.
 * C'est ce que l'utilisateur voit quand la rotation ajoutée par Goliath vaut 0.
 */
import type { PdfSecurity } from "../features/security/security";
import type { PageDecor } from "../features/decor/decor";

export type Rotation = 0 | 90 | 180 | 270;

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Zone visible de la page dans l'espace PDF : [x0, y0, x1, y1]. */
export type ViewBox = [number, number, number, number];

export interface PageModel {
  id: string;
  kind: "pdf" | "blank";
  /** Clé du document source (pages « pdf »). */
  source: string | null;
  /** Index de la page dans le document source (pages « pdf »). */
  index: number;
  /** Taille dans l'espace de base, en points. */
  width: number;
  height: number;
  /** Rotation intrinsèque (/Rotate) de la page source. */
  baseRotation: Rotation;
  /** Zone visible de la page source dans l'espace PDF. */
  view: ViewBox;
  /** Rotation ajoutée par l'utilisateur. */
  rotation: Rotation;
  /** Texte reconnu sur l'image de la page : invisible, il sera ajouté au fichier enregistré. */
  ocr?: OcrText;
}

/** Mot reconnu : texte, distance depuis le début de la ligne et longueur, en points. */
export type OcrWord = [text: string, at: number, length: number];

/** Ligne de texte reconnue. */
export interface OcrLine {
  /** Début de la ligne de base, dans l'espace de base de la page. */
  x: number;
  y: number;
  /** Sens de lecture dans l'espace de base, en radians (0 : vers la droite, π/2 : vers le bas). */
  a: number;
  /** Taille du texte, en points. */
  s: number;
  words: OcrWord[];
}

export interface OcrText {
  /** Langues utilisées (codes du moteur : « fra », « eng », « fra+eng »). */
  lang: string;
  lines: OcrLine[];
}

export type FontFamily = "helvetica" | "times" | "courier";
export type TextAlign = "left" | "center" | "right";
/** Zone de texte : les lignes pleines peuvent aussi être justifiées. */
export type BoxAlign = TextAlign | "justify";

/** Statut de révision d'un commentaire. */
export type ReviewStatus = "none" | "accepted" | "rejected" | "cancelled" | "completed";

/** Réponse à un commentaire (fil de discussion). */
export interface Reply {
  id: string;
  author?: string;
  text: string;
  createdAt: number;
}

interface AnnotationBase {
  id: string;
  pageId: string;
  author?: string;
  createdAt?: number;
  modifiedAt?: number;
  /** Texte du commentaire associé (fenêtre contextuelle). */
  comment?: string;
  replies?: Reply[];
  status?: ReviewStatus;
}

export type MarkupType = "highlight" | "underline" | "strikeout";

export interface MarkupAnnotation extends AnnotationBase {
  type: MarkupType;
  rects: Rect[];
  color: string;
  opacity: number;
  /** Texte sélectionné, conservé comme commentaire. */
  text?: string;
  /** « Remplacer le texte » : texte barré, remplacement proposé dans le commentaire. */
  replace?: boolean;
}

/** Point d'un tracé. `p` : pression du stylet (0 à 1) ; absente, le trait a une épaisseur constante. */
export interface InkPoint extends Point {
  p?: number;
}

export interface InkAnnotation extends AnnotationBase {
  type: "ink";
  paths: InkPoint[][];
  color: string;
  width: number;
  opacity: number;
}

export interface ShapeAnnotation extends AnnotationBase {
  type: "rect" | "ellipse";
  rect: Rect;
  color: string;
  fill: string | null;
  width: number;
  opacity: number;
}

/** Flèche ou ligne simple. */
export interface ArrowAnnotation extends AnnotationBase {
  type: "arrow" | "line";
  from: Point;
  to: Point;
  color: string;
  width: number;
  opacity: number;
}

export interface NoteAnnotation extends AnnotationBase {
  type: "note";
  at: Point;
  text: string;
  color: string;
}

export interface TextAnnotation extends AnnotationBase {
  type: "text";
  /** Bordure (zone de texte, légende) : couleur, ou null sans bordure. */
  border?: string | null;
  borderWidth?: number;
  /** Légende : pointe du trait qui relie la boîte au point commenté. */
  callout?: Point | null;
  /** Boîte non pivotée ; `rotation` la fait tourner autour de son centre. */
  rect: Rect;
  rotation: Rotation;
  text: string;
  font: FontFamily;
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: BoxAlign;
  /** Couleur de fond (null : transparent). */
  background: string | null;
  /**
   * « Modifier du texte existant » : à l'enregistrement, le texte d'origine situé sous la boîte est
   * retiré du contenu de la page et remplacé par ce texte. Le fond ne sert qu'à l'aperçu (et de
   * cache si le texte d'origine ne peut pas être retiré, par exemple sur un document numérisé).
   */
  cover: boolean;
  /** Texte modifié : réutiliser la police d'origine si elle contient les caractères (vrai par défaut). */
  matchFont?: boolean;
  /** Écart entre deux lignes, en points (réponse sur des lignes à compléter) ; 1,2 fois la taille sinon. */
  leading?: number;
  /** Réponse posée sur une fiche : nombre de lignes, taille voulue, et descente de la première ligne par point de taille en moins. */
  blank?: { lines: number; size: number; drop: number; /** Case ou cellule : hauteur où le texte est centré. */ room?: number };
}

export interface ImageAnnotation extends AnnotationBase {
  type: "image";
  rect: Rect;
  rotation: Rotation;
  assetId: string;
  signature: boolean;
  opacity: number;
}

/** Équation : contours prêts à dessiner, et formule LaTeX pour la modifier. */
export interface MathAnnotation extends AnnotationBase {
  type: "math";
  rect: Rect;
  rotation: Rotation;
  latex: string;
  /** Contours de la formule (voir features/math/path.ts), dans une boîte de box.w × box.h. */
  path: string;
  box: { w: number; h: number };
  color: string;
  opacity: number;
}

/** Polygone, polyligne ou nuage (polygone aux bords en arcs). */
export interface PolyAnnotation extends AnnotationBase {
  type: "polygon" | "polyline" | "cloud";
  points: Point[];
  color: string;
  fill: string | null;
  width: number;
  opacity: number;
}

export type LengthUnit = "pt" | "mm" | "cm" | "m" | "km" | "in" | "ft" | "yd" | "mi";

/** Échelle d'un plan : `page` unités sur la page correspondent à `real` unités réelles. */
export interface MeasureScale {
  page: number;
  pageUnit: LengthUnit;
  real: number;
  realUnit: LengthUnit;
}

export type MeasureKind = "distance" | "perimeter" | "area";

/** Mesure : distance (2 points), périmètre (polyligne) ou aire (polygone). */
export interface MeasureAnnotation extends AnnotationBase {
  type: "measure";
  kind: MeasureKind;
  points: Point[];
  color: string;
  width: number;
  opacity: number;
  scale: MeasureScale;
  /** Rotation du libellé, pour qu'il reste droit à l'écran sur une page pivotée. */
  labelRotation?: Rotation;
}

/** Tampon : libellé encadré (Approuvé, Confidentiel…), avec une ligne de détail facultative. */
export interface StampAnnotation extends AnnotationBase {
  type: "stamp";
  rect: Rect;
  rotation: Rotation;
  /** Identifiant du modèle (approved, confidential…) ou « custom ». */
  preset: string;
  label: string;
  detail?: string;
  color: string;
  opacity: number;
  /** Note de correction : « total » ou identifiant de la question. Le libellé suit le barème. */
  grade?: string;
}

export type MarkShape = "check" | "cross" | "dot";

/** Marque de remplissage de formulaire : coche, croix ou point. */
export interface MarkAnnotation extends AnnotationBase {
  type: "mark";
  shape: MarkShape;
  rect: Rect;
  /** Droite pour le lecteur sur une page pivotée. */
  rotation?: Rotation;
  color: string;
  width: number;
}

/** Insertion de texte : signe d'insertion (^) à l'endroit indiqué, texte proposé en commentaire. */
export interface CaretAnnotation extends AnnotationBase {
  type: "caret";
  /** Pied du signe d'insertion (ligne de base du texte). */
  at: Point;
  size: number;
  color: string;
}

/**
 * Marque de caviardage : zone dont le contenu sera supprimé quand l'utilisateur appliquera le
 * caviardage (une copie du document est alors créée). Tant qu'elle n'est pas appliquée, rien
 * n'est retiré : elle s'affiche avec un contour, jamais comme un cache opaque.
 */
export interface RedactAnnotation extends AnnotationBase {
  type: "redact";
  rects: Rect[];
  /** Couleur du cache une fois le caviardage appliqué. */
  color: string;
  /** Texte écrit dans le cache. */
  label?: string;
}

export type FieldKind = "text" | "checkbox" | "radio" | "combo" | "list";

/**
 * Champ de formulaire créé dans Goliath, ou repris dans le fichier pour être modifié. Il devient
 * un vrai champ AcroForm à l'enregistrement. Sa valeur est dans `DocModel.formValues`, par nom.
 */
export interface FieldAnnotation extends AnnotationBase {
  type: "field";
  kind: FieldKind;
  /** Boîte non pivotée ; `rotation` la fait tourner autour de son centre. */
  rect: Rect;
  rotation: Rotation;
  /** Nom complet. Les boutons radio d'un même groupe portent le même nom. */
  name: string;
  /** Description : info-bulle, lue par les lecteurs d'écran. */
  tooltip?: string;
  required?: boolean;
  readOnly?: boolean;
  multiline?: boolean;
  maxLen?: number;
  size: number;
  align: TextAlign;
  color: string;
  /** Choix proposés (listes), et leur valeur d'export quand elle diffère du libellé affiché. */
  options: string[];
  optionValues?: Record<string, string>;
  /** Valeur d'une case cochée ou d'un bouton radio. */
  onValue?: string;
  border: string | null;
  background: string | null;
  /** Valeur dans le fichier, pour un champ repris. */
  initial?: FormValue;
  /** Champ repris dans le fichier : référence du widget et état d'origine. */
  adopted?: { ref: string; state: string };
}

export type Annotation =
  | MarkupAnnotation
  | InkAnnotation
  | ShapeAnnotation
  | ArrowAnnotation
  | NoteAnnotation
  | TextAnnotation
  | ImageAnnotation
  | MathAnnotation
  | PolyAnnotation
  | MeasureAnnotation
  | StampAnnotation
  | MarkAnnotation
  | CaretAnnotation
  | RedactAnnotation
  | FieldAnnotation;

export type AnnotationType = Annotation["type"];

export type FormValue = string | boolean | string[];

/** Calque de modifications d'un document : c'est lui que l'historique annule et rétablit. */
/** Question du barème. Points à null : pas encore notée. Maximum à 0 : bonus ou malus. */
export interface GradingRow {
  id: string;
  label: string;
  max: number;
  points: number | null;
}

/** Barème de correction d'une copie. */
export interface Grading {
  /** Nom de l'élève, s'il a été saisi (sinon : celui du fichier). */
  student?: string;
  rows: GradingRow[];
  /** Note ramenée sur ce total (null : total des points du barème). */
  outOf: number | null;
  /** Arrondi de la note finale, en points. */
  step: number;
  /** Compétences évaluées, à côté des points (ou à leur place). */
  skills?: SkillRow[];
}

/** Niveau de maîtrise, comme dans le livret scolaire : 1 insuffisante, 2 fragile, 3 satisfaisante, 4 très bonne. */
export type SkillLevel = 1 | 2 | 3 | 4;

export interface SkillRow {
  id: string;
  label: string;
  /** Null : pas encore évaluée. */
  level: SkillLevel | null;
}

/** Signet du sommaire. */
export interface Bookmark {
  id: string;
  title: string;
  /** Page visée (identifiant dans le modèle). Null, ou page absente : signet sans destination. */
  pageId: string | null;
  /** Hauteur visée dans la page (0 : haut, 1 : bas). */
  fraction?: number;
  /** Lien web d'un signet repris du fichier. */
  url?: string;
  bold?: boolean;
  italic?: boolean;
  /** Sous-signets dépliés au départ. */
  open?: boolean;
  items: Bookmark[];
}

export interface DocModel {
  pages: PageModel[];
  annotations: Annotation[];
  formValues: Record<string, FormValue>;
  /**
   * Champs du fichier d'origine repris dans le calque (références PDF.js, ex. « 12R »). Ceux qui
   * n'ont plus d'annotation ont été supprimés.
   */
  takenFields?: string[];
  /** Barème de la copie, s'il y en a un. */
  grading?: Grading;
  /** Numéros de page, en-tête, pied de page et filigrane. */
  decor?: PageDecor;
  /**
   * Sommaire modifié dans Goliath : il remplace celui du fichier à l'enregistrement. Absent :
   * le sommaire du fichier est gardé tel quel.
   */
  outline?: Bookmark[];
  /**
   * Protection appliquée à l'enregistrement (celle du fichier, ou une nouvelle). Null ou absente :
   * document ordinaire. Contient la clé : à n'écrire sur le disque que dans une session chiffrée.
   */
  security?: PdfSecurity | null;
}

export interface ImageAsset {
  id: string;
  mime: "image/png" | "image/jpeg";
  bytes: Uint8Array;
  width: number;
  height: number;
}

export type FitMode = "width" | "page" | null;

export interface ViewState {
  /** Zoom : 1 = 100 % (taille réelle). */
  zoom: number;
  fit: FitMode;
  /** Index (dans model.pages) de la page courante. */
  page: number;
  scrollTop: number;
  scrollLeft: number;
  /** La page a changé hors de la visionneuse (lecture facile) : y aller au retour. */
  moved?: boolean;
}

export interface TabError {
  code: string;
  message: string;
}

export interface Tab {
  /** Identifiant de l'onglet, aussi utilisé comme identifiant de session de sauvegarde. */
  id: string;
  title: string;
  filePath: string | null;
  /** Document neuf : dossier proposé au premier enregistrement. */
  folder?: string | null;
  status: "loading" | "password" | "ready" | "error";
  error?: TabError;
  passwordRetry?: boolean;
  model: DocModel;
  past: DocModel[];
  future: DocModel[];
  /** Modèle tel qu'enregistré sur disque (null : jamais enregistré). */
  savedModel: DocModel | null;
  lastEdit?: { key: string; at: number };
  /** Le fichier sur disque est en lecture seule. */
  readOnly: boolean;
  /** Modification interdite : document limité par son auteur, ou protection non prise en charge. */
  locked: boolean;
  /** Autorisations en vigueur (entier /P), ou null si rien n'est limité. */
  restrictions: number | null;
  /** Chemin pour lequel la copie de secours a déjà été faite. */
  backupFor: string | null;
  view: ViewState;
  selection: string[];
  selectedPages: string[];
  hasForms: boolean;
  hasOutline: boolean;
  /** Historique de navigation (vue précédente / suivante). */
  navBack?: NavPosition[];
  navForward?: NavPosition[];
}

/** Position de lecture : page (index dans le modèle) et hauteur relative dans la page. */
export interface NavPosition {
  page: number;
  fraction: number;
}

/** Outils de consultation : utilisables aussi sur un document verrouillé. */
export const VIEW_TOOLS = ["select", "hand", "zoomArea", "snapshot"] as const;

export type Tool =
  | "select"
  | "hand"
  | "zoomArea"
  | "snapshot"
  | "highlight"
  | "underline"
  | "strikeout"
  | "note"
  | "ink"
  | "rect"
  | "ellipse"
  | "arrow"
  | "line"
  | "polygon"
  | "polyline"
  | "cloud"
  | "text"
  | "textbox"
  | "callout"
  | "editText"
  | "stamp"
  | "place"
  | "check"
  | "cross"
  | "dot"
  | "fillBlank"
  | "caret"
  | "replace"
  | "eraser"
  | "measureDistance"
  | "measurePerimeter"
  | "measureArea"
  | "redact"
  | "formEdit"
  | "formText"
  | "formCheck"
  | "formRadio"
  | "formCombo"
  | "formList";

export interface ToolStyle {
  color: string;
  width: number;
  opacity: number;
  fill: string | null;
  font: FontFamily;
  size: number;
  bold: boolean;
  italic: boolean;
  /** Bordure des zones de texte et légendes. */
  border?: string | null;
  /** Tampon : modèle choisi et libellé du tampon personnalisé. */
  stampPreset?: string;
  stampLabel?: string;
  /** Caviardage : texte écrit dans le cache. */
  label?: string;
  /** Mesures : échelle du plan (partagée par les trois outils de mesure). */
  scale?: MeasureScale;
}
