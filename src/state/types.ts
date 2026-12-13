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

interface AnnotationBase {
  id: string;
  pageId: string;
  author?: string;
  createdAt?: number;
}

export type MarkupType = "highlight" | "underline" | "strikeout";

export interface MarkupAnnotation extends AnnotationBase {
  type: MarkupType;
  rects: Rect[];
  color: string;
  opacity: number;
  /** Texte sélectionné, conservé comme commentaire. */
  text?: string;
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

export interface ArrowAnnotation extends AnnotationBase {
  type: "arrow";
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
  /** « Modifier du texte existant » : le fond masque le texte d'origine (superposition). */
  cover: boolean;
}

export interface ImageAnnotation extends AnnotationBase {
  type: "image";
  rect: Rect;
  rotation: Rotation;
  assetId: string;
  signature: boolean;
  opacity: number;
}

export type Annotation =
  | MarkupAnnotation
  | InkAnnotation
  | ShapeAnnotation
  | ArrowAnnotation
  | NoteAnnotation
  | TextAnnotation
  | ImageAnnotation;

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
}

export type Tool =
  | "select"
  | "highlight"
  | "underline"
  | "strikeout"
  | "note"
  | "ink"
  | "rect"
  | "ellipse"
  | "arrow"
  | "text"
  | "editText";

export interface ToolStyle {
  color: string;
  width: number;
  opacity: number;
  fill: string | null;
  font: FontFamily;
  size: number;
  bold: boolean;
  italic: boolean;
}
