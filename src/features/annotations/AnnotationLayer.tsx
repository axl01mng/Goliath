/**
 * Calque d'annotations d'une page : affichage, sélection, déplacement, redimensionnement et
 * création avec l'outil actif. Les événements sont écoutés sur la page (phase de capture) pour
 * laisser passer la sélection de texte quand aucune annotation n'est touchée.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { t as translate, useT } from "../../i18n";
import { uid } from "../../lib/id";
import {
  CSS_UNITS,
  baseToDisplay,
  baseToDisplayMatrix,
  displayRectToBase,
  displayToBase,
  mergeLineRects,
  rectFromPoints,
  rectsIntersect,
} from "../../lib/geometry";
import { usePrefs } from "../../state/prefs";
import { resources } from "../../state/registry";
import { getTab, toolStyle, useApp } from "../../state/store";
import type { Annotation, FieldAnnotation, InkPoint, MarkShape, PageModel, Point, Rect, TextAnnotation, Tool } from "../../state/types";
import { CSS_FONT, LINE_HEIGHT, TEXT_PADDING, wrapText } from "../export/text";
import {
  addAnnotation,
  boxFromDisplayCorner,
  clientToBase,
  createTextBox,
  deleteAnnotations,
  newAnnotationBase,
  updateAnnotations,
  uprightRotation,
} from "./actions";
import { adoptFields, createField, nearbyLabels } from "../forms/edit";
import { DEFAULT_SIZES, fieldKindOf, isField, isFormTool, isToggle } from "../forms/fields";
import { loadFileFields, pageWidgets } from "../forms/forms";
import { openMath } from "../math/actions";
import { fieldFromWidget } from "../forms/widgets";
import type { Guide } from "../geometry/instruments";
import { decimalMark, guideFor, GUIDED_TOOLS, setHover, setReadout, useGeometry } from "../geometry/store";
import { MIN_ANSWER_SIZE, withAnswerSize } from "../fill/answers";
import { placeAt } from "../grading/actions";
import { sampleColors, spanFontStyle } from "./editText";
import {
  annotationBounds,
  editableRect,
  erasePaths,
  hitTest,
  isResizable,
  moveVertex,
  resizeBox,
  resizeRotatedBox,
  scaleToRect,
  snapAngle,
  translateAnnotation,
  vertexPoints,
  type Handle,
} from "./geometry";
import { distance, sanitizeScale } from "./measure";
import { simplifyInk, smoothPressure } from "./ink";
import { isEraserEnd, isPalm } from "./pen";
import { AnnotationShape, textBoxStyle } from "./render";
import { defaultStampSize, stampDetail, stampPreset } from "./stamps";

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const HANDLE_POS: Record<Handle, [number, number]> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
};
const HANDLE_CURSOR: Record<Handle, string> = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
};

const DRAG_THRESHOLD = 3;
/** Outils qui créent par glisser (un simple clic donne une taille par défaut). */
const DRAG_TOOLS: Tool[] = ["ink", "rect", "ellipse", "arrow", "line", "measureDistance", "textbox", "callout", "stamp"];
/** Outils qui créent d'un clic. */
const CLICK_TOOLS: Tool[] = ["note", "text", "fillBlank", "place", "check", "cross", "dot", "caret"];
/** Outils à sommets multiples : un clic par sommet, double-clic ou Entrée pour terminer. */
const POLY_TOOLS: Tool[] = ["polygon", "polyline", "cloud", "measurePerimeter", "measureArea"];
const CLOSED_POLY_TOOLS: Tool[] = ["polygon", "cloud", "measureArea"];
const DRAW_TOOLS: Tool[] = [...DRAG_TOOLS, ...CLICK_TOOLS, ...POLY_TOOLS, "eraser"];
/** Outils qui se tracent : au doigt, ils ne doivent pas faire défiler la page. */
const isTraced = (tool: Tool) => DRAG_TOOLS.includes(tool) || !!fieldKindOf(tool);
const MARKUP_TOOLS: Tool[] = ["highlight", "underline", "strikeout", "replace"];
const MARK_SHAPES: Partial<Record<Tool, MarkShape>> = { check: "check", cross: "cross", dot: "dot" };
/** Rayon de la gomme, en pixels d'écran. */
const ERASER_RADIUS = 10;
const ERASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><circle cx="11" cy="11" r="10" fill="rgba(255,255,255,0.35)" stroke="#111827" stroke-width="1"/></svg>',
)}") 11 11, crosshair`;
/** Distance d'un instrument, en pixels, à partir de laquelle le trait suit son bord. */
const guideReach = (e: PointerEvent) => (e.pointerType === "touch" ? 20 : 12);
/** Délai maximal entre deux clics d'un double-clic (fin d'un polygone). */
const DOUBLE_CLICK_MS = 400;
const POLY_EVENT = "goliath:poly-start";

type Drag =
  | { kind: "move"; ids: string[]; start: Point; startClient: Point; delta: Point; moved: boolean }
  | { kind: "resize"; id: string; handle: Handle; start: Point; origin: Annotation; preview: Annotation }
  | { kind: "vertex"; id: string; index: number; origin: Annotation; preview: Annotation }
  | { kind: "create"; tool: Tool; start: Point; current: Point; points: InkPoint[]; shift: boolean; /** Bord d'un instrument de géométrie que le trait suit. */ guide?: Guide | null }
  | { kind: "erase"; last: Point; key: string }
  | { kind: "zone"; tool: Tool; start: Point; current: Point; startClient: Point; /** Rectangle tracé (pas de sélection de texte). */ box?: boolean };

type CreateDrag = Extract<Drag, { kind: "create" }>;

interface PolyDraft {
  tool: Tool;
  points: Point[];
  hover: Point | null;
  lastClick: number;
}

interface Props {
  tabId: string;
  page: PageModel;
  zoom: number;
  width: number;
  height: number;
  pageRef: RefObject<HTMLDivElement | null>;
  interactive: boolean;
  /** La page porte les champs de formulaire du fichier (première occurrence). */
  fileFields: boolean;
}

