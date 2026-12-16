/** Création, modification et suppression d'annotations (toutes annulables). */
import { uid } from "../../lib/id";
import { CSS_UNITS, displayToBase, rotatedSize } from "../../lib/geometry";
import { usePrefs } from "../../state/prefs";
import { addAsset } from "../../state/registry";
import { getTab, toolStyle, useApp } from "../../state/store";
import type { Annotation, ImageAsset, PageModel, Point, Rect, Rotation, Tab, TextAnnotation, Tool } from "../../state/types";
import { TEXT_PADDING, LINE_HEIGHT } from "../export/text";
import { detachedField, fieldsOf, uniqueName } from "../forms/fields";
import { nameInFile } from "../forms/forms";
import { annotationBounds, translateAnnotation } from "./geometry";

export function newAnnotationBase(pageId: string) {
  const author = usePrefs.getState().author;
  return { id: uid("a"), pageId, createdAt: Date.now(), ...(author ? { author } : {}) };
}

export function addAnnotation(tabId: string, annotation: Annotation, select = true) {
  useApp.getState().edit(tabId, (m) => ({ ...m, annotations: [...m.annotations, annotation] }));
  if (select) useApp.getState().updateTab(tabId, { selection: [annotation.id] });
}

export function updateAnnotations(
  tabId: string,
  ids: Iterable<string>,
  update: (a: Annotation) => Annotation,
  coalesceKey?: string,
) {
  const set = new Set(ids);
  if (set.size === 0) return;
  useApp.getState().edit(
    tabId,
    (m) => {
      let changed = false;
      const annotations = m.annotations.map((a) => {
        if (!set.has(a.id)) return a;
        const next = update(a);
        if (next !== a) changed = true;
        return next;
      });
      return changed ? { ...m, annotations } : m;
    },
    { coalesceKey },
  );
}

export function deleteAnnotations(tabId: string, ids: Iterable<string>) {
  const set = new Set(ids);
  if (set.size === 0) return;
  useApp.getState().edit(tabId, (m) => {
    const annotations = m.annotations.filter((a) => !set.has(a.id));
    return annotations.length === m.annotations.length ? m : { ...m, annotations };
  });
  useApp.getState().updateTab(tabId, (t) => ({ selection: t.selection.filter((id) => !set.has(id)) }));
}

export function deleteSelection(tabId: string) {
  const tab = getTab(tabId);
  if (tab?.selection.length) deleteAnnotations(tabId, tab.selection);
}

/** Duplique la sélection, décalée de 12 points. */
export function duplicateSelection(tabId: string) {
  const tab = getTab(tabId);
  if (!tab?.selection.length) return;
  const set = new Set(tab.selection);
  const copies: Annotation[] = tab.model.annotations
    .filter((a) => set.has(a.id))
    .map((a) => ({ ...translateAnnotation(structuredClone(a), 12, 12), id: uid("a"), createdAt: Date.now() }));
  // Un champ copié devient un champ à part ; un bouton radio, un choix de plus dans son groupe.
  const fields = fieldsOf(tab.model);
  copies.forEach((a, i) => {
    if (a.type !== "field") return;
    const copy = detachedField(a);
    if (a.kind === "radio") copy.onValue = uniqueName(a.onValue ?? a.name, (v) => fields.some((f) => f.name === a.name && f.onValue === v));
    else copy.name = uniqueName(a.name, (n) => fields.some((f) => f.name === n) || !!nameInFile(tabId, n, tab.model.takenFields));
    copies[i] = copy;
    fields.push(copy);
  });
  useApp.getState().edit(tabId, (m) => ({ ...m, annotations: [...m.annotations, ...copies] }));
  useApp.getState().updateTab(tabId, { selection: copies.map((c) => c.id) });
}

/** Place la sélection au premier plan (fin de la liste = dessus). */
export function bringToFront(tabId: string) {
  const tab = getTab(tabId);
  if (!tab?.selection.length) return;
  const set = new Set(tab.selection);
  useApp.getState().edit(tabId, (m) => ({
    ...m,
    annotations: [...m.annotations.filter((a) => !set.has(a.id)), ...m.annotations.filter((a) => set.has(a.id))],
  }));
}

export function nudgeSelection(tabId: string, dx: number, dy: number) {
  const tab = getTab(tabId);
  if (!tab?.selection.length) return;
  updateAnnotations(tabId, tab.selection, (a) => translateAnnotation(a, dx, dy), `nudge:${tab.selection.join(",")}`);
}

/** Rotation à donner à une boîte créée sur une page pivotée, pour qu'elle s'affiche droite. */
export const uprightRotation = (page: PageModel): Rotation => ((360 - page.rotation) % 360) as Rotation;

/** Boîte de texte libre créée par un clic. */
/** Déplace une boîte (pivotée de `rotation` autour de son centre) pour qu'elle tienne dans la page. */
export function keepInPage(rect: Rect, rotation: number, page: Pick<PageModel, "width" | "height">): Rect {
  const quarter = rotation % 180 !== 0;
  const hx = (quarter ? rect.h : rect.w) / 2;
  const hy = (quarter ? rect.w : rect.h) / 2;
  const fit = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const cx = fit(rect.x + rect.w / 2, hx, page.width - hx);
  const cy = fit(rect.y + rect.h / 2, hy, page.height - hy);
  return { ...rect, x: cx - rect.w / 2, y: cy - rect.h / 2 };
}

