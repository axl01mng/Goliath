/**
 * Visionneuse en défilement continu. Toutes les positions de pages sont calculées, mais seules
 * les pages visibles (et leurs voisines) sont montées : les autres sont libérées.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT, type MessageKey } from "../../i18n";
import { useApp } from "../../state/store";
import type { PageModel, Tab, Tool } from "../../state/types";
import { clampZoom, computeLayout, currentPageIndex, fitZoom, visibleRange, type Layout } from "./layout";
import { PageView } from "./PageView";
import { onGoTo } from "./viewerEvents";

interface Anchor {
  page: number;
  fx: number;
  fy: number;
  /** Position de l'ancre dans la zone visible (pixels). */
  vx: number;
  vy: number;
}

const HINTS: Partial<Record<Tool, MessageKey>> = {
  highlight: "tool.hint.markup",
  underline: "tool.hint.markup",
  strikeout: "tool.hint.markup",
  note: "tool.hint.note",
  ink: "tool.hint.ink",
  rect: "tool.hint.shape",
  ellipse: "tool.hint.shape",
  arrow: "tool.hint.shape",
  text: "tool.hint.text",
  editText: "tool.hint.editText",
};

function anchorAt(layout: Layout, x: number, y: number, vx: number, vy: number): Anchor | null {
  if (layout.boxes.length === 0) return null;
  let page = layout.boxes.findIndex((b) => y < b.top + b.height);
  if (page < 0) page = layout.boxes.length - 1;
  const b = layout.boxes[page];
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

export function Viewer({ tab }: { tab: Tab }) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [scroll, setScroll] = useState({ top: tab.view.scrollTop, left: tab.view.scrollLeft });
  // Dernière position de défilement connue. Quand le document raccourcit, le navigateur ramène
  // scrollTop dans les limites avant que l'ancre soit recalculée : on part donc de cette valeur.
  const lastScroll = useRef({ top: tab.view.scrollTop, left: tab.view.scrollLeft });
  const tool = useApp((s) => s.tool);
  const updateTab = useApp((s) => s.updateTab);
  const pages = tab.model.pages;
  const { fit } = tab.view;
  const fitPageRef = useRef(tab.view.page);
  useEffect(() => {
    fitPageRef.current = tab.view.page;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit]);

  const zoom = clampZoom(fit && size.w ? fitZoom(pages, fit, size.w, size.h, fitPageRef.current) : tab.view.zoom);
  const layout = useMemo(() => computeLayout(pages, zoom, size.w), [pages, zoom, size.w]);
  const forms = useMemo(() => firstOccurrences(pages), [pages]);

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
    el.scrollTop = tab.view.scrollTop;
    el.scrollLeft = tab.view.scrollLeft;
    lastScroll.current = { top: el.scrollTop, left: el.scrollLeft };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, layout]);

  // Conserve le point regardé quand le zoom ou la disposition change.
  const prevLayout = useRef<Layout | null>(null);
  const pendingAnchor = useRef<Anchor | null>(null);
  useLayoutEffect(() => {
    const el = containerRef.current;
    const previous = prevLayout.current;
    prevLayout.current = layout;
    if (!el || !previous || !restored.current) return;
    const sameZoom = previous.boxes.length === layout.boxes.length && previous.boxes[0]?.width === layout.boxes[0]?.width && previous.width === layout.width;
    if (sameZoom && !pendingAnchor.current) return;
    const from = lastScroll.current;
    const anchor = pendingAnchor.current ?? anchorAt(previous, from.left + el.clientWidth / 2, from.top + 8, el.clientWidth / 2, 8);
    pendingAnchor.current = null;
    if (!anchor) return;
    const b = layout.boxes[Math.min(anchor.page, layout.boxes.length - 1)];
    if (!b) return;
    el.scrollTop = b.top + anchor.fy * b.height - anchor.vy;
    el.scrollLeft = b.left + anchor.fx * b.width - anchor.vx;
    lastScroll.current = { top: el.scrollTop, left: el.scrollLeft };
    setScroll({ top: el.scrollTop, left: el.scrollLeft });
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
      const current = currentPageIndex(layout.boxes, el.scrollTop, el.clientHeight);
      const app = useApp.getState();
      const live = app.tabs.find((x) => x.id === tab.id);
      if (live && live.view.page !== current) app.updateTab(tab.id, (x) => ({ view: { ...x.view, page: current } }));
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        const node = containerRef.current;
        if (!node) return;
        useApp.getState().updateTab(tab.id, (x) => ({ view: { ...x.view, scrollTop: node.scrollTop, scrollLeft: node.scrollLeft } }));
      }, 250);
    });
  }, [layout, tab.id]);

  useEffect(() => () => clearTimeout(saveTimer.current), []);

  // Ctrl + molette (ou pincement sur pavé tactile) : zoom centré sur le pointeur.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const app = useApp.getState();
      const live = app.tabs.find((x) => x.id === tab.id);
      if (!live) return;
      const rect = el.getBoundingClientRect();
      const vx = e.clientX - rect.left;
      const vy = e.clientY - rect.top;
      const lay = prevLayout.current;
      if (lay) pendingAnchor.current = anchorAt(lay, el.scrollLeft + vx, el.scrollTop + vy, vx, vy);
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const next = clampZoom(live.view.zoom * Math.exp(-delta * 0.0025));
      app.updateTab(tab.id, (x) => ({ view: { ...x.view, zoom: Math.round(next * 1000) / 1000, fit: null } }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [tab.id]);

  // Navigation demandée (miniatures, sommaire, saisie du numéro de page, recherche).
  useEffect(
    () =>
      onGoTo((request) => {
        if (request.tabId !== tab.id) return;
        const el = containerRef.current;
        const box = layout.boxes[request.page];
        if (!el || !box) return;
        el.scrollTop = box.top - 8 + (request.fraction ?? 0) * box.height;
        useApp.getState().updateTab(tab.id, (x) => ({ view: { ...x.view, page: request.page } }));
      }),
    [layout, tab.id],
  );

  // Recherche : amène la page du résultat courant dans la vue.
  const revealToken = useApp((s) => s.search.revealToken);
  useEffect(() => {
    const { search } = useApp.getState();
    const match = search.matches[search.current];
    const el = containerRef.current;
    if (!match || !el) return;
    const box = layout.boxes[match.page];
    if (!box) return;
    if (box.top > el.scrollTop + el.clientHeight - 40 || box.top + box.height < el.scrollTop + 40) {
      el.scrollTop = box.top - 8;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealToken]);

  const [first, last] = visibleRange(layout.boxes, scroll.top, size.h || 800, 1);
  const visible: number[] = [];
  for (let i = first; i <= last; i++) visible.push(i);
  const hint = HINTS[tool];

  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      <div
        ref={containerRef}
        className="viewer scroll-thin absolute inset-0 overflow-auto outline-none"
        tabIndex={0}
        role="document"
        aria-label={tab.title}
        onScroll={onScroll}
      >
        <div style={{ position: "relative", width: layout.width, height: layout.height }}>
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
        </div>
      </div>
      {hint && !tab.encrypted && (
        <div
          role="status"
          className="pointer-events-none absolute top-3 left-1/2 z-20 max-w-[min(640px,90%)] -translate-x-1/2 rounded-lg bg-gray-900/85 px-3 py-2 text-center text-[12px] leading-snug text-white shadow-lg backdrop-blur"
        >
          {t(hint)}
        </div>
      )}
    </div>
  );
}
