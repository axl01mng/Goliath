/**
 * Visionneuse. Toutes les positions de pages sont calculées, mais seules les pages visibles
 * (et leurs voisines) sont montées : les autres sont libérées.
 *
 * Affichage : défilement continu ou page par page, pages simples ou en vis-à-vis (avec ou sans
 * page de couverture). Outils de consultation : main (déplacer la vue), zoom sur une zone et
 * instantané (copie d'une zone en image). Historique de navigation (vue précédente/suivante) et
 * défilement automatique.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT, type MessageKey } from "../../i18n";
import { clamp } from "../../lib/geometry";
import { usePrefs } from "../../state/prefs";
import { getTab, useApp } from "../../state/store";
import type { NavPosition, PageModel, Tab, Tool } from "../../state/types";
import { GeometryLayer } from "../geometry/GeometryLayer";
import { GUIDED_TOOLS, useGeometry } from "../geometry/store";
import {
  clampZoom,
  computeLayout,
  currentRowIndex,
  fitZoom,
  nextZoom,
  pageAt,
  stepPage,
  visibleRange,
  windowLayout,
  type Layout,
  type PageBox,
} from "./layout";
import { PageView } from "./PageView";
import { snapshotRegion } from "./snapshot";
import { onAutoScroll, onGoTo, onNavigateHistory, onStepPages, providePosition } from "./viewerEvents";

interface Anchor {
  page: number;
  fx: number;
  fy: number;
  /** Position de l'ancre dans la zone visible (pixels). */
  vx: number;
  vy: number;
}

type PendingScroll = { page: number; fraction: number } | { bottom: true };

/** Zone tracée avec l'outil de zoom ou d'instantané (coordonnées du contenu). */
interface Marquee {
  tool: "zoomArea" | "snapshot";
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const HINTS: Partial<Record<Tool, MessageKey>> = {
  hand: "tool.hint.hand",
  zoomArea: "tool.hint.zoomArea",
  snapshot: "tool.hint.snapshot",
  highlight: "tool.hint.markup",
  underline: "tool.hint.markup",
  strikeout: "tool.hint.markup",
  note: "tool.hint.note",
  ink: "tool.hint.ink",
  rect: "tool.hint.shape",
  ellipse: "tool.hint.shape",
  arrow: "tool.hint.shape",
  line: "tool.hint.shape",
  polygon: "tool.hint.poly",
  polyline: "tool.hint.poly",
  cloud: "tool.hint.poly",
  text: "tool.hint.text",
  textbox: "tool.hint.textbox",
  callout: "tool.hint.callout",
  editText: "tool.hint.editText",
  stamp: "tool.hint.stamp",
  check: "tool.hint.mark",
  cross: "tool.hint.mark",
  dot: "tool.hint.mark",
  fillBlank: "tool.hint.fillBlank",
  caret: "tool.hint.caret",
  replace: "tool.hint.replace",
  eraser: "tool.hint.eraser",
  measureDistance: "tool.hint.measureDistance",
  measurePerimeter: "tool.hint.poly",
  measureArea: "tool.hint.poly",
  redact: "tool.hint.redact",
  formEdit: "tool.hint.formEdit",
  formText: "tool.hint.form",
  formCheck: "tool.hint.form",
  formRadio: "tool.hint.formRadio",
  formCombo: "tool.hint.form",
  formList: "tool.hint.form",
};

const CURSORS: Partial<Record<Tool, string>> = {
  hand: "grab",
  zoomArea: "zoom-in",
  snapshot: "crosshair",
};

/** Hauteur maximale de l'historique de navigation. */
const HISTORY_LIMIT = 50;

function anchorAt(layout: Layout, x: number, y: number, vx: number, vy: number): Anchor | null {
  if (layout.boxes.length === 0) return null;
  const page = pageAt(layout, x, y);
  const b = layout.boxes[page];
  if (!b) return null;
  return { page, fx: (x - b.left) / b.width, fy: (y - b.top) / b.height, vx, vy };
}

/** Première occurrence de chaque page source (les doublons n'affichent pas les champs). */
function firstOccurrences(pages: PageModel[]): Set<string> {
  const seen = new Set<string>();
  const first = new Set<string>();
  for (const p of pages) {
    const key = `${p.source}:${p.index}`;
    if (p.kind === "pdf" && !seen.has(key)) {
      seen.add(key);
      first.add(p.id);
    }
  }
  return first;
}

/** Fait apparaître horizontalement une page qui sortirait de la zone visible. */
function revealHorizontally(el: HTMLElement, box: PageBox) {
  if (box.left < el.scrollLeft || box.left + box.width > el.scrollLeft + el.clientWidth) {
    el.scrollLeft = Math.max(0, box.left - 8);
  }
}

export function Viewer({ tab }: { tab: Tab }) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [scroll, setScroll] = useState({ top: tab.view.scrollTop, left: tab.view.scrollLeft });
  // Dernière position de défilement connue. Quand le document raccourcit, le navigateur ramène
  // scrollTop dans les limites avant que l'ancre soit recalculée : on part donc de cette valeur.
  const lastScroll = useRef({ top: tab.view.scrollTop, left: tab.view.scrollLeft });
  const tool = useApp((s) => s.tool);
  /** Instrument de géométrie posé sur les autres. */
  const instrument = useGeometry((s) => s.list.findLast((i) => i.tabId === tab.id)?.kind);
  const autoScrolling = useApp((s) => s.autoScroll === tab.id);
  const updateTab = useApp((s) => s.updateTab);
  const scrollMode = usePrefs((s) => s.scrollMode);
  const spread = usePrefs((s) => s.spreadMode);
  const pageTheme = usePrefs((s) => s.pageTheme);
  const showGrid = usePrefs((s) => s.showGrid);
  const pages = tab.model.pages;
  const currentPage = clamp(tab.view.page, 0, Math.max(0, pages.length - 1));
  const { fit } = tab.view;
  const fitPageRef = useRef(tab.view.page);
  useEffect(() => {
    fitPageRef.current = tab.view.page;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit]);
  const fitPage = scrollMode === "page" ? currentPage : fitPageRef.current;