export function createTextBox(page: PageModel, at: Point, tool: Tool, overrides: Partial<TextAnnotation> = {}): TextAnnotation {
  const style = toolStyle(tool);
  const size = overrides.size ?? style.size;
  const width = overrides.rect?.w ?? 220;
  const height = overrides.rect?.h ?? size * LINE_HEIGHT + 2 * TEXT_PADDING;
  const rotation = uprightRotation(page);
  // `at` est le coin supérieur gauche affiché : on centre la boîte (non pivotée) en conséquence.
  // Une boîte posée d'un clic près du bord est ramenée dans la page, pour que le texte reste visible.
  const rect = overrides.rect ?? keepInPage(boxFromDisplayCorner(at, width, height, rotation), rotation, page);
  return {
    ...newAnnotationBase(page.id),
    type: "text",
    rect,
    rotation,
    text: "",
    font: style.font,
    size,
    color: style.color,
    bold: style.bold,
    italic: style.italic,
    align: "left",
    background: null,
    cover: false,
    ...overrides,
  };
}

/**
 * Boîte non pivotée (largeur w, hauteur h dans son repère) dont le coin supérieur gauche, une
 * fois pivotée de `rotation`, tombe sur `corner` (espace de base).
 */
export function boxFromDisplayCorner(corner: Point, w: number, h: number, rotation: Rotation): Rect {
  const t = (rotation * Math.PI) / 180;
  const cos = Math.round(Math.cos(t));
  const sin = Math.round(Math.sin(t));
  // Centre = coin + (w/2)·ex + (h/2)·ey, avec ex = (cos, sin) et ey = (−sin, cos).
  const cx = corner.x + (w / 2) * cos - (h / 2) * sin;
  const cy = corner.y + (w / 2) * sin + (h / 2) * cos;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** Centre de la partie visible de la page, en coordonnées de base. */
export function pageCenter(page: PageModel): Point {
  return { x: page.width / 2, y: page.height / 2 };
}

/** Centre de la partie visible d'une page dans la vue (espace de base), sinon centre de la page. */
function visibleCenter(pageIndex: number, page: PageModel, zoom: number): Point {
  const el = typeof document === "undefined" ? null : document.querySelector<HTMLElement>(`.viewer .page[data-page-index="${pageIndex}"]`);
  const viewer = el?.closest<HTMLElement>(".viewer");
  if (!el || !viewer) return pageCenter(page);
  const r = el.getBoundingClientRect();
  const v = viewer.getBoundingClientRect();
  const top = Math.max(r.top, v.top);
  const bottom = Math.min(r.bottom, v.bottom);
  const left = Math.max(r.left, v.left);
  const right = Math.min(r.right, v.right);
  if (bottom - top < 40 || right - left < 40) return pageCenter(page);
  return clientToBase(page, zoom, r, (left + right) / 2, (top + bottom) / 2);
}

/** Boîte de cette taille au centre de la partie visible, droite à l'écran et entière sur la page. */
export function centeredBox(tab: Tab, page: PageModel, w: number, h: number): { rect: Rect; rotation: Rotation } {
  const rotation = uprightRotation(page);
  const c = visibleCenter(tab.model.pages.indexOf(page), page, tab.view.zoom);
  return { rect: keepInPage({ x: c.x - w / 2, y: c.y - h / 2, w, h }, rotation, page), rotation };
}

/** Insère une image (ou une signature) au centre de la partie visible de la page courante. */
export function insertImage(tabId: string, asset: ImageAsset, signature: boolean): string | null {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready") return null;
  const page = tab.model.pages[tab.view.page] ?? tab.model.pages[0];
  if (!page) return null;
  addAsset(tabId, asset);
  const display = rotatedSize(page.width, page.height, page.rotation);
  const maxW = display.w * (signature ? 0.3 : 0.5);
  const maxH = display.h * (signature ? 0.12 : 0.5);
  const ratio = asset.width && asset.height ? asset.width / asset.height : 1.5;
  let w = Math.min(maxW, (asset.width || 300) * 0.75);
  let h = w / ratio;
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  const annotation: Annotation = {
    ...newAnnotationBase(page.id),
    type: "image",
    ...centeredBox(tab, page, w, h),
    assetId: asset.id,
    signature,
    opacity: 1,
  };
  addAnnotation(tabId, annotation);
  useApp.getState().setTool("select");
  return annotation.id;
}

/** Conversion des coordonnées écran d'une page vers son espace de base. */
export function clientToBase(page: PageModel, zoom: number, pageRect: DOMRect, clientX: number, clientY: number): Point {
  const s = zoom * CSS_UNITS;
  return displayToBase({ x: (clientX - pageRect.left) / s, y: (clientY - pageRect.top) / s }, page.width, page.height, page.rotation);
}

export function annotationsOnPage(annotations: Annotation[], pageId: string) {
  return annotations.filter((a) => a.pageId === pageId);
}

export function selectionBounds(annotations: Annotation[]): Rect | null {
  if (annotations.length === 0) return null;
  const rects = annotations.map(annotationBounds);
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}
