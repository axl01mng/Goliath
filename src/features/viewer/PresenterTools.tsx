/** Barre d'outils d'une présentation, et pointeur lumineux. */
import { ChevronLeft, ChevronRight, DraftingCompass, Eraser, Highlighter, Pen, Redo2, SquarePlus, Target, Trash2, TriangleRight, Ruler, Undo2, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useT } from "../../i18n";
import { useApp } from "../../state/store";
import type { Tab } from "../../state/types";
import { cx } from "../../components/ui";
import { ProtractorIcon } from "../geometry/ProtractorIcon";
import { toggleInstrument, useGeometry } from "../geometry/store";
import type { InstrumentKind } from "../geometry/instruments";
import { togglePresentation } from "../system/commands";
import { addBoard, clearNotes, PEN_COLORS, PEN_WIDTHS, setPresenterMode, setPresenterPen, usePresenter, type PresenterMode } from "./presenter";

const TRAIL_MS = 450;

/** Point rouge qui suit la souris ou le doigt, avec une courte traînée. Rien n'est écrit. */
export function LaserPointer() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const ratio = window.devicePixelRatio || 1;
    const trail: { x: number; y: number; at: number }[] = [];
    let frame = 0;
    let here: { x: number; y: number } | null = null;
    const fit = () => {
      canvas.width = window.innerWidth * ratio;
      canvas.height = window.innerHeight * ratio;
    };
    const draw = () => {
      frame = 0;
      const now = performance.now();
      while (trail.length && now - trail[0].at > TRAIL_MS) trail.shift();
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.lineCap = "round";
      for (let i = 1; i < trail.length; i++) {
        const life = 1 - (now - trail[i].at) / TRAIL_MS;
        ctx.strokeStyle = `rgba(239,68,68,${0.65 * life})`;
        ctx.lineWidth = 2 + 8 * life;
        ctx.beginPath();
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();
      }
      if (here) {
        const glow = ctx.createRadialGradient(here.x, here.y, 0, here.x, here.y, 22);
        glow.addColorStop(0, "rgba(255,255,255,1)");
        glow.addColorStop(0.18, "rgba(255,70,70,1)");
        glow.addColorStop(0.35, "rgba(239,30,30,.75)");
        glow.addColorStop(1, "rgba(239,30,30,0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(here.x, here.y, 22, 0, 2 * Math.PI);
        ctx.fill();
      }
      if (trail.length) frame = requestAnimationFrame(draw);
    };
    const wake = () => {
      frame ||= requestAnimationFrame(draw);
    };
    const onMove = (e: PointerEvent) => {
      const over = !!(e.target as Element | null)?.closest?.(".presenter-bar");
      here = over ? null : { x: e.clientX, y: e.clientY };
      if (here) trail.push({ ...here, at: performance.now() });
      wake();
    };
    const onAway = () => {
      here = null;
      wake();
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") onAway();
    };
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerdown", onMove);
    window.addEventListener("pointerup", onUp);
    document.documentElement.addEventListener("pointerleave", onAway);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", fit);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onMove);
      window.removeEventListener("pointerup", onUp);
      document.documentElement.removeEventListener("pointerleave", onAway);
    };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 z-[30] h-full w-full" />;
}

const INSTRUMENT_BUTTONS: { kind: InstrumentKind; label: "geo.ruler" | "geo.square" | "geo.protractor" | "geo.compass"; icon: ReactNode }[] = [
  { kind: "ruler", label: "geo.ruler", icon: <Ruler size={20} /> },
  { kind: "square", label: "geo.square", icon: <TriangleRight size={20} /> },
  { kind: "protractor", label: "geo.protractor", icon: <ProtractorIcon size={20} /> },
  { kind: "compass", label: "geo.compass", icon: <DraftingCompass size={20} /> },
];

function Tool({ label, active, children, ...props }: { label: string; active?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      {...props}
      className={cx("presenter-tool flex shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-30", active ? "bg-white text-gray-900" : "text-white hover:bg-white/15 disabled:hover:bg-transparent")}
    >
      {children}
    </button>
  );
}

const Gap = () => <span className="presenter-gap shrink-0 bg-white/25" aria-hidden="true" />;