  const zoom = clampZoom(fit && size.w ? fitZoom(pages, fit, size.w, size.h, fitPage, spread) : tab.view.zoom);
  const full = useMemo(() => computeLayout(pages, zoom, size.w, spread), [pages, zoom, size.w, spread]);
  const row = full.rowOf[currentPage] ?? 0;
  const layout = useMemo(() => (scrollMode === "page" ? windowLayout(full, row) : full), [full, scrollMode, row]);
  const forms = useMemo(() => firstOccurrences(pages), [pages]);
  const live = useRef({ layout, full, scrollMode, spread, zoom, row });
  live.current = { layout, full, scrollMode, spread, zoom, row };

  // Le zoom calculé (mode « ajuster ») est reporté dans l'onglet pour la barre d'outils.
  useEffect(() => {
    if (fit && Math.abs(zoom - tab.view.zoom) > 0.0005) {
      updateTab(tab.id, (current) => ({ view: { ...current.view, zoom } }));
    }
  }, [fit, zoom, tab.id, tab.view.zoom, updateTab]);

  // Taille de la zone visible.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Position de défilement restaurée au retour sur l'onglet.
  const restored = useRef(false);
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || restored.current || size.w === 0 || layout.boxes.length === 0) return;
    restored.current = true;
    const target = tab.view.moved ? layout.boxes[currentPage] : undefined;
    el.scrollTop = target ? (scrollMode === "page" ? 0 : target.top - 8) : tab.view.scrollTop;
    el.scrollLeft = tab.view.scrollLeft;
    if (tab.view.moved) updateTab(tab.id, (x) => ({ view: { ...x.view, moved: false, scrollTop: el.scrollTop } }));
    lastScroll.current = { top: el.scrollTop, left: el.scrollLeft };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, layout]);

  // Conserve le point regardé quand le zoom ou la disposition change ; applique les sauts de page.
  const prevLayout = useRef<Layout | null>(null);
  const pendingAnchor = useRef<Anchor | null>(null);
  const pendingScroll = useRef<PendingScroll | null>(null);
  useLayoutEffect(() => {
    const el = containerRef.current;
    const previous = prevLayout.current;
    prevLayout.current = layout;
    if (!el || !restored.current) return;
    const done = () => {
      lastScroll.current = { top: el.scrollTop, left: el.scrollLeft };
      setScroll({ top: el.scrollTop, left: el.scrollLeft });
    };
    const pending = pendingScroll.current;
    if (pending) {
      pendingScroll.current = null;
      pendingAnchor.current = null;
      if ("bottom" in pending) {
        el.scrollTop = el.scrollHeight;
      } else {
        const b = layout.boxes[pending.page];
        if (b) {
          el.scrollTop = b.top - 8 + pending.fraction * b.height;
          revealHorizontally(el, b);
        }
      }
      done();
      return;
    }
    if (!previous) return;
    const same =
      previous.boxes.length === layout.boxes.length &&
      previous.rows.length === layout.rows.length &&
      previous.boxes[0]?.width === layout.boxes[0]?.width &&
      previous.width === layout.width &&
      previous.height === layout.height;
    if (same && !pendingAnchor.current) return;
    const from = lastScroll.current;
    const anchor = pendingAnchor.current ?? anchorAt(previous, from.left + el.clientWidth / 2, from.top + 8, el.clientWidth / 2, 8);
    pendingAnchor.current = null;
    if (!anchor) return;
    const page = Math.min(anchor.page, layout.boxes.length - 1);
    const b = layout.boxes[page];
    if (!b) return;
    if (live.current.scrollMode === "page" && layout.rowOf[page] !== live.current.row) {
      el.scrollTop = 0;
    } else {
      el.scrollTop = b.top + anchor.fy * b.height - anchor.vy;
      el.scrollLeft = b.left + anchor.fx * b.width - anchor.vx;
    }
    done();
  }, [layout]);

  // Défilement : pages visibles et page courante.
  const frame = useRef(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onScroll = useCallback(() => {
    const node = containerRef.current;
    if (node) lastScroll.current = { top: node.scrollTop, left: node.scrollLeft };
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = containerRef.current;
      if (!el) return;
      setScroll({ top: el.scrollTop, left: el.scrollLeft });
      const { layout: lay, scrollMode: mode } = live.current;
      if (mode === "continuous") {
        const r = lay.rows[currentRowIndex(lay, el.scrollTop, el.clientHeight)];
        const app = useApp.getState();
        const current = app.tabs.find((x) => x.id === tab.id);
        if (r && current && (current.view.page < r.first || current.view.page > r.last)) {
          app.updateTab(tab.id, (x) => ({ view: { ...x.view, page: r.first } }));
        }
      }
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        const n = containerRef.current;
        if (!n) return;
        useApp.getState().updateTab(tab.id, (x) => ({ view: { ...x.view, scrollTop: n.scrollTop, scrollLeft: n.scrollLeft } }));
      }, 250);
    });
  }, [tab.id]);

  useEffect(() => () => clearTimeout(saveTimer.current), []);

  // ------------------------------------------------------------------------------------------
  // Navigation
  // ------------------------------------------------------------------------------------------

  /** Position de lecture actuelle (haut de la zone visible). */
  const positionNow = useCallback((): NavPosition => {
    const el = containerRef.current;
    const { layout: lay } = live.current;
    const current = getTab(tab.id);
    if (!el || lay.boxes.length === 0) return { page: current?.view.page ?? 0, fraction: 0 };
    const page = live.current.scrollMode === "page" ? clamp(current?.view.page ?? 0, 0, lay.boxes.length - 1) : pageAt(lay, el.scrollLeft + el.clientWidth / 2, el.scrollTop + 8);
    const b = lay.boxes[page];
    return { page, fraction: clamp((el.scrollTop + 8 - b.top) / b.height, 0, 1) };
  }, [tab.id]);

  useEffect(() => providePosition(tab.id, positionNow), [tab.id, positionNow]);

  /** Va à une position ; `record` la mémorise pour « vue précédente ». */
  const jump = useCallback(
    (page: number, fraction: number, record: boolean) => {
      const el = containerRef.current;
      const { layout: lay, full: whole, scrollMode: mode } = live.current;
      const current = getTab(tab.id);
      if (!el || !current || lay.boxes.length === 0) return;
      const target = clamp(page, 0, lay.boxes.length - 1);
      if (record) {
        const here = positionNow();
        if (here.page !== target || Math.abs(here.fraction - fraction) > 0.02) {
          updateTab(tab.id, (x) => ({ navBack: [...(x.navBack ?? []), here].slice(-HISTORY_LIMIT), navForward: [] }));
        }
      }
      if (mode === "page" && whole.rowOf[target] !== whole.rowOf[clamp(current.view.page, 0, lay.boxes.length - 1)]) {
        // Autre rangée : la disposition change, le défilement est appliqué ensuite.
        pendingScroll.current = { page: target, fraction };
      } else {
        const b = lay.boxes[target];
        el.scrollTop = b.top - 8 + fraction * b.height;
        revealHorizontally(el, b);
      }
      updateTab(tab.id, (x) => ({ view: { ...x.view, page: target } }));
    },
    [tab.id, positionNow, updateTab],
  );

  useEffect(() => {
    const offGoTo = onGoTo((request) => {
      if (request.tabId === tab.id) jump(request.page, request.fraction ?? 0, !!request.record);
    });
    const offStep = onStepPages((tabId, direction) => {
      if (tabId !== tab.id) return;
      const current = getTab(tab.id);
      const count = current?.model.pages.length ?? 0;
      if (!current || count === 0) return;
      const { full: whole, spread: s } = live.current;
      let target: number;
      if (direction === "first") target = 0;
      else if (direction === "last") target = whole.rows[whole.rows.length - 1]?.first ?? count - 1;
      else target = stepPage(count, clamp(current.view.page, 0, count - 1), s, direction);
      jump(target, 0, direction === "first" || direction === "last");
    });
    const offHistory = onNavigateHistory((tabId, direction) => {
      if (tabId !== tab.id) return;
      const current = getTab(tab.id);
      if (!current) return;
      const back = current.navBack ?? [];
      const forward = current.navForward ?? [];
      const here = positionNow();
      if (direction < 0) {
        const target = back[back.length - 1];
        if (!target) return;
        updateTab(tab.id, { navBack: back.slice(0, -1), navForward: [...forward, here].slice(-HISTORY_LIMIT) });
        jump(target.page, target.fraction, false);
      } else {
        const target = forward[forward.length - 1];
        if (!target) return;
        updateTab(tab.id, { navForward: forward.slice(0, -1), navBack: [...back, here].slice(-HISTORY_LIMIT) });
        jump(target.page, target.fraction, false);
      }
    });
    return () => {
      offGoTo();
      offStep();
      offHistory();
    };
  }, [tab.id, jump, positionNow, updateTab]);

  // Boutons « précédent » et « suivant » de la souris : historique de navigation.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      const back = e.button === 3;
      const current = getTab(tab.id);
      if (!current) return;
      const stack = back ? current.navBack : current.navForward;
      if (!stack?.length) return;
      const target = stack[stack.length - 1];
      const here = positionNow();
      updateTab(
        tab.id,
        back
          ? { navBack: stack.slice(0, -1), navForward: [...(current.navForward ?? []), here] }
          : { navForward: stack.slice(0, -1), navBack: [...(current.navBack ?? []), here] },
      );
      jump(target.page, target.fraction, false);
    };
    el.addEventListener("mouseup", onMouseUp);
    return () => el.removeEventListener("mouseup", onMouseUp);
  }, [tab.id, jump, positionNow, updateTab]);

  // Molette : Ctrl + molette zoome autour du pointeur ; en mode page par page, la molette en
  // butée tourne la page.
  const lastTurn = useRef(0);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const app = useApp.getState();
      const current = app.tabs.find((x) => x.id === tab.id);
      if (!current) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const vx = e.clientX - rect.left;
        const vy = e.clientY - rect.top;
        const lay = prevLayout.current;
        if (lay) pendingAnchor.current = anchorAt(lay, el.scrollLeft + vx, el.scrollTop + vy, vx, vy);
        const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        const next = clampZoom(current.view.zoom * Math.exp(-delta * 0.0025));
        app.updateTab(tab.id, (x) => ({ view: { ...x.view, zoom: Math.round(next * 1000) / 1000, fit: null } }));
        return;
      }
      if (live.current.scrollMode !== "page" || e.deltaY === 0) return;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      const atTop = el.scrollTop <= 1;
      const direction = e.deltaY > 0 ? 1 : -1;
      if ((direction > 0 && !atBottom) || (direction < 0 && !atTop)) return;
      e.preventDefault();
      const now = performance.now();
      if (now - lastTurn.current < 350) return;
      const count = current.model.pages.length;
      const page = clamp(current.view.page, 0, count - 1);
      const target = stepPage(count, page, live.current.spread, direction);
      if (target === page || live.current.full.rowOf[target] === live.current.full.rowOf[page]) return;
      lastTurn.current = now;
      pendingScroll.current = direction > 0 ? { page: target, fraction: 0 } : { bottom: true };
      app.updateTab(tab.id, (x) => ({ view: { ...x.view, page: target } }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [tab.id]);

  // Recherche : amène la page du résultat courant dans la vue.
  const revealToken = useApp((s) => s.search.revealToken);
  useEffect(() => {
    const { search } = useApp.getState();
    const match = search.matches[search.current];
    const el = containerRef.current;
    if (!match || !el) return;
    const { layout: lay, full: whole, scrollMode: mode } = live.current;
    const current = getTab(tab.id);
    if (mode === "page" && current && whole.rowOf[match.page] !== whole.rowOf[clamp(current.view.page, 0, whole.boxes.length - 1)]) {
      pendingScroll.current = { page: match.page, fraction: 0 };
      updateTab(tab.id, (x) => ({ view: { ...x.view, page: match.page } }));
      return;
    }
    const box = lay.boxes[match.page];
    if (!box) return;
    if (box.top > el.scrollTop + el.clientHeight - 40 || box.top + box.height < el.scrollTop + 40) {
      el.scrollTop = box.top - 8;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealToken]);

  // ------------------------------------------------------------------------------------------
  // Défilement automatique
  // ------------------------------------------------------------------------------------------

  const speed = useRef(0);
  const [speedLabel, setSpeedLabel] = useState(0);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    let carry = 0;
    const stop = () => {
      speed.current = 0;
      cancelAnimationFrame(raf);
      if (useApp.getState().autoScroll === tab.id) useApp.setState({ autoScroll: null });
    };
    const step = (now: number) => {
      const el = containerRef.current;
      if (!el || speed.current === 0) return;
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      carry += speed.current * dt;
      const px = Math.trunc(carry);
      carry -= px;
      if (px !== 0) {
        const before = el.scrollTop;
        el.scrollTop += px;
        if (el.scrollTop === before) {
          // En butée : page suivante (page par page) ou fin du document.
          const current = getTab(tab.id);
          const count = current?.model.pages.length ?? 0;
          const page = clamp(current?.view.page ?? 0, 0, Math.max(0, count - 1));
          const target = stepPage(count, page, live.current.spread, 1);
          if (live.current.scrollMode === "page" && current && live.current.full.rowOf[target] !== live.current.full.rowOf[page]) {
            pendingScroll.current = { page: target, fraction: 0 };
            useApp.getState().updateTab(tab.id, (x) => ({ view: { ...x.view, page: target } }));
          } else {
            stop();
            return;
          }
        }
      }
      raf = requestAnimationFrame(step);
    };
    const offAuto = onAutoScroll((tabId, value) => {
      if (tabId !== tab.id) return;
      if (value <= 0) {
        stop();
        return;
      }
      const wasStopped = speed.current === 0;
      speed.current = value;
      setSpeedLabel(value);
      useApp.setState({ autoScroll: tab.id });
      if (wasStopped) {
        last = 0;
        raf = requestAnimationFrame(step);
      }
    });
    const onKey = (e: KeyboardEvent) => {
      if (speed.current === 0) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        stop();
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        speed.current = clamp(speed.current * (e.key === "ArrowDown" ? 1.25 : 0.8), 10, 1200);
        setSpeedLabel(speed.current);
      }
    };
    const onPointer = () => {
      if (speed.current !== 0) stop();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    const el = containerRef.current;
    el?.addEventListener("pointerdown", onPointer);
    return () => {
      offAuto();
      stop();
      window.removeEventListener("keydown", onKey, { capture: true });
      el?.removeEventListener("pointerdown", onPointer);
    };
  }, [tab.id]);

  // ------------------------------------------------------------------------------------------
  // Outils de consultation : main, zoom sur une zone, instantané
  // ------------------------------------------------------------------------------------------

  const [marquee, setMarquee] = useState<Marquee | null>(null);
  const [panning, setPanning] = useState(false);
  const suppressClick = useRef(false);

  const contentPoint = (clientX: number, clientY: number) => {
    const rect = contentRef.current!.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  const startPan = (e: React.PointerEvent, button: number) => {
    const el = containerRef.current!;
    const start = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return;
      if (!moved) {
        moved = true;
        setPanning(true);
        window.getSelection()?.removeAllRanges();
      }
      el.scrollLeft = start.left - (ev.clientX - start.x);
      el.scrollTop = start.top - (ev.clientY - start.y);
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.button !== button && ev.type === "pointerup") return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setPanning(false);
      if (moved) {
        suppressClick.current = true;
        setTimeout(() => (suppressClick.current = false), 0);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    // Bouton du milieu : déplacement de la vue avec tous les outils.
    if (e.button === 1) {
      e.preventDefault();
      startPan(e, 1);
      return;
    }
    if (e.button !== 0) return;
    const currentTool = useApp.getState().tool;
    if (currentTool === "hand") {
      if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable='true']")) return;
      startPan(e, 0);
      return;
    }
    if (currentTool !== "zoomArea" && currentTool !== "snapshot") return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    const p = contentPoint(e.clientX, e.clientY);
    let box: Marquee = { tool: currentTool, x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    setMarquee(box);
    const onMove = (ev: PointerEvent) => {
      const q = contentPoint(ev.clientX, ev.clientY);
      box = { ...box, x1: q.x, y1: q.y };
      setMarquee(box);
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setMarquee(null);
      if (ev.type === "pointercancel") return;
      finishMarquee(box, ev.altKey || ev.shiftKey);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const finishMarquee = (box: Marquee, zoomOut: boolean) => {
    const el = containerRef.current;
    const current = getTab(tab.id);
    if (!el || !current) return;
    const { layout: lay, zoom: z } = live.current;
    const x = Math.min(box.x0, box.x1);
    const y = Math.min(box.y0, box.y1);
    const w = Math.abs(box.x1 - box.x0);
    const h = Math.abs(box.y1 - box.y0);
    if (box.tool === "zoomArea") {
      const small = w < 6 || h < 6;
      const next = small
        ? nextZoom(z, zoomOut ? -1 : 1)
        : clampZoom(z * Math.min((el.clientWidth - 16) / w, (el.clientHeight - 16) / h));
      const cxp = small ? box.x0 : x + w / 2;
      const cyp = small ? box.y0 : y + h / 2;
      const vx = small ? cxp - el.scrollLeft : el.clientWidth / 2;
      const vy = small ? cyp - el.scrollTop : el.clientHeight / 2;
      pendingAnchor.current = anchorAt(lay, cxp, cyp, vx, vy);
      updateTab(tab.id, (x2) => ({ view: { ...x2.view, zoom: Math.round(next * 1000) / 1000, fit: null } }));
      return;
    }
    // Instantané : zone de la page sous le centre du tracé.
    if (w < 4 || h < 4) return;
    const page = pageAt(lay, x + w / 2, y + h / 2);
    const b = lay.boxes[page];
    if (!b) return;
    const left = Math.max(x, b.left);
    const top = Math.max(y, b.top);
    const right = Math.min(x + w, b.left + b.width);
    const bottom = Math.min(y + h, b.top + b.height);
    if (right - left < 2 || bottom - top < 2) return;
    void snapshotRegion(tab.id, page, { x: left - b.left, y: top - b.top, w: right - left, h: bottom - top }, z);
  };

  const visible: number[] = [];
  if (scrollMode === "page") {
    const r = layout.rows[row];
    if (r) for (let i = r.first; i <= r.last; i++) visible.push(i);
  } else {
    const [first, last] = visibleRange(layout, scroll.top, size.h || 800, 1);
    for (let i = first; i <= last; i++) visible.push(i);
  }
  const hint = instrument && GUIDED_TOOLS.includes(tool) ? (instrument === "compass" ? "geo.hintCompass" : "geo.hint") : HINTS[tool];
  const cursor = panning ? "grabbing" : CURSORS[tool];
  const gridSize = 28.3465 * zoom * (96 / 72);
  const mq = marquee
    ? { left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1), width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0) }
    : null;

  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      <div
        ref={containerRef}
        className={`viewer scroll-thin absolute inset-0 overflow-auto outline-none${showGrid ? " show-grid" : ""}`}
        data-page-theme={pageTheme}
        data-tool={tool}
        tabIndex={0}
        role="document"
        aria-label={tab.title}
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onClickCapture={(e) => {
          if (suppressClick.current) {
            e.preventDefault();
            e.stopPropagation();
            suppressClick.current = false;
          }
        }}
        style={{ cursor, ["--grid-size" as string]: `${gridSize}px` }}
      >
        <div ref={contentRef} style={{ position: "relative", width: layout.width, height: layout.height }}>
          {visible.map((i) => (
            <PageView
              key={pages[i].id}
              tabId={tab.id}
              page={pages[i]}
              pageIndex={i}
              box={layout.boxes[i]}
              zoom={zoom}
              showForms={forms.has(pages[i].id)}
            />
          ))}
          <GeometryLayer tab={tab} layout={layout} zoom={zoom} visible={visible} paged={scrollMode === "page"} />
          {mq && <div className={`marquee ${marquee!.tool}`} style={mq} aria-hidden="true" />}
        </div>
      </div>
      {hint && !(tab.locked && !["hand", "zoomArea", "snapshot"].includes(tool)) && (
        <div
          role="status"
          className="pointer-events-none absolute top-3 left-1/2 z-20 max-w-[min(640px,90%)] -translate-x-1/2 rounded-lg bg-gray-900/85 px-3 py-2 text-center text-[12px] leading-snug text-white shadow-lg backdrop-blur"
        >
          {t(hint)}
        </div>
      )}
      {autoScrolling && (
        <div
          role="status"
          className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-lg bg-gray-900/85 px-3 py-2 text-center text-[12px] text-white shadow-lg backdrop-blur"
        >
          {t("autoScroll.status", { speed: Math.round(speedLabel) })}
        </div>
      )}
    </div>
  );
}
