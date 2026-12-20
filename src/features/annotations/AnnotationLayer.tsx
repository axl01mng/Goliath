/**
 * Calque d'annotations d'une page : affichage, sélection, déplacement, redimensionnement et
 * création avec l'outil actif. Les événements sont écoutés sur la page (phase de capture) pour
 * laisser passer la sélection de texte quand aucune annotation n'est touchée.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useT } from "../../i18n";
import { uid } from "../../lib/id";
import { CSS_UNITS, baseToDisplayMatrix, rectFromPoints } from "../../lib/geometry";
import { resources } from "../../state/registry";
import { getTab, useApp } from "../../state/store";
import type { Annotation, FieldAnnotation, PageModel, Point } from "../../state/types";
import { addAnnotation, clientToBase, newAnnotationBase, updateAnnotations } from "./actions";
import { adoptFields } from "../forms/edit";
import { fieldKindOf, isField, isFormTool } from "../forms/fields";
import { loadFileFields, pageWidgets } from "../forms/forms";
import { openMath } from "../math/actions";
import { fieldFromWidget } from "../forms/widgets";
import { decimalMark, guideFor, GUIDED_TOOLS, setHover, setReadout, useGeometry } from "../geometry/store";
import { erasePaths, hitTest, moveVertex, snapAngle, translateAnnotation, type Handle } from "./geometry";
import { distance } from "./measure";
import { isEraserEnd, isPalm } from "./pen";
import { AnnotationShape } from "./render";
import {
  DRAG_THRESHOLD,
  DRAG_TOOLS,
  CLICK_TOOLS,
  POLY_TOOLS,
  CLOSED_POLY_TOOLS,
  DRAW_TOOLS,
  isTraced,
  MARKUP_TOOLS,
  ERASER_RADIUS,
  ERASER_CURSOR,
  guideReach,
  DOUBLE_CLICK_MS,
  POLY_EVENT,
  type Drag,
  type PolyDraft,
} from "./layerTools";
import {
  isTiny,
  dedupePoints,
  inkPoint,
  polyAnnotation,
  polyDraftAnnotation,
  draftAnnotation,
  fieldFromDrag,
  createFromDrag,
  createFromClick,
  selectFieldsIn,
} from "./createFromGesture";
import { coverFromGesture, markupFromGesture, redactFromGesture } from "./markupGesture";
import { resizePreview, vertexAnchor, PolyVertices, SelectionFrame } from "./SelectionFrame";
import { TextBox } from "./TextBox";
import { popupPosition, PopupEditor } from "./PopupEditor";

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
