/** Mode présentation : plein écran, une page à la fois sur fond noir ; on peut écrire dessus. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { CSS_UNITS, rotatedSize } from "../../lib/geometry";
import type { Tab } from "../../state/types";
import { GeometryLayer } from "../geometry/GeometryLayer";
import type { Layout } from "./layout";
import { PageView } from "./PageView";
import { setPresenterMode, startPresenting, stopPresenting, usePresenter } from "./presenter";
import { LaserPointer, PresenterBar } from "./PresenterTools";
import { goToPage } from "./viewerEvents";

export function Presentation({ tab }: { tab: Tab }) {
  const t = useT();
  const count = tab.model.pages.length;
  const [index, setIndex] = useState(() => Math.min(tab.view.page, count - 1));
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [hint, setHint] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const mode = usePresenter((s) => s.mode);
  const writing = mode !== "none" && mode !== "laser";
  const indexRef = useRef(index);
  indexRef.current = index;

  const go = useCallback((delta: number | "first" | "last") => {
    setIndex((i) => {
      if (delta === "first") return 0;
      if (delta === "last") return count - 1;
      return Math.max(0, Math.min(count - 1, i + delta));
    });
  }, [count]);

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    const timer = setTimeout(() => setHint(false), 3500);
    rootRef.current?.focus();
    startPresenting(tab.id);
    return () => {
      stopPresenting();
      window.removeEventListener("resize", onResize);
      clearTimeout(timer);
      // En quittant, la vue normale revient sur la page présentée.
      goToPage({ tabId: tab.id, page: indexRef.current });
    };
  }, [tab.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const keys: Record<string, number | "first" | "last"> = {
        ArrowRight: 1,
        ArrowDown: 1,
        PageDown: 1,
        " ": 1,
        Enter: 1,
        ArrowLeft: -1,
        ArrowUp: -1,
        PageUp: -1,
        Backspace: -1,
        Home: "first",
        End: "last",
      };
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tools = { l: "laser", p: "pen", h: "marker", e: "eraser" } as const;
      const tool = tools[e.key.toLowerCase() as keyof typeof tools];
      if (tool && !(tab.locked && tool !== "laser")) {
        e.preventDefault();
        setPresenterMode(tool);
        return;
      }
      const delta = keys[e.key];
      const target = e.target as Element | null;
      // Un bouton garde Espace et Entrée, un instrument de géométrie garde les flèches.
      if (delta === undefined || target?.closest("[data-instrument]") || ((e.key === " " || e.key === "Enter") && target?.closest("button"))) return;
      e.preventDefault();
      go(e.shiftKey && e.key === " " ? -1 : delta);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, tab.locked]);

  // Si des pages disparaissent (annulation), l'index reste valide.
  useLayoutEffect(() => {
    if (index > count - 1) setIndex(Math.max(0, count - 1));
  }, [count, index]);

  const page = tab.model.pages[index];
  if (!page) return null;
  const rotated = rotatedSize(page.width, page.height, page.rotation);
  const zoom = Math.min(size.w / (rotated.w * CSS_UNITS), size.h / (rotated.h * CSS_UNITS));
  const width = Math.round(rotated.w * zoom * CSS_UNITS);
  const height = Math.round(rotated.h * zoom * CSS_UNITS);
  const box = { top: Math.round((size.h - height) / 2), left: Math.round((size.w - width) / 2), width, height };
  const layout: Layout = { boxes: tab.model.pages.map(() => box), rows: [], rowOf: [], width: size.w, height: size.h };

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={t("toolbar.presentation")}
      className="presentation fixed inset-0 z-[60] overflow-hidden bg-black outline-none select-none"
      data-mode={mode}
      onClick={(e) => {
        if (mode !== "none" || (e.target as Element).closest("button, .presenter-bar, [data-instrument]")) return;
        go(e.clientX < size.w / 4 ? -1 : 1);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (mode === "none") go(-1);
      }}
      onWheel={(e) => {
        if (Math.abs(e.deltaY) > 20) go(e.deltaY > 0 ? 1 : -1);
      }}
    >
      <PageView key={page.id} tabId={tab.id} page={page} pageIndex={index} box={box} zoom={zoom} interactive={writing} showForms={false} />
      <GeometryLayer tab={tab} layout={layout} zoom={zoom} visible={[index]} paged />
      {mode === "laser" && <LaserPointer />}
      {hint && (
        <div role="status" className="pointer-events-none absolute top-4 left-1/2 z-[40] -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-[13px] text-white shadow">
          {t("presentation.hint")}
        </div>
      )}
      <PresenterBar tab={tab} index={index} go={go} side={box.left >= 72} />
    </div>
  );
}
