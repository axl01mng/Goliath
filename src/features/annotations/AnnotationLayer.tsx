/**
 * Calque d'annotations d'une page : affichage, sélection, déplacement, redimensionnement et
 * création avec l'outil actif. Les événements sont écoutés sur la page (phase de capture) pour
 * laisser passer la sélection de texte quand aucune annotation n'est touchée.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useT } from "../../i18n";
import {
  CSS_UNITS,
  baseToDisplay,
  baseToDisplayMatrix,
  displayRectToBase,
  mergeLineRects,
  rectFromPoints,
  simplifyPath,
} from "../../lib/geometry";
import { getTab, toolStyle, useApp } from "../../state/store";
import type { Annotation, ArrowAnnotation, PageModel, Point, Rect, TextAnnotation, Tool } from "../../state/types";
import { LINE_HEIGHT, TEXT_PADDING } from "../export/text";
import {
  addAnnotation,
  clientToBase,
  createTextBox,
  deleteAnnotations,
  newAnnotationBase,
  updateAnnotations,
  uprightRotation,
} from "./actions";
import { sampleColors, spanFontStyle } from "./editText";
import {
  editableRect,
  hitTest,
  isResizable,
  resizeBox,
  resizeRotatedBox,
  scaleToRect,
  translateAnnotation,
  type Handle,
} from "./geometry";
import { AnnotationShape, textBoxStyle } from "./render";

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
const DRAW_TOOLS: Tool[] = ["ink", "rect", "ellipse", "arrow", "note", "text"];
const MARKUP_TOOLS: Tool[] = ["highlight", "underline", "strikeout"];

type Drag =
  | { kind: "move"; ids: string[]; start: Point; startClient: Point; delta: Point; moved: boolean }
  | { kind: "resize"; id: string; handle: Handle; start: Point; origin: Annotation; preview: Annotation }
  | { kind: "endpoint"; id: string; which: "from" | "to"; origin: ArrowAnnotation; preview: ArrowAnnotation }
  | { kind: "create"; tool: Tool; start: Point; current: Point; points: Point[]; shift: boolean }
  | { kind: "zone"; tool: Tool; start: Point; current: Point; startClient: Point };

interface Props {
  tabId: string;
  page: PageModel;
  zoom: number;
  width: number;
  height: number;
  pageRef: RefObject<HTMLDivElement | null>;
  interactive: boolean;
}

export function AnnotationLayer({ tabId, page, zoom, width, height, pageRef, interactive }: Props) {
  const t = useT();
  const allAnnotations = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.model.annotations);
  const selection = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.selection);
  const locked = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.encrypted ?? false);
  const tool = useApp((s) => s.tool);
  const editingId = useApp((s) => s.editingId);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  const annotations = useMemo(() => (allAnnotations ?? []).filter((a) => a.pageId === page.id), [allAnnotations, page.id]);
  const selected = useMemo(() => new Set(selection ?? []), [selection]);
  const s = zoom * CSS_UNITS;
  const matrix = baseToDisplayMatrix(page.width, page.height, page.rotation, s);

  // Annotations affichées, avec l'aperçu du geste en cours.
  const shown = useMemo(() => {
    if (!drag) return annotations;
    return annotations.map((a) => {
      if (drag.kind === "move" && drag.ids.includes(a.id)) return translateAnnotation(a, drag.delta.x, drag.delta.y);
      if ((drag.kind === "resize" || drag.kind === "endpoint") && drag.id === a.id) return drag.preview;
      return a;
    });
  }, [annotations, drag]);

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
      for (let i = annotations.length - 1; i >= 0; i--) {
        if (hitTest(annotations[i], p, Math.max(2, tolerance))) return annotations[i];
      }
      return undefined;
    },
    [annotations, s],
  );

  // ------------------------------------------------------------------------------------------
  // Gestes
  // ------------------------------------------------------------------------------------------

  const finishDrag = useCallback(
    async (d: Drag, e: PointerEvent) => {
      switch (d.kind) {
        case "move":
          if (d.moved && (d.delta.x || d.delta.y)) {
            updateAnnotations(tabId, d.ids, (a) => translateAnnotation(a, d.delta.x, d.delta.y));
          }
          break;
        case "resize":
        case "endpoint":
          updateAnnotations(tabId, [d.id], () => d.preview);
          break;
        case "create":
          createFromDrag(tabId, page, d, s);
          break;
        case "zone": {
          const moved = Math.hypot(e.clientX - d.startClient.x, e.clientY - d.startClient.y) > 5;
          if (d.tool === "editText") {
            await coverFromGesture(tabId, page, zoom, d, moved, e, pageRef.current);
          } else if (MARKUP_TOOLS.includes(d.tool)) {
            markupFromGesture(tabId, page, zoom, d, moved, pageRef.current);
          }
          break;
        }
      }
    },
    [tabId, page, s, zoom, pageRef],
  );

  useEffect(() => {
    const el = pageRef.current;
    if (!el || !interactive) return;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || locked) return;
      const target = e.target as HTMLElement;
      if (target.closest('[contenteditable="true"], textarea, input, select, .note-editor, .form-layer')) return;
      const p = toBase(e.clientX, e.clientY);
      const app = useApp.getState();
      const currentTool = app.tool;

      // Poignées de redimensionnement.
      const handleEl = target.closest<HTMLElement>("[data-handle]");
      if (handleEl && currentTool === "select") {
        const id = handleEl.dataset.annotation!;
        const origin = annotations.find((a) => a.id === id);
        if (!origin) return;
        e.preventDefault();
        e.stopPropagation();
        const handle = handleEl.dataset.handle!;
        if (origin.type === "arrow" && (handle === "from" || handle === "to")) {
          setDrag({ kind: "endpoint", id, which: handle, origin, preview: origin });
        } else {
          setDrag({ kind: "resize", id, handle: handle as Handle, start: p, origin, preview: origin });
        }
        return;
      }

      if (currentTool === "select") {
        const hit = hitAt(p);
        if (!hit) {
          if (getTab(tabId)?.selection.length) app.updateTab(tabId, { selection: [] });
          if (app.editingId) app.setTool("select");
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        if (e.detail >= 2 && (hit.type === "text" || hit.type === "note")) {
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

      if (DRAW_TOOLS.includes(currentTool)) {
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        if (currentTool === "note") {
          const style = toolStyle("note");
          const note: Annotation = { ...newAnnotationBase(page.id), type: "note", at: { x: p.x - 4, y: p.y - 4 }, text: "", color: style.color };
          addAnnotation(tabId, note);
          useApp.setState({ editingId: note.id });
          return;
        }
        if (currentTool === "text") {
          const hit = hitAt(p);
          if (hit?.type === "text") {
            app.updateTab(tabId, { selection: [hit.id] });
            useApp.setState({ editingId: hit.id });
            return;
          }
          const box = createTextBox(page, p, "text");
          addAnnotation(tabId, box);
          useApp.setState({ editingId: box.id });
          return;
        }
        setDrag({ kind: "create", tool: currentTool, start: p, current: p, points: [p], shift: e.shiftKey });
        return;
      }

      if (currentTool === "editText") {
        e.preventDefault();
        window.getSelection()?.removeAllRanges();
        setDrag({ kind: "zone", tool: currentTool, start: p, current: p, startClient: { x: e.clientX, y: e.clientY } });
        return;
      }

      if (MARKUP_TOOLS.includes(currentTool)) {
        // La sélection de texte suit son cours ; la zone sert si aucun texte n'est sélectionné.
        setDrag({ kind: "zone", tool: currentTool, start: p, current: p, startClient: { x: e.clientX, y: e.clientY } });
      }
    };

    const onHover = (e: PointerEvent) => {
      if (dragRef.current || useApp.getState().tool !== "select") {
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
    return () => {
      el.removeEventListener("pointerdown", onPointerDown, { capture: true });
      el.removeEventListener("pointermove", onHover);
    };
  }, [pageRef, interactive, locked, toBase, hitAt, annotations, tabId, page]);

  // Suivi du geste en cours (fenêtre entière, pour ne pas le perdre hors de la page).
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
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
        case "endpoint":
          setDrag({ ...d, preview: { ...d.origin, [d.which]: p } });
          break;
        case "create": {
          const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
          const points = d.tool === "ink" ? [...d.points, ...(events.length ? events.map((ev) => toBase(ev.clientX, ev.clientY)) : [p])] : d.points;
          setDrag({ ...d, current: p, points, shift: e.shiftKey });
          break;
        }
        case "zone":
          setDrag({ ...d, current: p });
          break;
      }
    };
    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      setDrag(null);
      if (d) void finishDrag(d, e);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
    };
  }, [dragging, toBase, finishDrag]);

  // ------------------------------------------------------------------------------------------
  // Rendu
  // ------------------------------------------------------------------------------------------

  const draft = drag?.kind === "create" ? draftAnnotation(page, drag) : null;
  const zone = drag?.kind === "zone" && drag.tool === "editText" ? rectFromPoints(drag.start, drag.current) : null;
  const capturing = interactive && !locked && DRAW_TOOLS.includes(tool);
  const baseStyle: CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    width: page.width,
    height: page.height,
    transformOrigin: "0 0",
    transform: `matrix(${matrix.join(",")})`,
  };

  return (
    <div
      className="annotation-layer"
      style={{ width, height, pointerEvents: capturing ? "auto" : "none", cursor: capturing ? (tool === "text" ? "text" : "crosshair") : undefined }}
      aria-hidden={annotations.length === 0}
    >
      <div style={baseStyle}>
        <svg width={page.width} height={page.height} style={{ position: "absolute", overflow: "visible" }} aria-hidden="true">
          {shown.map((a) => (
            <AnnotationShape key={a.id} a={a} tabId={tabId} />
          ))}
          {draft && <AnnotationShape a={draft} tabId={tabId} />}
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
      {interactive &&
        shown
          .filter((a): a is Extract<Annotation, { type: "note" }> => a.type === "note" && editingId === a.id)
          .map((a) => {
            const pos = baseToDisplay({ x: a.at.x + 24, y: a.at.y }, page.width, page.height, page.rotation);
            return <NoteEditor key={a.id} tabId={tabId} id={a.id} text={a.text} left={pos.x * s} top={pos.y * s} />;
          })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Création
// ---------------------------------------------------------------------------------------------

function constrain(start: Point, current: Point, square: boolean): Rect {
  if (!square) return rectFromPoints(start, current);
  const size = Math.max(Math.abs(current.x - start.x), Math.abs(current.y - start.y));
  return rectFromPoints(start, { x: start.x + Math.sign(current.x - start.x || 1) * size, y: start.y + Math.sign(current.y - start.y || 1) * size });
}

function draftAnnotation(page: PageModel, d: Extract<Drag, { kind: "create" }>): Annotation | null {
  const style = toolStyle(d.tool);
  const base = { id: "draft", pageId: page.id };
  switch (d.tool) {
    case "ink":
      return { ...base, type: "ink", paths: [d.points], color: style.color, width: style.width, opacity: style.opacity };
    case "rect":
    case "ellipse":
      return { ...base, type: d.tool, rect: constrain(d.start, d.current, d.shift), color: style.color, fill: style.fill, width: style.width, opacity: style.opacity };
    case "arrow":
      return { ...base, type: "arrow", from: d.start, to: d.current, color: style.color, width: style.width, opacity: style.opacity };
    default:
      return null;
  }
}

function createFromDrag(tabId: string, page: PageModel, d: Extract<Drag, { kind: "create" }>, s: number) {
  const draft = draftAnnotation(page, d);
  if (!draft) return;
  const tiny = Math.hypot(d.current.x - d.start.x, d.current.y - d.start.y) < 3 / Math.min(1, s);
  const base = newAnnotationBase(page.id);
  switch (draft.type) {
    case "ink": {
      const points = d.points.length > 2 ? simplifyPath(d.points, 0.35) : d.points;
      addAnnotation(tabId, { ...draft, ...base, paths: [points] }, false);
      return;
    }
    case "rect":
    case "ellipse": {
      const rect = tiny ? { x: d.start.x, y: d.start.y, w: 90, h: 60 } : draft.rect;
      if (rect.w < 2 || rect.h < 2) return;
      addAnnotation(tabId, { ...draft, ...base, rect });
      return;
    }
    case "arrow": {
      const to = tiny ? { x: d.start.x + 80, y: d.start.y } : draft.to;
      addAnnotation(tabId, { ...draft, ...base, to });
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
) {
  if (!pageEl) return;
  const style = toolStyle(d.tool);
  const type = d.tool as "highlight" | "underline" | "strikeout";
  const fromSelection = selectionRectsOnPage(page, zoom, pageEl);
  let rects: Rect[] | null = fromSelection?.rects ?? null;
  if (!rects && moved) {
    const zone = rectFromPoints(d.start, d.current);
    if (zone.w > 2 && zone.h > 2) rects = [zone];
  }
  if (!rects) return;
  addAnnotation(
    tabId,
    {
      ...newAnnotationBase(page.id),
      type,
      rects,
      color: style.color,
      opacity: type === "highlight" ? style.opacity : 1,
      ...(fromSelection?.text ? { text: fromSelection.text.slice(0, 2000) } : {}),
    },
    false,
  );
  window.getSelection()?.removeAllRanges();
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
    font: fontStyle.font,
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
    case "text":
    case "image": {
      const rect = resizeRotatedBox(a.rect, a.rotation, handle, dx, dy, a.type === "image" ? !shift : shift);
      return { ...a, rect };
    }
    case "rect":
    case "ellipse":
      return { ...a, rect: resizeBox(a.rect, handle, dx, dy, shift) };
    case "ink": {
      const from = editableRect(a);
      if (!from) return a;
      const to = resizeBox(from.w && from.h ? from : { ...from, w: Math.max(from.w, 1), h: Math.max(from.h, 1) }, handle, dx, dy, shift);
      return scaleToRect(a, from, to);
    }
    default:
      return a;
  }
}

// ---------------------------------------------------------------------------------------------
// Éléments
// ---------------------------------------------------------------------------------------------

function SelectionFrame({ a, scale, single }: { a: Annotation; scale: number; single: boolean }) {
  const hs = 9 / scale;
  const border = 1 / scale;
  if (a.type === "arrow") {
    return (
      <>
        {(["from", "to"] as const).map((which) => (
          <div
            key={which}
            data-handle={which}
            data-annotation={a.id}
            className="selection-handle"
            style={{ left: a[which].x, top: a[which].y, width: hs, height: hs, margin: `${-hs / 2}px 0 0 ${-hs / 2}px`, borderWidth: 1.5 / scale, borderRadius: hs, cursor: "move" }}
          />
        ))}
      </>
    );
  }
  const boxed = a.type === "text" || a.type === "image";
  const rect = boxed ? a.rect : (editableRect(a) ?? null);
  const frameRect = rect ?? boundsOf(a);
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
    <div className="selection-frame" style={style}>
      {single &&
        isResizable(a) &&
        HANDLES.map((h) => (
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
  );
}

function boundsOf(a: Annotation): Rect {
  switch (a.type) {
    case "highlight":
    case "underline":
    case "strikeout": {
      const xs = a.rects.flatMap((r) => [r.x, r.x + r.w]);
      const ys = a.rects.flatMap((r) => [r.y, r.y + r.h]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    case "note":
      return { x: a.at.x, y: a.at.y, w: 20, h: 20 };
    default:
      return { x: 0, y: 0, w: 0, h: 0 };
  }
}

function TextBox({ tabId, a, editing, label, placeholder }: { tabId: string; a: TextAnnotation; editing: boolean; label: string; placeholder: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // Texte d'origine sur une ligne (outil « Modifier le texte ») : la boîte s'élargit en saisie.
  const singleLine = a.cover && a.rotation === 0 && !a.text.includes("\n") && a.rect.h <= a.size * LINE_HEIGHT * 1.6 + 2 * TEXT_PADDING;

  useEffect(() => {
    const el = ref.current;
    if (!el || !editing) return;
    el.textContent = a.text;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    if (a.text) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  const commit = () => {
    const el = ref.current;
    if (!el) return;
    const text = (el.innerText ?? "").replace(/\n$/, "");
    useApp.setState({ editingId: null });
    if (!text.trim() && !a.cover) {
      deleteAnnotations(tabId, [a.id]);
      return;
    }
    // Agrandit la boîte si le texte dépasse.
    const needed = el.scrollHeight;
    const neededWidth = singleLine ? el.scrollWidth + 2 : 0;
    updateAnnotations(tabId, [a.id], (x) =>
      x.type === "text" ? { ...x, text, rect: { ...x.rect, w: Math.max(x.rect.w, neededWidth), h: Math.max(x.rect.h, needed) } } : x,
    );
  };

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
        ...(editing && singleLine ? { width: "auto", minWidth: a.rect.w, whiteSpace: "pre" } : null),
      }}
      onBlur={editing ? commit : undefined}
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

function NoteEditor({ tabId, id, text, left, top }: { tabId: string; id: string; text: string; left: number; top: number }) {
  const t = useT();
  const [value, setValue] = useState(text);
  const commit = () => {
    useApp.setState({ editingId: null });
    updateAnnotations(tabId, [id], (a) => (a.type === "note" && a.text !== value ? { ...a, text: value } : a));
  };
  return (
    <div
      className="note-editor fade-in absolute z-10 w-56 rounded-md border border-amber-300 bg-amber-50 p-1.5 shadow-lg dark:border-amber-600 dark:bg-amber-950"
      style={{ left, top, pointerEvents: "auto" }}
    >
      <textarea
        autoFocus
        aria-label={t("props.noteText")}
        placeholder={t("annot.notePlaceholder")}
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