/** `side` : barre verticale, dans la marge à gauche de la page. */
export function PresenterBar({ tab, index, go, side }: { tab: Tab; index: number; go: (delta: number) => void; side: boolean }) {
  const t = useT();
  const { mode, color, width } = usePresenter();
  const instruments = useGeometry((s) => s.list);
  const count = tab.model.pages.length;
  const page = tab.model.pages[index];
  const locked = tab.locked;
  const canUndo = useApp((s) => (s.tabs.find((x) => x.id === tab.id)?.past.length ?? 0) > 0);
  const canRedo = useApp((s) => (s.tabs.find((x) => x.id === tab.id)?.future.length ?? 0) > 0);
  const pick = (m: PresenterMode) => () => setPresenterMode(m);
  const board = () => {
    addBoard(tab.id, index);
    go(1);
  };
  return (
    <div
      role="toolbar"
      aria-label={t("presentation.tools")}
      data-busy={mode !== "none" || undefined}
      data-side={side || undefined}
      className="presenter-bar absolute z-[40] flex items-center gap-2"
    >
      {mode === "pen" && (
        <div role="group" aria-label={t("presentation.pen")} className="presenter-group flex items-center gap-1.5 rounded-xl bg-gray-900/90 p-2 shadow-lg ring-1 ring-white/20">
          {PEN_COLORS.map((c, i) => (
            <button
              key={c}
              type="button"
              aria-label={t(`presentation.color${i}` as "presentation.color0")}
              title={t(`presentation.color${i}` as "presentation.color0")}
              aria-pressed={c === color}
              onClick={() => setPresenterPen({ color: c })}
              className={cx("h-9 w-9 rounded-full border-2 border-white/60", c === color && "ring-3 ring-white ring-offset-2 ring-offset-gray-900")}
              style={{ background: c }}
            />
          ))}
          <Gap />
          {PEN_WIDTHS.map((w, i) => (
            <button
              key={w}
              type="button"
              aria-label={t(`presentation.width${i}` as "presentation.width0")}
              title={t(`presentation.width${i}` as "presentation.width0")}
              aria-pressed={w === width}
              onClick={() => setPresenterPen({ width: w })}
              className={cx("flex h-9 w-9 items-center justify-center rounded-lg", w === width ? "bg-white" : "hover:bg-white/15")}
            >
              <span className={cx("rounded-full", w === width ? "bg-gray-900" : "bg-white")} style={{ width: 4 + w * 1.8, height: 4 + w * 1.8 }} />
            </button>
          ))}
        </div>
      )}
      <div className="presenter-group flex max-h-full max-w-full items-center gap-0.5 overflow-auto rounded-xl bg-gray-900/90 p-1 shadow-lg ring-1 ring-white/20">
        <Tool label={t("toolbar.prevPage")} disabled={index <= 0} onClick={() => go(-1)}>
          <ChevronLeft size={22} />
        </Tool>
        <span aria-live="polite" aria-label={t("status.page", { i: index + 1, n: count })} className="min-w-11 px-1 text-center text-[13px] whitespace-nowrap text-white tabular-nums">
          {index + 1} / {count}
        </span>
        <Tool label={t("toolbar.nextPage")} disabled={index >= count - 1} onClick={() => go(1)}>
          <ChevronRight size={22} />
        </Tool>
        <Gap />
        <Tool label={t("presentation.laser")} active={mode === "laser"} onClick={pick("laser")}>
          <Target size={20} />
        </Tool>
        <Tool label={t("presentation.pen")} active={mode === "pen"} disabled={locked} onClick={pick("pen")}>
          <Pen size={20} />
        </Tool>
        <Tool label={t("presentation.marker")} active={mode === "marker"} disabled={locked} onClick={pick("marker")}>
          <Highlighter size={20} />
        </Tool>
        <Tool label={t("tool.eraser")} active={mode === "eraser"} disabled={locked} onClick={pick("eraser")}>
          <Eraser size={20} />
        </Tool>
        <Tool label={t("toolbar.undo")} disabled={locked || !canUndo} onClick={() => useApp.getState().undo(tab.id)}>
          <Undo2 size={20} />
        </Tool>
        <Tool label={t("toolbar.redo")} disabled={locked || !canRedo} onClick={() => useApp.getState().redo(tab.id)}>
          <Redo2 size={20} />
        </Tool>
        <Tool label={t("presentation.clear")} disabled={locked} onClick={() => page && clearNotes(tab.id, page.id)}>
          <Trash2 size={20} />
        </Tool>
        <Gap />
        {INSTRUMENT_BUTTONS.map(({ kind, label, icon }) => (
          <Tool
            key={kind}
            label={t(label)}
            active={instruments.some((i) => i.tabId === tab.id && i.kind === kind && i.pageId === page?.id)}
            disabled={locked}
            onClick={() => {
              if (mode !== "pen" && mode !== "marker") setPresenterMode("pen");
              toggleInstrument(tab.id, kind);
            }}
          >
            {icon}
          </Tool>
        ))}
        <Gap />
        <Tool label={t("presentation.board")} disabled={locked} onClick={board}>
          <SquarePlus size={20} />
        </Tool>
        <Tool label={t("presentation.exit")} onClick={() => void togglePresentation(false)}>
          <X size={20} />
        </Tool>
      </div>
    </div>
  );
}
