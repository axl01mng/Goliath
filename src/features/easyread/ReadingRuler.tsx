/**
 * Règle de lecture : une bande claire suit le pointeur, le reste du document est assombri. Elle
 * laisse passer les clics, sauf ses propres boutons : tous les outils restent utilisables.
 */
import { Minus, Plus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { IconButton } from "../../components/ui";
import { useT } from "../../i18n";
import { usePrefs } from "../../state/prefs";
import { shortcutLabel } from "../system/shortcuts";
import { onMoveRuler } from "./ruler";
import { clampRuler, RULER_HEIGHTS } from "./style";

export function ReadingRuler() {
  const on = usePrefs((s) => s.readingRuler);
  return on ? <Ruler /> : null;
}

function Ruler() {
  const t = useT();
  const height = usePrefs((s) => s.rulerHeight);
  const set = usePrefs((s) => s.set);
  const area = useRef<HTMLDivElement>(null);
  const band = useRef<HTMLDivElement>(null);
  /** Milieu de la bande, depuis le haut de la zone. */
  const middle = useRef<number | null>(null);

  const place = () => {
    const el = area.current;
    const strip = band.current;
    if (!el || !strip) return;
    const room = el.clientHeight;
    const wanted = middle.current ?? room / 3;
    const top = Math.min(Math.max(0, wanted - strip.offsetHeight / 2), Math.max(0, room - strip.offsetHeight));
    strip.style.transform = `translateY(${top}px)`;
  };

  useLayoutEffect(place, [height]);

  useEffect(() => {
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      const box = area.current?.getBoundingClientRect();
      if (!box || e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) return;
      // Sur les boutons de la règle, la bande ne bouge pas : ils ne fuient pas sous le pointeur.
      if ((e.target as Element | null)?.closest?.(".reading-ruler-tools")) return;
      middle.current = e.clientY - box.top;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const offMove = onMoveRuler((direction) => {
      const el = area.current;
      const strip = band.current;
      if (!el || !strip) return;
      const half = strip.offsetHeight / 2;
      const from = Math.min(Math.max(half, middle.current ?? el.clientHeight / 3), el.clientHeight - half);
      middle.current = from + direction * strip.offsetHeight * 0.6;
      place();
    });
    const observer = new ResizeObserver(place);
    if (area.current) observer.observe(area.current);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      offMove();
      observer.disconnect();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onMove);
    };
  }, []);

  const resize = (delta: number) => set({ rulerHeight: clampRuler(height + delta) });
  return (
    <div ref={area} className="reading-ruler pointer-events-none absolute inset-0 z-20 overflow-hidden">
      <div ref={band} className="reading-ruler-band" style={{ height }}>
        <div role="toolbar" aria-label={t("ruler.title")} className="reading-ruler-tools pointer-events-auto absolute top-1/2 right-5 flex -translate-y-1/2 rounded-lg border border-[var(--panel-border)] bg-[var(--panel-bg)] shadow-md">
          <IconButton label={t("ruler.smaller")} className="!h-7 !min-w-7" disabled={height <= RULER_HEIGHTS.min} onClick={() => resize(-RULER_HEIGHTS.step)}>
            <Minus size={14} />
          </IconButton>
          <IconButton label={t("ruler.taller")} className="!h-7 !min-w-7" disabled={height >= RULER_HEIGHTS.max} onClick={() => resize(RULER_HEIGHTS.step)}>
            <Plus size={14} />
          </IconButton>
          <IconButton label={t("ruler.close")} shortcut={shortcutLabel("reading_ruler")} className="!h-7 !min-w-7" onClick={() => set({ readingRuler: false })}>
            <X size={14} />
          </IconButton>
        </div>
      </div>
    </div>
  );
}
