/** Création d'annotations à partir d'un geste : glisser, clic, sommets successifs. */
import { t as translate } from "../../i18n";
import { baseToDisplay, displayToBase, rectFromPoints, rectsIntersect } from "../../lib/geometry";
import { usePrefs } from "../../state/prefs";
import { getTab, toolStyle, useApp } from "../../state/store";
import type { Annotation, FieldAnnotation, InkPoint, PageModel, Point, Rect, Tool } from "../../state/types";
import { LINE_HEIGHT, TEXT_PADDING } from "../export/text";
import { addAnnotation, boxFromDisplayCorner, createTextBox, newAnnotationBase, uprightRotation } from "./actions";
import { adoptFields, createField, nearbyLabels } from "../forms/edit";
import { DEFAULT_SIZES, fieldKindOf, isField, isToggle } from "../forms/fields";
import { placeAt } from "../grading/actions";
import { annotationBounds, snapAngle } from "./geometry";
import { distance, sanitizeScale } from "./measure";
import { simplifyInk, smoothPressure } from "./ink";
import { defaultStampSize, stampDetail, stampPreset } from "./stamps";
import { MARK_SHAPES, type CreateDrag, type PolyDraft } from "./layerTools";

function constrain(start: Point, current: Point, square: boolean): Rect {
  if (!square) return rectFromPoints(start, current);
  const size = Math.max(Math.abs(current.x - start.x), Math.abs(current.y - start.y));
  return rectFromPoints(start, { x: start.x + Math.sign(current.x - start.x || 1) * size, y: start.y + Math.sign(current.y - start.y || 1) * size });
}

export function isTiny(d: CreateDrag, s: number): boolean {
  return Math.hypot(d.current.x - d.start.x, d.current.y - d.start.y) < 3 / Math.min(1, s);
}

/** Retire les sommets confondus avec le précédent. */
export function dedupePoints(points: Point[], tolerance: number): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    if (!out.length || distance(out[out.length - 1], p) > tolerance) out.push(p);
  }
  return out;
}

/** Point d'un tracé, avec la pression s'il vient d'un stylet. */
export function inkPoint(at: Point, e: PointerEvent, previous?: InkPoint): InkPoint {
  if (e.pointerType !== "pen" || !usePrefs.getState().penPressure) return at;
  return { ...at, p: smoothPressure(previous?.p, e.pressure) };
}

/** Boîte de base dont l'aspect affiché correspond au rectangle tracé (page pivotée comprise). */
function uprightRect(r: Rect, page: PageModel): Rect {
  if (uprightRotation(page) % 180 === 0) return r;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return { x: cx - r.h / 2, y: cy - r.w / 2, w: r.h, h: r.w };
}

function centeredRect(c: Point, w: number, h: number): Rect {
  return { x: c.x - w / 2, y: c.y - h / 2, w, h };
}

function currentStamp() {
  const style = toolStyle("stamp");
  const preset = stampPreset(style.stampPreset ?? "");
  const prefs = usePrefs.getState();
  const label = preset ? translate(preset.label) : (style.stampLabel || "").trim() || translate("stamp.custom");
  const detail = preset?.dated ? stampDetail(prefs.author, new Date(), prefs.language) : undefined;
  return { preset: preset?.id ?? "custom", label, detail, color: preset?.color ?? style.color, opacity: style.opacity };
}

export function polyAnnotation(page: PageModel, tool: Tool, points: Point[], base: { id: string; pageId: string }, styleTool: Tool = tool): Annotation | null {
  const style = toolStyle(styleTool);
  switch (tool) {
    case "polygon":
    case "polyline":
    case "cloud":
      return { ...base, type: tool, points, color: style.color, fill: tool === "polyline" ? null : style.fill, width: style.width, opacity: style.opacity };
    case "measurePerimeter":
    case "measureArea":
      return {
        ...base,
        type: "measure",
        kind: tool === "measureArea" ? "area" : "perimeter",
        points,
        color: style.color,
        width: style.width,
        opacity: style.opacity,
        scale: sanitizeScale(style.scale),
        labelRotation: uprightRotation(page),
      };
    default:
      return null;
  }
}

export function polyDraftAnnotation(page: PageModel, poly: PolyDraft): Annotation | null {
  const last = poly.points[poly.points.length - 1];
  const points = poly.hover && distance(poly.hover, last) > 0.5 ? [...poly.points, poly.hover] : poly.points;
  if (points.length < 2) return null;
  // Tant que le tracé n'a que deux sommets, une forme fermée s'affiche comme une ligne.
  const tool = points.length < 3 && (poly.tool === "polygon" || poly.tool === "cloud") ? "polyline" : poly.tool;
  return polyAnnotation(page, tool, points, { id: "draft", pageId: page.id }, poly.tool);
}

