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
}

export type FontFamily = "helvetica" | "times" | "courier";
export type TextAlign = "left" | "center" | "right";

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

export interface InkAnnotation extends AnnotationBase {
  type: "ink";
  paths: Point[][];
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
  align: TextAlign;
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
}

export interface ImageAnnotation extends AnnotationBase {
  type: "image";
  rect: Rect;
  rotation: Rotation;
  assetId: string;
  signature: boolean;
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
}

export type MarkShape = "check" | "cross" | "dot";

/** Marque de remplissage de formulaire : coche, croix ou point. */
export interface MarkAnnotation extends AnnotationBase {
  type: "mark";
  shape: MarkShape;
  rect: Rect;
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

export type Annotation =
  | MarkupAnnotation
  | InkAnnotation
  | ShapeAnnotation
  | ArrowAnnotation
  | NoteAnnotation
  | TextAnnotation
  | ImageAnnotation
  | PolyAnnotation
  | MeasureAnnotation
  | StampAnnotation
  | MarkAnnotation
  | CaretAnnotation;

export type AnnotationType = Annotation["type"];

export type FormValue = string | boolean | string[];

/** Calque de modifications d'un document : c'est lui que l'historique annule et rétablit. */
export interface DocModel {
  pages: PageModel[];
  annotations: Annotation[];
  formValues: Record<string, FormValue>;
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
  /** PDF chiffré : la lecture est possible, l'enregistrement des modifications non. */
  encrypted: boolean;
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
  | "check"
  | "cross"
  | "dot"
  | "caret"
  | "replace"
  | "eraser"
  | "measureDistance"
  | "measurePerimeter"
  | "measureArea";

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
  /** Mesures : échelle du plan (partagée par les trois outils de mesure). */
  scale?: MeasureScale;
}