/** Champs du fichier présents sur la page, tant qu'ils n'ont pas été repris dans le calque. */
function useFileFields(tabId: string, page: PageModel, enabled: boolean): FieldAnnotation[] {
  const [list, setList] = useState<FieldAnnotation[]>([]);
  const taken = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.model.takenFields);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void loadFileFields(tabId);
    if (page.kind === "pdf" && page.source === resources(tabId).baseKey) {
      void pageWidgets(tabId, page).then((widgets) => alive && setList(widgets.map((w) => fieldFromWidget(w, page, `file:${w.id}`))));
    }
    return () => {
      alive = false;
      setList([]);
    };
  }, [tabId, page, enabled]);
  return useMemo(() => list.filter((f) => !taken?.includes(f.adopted!.ref)), [list, taken]);
}

export function AnnotationLayer({ tabId, page, zoom, width, height, pageRef, interactive, fileFields }: Props) {
  const t = useT();
  const allAnnotations = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.model.annotations);
  const selection = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.selection);
  const locked = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.locked ?? false);
  const tool = useApp((s) => s.tool);
  const editingId = useApp((s) => s.editingId);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  /** Pointeur qui mène le geste en cours (souris, stylet ou doigt). */
  const pointer = useRef<{ id: number; type: string } | null>(null);
  const lastClick = useRef<LastClick | null>(null);
  const [poly, setPoly] = useState<PolyDraft | null>(null);
  const polyRef = useRef<PolyDraft | null>(null);
  polyRef.current = poly;

  const annotations = useMemo(() => (allAnnotations ?? []).filter((a) => a.pageId === page.id), [allAnnotations, page.id]);
  const selected = useMemo(() => new Set(selection ?? []), [selection]);
  const s = zoom * CSS_UNITS;
  const matrix = baseToDisplayMatrix(page.width, page.height, page.rotation, s);

  // Préparation d'un formulaire : les champs se déplacent au lieu de se remplir.
  const designing = interactive && isFormTool(tool);
  const fromFile = useFileFields(tabId, page, designing && fileFields && !locked);

  // Annotations affichées, avec l'aperçu du geste en cours.
  const shown = useMemo(() => {
    const visible = designing ? [...annotations, ...fromFile] : annotations.filter((a) => a.type !== "field");
    if (!drag) return visible;
    return visible.map((a) => {
      if (drag.kind === "move" && drag.ids.includes(a.id)) return translateAnnotation(a, drag.delta.x, drag.delta.y);
      if ((drag.kind === "resize" || drag.kind === "vertex") && drag.id === a.id) return drag.preview;
      return a;
    });
  }, [annotations, fromFile, designing, drag]);

  const toBase = useCallback(
    (clientX: number, clientY: number): Point => {
      const rect = pageRef.current!.getBoundingClientRect();
      return clientToBase(page, zoom, rect, clientX, clientY);
    },
    [page, zoom, pageRef],
  );

  const hitAt = useCallback(
    (p: Point): Annotation | undefined => {
      const tolerance = 5 / s;
      const pool: Annotation[] = designing ? [...fromFile, ...annotations.filter(isField)] : annotations.filter((a) => !isField(a));
      for (let i = pool.length - 1; i >= 0; i--) {
        if (hitTest(pool[i], p, Math.max(2, tolerance))) return pool[i];
      }
      return undefined;
    },
    [annotations, fromFile, designing, s],
  );

  // Un polygone en cours est abandonné si l'outil change ou si un autre commence ailleurs.
  useEffect(() => {
    if (poly && poly.tool !== tool) setPoly(null);
  }, [tool, poly]);
  useEffect(() => {
    const onOther = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== page.id) setPoly(null);
    };
    window.addEventListener(POLY_EVENT, onOther);
    return () => window.removeEventListener(POLY_EVENT, onOther);
  }, [page.id]);

  const finishPoly = useCallback(
    (draft: PolyDraft) => {
      setPoly(null);
      const points = dedupePoints(draft.points, 1 / s);
      const closed = CLOSED_POLY_TOOLS.includes(draft.tool);
      if (points.length < (closed ? 3 : 2)) return;
      const annotation = polyAnnotation(page, draft.tool, points, newAnnotationBase(page.id));
      if (annotation) addAnnotation(tabId, annotation);
    },
    [page, s, tabId],
  );

  // Clavier pendant le tracé d'un polygone : Entrée termine, Échap annule, Retour arrière
  // retire le dernier sommet.
  const polyActive = poly !== null;
  useEffect(() => {
    if (!polyActive) return;
    const onKey = (e: KeyboardEvent) => {
      const cur = polyRef.current;
      if (!cur) return;
      if (e.key === "Enter") finishPoly(cur);
      else if (e.key === "Escape") setPoly(null);
      else if (e.key === "Backspace") setPoly(cur.points.length > 1 ? { ...cur, points: cur.points.slice(0, -1) } : null);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [polyActive, finishPoly]);

  const erase = useCallback(
    (from: Point, to: Point, key: string) => {
      const radius = ERASER_RADIUS / s;
      useApp.getState().edit(
        tabId,
        (m) => {
          let changed = false;
          const next: Annotation[] = [];
          for (const a of m.annotations) {
            if (a.type !== "ink" || a.pageId !== page.id) {
              next.push(a);
              continue;
            }
            const paths = erasePaths(a.paths, from, to, radius, a.width);
            if (paths === a.paths) {
              next.push(a);
              continue;
            }
            changed = true;
            if (paths.length) next.push({ ...a, paths, modifiedAt: Date.now() });
          }
          return changed ? { ...m, annotations: next } : m;
        },
        { coalesceKey: key },
      );
    },
    [tabId, page.id, s],
  );

  // ------------------------------------------------------------------------------------------
  // Gestes
  // ------------------------------------------------------------------------------------------

  const finishDrag = useCallback(
    async (d: Drag, e: PointerEvent) => {
      switch (d.kind) {
        case "move":
          if (d.moved && (d.delta.x || d.delta.y)) {
            updateAnnotations(tabId, d.ids, (a) => ({ ...translateAnnotation(a, d.delta.x, d.delta.y), modifiedAt: Date.now() }));
          }
          break;
        case "resize":
        case "vertex":
          if (d.preview !== d.origin) updateAnnotations(tabId, [d.id], () => ({ ...d.preview, modifiedAt: Date.now() }));
          break;
        case "create":
          if (isFormTool(d.tool)) fieldFromDrag(tabId, page, zoom, d, s, pageRef.current);
          else createFromDrag(tabId, page, d, s);
          break;
        case "erase": {
          // Les tracés entièrement gommés quittent la sélection.
          const tab = getTab(tabId);
          if (tab?.selection.length) {
            const ids = new Set(tab.model.annotations.map((a) => a.id));
            const kept = tab.selection.filter((id) => ids.has(id));
            if (kept.length !== tab.selection.length) useApp.getState().updateTab(tabId, { selection: kept });
          }
          break;
        }
        case "zone": {
          const moved = Math.hypot(e.clientX - d.startClient.x, e.clientY - d.startClient.y) > 5;
          if (d.tool === "formEdit") {
            if (moved) await selectFieldsIn(tabId, page, rectFromPoints(d.start, d.current), fromFile);
          } else if (d.tool === "editText") {
            await coverFromGesture(tabId, page, zoom, d, moved, e, pageRef.current);
          } else if (d.tool === "redact") {
            redactFromGesture(tabId, page, zoom, d, moved, pageRef.current);
          } else if (MARKUP_TOOLS.includes(d.tool)) {
            const id = markupFromGesture(tabId, page, zoom, d, moved, pageRef.current);
            if (id && d.tool === "replace") useApp.setState({ editingId: id });
          }
          break;
        }
      }
    },
    [tabId, page, s, zoom, pageRef, fromFile],
  );

  useEffect(() => {
    const el = pageRef.current;
    if (!el || !interactive) return;

    const onPointerDown = (e: PointerEvent) => {
      const eraserEnd = isEraserEnd(e);
      if ((e.button !== 0 && !eraserEnd) || locked) return;
      const target = e.target as HTMLElement;
      if (target.closest('[contenteditable="true"], textarea, input, select, .note-editor, .form-layer, .fill-blank')) return;
      const p = toBase(e.clientX, e.clientY);
      const app = useApp.getState();
      const currentTool = eraserEnd ? "eraser" : app.tool;

      const drawing = currentTool === "eraser" || isTraced(currentTool);
      // Doigts et paume ne dessinent pas quand un stylet sert : le navigateur fait défiler la page.
      if (drawing && isPalm(e)) return;
      if (dragRef.current && pointer.current !== null && pointer.current.id !== e.pointerId) {
        // Second contact pendant un geste : ignoré, sauf le stylet qui remplace la paume.
        e.preventDefault();
        e.stopPropagation();
        if (e.pointerType !== "pen" || pointer.current.type !== "touch") return;
        dragRef.current = null;
        setDrag(null);
      }
      pointer.current = { id: e.pointerId, type: e.pointerType };

      // Poignées de redimensionnement et sommets.
      const handleEl = target.closest<HTMLElement>("[data-handle]");
      const form = isFormTool(currentTool);
      if (handleEl && (currentTool === "select" || form)) {
        const id = handleEl.dataset.annotation!;
        const origin = annotations.find((a) => a.id === id);
        if (!origin) return;
        e.preventDefault();
        e.stopPropagation();
        const handle = handleEl.dataset.handle!;
        if (handle === "vertex") {
          setDrag({ kind: "vertex", id, index: Number(handleEl.dataset.index), origin, preview: origin });
        } else {
          setDrag({ kind: "resize", id, handle: handle as Handle, start: p, origin, preview: origin });
        }
        return;
      }

      const overField = form ? hitAt(p) : undefined;
      if (overField?.id.startsWith("file:") && isField(overField)) {
        // Champ du fichier : il est d'abord repris dans le calque, puis suit le pointeur.
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        let held = true;
        window.addEventListener("pointerup", () => (held = false), { once: true });
        const add = e.shiftKey || e.ctrlKey || e.metaKey;
        const startClient = { x: e.clientX, y: e.clientY };
        void adoptFields(tabId, [overField.name]).then((adopted) => {
          const id = adopted.get(overField.adopted!.ref);
          if (!id) return;
          const selection = add ? [...(getTab(tabId)?.selection ?? []), id] : [id];
          useApp.getState().updateTab(tabId, { selection });
          if (held) setDrag({ kind: "move", ids: selection, start: p, startClient, delta: { x: 0, y: 0 }, moved: false });
        });
        return;
      }
      if (form && !overField) {
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        if (fieldKindOf(currentTool)) {
          setDrag({ kind: "create", tool: currentTool, start: p, current: p, points: [p], shift: e.shiftKey });
        } else {
          if (getTab(tabId)?.selection.length) app.updateTab(tabId, { selection: [] });
          setDrag({ kind: "zone", tool: currentTool, start: p, current: p, startClient: { x: e.clientX, y: e.clientY }, box: true });
        }
        return;
      }

      if (currentTool === "select" || form) {
        const hit = hitAt(p);
        if (!hit) {
          if (getTab(tabId)?.selection.length) app.updateTab(tabId, { selection: [] });
          if (app.editingId) app.setTool("select");
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        const twice = isSecondClick(lastClick, hit.id, e);
        if (twice && hit.type === "math") {
          app.updateTab(tabId, { selection: [hit.id] });
          openMath(tabId, hit.id);
          return;
        }
        if (twice && hasPopup(hit)) {
          // Double-clic : modifier le texte, la note ou le commentaire.
          app.updateTab(tabId, { selection: [hit.id] });
          useApp.setState({ editingId: hit.id });
          return;
        }
        const current = getTab(tabId)?.selection ?? [];
        let next = current;
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          next = current.includes(hit.id) ? current.filter((id) => id !== hit.id) : [...current, hit.id];
        } else if (!current.includes(hit.id)) {
          next = [hit.id];
        }
        app.updateTab(tabId, { selection: next });
        const ids = next.filter((id) => annotations.some((a) => a.id === id));
        if (ids.includes(hit.id)) {
          setDrag({ kind: "move", ids, start: p, startClient: { x: e.clientX, y: e.clientY }, delta: { x: 0, y: 0 }, moved: false });
        }
        return;
      }

      if (POLY_TOOLS.includes(currentTool)) {
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        const now = performance.now();
        const cur = polyRef.current;
        if (!cur || cur.tool !== currentTool) {
          window.dispatchEvent(new CustomEvent(POLY_EVENT, { detail: page.id }));
          setPoly({ tool: currentTool, points: [p], hover: p, lastClick: now });
          return;
        }
        const last = cur.points[cur.points.length - 1];
        const q = e.shiftKey ? snapAngle(last, p) : p;
        const near = 6 / s;
        const closing = CLOSED_POLY_TOOLS.includes(currentTool) && cur.points.length >= 3 && distance(q, cur.points[0]) <= near;
        const doubleClick = now - cur.lastClick < DOUBLE_CLICK_MS && distance(q, last) <= near;
        if (closing || doubleClick) {
          finishPoly(cur);
          return;
        }
        setPoly({ ...cur, points: [...cur.points, q], hover: q, lastClick: now });
        return;
      }

      if (currentTool === "eraser") {
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        const key = `erase:${uid("g")}`;
        erase(p, p, key);
        setDrag({ kind: "erase", last: p, key });
        return;
      }

      if (CLICK_TOOLS.includes(currentTool)) {
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        createFromClick(tabId, page, currentTool, p, hitAt(p));
        return;
      }

      if (DRAG_TOOLS.includes(currentTool)) {
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        const guide = guideFor(tabId, page.id, p, currentTool, guideReach(e) / s);
        if (guide) setReadout({ pageId: page.id, at: guide.project(p), text: guide.describe(p, p, decimalMark()), dot: true });
        setDrag({ kind: "create", tool: currentTool, start: p, current: p, points: [inkPoint(p, e)], shift: e.shiftKey, guide });
        return;
      }

      if (currentTool === "editText") {
        e.preventDefault();
        window.getSelection()?.removeAllRanges();
        setDrag({ kind: "zone", tool: currentTool, start: p, current: p, startClient: { x: e.clientX, y: e.clientY } });
        return;
      }

      if (currentTool === "redact") {
        // Un geste qui commence sur du texte le sélectionne ; ailleurs, il trace un rectangle.
        const onText = target.tagName === "SPAN" && !!target.closest(".textLayer") && !target.classList.contains("markedContent") && !!target.textContent?.trim();
        window.getSelection()?.removeAllRanges();
        if (!onText || e.altKey) e.preventDefault();
        setDrag({ kind: "zone", tool: currentTool, start: p, current: p, startClient: { x: e.clientX, y: e.clientY }, box: !onText || e.altKey });
        return;
      }

      if (MARKUP_TOOLS.includes(currentTool)) {
        // La sélection de texte suit son cours ; la zone sert si aucun texte n'est sélectionné.
        setDrag({ kind: "zone", tool: currentTool, start: p, current: p, startClient: { x: e.clientX, y: e.clientY } });
      }
    };

    const onHover = (e: PointerEvent) => {
      const cur = polyRef.current;
      if (cur && !dragRef.current) {
        const p = toBase(e.clientX, e.clientY);
        const last = cur.points[cur.points.length - 1];
        setPoly({ ...cur, hover: e.shiftKey ? snapAngle(last, p) : p });
        return;
      }
      const hoverTool = useApp.getState().tool;
      // Près d'un instrument, montre le point du bord d'où partirait le trait.
      if (!dragRef.current && useGeometry.getState().list.length && !locked && GUIDED_TOOLS.includes(hoverTool)) {
        const p = toBase(e.clientX, e.clientY);
        const guide = e.buttons || e.pointerType === "touch" ? null : guideFor(tabId, page.id, p, hoverTool, guideReach(e) / s);
        setHover(guide && { pageId: page.id, at: guide.project(p), text: guide.describe(p, p, decimalMark()), dot: true });
      }
      if (dragRef.current || (hoverTool !== "select" && !isFormTool(hoverTool))) {
        if (el.dataset.hover) {
          delete el.dataset.hover;
          el.style.cursor = "";
        }
        return;
      }
      const target = e.target as HTMLElement;
      if (target.closest("[data-handle]")) return;
      const hit = hitAt(toBase(e.clientX, e.clientY));
      if (hit) {
        el.dataset.hover = "1";
        el.style.cursor = "move";
      } else if (el.dataset.hover) {
        delete el.dataset.hover;
        el.style.cursor = "";
      }
    };

    el.addEventListener("pointerdown", onPointerDown, { capture: true });
    el.addEventListener("pointermove", onHover);
    const onLeave = () => {
      if (!dragRef.current && useGeometry.getState().readout?.pageId === page.id) setHover(null);
    };
    el.addEventListener("pointerleave", onLeave);
    return () => {
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("pointerdown", onPointerDown, { capture: true });
      el.removeEventListener("pointermove", onHover);
    };
  }, [pageRef, interactive, locked, toBase, hitAt, annotations, tabId, page, s, erase, finishPoly]);

  // Suivi du geste en cours (fenêtre entière, pour ne pas le perdre hors de la page).
  const dragging = drag !== null;
  const guiding = drag?.kind === "create" && !!drag.guide;
  useEffect(() => {
    if (guiding) return () => setReadout(null);
  }, [guiding]);
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || (pointer.current && pointer.current.id !== e.pointerId)) return;
      const p = toBase(e.clientX, e.clientY);
      switch (d.kind) {
        case "move": {
          const moved = d.moved || Math.hypot(e.clientX - d.startClient.x, e.clientY - d.startClient.y) > DRAG_THRESHOLD;
          setDrag({ ...d, moved, delta: moved ? { x: p.x - d.start.x, y: p.y - d.start.y } : d.delta });
          break;
        }
        case "resize":
          setDrag({ ...d, preview: resizePreview(d.origin, d.handle, p.x - d.start.x, p.y - d.start.y, e.shiftKey) });
          break;
        case "vertex": {
          const anchor = e.shiftKey ? vertexAnchor(d.origin, d.index) : null;
          setDrag({ ...d, preview: moveVertex(d.origin, d.index, anchor ? snapAngle(anchor, p) : p) });
          break;
        }
        case "create": {
          const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
          const points = d.points;
          if (d.guide) setReadout({ pageId: page.id, at: d.guide.project(p), text: d.guide.describe(d.start, p, decimalMark()), dot: true });
          else if (d.tool === "ink") for (const ev of events.length ? events : [e]) points.push(inkPoint(toBase(ev.clientX, ev.clientY), ev, points[points.length - 1]));
          setDrag({ ...d, current: p, points, shift: e.shiftKey });
          break;
        }
        case "erase":
          erase(d.last, p, d.key);
          setDrag({ ...d, last: p });
          break;
        case "zone":
          setDrag({ ...d, current: p });
          break;
      }
    };
    const onUp = (e: PointerEvent) => {
      if (pointer.current && pointer.current.id !== e.pointerId) return;
      const d = dragRef.current;
      setDrag(null);
      if (d) void finishDrag(d, e);
    };
    // Geste repris par le système (défilement au doigt, paume détectée) : rien n'est créé.
    const onCancel = (e: PointerEvent) => {
      if (!pointer.current || pointer.current.id === e.pointerId) setDrag(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
    };
  }, [dragging, toBase, finishDrag, erase, page.id]);

  // ------------------------------------------------------------------------------------------
  // Rendu
  // ------------------------------------------------------------------------------------------

  const draft = drag?.kind === "create" ? draftAnnotation(page, drag, s) : poly ? polyDraftAnnotation(page, poly) : null;
  const zone =
    drag?.kind === "zone" && (drag.tool === "editText" || drag.box)
      ? rectFromPoints(drag.start, drag.current)
      : drag?.kind === "create" && drag.tool === "textbox" && !isTiny(drag, s)
        ? rectFromPoints(drag.start, drag.current)
        : null;
  const capturing = interactive && !locked && (designing || DRAW_TOOLS.includes(tool));
  const cursor = !capturing ? undefined : tool === "formEdit" ? "default" : tool === "text" || tool === "fillBlank" ? "text" : tool === "eraser" ? ERASER_CURSOR : "crosshair";
  const baseStyle: CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    width: page.width,
    height: page.height,
    transformOrigin: "0 0",
    transform: `matrix(${matrix.join(",")})`,
  };
  const popup = interactive && editingId ? shown.find((a) => a.id === editingId && a.type !== "text") : undefined;

  return (
    <div className="annotation-layer" data-traced={capturing && (isTraced(tool) || tool === "eraser") ? "" : undefined} style={{ width, height, pointerEvents: capturing ? "auto" : "none", cursor }} aria-hidden={annotations.length === 0}>
      <div style={baseStyle}>
        <svg width={page.width} height={page.height} style={{ position: "absolute", overflow: "visible" }} aria-hidden="true">
          {shown.map((a) => (
            <AnnotationShape key={a.id} a={a} tabId={tabId} />
          ))}
          {draft && <AnnotationShape a={draft} tabId={tabId} />}
          {poly && <PolyVertices points={poly.points} scale={s} />}
          {zone && <rect x={zone.x} y={zone.y} width={zone.w} height={zone.h} fill="rgba(79,70,229,0.08)" stroke="#4f46e5" strokeDasharray={`${4 / s} ${3 / s}`} strokeWidth={1 / s} />}
        </svg>
        {shown.map((a) =>
          a.type === "text" ? (
            <TextBox key={a.id} tabId={tabId} a={a} editing={editingId === a.id} label={t(a.cover ? "annot.textEdit" : "annot.text")} placeholder={t("annot.textPlaceholder")} />
          ) : null,
        )}
        {interactive &&
          shown
            .filter((a) => selected.has(a.id))
            .map((a) => <SelectionFrame key={a.id} a={a} scale={s} single={selected.size === 1} />)}
      </div>
      {popup && <PopupEditor key={popup.id} tabId={tabId} a={popup} {...popupPosition(popup, page, s)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Création
// ---------------------------------------------------------------------------------------------

interface LastClick {
  id: string;
  at: number;
  x: number;
  y: number;
}

/**
 * Second clic rapproché sur la même annotation. « pointerdown » ne compte pas les clics (son
 * `detail` vaut toujours 0) : le précédent est donc retenu ici.
 */
function isSecondClick(last: { current: LastClick | null }, id: string, e: PointerEvent): boolean {
  const previous = last.current;
  const twice = !!previous && previous.id === id && e.timeStamp - previous.at < 500 && Math.hypot(e.clientX - previous.x, e.clientY - previous.y) < (e.pointerType === "mouse" ? 6 : 20);
  last.current = twice ? null : { id, at: e.timeStamp, x: e.clientX, y: e.clientY };
  return twice;
}

/** Annotations dont le double-clic ouvre un éditeur (texte, note ou commentaire). */
function hasPopup(a: Annotation): boolean {
  return a.type !== "image" && a.type !== "math" && a.type !== "mark" && a.type !== "redact" && a.type !== "field";
}

function constrain(start: Point, current: Point, square: boolean): Rect {
  if (!square) return rectFromPoints(start, current);
  const size = Math.max(Math.abs(current.x - start.x), Math.abs(current.y - start.y));
  return rectFromPoints(start, { x: start.x + Math.sign(current.x - start.x || 1) * size, y: start.y + Math.sign(current.y - start.y || 1) * size });
}

function isTiny(d: CreateDrag, s: number): boolean {
  return Math.hypot(d.current.x - d.start.x, d.current.y - d.start.y) < 3 / Math.min(1, s);
}

/** Retire les sommets confondus avec le précédent. */
function dedupePoints(points: Point[], tolerance: number): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    if (!out.length || distance(out[out.length - 1], p) > tolerance) out.push(p);
  }
  return out;
}

/** Point d'un tracé, avec la pression s'il vient d'un stylet. */
function inkPoint(at: Point, e: PointerEvent, previous?: InkPoint): InkPoint {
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

function polyAnnotation(page: PageModel, tool: Tool, points: Point[], base: { id: string; pageId: string }, styleTool: Tool = tool): Annotation | null {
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

function polyDraftAnnotation(page: PageModel, poly: PolyDraft): Annotation | null {
  const last = poly.points[poly.points.length - 1];
  const points = poly.hover && distance(poly.hover, last) > 0.5 ? [...poly.points, poly.hover] : poly.points;
  if (points.length < 2) return null;
  // Tant que le tracé n'a que deux sommets, une forme fermée s'affiche comme une ligne.
  const tool = points.length < 3 && (poly.tool === "polygon" || poly.tool === "cloud") ? "polyline" : poly.tool;
  return polyAnnotation(page, tool, points, { id: "draft", pageId: page.id }, poly.tool);
}

function draftAnnotation(page: PageModel, d: CreateDrag, s: number): Annotation | null {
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
function fieldFromDrag(tabId: string, page: PageModel, zoom: number, d: CreateDrag, s: number, pageEl: HTMLElement | null) {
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
async function selectFieldsIn(tabId: string, page: PageModel, zone: Rect, fromFile: FieldAnnotation[]) {
  const touched = (a: FieldAnnotation) => rectsIntersect(annotationBounds(a), zone);
  const refs = new Set(fromFile.filter(touched).map((a) => a.adopted!.ref));
  if (refs.size) await adoptFields(tabId, fromFile.filter(touched).map((a) => a.name));
  const tab = getTab(tabId);
  const ids = (tab?.model.annotations ?? []).filter((a) => isField(a) && a.pageId === page.id && touched(a)).map((a) => a.id);
  useApp.getState().updateTab(tabId, { selection: ids });
}

function createFromDrag(tabId: string, page: PageModel, d: CreateDrag, s: number) {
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

function createFromClick(tabId: string, page: PageModel, tool: Tool, p: Point, hit: Annotation | undefined) {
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

/** Rectangles (espace de base) de la sélection de texte courante sur cette page. */
function selectionRectsOnPage(page: PageModel, zoom: number, pageEl: HTMLElement): { rects: Rect[]; text: string } | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const textLayer = pageEl.querySelector(".textLayer");
  if (!textLayer) return null;
  const pageRect = pageEl.getBoundingClientRect();
  const s = zoom * CSS_UNITS;
  const rects: Rect[] = [];
  let text = "";
  for (let i = 0; i < sel.rangeCount; i++) {
    const range = sel.getRangeAt(i);
    if (!textLayer.contains(range.commonAncestorContainer) && !range.intersectsNode(textLayer)) continue;
    text += range.toString();
    for (const r of range.getClientRects()) {
      if (r.width < 0.5 || r.height < 0.5) continue;
      // Ne garder que ce qui est sur cette page.
      if (r.right < pageRect.left || r.left > pageRect.right || r.bottom < pageRect.top || r.top > pageRect.bottom) continue;
      const display = { x: (r.left - pageRect.left) / s, y: (r.top - pageRect.top) / s, w: r.width / s, h: r.height / s };
      rects.push(displayRectToBase(display, page.width, page.height, page.rotation));
    }
  }
  if (rects.length === 0) return null;
  return { rects: mergeLineRects(rects), text: text.trim() };
}

function markupFromGesture(
  tabId: string,
  page: PageModel,
  zoom: number,
  d: Extract<Drag, { kind: "zone" }>,
  moved: boolean,
  pageEl: HTMLElement | null,
): string | null {
  if (!pageEl) return null;
  const style = toolStyle(d.tool);
  const replace = d.tool === "replace";
  const type = replace ? "strikeout" : (d.tool as "highlight" | "underline" | "strikeout");
  const fromSelection = selectionRectsOnPage(page, zoom, pageEl);
  let rects: Rect[] | null = fromSelection?.rects ?? null;
  if (!rects && moved) {
    const zone = rectFromPoints(d.start, d.current);
    if (zone.w > 2 && zone.h > 2) rects = [zone];
  }
  if (!rects) return null;
  const annotation: Annotation = {
    ...newAnnotationBase(page.id),
    type,
    rects,
    color: style.color,
    opacity: type === "highlight" ? style.opacity : 1,
    ...(fromSelection?.text ? { text: fromSelection.text.slice(0, 2000) } : {}),
    ...(replace ? { replace: true, comment: "" } : {}),
  };
  addAnnotation(tabId, annotation, replace);
  window.getSelection()?.removeAllRanges();
  return annotation.id;
}

/** Marque de caviardage : le texte sélectionné, ou le rectangle tracé. */
function redactFromGesture(tabId: string, page: PageModel, zoom: number, d: Extract<Drag, { kind: "zone" }>, moved: boolean, pageEl: HTMLElement | null) {
  let rects: Rect[] = [];
  if (!d.box) {
    rects = (pageEl && selectionRectsOnPage(page, zoom, pageEl)?.rects) ?? [];
    window.getSelection()?.removeAllRanges();
  } else if (moved) {
    const clip = (p: Point) => ({ x: Math.min(Math.max(p.x, 0), page.width), y: Math.min(Math.max(p.y, 0), page.height) });
    const zone = rectFromPoints(clip(d.start), clip(d.current));
    if (zone.w > 2 && zone.h > 2) rects = [zone];
  }
  if (!rects.length) return;
  const style = toolStyle("redact");
  const label = style.label?.trim();
  addAnnotation(tabId, { ...newAnnotationBase(page.id), type: "redact", rects, color: style.color, ...(label ? { label } : {}) }, false);
}

async function coverFromGesture(
  tabId: string,
  page: PageModel,
  zoom: number,
  d: Extract<Drag, { kind: "zone" }>,
  moved: boolean,
  e: PointerEvent,
  pageEl: HTMLElement | null,
) {
  if (!pageEl) return;
  const s = zoom * CSS_UNITS;
  const style = toolStyle("editText");
  let rect: Rect;
  let text = "";
  let size = style.size;
  let font = style.font;
  let span: HTMLElement | undefined;
  if (moved) {
    rect = rectFromPoints(d.start, d.current);
    if (rect.w < 4 || rect.h < 4) return;
  } else {
    // Clic sur un mot : on reprend l'élément de texte de PDF.js sous le pointeur.
    span = document
      .elementsFromPoint(e.clientX, e.clientY)
      .find((el): el is HTMLElement => el instanceof HTMLElement && el.tagName === "SPAN" && !!el.closest(".textLayer") && pageEl.contains(el));
    if (!span || !span.textContent?.trim()) return;
    const pageRect = pageEl.getBoundingClientRect();
    const r = span.getBoundingClientRect();
    const display = { x: (r.left - pageRect.left) / s, y: (r.top - pageRect.top) / s, w: r.width / s, h: r.height / s };
    const base = displayRectToBase(display, page.width, page.height, page.rotation);
    // Texte horizontal à l'écran : la hauteur de l'élément correspond à la taille de police.
    size = Math.max(4, Math.round(display.h * 10) / 10);
    text = span.textContent;
    rect = base;
  }
  const colors = await sampleColors(tabId, page, rect);
  const fontStyle = span ? await spanFontStyle(tabId, page, span) : { font, bold: style.bold, italic: style.italic };
  font = fontStyle.font;
  const rotation = uprightRotation(page);
  const sideways = rotation % 180 !== 0;
  // Boîte (non pivotée) qui couvre la zone, avec la marge intérieure du texte.
  const w = (sideways ? rect.h : rect.w) + 2 * TEXT_PADDING + 2;
  const h = Math.max(sideways ? rect.w : rect.h, size * LINE_HEIGHT) + 2 * TEXT_PADDING;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const box: TextAnnotation = createTextBox(page, { x: 0, y: 0 }, "editText", {
    rect: { x: cx - w / 2, y: cy - h / 2, w, h },
    rotation,
    text,
    size,
    font,
    bold: fontStyle.bold,
    italic: fontStyle.italic,
    color: colors.text,
    background: colors.background,
    cover: true,
  });
  addAnnotation(tabId, box);
  useApp.setState({ editingId: box.id });
}

function resizePreview(a: Annotation, handle: Handle, dx: number, dy: number, shift: boolean): Annotation {
  switch (a.type) {
    case "field":
      return { ...a, rect: resizeRotatedBox(a.rect, a.rotation, handle, dx, dy, isToggle(a.kind) ? !shift : shift) };
    case "math":
      return { ...a, rect: resizeRotatedBox(a.rect, a.rotation, handle, dx, dy, true) };
    case "text":
    case "image":
    case "stamp": {
      // Images et tampons gardent leurs proportions (Maj pour les déformer).
      const rect = resizeRotatedBox(a.rect, a.rotation, handle, dx, dy, a.type === "text" ? shift : !shift);
      return { ...a, rect };
    }
    case "rect":
    case "ellipse":
      return { ...a, rect: resizeBox(a.rect, handle, dx, dy, shift) };
    case "mark":
      return { ...a, rect: resizeBox(a.rect, handle, dx, dy, true) };
    case "redact":
      return { ...a, rects: [resizeBox(a.rects[0], handle, dx, dy, shift)] };
    case "ink":
    case "polygon":
    case "polyline":
    case "cloud": {
      const from = editableRect(a);
      if (!from) return a;
      const to = resizeBox(from.w && from.h ? from : { ...from, w: Math.max(from.w, 1), h: Math.max(from.h, 1) }, handle, dx, dy, shift);
      return scaleToRect(a, from, to);
    }
    default:
      return a;
  }
}

/** Point d'appui pour aligner un sommet à 45° : l'autre extrémité, ou le sommet précédent. */
function vertexAnchor(a: Annotation, index: number): Point | null {
  const points = vertexPoints(a);
  if (!points || points.length < 2 || a.type === "text") return null;
  return points[index === 0 ? 1 : index - 1];
}

// ---------------------------------------------------------------------------------------------
// Éléments
// ---------------------------------------------------------------------------------------------

function PolyVertices({ points, scale }: { points: Point[]; scale: number }) {
  const r = 3 / scale;
  return (
    <g fill="#ffffff" stroke="#4f46e5" strokeWidth={1.25 / scale}>
      {points.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={i === 0 ? r * 1.4 : r} />
      ))}
    </g>
  );
}

function SelectionFrame({ a, scale, single }: { a: Annotation; scale: number; single: boolean }) {
  const hs = 9 / scale;
  const border = 1 / scale;
  const vertices = single ? vertexPoints(a) : null;
  const lineLike = a.type === "arrow" || a.type === "line" || a.type === "measure";
  const vertexHandles = vertices?.map((p, i) => (
    <div
      key={`v${i}`}
      data-handle="vertex"
      data-index={i}
      data-annotation={a.id}
      className="selection-handle"
      style={{ left: p.x, top: p.y, width: hs, height: hs, margin: `${-hs / 2}px 0 0 ${-hs / 2}px`, borderWidth: 1.5 / scale, borderRadius: hs, cursor: "move" }}
    />
  ));
  if (lineLike && vertexHandles) return <>{vertexHandles}</>;

  const boxed = a.type === "text" || a.type === "image" || a.type === "math" || a.type === "stamp" || a.type === "field";
  const frameRect = boxed ? a.rect : (editableRect(a) ?? annotationBounds(a));
  const pad = boxed ? 0 : 3 / scale;
  const style: CSSProperties = {
    left: frameRect.x - pad,
    top: frameRect.y - pad,
    width: frameRect.w + 2 * pad,
    height: frameRect.h + 2 * pad,
    borderWidth: border,
    transform: boxed && a.rotation ? `rotate(${a.rotation}deg)` : undefined,
  };
  return (
    <>
      <div className="selection-frame" style={style}>
        {single &&
          isResizable(a) &&
          // Une équation garde ses proportions et peut être petite : ses coins suffisent.
          HANDLES.filter((h) => a.type !== "math" || h.length === 2).map((h) => (
            <div
              key={h}
              data-handle={h}
              data-annotation={a.id}
              className="selection-handle"
              style={{
                left: `${HANDLE_POS[h][0] * 100}%`,
                top: `${HANDLE_POS[h][1] * 100}%`,
                width: hs,
                height: hs,
                margin: `${-hs / 2}px 0 0 ${-hs / 2}px`,
                borderWidth: 1.5 / scale,
                borderRadius: 2 / scale,
                cursor: HANDLE_CURSOR[h],
              }}
            />
          ))}
      </div>
      {vertexHandles}
    </>
  );
}

function TextBox({ tabId, a, editing, label, placeholder }: { tabId: string; a: TextAnnotation; editing: boolean; label: string; placeholder: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // Texte d'origine sur une ligne (outil « Modifier le texte ») : la boîte s'élargit en saisie.
  const singleLine = a.cover && a.rotation === 0 && !a.text.includes("\n") && a.rect.h <= a.size * LINE_HEIGHT * 1.6 + 2 * TEXT_PADDING;
  // Saisie en cours (texte et taille nécessaire), relevée à chaque frappe : l'édition peut se
  // terminer sans « blur » (clic ailleurs avec un outil, changement d'outil), et React remplace
  // alors le contenu du bloc avant qu'on puisse le relire.
  const draft = useRef<{ text: string; h: number; w: number } | null>(null);
  const pending = useRef(false);
  const live = useRef(false);

  /** Réponse sur une fiche : la taille diminue pour que le texte tienne à sa place. */
  const oneLine = a.blank?.lines === 1 && !a.blank.room && a.size > MIN_ANSWER_SIZE;
  const fit = (el: HTMLElement) => {
    if (!a.blank) return;
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx) ctx.font = `${a.italic ? "italic " : ""}${a.bold ? "bold " : ""}100px ${CSS_FONT[a.font]}`;
    const { lines, room } = a.blank;
    const inner = a.rect.w - 2 * TEXT_PADDING - 0.5;
    const width = (text: string) => (ctx ? ctx.measureText(text).width / 100 : 0);
    const text = (el.innerText ?? "").replace(/\n$/, "");
    // Dans une case, plusieurs lignes un peu plus petites se lisent mieux qu'une seule minuscule.
    const height = (s: number) => wrapText(text, inner, (x) => width(x) * s).length * s * LINE_HEIGHT + 2 * TEXT_PADDING;
    let size = a.blank.size;
    for (; size > MIN_ANSWER_SIZE; size -= 0.5) {
      el.style.fontSize = `${size}px`;
      // Même largeur que dans le PDF, où le texte passerait sinon à la ligne.
      if (room ? height(size) <= room : lines === 1 ? Math.max(...text.split("\n").map(width)) * size <= inner : el.scrollHeight <= a.rect.h + 1) break;
    }
    el.style.fontSize = `${size}px`;
    const h = room ? Math.max(height(size), LINE_HEIGHT * size + 2 * TEXT_PADDING) : undefined;
    if (size !== a.size || (h && Math.abs(h - a.rect.h) > 0.1)) updateAnnotations(tabId, [a.id], (x) => (x.type === "text" ? withAnswerSize(x, size, h) : x), `answer:${a.id}`);
  };

  const measure = () => {
    const el = ref.current;
    if (!el) return;
    fit(el);
    draft.current = { text: (el.innerText ?? "").replace(/\n$/, ""), h: el.scrollHeight, w: singleLine ? el.scrollWidth + 2 : 0 };
  };

  const commit = (fromDom: boolean) => {
    if (!pending.current) return;
    pending.current = false;
    if (fromDom) measure();
    if (useApp.getState().editingId === a.id) useApp.setState({ editingId: null });
    const current = getTab(tabId)?.model.annotations.find((x) => x.id === a.id);
    if (!current || current.type !== "text") return;
    const d = draft.current ?? { text: current.text, h: 0, w: 0 };
    if (!d.text.trim() && !current.cover) {
      deleteAnnotations(tabId, [a.id]);
      return;
    }
    // Agrandit la boîte si le texte dépasse.
    updateAnnotations(tabId, [a.id], (x) =>
      x.type === "text"
        ? x.text === d.text && x.rect.w >= d.w && x.rect.h >= d.h
          ? x
          : { ...x, text: d.text, rect: { ...x.rect, w: Math.max(x.rect.w, d.w), h: Math.max(x.rect.h, d.h) }, modifiedAt: Date.now() }
        : x,
    );
  };

  useEffect(() => {
    const el = ref.current;
    if (!el || !editing) return;
    pending.current = true;
    live.current = true;
    draft.current = null;
    el.textContent = a.text;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    if (a.text) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    return () => {
      // Fin d'édition sans « blur » : on valide la saisie relevée. Le délai laisse passer le
      // double montage du mode strict de React, qui ne termine pas l'édition.
      live.current = false;
      queueMicrotask(() => {
        if (!live.current) commit(false);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  return (
    <div
      ref={ref}
      className="annotation-text"
      role={editing ? "textbox" : undefined}
      aria-multiline={editing ? true : undefined}
      aria-label={label}
      data-placeholder={placeholder}
      contentEditable={editing ? "true" : undefined}
      suppressContentEditableWarning
      spellCheck={editing}
      style={{
        ...textBoxStyle(a),
        pointerEvents: editing ? "auto" : "none",
        minHeight: a.rect.h,
        height: editing ? "auto" : a.rect.h,
        ...(oneLine ? { whiteSpace: "pre" } : null),
        ...(editing && singleLine ? { width: "auto", minWidth: a.rect.w, whiteSpace: "pre" } : null),
      }}
      onBlur={editing ? () => commit(true) : undefined}
      onInput={editing ? measure : undefined}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          (e.target as HTMLElement).blur();
        }
      }}
      onPaste={(e) => {
        // Texte brut uniquement.
        e.preventDefault();
        document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
      }}
    >
      {editing ? undefined : a.text}
    </div>
  );
}

/** Position (pixels, dans la page) de la fenêtre d'édition : à droite de l'annotation. */
function popupPosition(a: Annotation, page: PageModel, s: number): { left: number; top: number } {
  const b = annotationBounds(a);
  const corners = [
    { x: b.x, y: b.y },
    { x: b.x + b.w, y: b.y },
    { x: b.x, y: b.y + b.h },
    { x: b.x + b.w, y: b.y + b.h },
  ].map((p) => baseToDisplay(p, page.width, page.height, page.rotation));
  return { left: Math.max(...corners.map((c) => c.x)) * s + 6, top: Math.min(...corners.map((c) => c.y)) * s };
}

/** Fenêtre d'édition d'une note (son texte) ou du commentaire d'une autre annotation. */
function PopupEditor({ tabId, a, left, top }: { tabId: string; a: Annotation; left: number; top: number }) {
  const t = useT();
  const isNote = a.type === "note";
  const initial = isNote ? a.text : (a.comment ?? "");
  const [value, setValue] = useState(initial);
  const label = isNote ? t("props.noteText") : a.type === "caret" ? t("annot.insertText") : a.type === "strikeout" && a.replace ? t("annot.replaceText") : t("props.comment");
  // La fenêtre peut se fermer sans « blur » (clic ailleurs, changement d'outil) : la saisie est
  // alors validée au démontage. `latest` suit la valeur, `pending` évite une double validation.
  const latest = useRef(value);
  latest.current = value;
  const start = useRef(initial);
  const pending = useRef(true);
  const live = useRef(false);
  const commit = () => {
    if (!pending.current) return;
    pending.current = false;
    if (useApp.getState().editingId === a.id) useApp.setState({ editingId: null });
    const text = latest.current;
    if (text === start.current) return;
    if (!getTab(tabId)?.model.annotations.some((x) => x.id === a.id)) return;
    updateAnnotations(tabId, [a.id], (x) => {
      if (x.type === "note") return { ...x, text, modifiedAt: Date.now() };
      return { ...x, comment: text, modifiedAt: Date.now() };
    });
  };
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      queueMicrotask(() => {
        if (!live.current) commit();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      className="note-editor fade-in absolute z-10 w-56 rounded-md border border-amber-300 bg-amber-50 p-1.5 shadow-lg dark:border-amber-600 dark:bg-amber-950"
      style={{ left, top, pointerEvents: "auto" }}
    >
      <textarea
        autoFocus
        aria-label={label}
        placeholder={isNote ? t("annot.notePlaceholder") : label}
        className="h-24 w-full resize-none rounded bg-transparent p-1 text-[13px] text-gray-900 outline-none dark:text-amber-50"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) (e.target as HTMLTextAreaElement).blur();
        }}
      />
    </div>
  );
}