export function draftAnnotation(page: PageModel, d: CreateDrag, s: number): Annotation | null {
  const style = toolStyle(d.tool);
  const base = { id: "draft", pageId: page.id };
  const start = d.guide?.project(d.start) ?? d.start;
  const end = d.guide?.project(d.current) ?? (d.shift ? snapAngle(d.start, d.current) : d.current);
  switch (d.tool) {
    case "ink":
      return { ...base, type: "ink", paths: [d.guide?.path(d.start, d.current) ?? d.points], color: style.color, width: style.width, opacity: style.opacity };
    case "rect":
    case "ellipse":
      return { ...base, type: d.tool, rect: constrain(d.start, d.current, d.shift), color: style.color, fill: style.fill, width: style.width, opacity: style.opacity };
    case "arrow":
    case "line":
      return { ...base, type: d.tool, from: start, to: end, color: style.color, width: style.width, opacity: style.opacity };
    case "measureDistance":
      return {
        ...base,
        type: "measure",
        kind: "distance",
        points: [start, end],
        color: style.color,
        width: style.width,
        opacity: style.opacity,
        scale: sanitizeScale(style.scale),
        labelRotation: uprightRotation(page),
      };
    case "callout":
      return isTiny(d, s) ? null : { ...base, type: "line", from: d.start, to: d.current, color: style.border ?? style.color, width: 1, opacity: 1 };
    case "stamp": {
      if (isTiny(d, s)) return null;
      const stamp = currentStamp();
      return { ...base, type: "stamp", rect: uprightRect(rectFromPoints(d.start, d.current), page), rotation: uprightRotation(page), ...stamp };
    }
    case "formText":
    case "formCheck":
    case "formRadio":
    case "formCombo":
    case "formList": {
      if (isTiny(d, s)) return null;
      const kind = fieldKindOf(d.tool)!;
      return {
        ...base,
        type: "field",
        kind,
        rect: uprightRect(constrain(d.start, d.current, d.shift || isToggle(kind)), page),
        rotation: uprightRotation(page),
        name: "",
        size: 12,
        align: "left",
        color: "#111827",
        options: [],
        border: "#6366f1",
        background: null,
      };
    }
    default:
      return null;
  }
}

/** Champ de formulaire tracé, ou posé d'un clic à la taille habituelle. */
export function fieldFromDrag(tabId: string, page: PageModel, zoom: number, d: CreateDrag, s: number, pageEl: HTMLElement | null) {
  const kind = fieldKindOf(d.tool);
  if (!kind) return;
  const draft = draftAnnotation(page, d, s);
  const rect = draft?.type === "field" && draft.rect.w >= 6 && draft.rect.h >= 6 ? draft.rect : null;
  if (draft && !rect) return;
  const size = DEFAULT_SIZES[kind];
  const zone = rect ? rectFromPoints(d.start, d.current) : isToggle(kind) ? centeredRect(d.start, size.w, size.h) : { ...d.start, ...size };
  createField(tabId, page, kind, d.start, rect, nearbyLabels(pageEl, page, zoom, zone, kind));
}

/** Sélectionne les champs touchés par un cadre ; ceux du fichier sont repris dans le calque. */
export async function selectFieldsIn(tabId: string, page: PageModel, zone: Rect, fromFile: FieldAnnotation[]) {
  const touched = (a: FieldAnnotation) => rectsIntersect(annotationBounds(a), zone);
  const refs = new Set(fromFile.filter(touched).map((a) => a.adopted!.ref));
  if (refs.size) await adoptFields(tabId, fromFile.filter(touched).map((a) => a.name));
  const tab = getTab(tabId);
  const ids = (tab?.model.annotations ?? []).filter((a) => isField(a) && a.pageId === page.id && touched(a)).map((a) => a.id);
  useApp.getState().updateTab(tabId, { selection: ids });
}

export function createFromDrag(tabId: string, page: PageModel, d: CreateDrag, s: number) {
  const tiny = isTiny(d, s);
  const base = newAnnotationBase(page.id);
  switch (d.tool) {
    case "textbox": {
      const style = toolStyle("textbox");
      const border = { border: style.border ?? "#dc2626", borderWidth: 1 };
      const box = tiny
        ? createTextBox(page, d.start, "textbox", border)
        : createTextBox(page, d.start, "textbox", { ...border, rect: uprightRect(rectFromPoints(d.start, d.current), page) });
      addAnnotation(tabId, box);
      useApp.setState({ editingId: box.id });
      return;
    }
    case "callout": {
      addCallout(tabId, page, d.start, tiny ? null : d.current);
      return;
    }
    case "stamp": {
      const stamp = currentStamp();
      const size = defaultStampSize(stamp.label, stamp.detail);
      const rect = tiny ? uprightRect(centeredRect(d.start, size.w, size.h), page) : uprightRect(rectFromPoints(d.start, d.current), page);
      if (rect.w < 4 || rect.h < 4) return;
      addAnnotation(tabId, { ...base, type: "stamp", rect, rotation: uprightRotation(page), ...stamp });
      return;
    }
  }
  const draft = draftAnnotation(page, d, s);
  if (!draft) return;
  switch (draft.type) {
    case "ink": {
      addAnnotation(tabId, { ...draft, ...base, paths: d.guide ? draft.paths : [simplifyInk(d.points, draft.width)] }, false);
      return;
    }
    case "rect":
    case "ellipse": {
      const rect = tiny ? { x: d.start.x, y: d.start.y, w: 90, h: 60 } : draft.rect;
      if (rect.w < 2 || rect.h < 2) return;
      addAnnotation(tabId, { ...draft, ...base, rect });
      return;
    }
    case "arrow":
    case "line": {
      if (tiny && d.guide) return;
      const to = tiny ? { x: d.start.x + 80, y: d.start.y } : draft.to;
      addAnnotation(tabId, { ...draft, ...base, to });
      return;
    }
    case "measure":
      if (!tiny) addAnnotation(tabId, { ...draft, ...base });
      return;
  }
}

/** Légende : pointe sur `tip`, boîte de texte au point `to` (ou décalée en haut à droite). */
function addCallout(tabId: string, page: PageModel, tip: Point, to: Point | null) {
  const style = toolStyle("callout");
  const tipD = baseToDisplay(tip, page.width, page.height, page.rotation);
  const toD = to ? baseToDisplay(to, page.width, page.height, page.rotation) : { x: tipD.x + 40, y: tipD.y - 60 };
  const w = 180;
  const h = style.size * LINE_HEIGHT + 2 * TEXT_PADDING;
  // Le coin de la boîte le plus proche de la pointe est placé au point visé.
  const corner = { x: toD.x >= tipD.x ? toD.x : toD.x - w, y: toD.y >= tipD.y ? toD.y : toD.y - h };
  const cornerBase = displayToBase(corner, page.width, page.height, page.rotation);
  const box = createTextBox(page, cornerBase, "callout", {
    rect: boxFromDisplayCorner(cornerBase, w, h, uprightRotation(page)),
    callout: tip,
    border: style.border ?? "#dc2626",
    borderWidth: 1,
    background: "#ffffff",
  });
  addAnnotation(tabId, box);
  useApp.setState({ editingId: box.id });
}

export function createFromClick(tabId: string, page: PageModel, tool: Tool, p: Point, hit: Annotation | undefined) {
  const app = useApp.getState();
  const style = toolStyle(tool);
  const base = newAnnotationBase(page.id);
  switch (tool) {
    case "note": {
      const note: Annotation = { ...base, type: "note", at: { x: p.x - 4, y: p.y - 4 }, text: "", color: style.color };
      addAnnotation(tabId, note);
      useApp.setState({ editingId: note.id });
      return;
    }
    case "fillBlank":
    case "text": {
      if (hit?.type === "text") {
        app.updateTab(tabId, { selection: [hit.id] });
        useApp.setState({ editingId: hit.id });
        return;
      }
      const box = createTextBox(page, p, tool);
      addAnnotation(tabId, box);
      useApp.setState({ editingId: box.id });
      return;
    }
    case "place":
      placeAt(tabId, page, p);
      return;
    case "check":
    case "cross":
    case "dot": {
      const size = Math.max(4, style.size);
      addAnnotation(tabId, { ...base, type: "mark", shape: MARK_SHAPES[tool]!, rect: centeredRect(p, size, size), rotation: uprightRotation(page), color: style.color, width: style.width }, false);
      return;
    }
    case "caret": {
      const caret: Annotation = { ...base, type: "caret", at: p, size: 10, color: style.color, comment: "" };
      addAnnotation(tabId, caret);
      useApp.setState({ editingId: caret.id });
      return;
    }
  }
}
