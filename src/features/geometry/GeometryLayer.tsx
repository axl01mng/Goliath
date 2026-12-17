/**
 * Calque des instruments de géométrie, au-dessus des pages : ils peuvent ainsi dépasser de la
 * feuille, comme de vrais. Le corps se fait glisser ; près d'un bord, le stylo passe au travers et
 * suit le bord.
 */
import { RotateCw, X } from "lucide-react";
import { memo, useMemo, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { useT, type MessageKey } from "../../i18n";
import { baseToDisplay, baseToDisplayMatrix, CSS_UNITS, displayToBase } from "../../lib/geometry";
import { toolStyle, useApp } from "../../state/store";
import type { PageModel, Point, Tab } from "../../state/types";
import type { Layout, PageBox } from "../viewer/layout";
import { beginGesture, drawCircle, type Part, type Place } from "./gestures";
import { CM, COMPASS, fromLocal, headUp, inside, INSTRUMENTS, MM, RULER, shortSide, type Instrument, type InstrumentKind } from "./instruments";
import { closeInstrument, GUIDED_TOOLS, setInstrument, useGeometry } from "./store";

const NAMES: Record<InstrumentKind, MessageKey> = { ruler: "geo.ruler", square: "geo.square", protractor: "geo.protractor", compass: "geo.compass" };
/** Bande le long des bords, en pixels, que le stylo traverse. */
const STRIP = 12;

interface Sheet {
  page: PageModel;
  box: PageBox;
}

interface Props {
  tab: Tab;
  layout: Layout;
  zoom: number;
  /** Pages affichées. */
  visible: number[];
  /** Page par page : les autres pages sont cachées. */
  paged: boolean;
}

export function GeometryLayer({ tab, layout, zoom, visible, paged }: Props) {
  const list = useGeometry((s) => s.list);
  const mine = useMemo(() => list.filter((i) => i.tabId === tab.id), [list, tab.id]);
  const root = useRef<HTMLDivElement>(null);
  const live = useRef({ tab, layout, zoom, visible });
  live.current = { tab, layout, zoom, visible };
  if (!mine.length) return null;
  const scale = zoom * CSS_UNITS;
  const sheetOf = (pageId: string): Sheet | null => {
    const index = tab.model.pages.findIndex((p) => p.id === pageId);
    const box = layout.boxes[index];
    return box && (!paged || visible.includes(index)) ? { page: tab.model.pages[index], box } : null;
  };
  return (
    <div ref={root} className="geometry-layer">
      {INSTRUMENTS.map((kind) => {
        const order = mine.findIndex((i) => i.kind === kind);
        const i = mine[order];
        const sheet = i && sheetOf(i.pageId);
        return sheet ? <Piece key={kind} i={i} order={order} scale={scale} sheet={sheet} root={root} live={live} /> : null;
      })}
      <Overlay sheetOf={sheetOf} scale={scale} order={mine.length} />
    </div>
  );
}

const onSheet = ({ page, box }: Sheet, scale: number) => ({
  left: box.left,
  top: box.top,
  transform: `matrix(${baseToDisplayMatrix(page.width, page.height, page.rotation, scale).join(",")})`,
});

/** Arc en cours et mesure affichée. */
function Overlay({ sheetOf, scale, order }: { sheetOf: (pageId: string) => Sheet | null; scale: number; order: number }) {
  const arc = useGeometry((s) => s.arc);
  const readout = useGeometry((s) => s.readout);
  const arcSheet = arc && sheetOf(arc.pageId);
  const sheet = readout && sheetOf(readout.pageId);
  const at = sheet && baseToDisplay(readout.at, sheet.page.width, sheet.page.height, sheet.page.rotation);
  const pen = toolStyle("ink");
  return (
    <>
      {arcSheet && (
        <div className="geometry-sheet" style={{ ...onSheet(arcSheet, scale), zIndex: order }}>
          <svg width="1" height="1" aria-hidden="true">
            <path d={`M${arc.points.map((p) => `${p.x} ${p.y}`).join("L")}`} fill="none" stroke={pen.color} strokeWidth={pen.width} opacity={pen.opacity} strokeLinecap="round" />
          </svg>
        </div>
      )}
      {at && (
        <div className="geometry-readout" style={{ left: sheet.box.left + at.x * scale, top: sheet.box.top + at.y * scale, zIndex: order + 1 }}>
          {readout.dot && <i />}
          {readout.text && <span role="status">{readout.text}</span>}
        </div>
      )}
    </>
  );
}

interface PieceProps {
  i: Instrument;
  order: number;
  scale: number;
  sheet: Sheet;
  root: RefObject<HTMLDivElement | null>;
  live: RefObject<{ tab: Tab; layout: Layout; zoom: number; visible: number[] }>;
}

function Piece({ i, order, scale, sheet, root, live }: PieceProps) {
  const t = useT();
  const guided = useApp((s) => GUIDED_TOOLS.includes(s.tool));
  const name = t(NAMES[i.kind]);

  /** Page de l'instrument telle qu'elle est affichée à l'instant. */
  const place = (): Place => {
    const { tab, layout, zoom, visible } = live.current!;
    const s = zoom * CSS_UNITS;
    const index = tab.model.pages.findIndex((p) => p.id === i.pageId);
    const page = tab.model.pages[index] ?? sheet.page;
    const box = layout.boxes[index] ?? sheet.box;
    return {
      scale: s,
      rotation: page.rotation,
      toBase(clientX, clientY) {
        const r = root.current!.getBoundingClientRect();
        return displayToBase({ x: (clientX - r.left - box.left) / s, y: (clientY - r.top - box.top) / s }, page.width, page.height, page.rotation);
      },
      drop(moved) {
        const content = (p: Point) => {
          const d = baseToDisplay(p, page.width, page.height, page.rotation);
          return { x: box.left + d.x * s, y: box.top + d.y * s };
        };
        const middle = content(fromLocal(moved, inside(moved)));
        const target = visible.find((k) => {
          const b = layout.boxes[k];
          return b && middle.x >= b.left && middle.x <= b.left + b.width && middle.y >= b.top && middle.y <= b.top + b.height;
        });
        const next = target === undefined ? undefined : tab.model.pages[target];
        if (!next || next.id === moved.pageId) return moved;
        const origin = content(moved);
        const b = layout.boxes[target!];
        const p = displayToBase({ x: (origin.x - b.left) / s, y: (origin.y - b.top) / s }, next.width, next.height, next.rotation);
        return { ...moved, ...p, pageId: next.id, angle: moved.angle + page.rotation - next.rotation };
      },
    };
  };

  const grab = (part: Part) => (e: ReactPointerEvent<SVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    // La main qui écrit se pose parfois sur l'instrument : elle ne l'emporte pas.
    if (e.pointerType === "touch" && (document.documentElement.dataset.pen === "near" || Math.max(e.width, e.height) > 60)) return;
    e.currentTarget.closest<SVGElement>("[data-instrument]")?.focus({ preventScroll: true });
    beginGesture(e.nativeEvent, part, i, place);
  };

  const close = () => {
    closeInstrument(i.tabId, i.kind);
    (document.querySelector<HTMLElement>(".presentation") ?? document.querySelector<HTMLElement>(".viewer"))?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey) return;
    const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (arrow && (e.ctrlKey || e.metaKey)) {
      const [x, y] = arrow;
      if (i.kind === "compass" && y) setInstrument({ ...i, size: Math.min(COMPASS.max, Math.max(COMPASS.min, i.size - y * MM)) });
      else setInstrument(headUp({ ...i, angle: i.angle + x + y }, sheet.page.rotation));
    } else if (arrow) {
      const step = e.shiftKey ? CM : MM;
      const { page } = sheet;
      const zero = displayToBase({ x: 0, y: 0 }, page.width, page.height, page.rotation);
      const d = displayToBase({ x: arrow[0] * step, y: arrow[1] * step }, page.width, page.height, page.rotation);
      setInstrument({ ...i, x: i.x + d.x - zero.x, y: i.y + d.y - zero.y });
    } else if (e.key === "Delete" || e.key === "Backspace") close();
    else if (e.key === "Enter" && i.kind === "compass") drawCircle(i);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const strip = guided ? STRIP / scale : 0;
  const body = { grab, scale, strip, size: i.size, fine: MM * scale > 2.2 };
  const shape =
    i.kind === "ruler" ? <RulerShape {...body} /> : i.kind === "square" ? <SquareShape {...body} /> : i.kind === "protractor" ? <ProtractorShape {...body} /> : <CompassShape {...body} flip={i.flip} />;
  const [turn, shut] = handles(i);
  const radius = Math.min(13 / scale, 0.55 * CM);
  /** Les icônes restent droites quand l'instrument tourne. */
  const upright = -i.angle - sheet.page.rotation;
  return (
    <div className="geometry-sheet" style={{ ...onSheet(sheet, scale), zIndex: order }}>
      <svg width="1" height="1">
        <g
          data-instrument={i.kind}
          role="application"
          aria-label={`${name}. ${t(i.kind === "compass" ? "geo.keysCompass" : "geo.keys")}`}
          tabIndex={0}
          className="geometry-piece"
          transform={`translate(${i.x} ${i.y}) rotate(${i.angle})`}
          onKeyDown={onKeyDown}
        >
          {shape}
          {turn && (
            <Handle at={turn} radius={radius} upright={upright} label={t("geo.turn")} part="turn" onPointerDown={grab("turn")}>
              <RotateCw x={turn.x - radius * 0.62} y={turn.y - radius * 0.62} width={radius * 1.24} height={radius * 1.24} />
            </Handle>
          )}
          <Handle at={shut} radius={radius} upright={upright} label={t("geo.close", { name })} part="close" onPointerDown={(e) => e.stopPropagation()} onClick={close}>
            <X x={shut.x - radius * 0.62} y={shut.y - radius * 0.62} width={radius * 1.24} height={radius * 1.24} />
          </Handle>
        </g>
      </svg>
    </div>
  );
}

/** Emplacement des boutons « tourner » et « ranger ». */
function handles({ kind, size, flip }: Instrument): [Point | null, Point] {
  switch (kind) {
    case "ruler":
      return [{ x: size - 0.7 * CM, y: RULER.height - 0.8 * CM }, { x: 0.7 * CM, y: RULER.height - 0.8 * CM }];
    case "square": {
      const r = inradius(size);
      return [{ x: r * 1.55, y: -r * 0.9 }, { x: r * 0.9, y: -r * 0.9 }];
    }
    case "protractor":
      return [{ x: -0.16 * size, y: -0.3 * size }, { x: 0.16 * size, y: -0.3 * size }];
    case "compass": {
      const top = headOf(size, flip);
      return flip ? [null, { x: top.x - 1.2 * CM, y: top.y + 0.6 * CM }] : [null, { x: top.x + 1.2 * CM, y: top.y - 0.6 * CM }];
    }
  }
}

function Handle({ at, radius, upright, label, part, children, ...on }: { at: Point; radius: number; upright: number; label: string; part: string; children: React.ReactNode; onPointerDown: (e: ReactPointerEvent<SVGElement>) => void; onClick?: () => void }) {
  return (
    <g className="geometry-handle" role="button" aria-label={label} data-part={part} {...on}>
      <title>{label}</title>
      <circle className="target" cx={at.x} cy={at.y} r={radius * 1.35} />
      <circle cx={at.x} cy={at.y} r={radius} />
      <g transform={`rotate(${upright} ${at.x} ${at.y})`}>{children}</g>
    </g>
  );
}

// ---------------------------------------------------------------------------------------------
// Dessin des instruments
// ---------------------------------------------------------------------------------------------

interface ShapeProps {
  size: number;
  scale: number;
  strip: number;
  /** Assez grand à l'écran pour montrer les millimètres et les degrés. */
  fine: boolean;
  grab: (part: Part) => (e: ReactPointerEvent<SVGElement>) => void;
}

const tickLength = (k: number) => (k % 10 === 0 ? 5.5 : k % 5 === 0 ? 4 : 2.5) * MM;

/** Millimètres `from` à `to`, vers le bas (`down`), le haut, ou la droite. */
function ticks(from: number, to: number, fine: boolean, line: (at: number, length: number, k: number) => string): string {
  let d = "";
  for (let k = from; k <= to; k++) if (fine || k % 5 === 0) d += line(k * MM, tickLength(k), k);
  return d;
}

const RulerMarks = memo(function RulerMarks({ size, fine }: { size: number; fine: boolean }) {
  const n = Math.round(size / CM);
  return (
    <>
      <path className="geometry-ticks" d={ticks(0, n * 10, fine, (x, l) => `M${x} 0v${l}`)} />
      {Array.from({ length: n + 1 }, (_, k) => (
        <text key={k} x={k * CM} y={5.5 * MM + 9.5} textAnchor="middle">
          {k}
        </text>
      ))}
      <text className="small" x={0.5 * CM} y={5.5 * MM + 9.5} textAnchor="middle">
        cm
      </text>
    </>
  );
});

function RulerShape({ size, strip, fine, grab }: ShapeProps) {
  const gap = Math.min(strip, RULER.height / 4);
  const [x, w] = [-RULER.margin, size + 2 * RULER.margin];
  return (
    <>
      <rect className="geometry-body" x={x} y={0} width={w} height={RULER.height} />
      <RulerMarks size={size} fine={fine} />
      <rect className="geometry-grab" data-part="body" x={x} y={gap} width={w} height={RULER.height - 2 * gap} onPointerDown={grab("body")} />
    </>
  );
}

/** Rayon du cercle inscrit dans l'équerre. */
const inradius = (size: number) => (size + shortSide(size) - Math.hypot(size, shortSide(size))) / 2;

/** Équerre réduite, à `gap` de chaque bord. */
function insetSquare(size: number, gap: number): string {
  const r = inradius(size);
  const k = Math.max(0, 1 - gap / r);
  const at = (x: number, y: number) => `${r + (x - r) * k} ${-r + (y + r) * k}`;
  return `M${at(0, 0)}L${at(size, 0)}L${at(0, -shortSide(size))}Z`;
}

const SquareMarks = memo(function SquareMarks({ size, fine }: { size: number; fine: boolean }) {
  const [long, short] = [Math.floor(size / CM), Math.floor(shortSide(size) / CM)];
  const slope = shortSide(size) / size;
  return (
    <>
      <path
        className="geometry-ticks"
        d={
          ticks(7, long * 10, fine, (x, l) => (l < (size - x) * slope ? `M${x} 0v${-l}` : "")) +
          ticks(7, short * 10, fine, (y, l) => (l < (shortSide(size) - y) / slope ? `M0 ${-y}h${l}` : ""))
        }
      />
      {Array.from({ length: long - 2 }, (_, k) => k + 1).map((k) => (
        <text key={`x${k}`} x={k * CM} y={-5.5 * MM - 3.5} textAnchor="middle">
          {k}
        </text>
      ))}
      {Array.from({ length: Math.max(0, short - 2) }, (_, k) => k + 2).map((k) => (
        <text key={`y${k}`} x={5.5 * MM + 3} y={-k * CM + 3.2}>
          {k}
        </text>
      ))}
    </>
  );
});

function SquareShape({ size, strip, fine, grab }: ShapeProps) {
  const r = inradius(size);
  return (
    <>
      <path className="geometry-body" fillRule="evenodd" d={`${insetSquare(size, 0)}${insetSquare(size, 0.62 * r)}`} />
      <SquareMarks size={size} fine={fine} />
      <path className="geometry-grab" data-part="body" d={insetSquare(size, Math.min(strip, r * 0.4))} onPointerDown={grab("body")} />
    </>
  );
}

const ProtractorMarks = memo(function ProtractorMarks({ size, fine }: { size: number; fine: boolean }) {
  const polar = (a: number, r: number) => `${r * Math.cos((a * Math.PI) / 180)} ${-r * Math.sin((a * Math.PI) / 180)}`;
  let rim = "";
  for (let a = 0; a <= 180; a++) if (fine || a % 5 === 0) rim += `M${polar(a, size)}L${polar(a, size - (a % 10 === 0 ? 4.5 : a % 5 === 0 ? 3.2 : 2) * MM)}`;
  const tens = Array.from({ length: 19 }, (_, k) => k * 10);
  const rays = tens.filter((a) => a % 90).map((a) => `M${polar(a, size * 0.42)}L${polar(a, size - 13 * MM)}`);
  // Les graduations extrêmes sont relevées : elles déborderaient du bord droit.
  const number = (a: number, r: number, value: number, small: boolean) => {
    const shown = a === 0 ? 3 : a === 180 ? 177 : a;
    const [x, y] = polar(shown, r).split(" ");
    return (
      <text key={`${r}-${a}`} className={small ? "small" : "medium"} textAnchor="middle" transform={`translate(${x} ${y}) rotate(${90 - shown})`} y={2}>
        {value}
      </text>
    );
  };
  return (
    <>
      <path className="geometry-ticks" d={rim} />
      <path className="geometry-rays" d={`${rays.join("")}M${polar(90, size * 0.14)}L${polar(90, size - 13 * MM)}`} />
      <path className="geometry-ticks" d={`M0 0V${-0.14 * size}M${-0.07 * size} 0A${0.07 * size} ${0.07 * size} 0 0 1 ${0.07 * size} 0`} />
      {tens.map((a) => number(a, size - 7 * MM, a, false))}
      {tens.map((a) => number(a, size - 10.8 * MM, 180 - a, true))}
    </>
  );
});

function ProtractorShape({ size, strip, fine, grab }: ShapeProps) {
  const gap = Math.min(strip, size / 4);
  const r = size - gap;
  const x = Math.sqrt(r * r - gap * gap);
  return (
    <>
      <path className="geometry-body" d={`M${-size} 0A${size} ${size} 0 0 1 ${size} 0Z`} />
      <ProtractorMarks size={size} fine={fine} />
      <path className="geometry-grab" data-part="body" d={`M${-x} ${-gap}A${r} ${r} 0 0 1 ${x} ${-gap}Z`} onPointerDown={grab("body")} />
    </>
  );
}

/** Tête du compas, au-dessus du milieu de ses deux pointes (ou au-dessous, retourné). */
function headOf(size: number, flip = false): Point {
  const leg = Math.max(7 * CM, size * 0.75);
  return { x: size / 2, y: (flip ? 1 : -1) * Math.sqrt(leg * leg - (size * size) / 4) };
}

function CompassShape({ size, scale, grab, flip }: ShapeProps & { flip?: boolean }) {
  const t = useT();
  const color = useApp(() => toolStyle("ink").color);
  const top = headOf(size, flip);
  const stem = flip ? -CM : CM;
  const leg = (x: number, from: number, to: number) => `M${x + (top.x - x) * from} ${top.y * from}L${x + (top.x - x) * to} ${top.y * to}`;
  const touch = Math.min(20 / scale, 0.9 * CM);
  const ring = Math.min(7 / scale, 0.3 * CM);
  return (
    <>
      <path className="geometry-leg" d={`${leg(0, 0.14, 1)}${leg(size, 0.2, 1)}`} />
      <path className="geometry-needle" d={leg(0, 0, 0.15)} />
      <path d={leg(size, 0.07, 0.24)} fill="none" stroke="#f1c27d" strokeWidth={5.5} />
      <path d={leg(size, 0, 0.08)} fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
      <path className="geometry-leg thin" d={`M${top.x} ${top.y}v${-0.9 * stem}`} />
      <path className="geometry-grab line" data-part="body" d={`${leg(0, 0, 0.85)}${leg(size, 0.2, 0.85)}`} strokeWidth={Math.min(22 / scale, CM)} onPointerDown={grab("body")} />
      <g className="geometry-point" onPointerDown={grab("body")}>
        <title>{t("geo.needle")}</title>
        <circle className="target" r={touch} />
        <circle className="ring" r={ring} />
      </g>
      <g className="geometry-point" data-part="tip" onPointerDown={grab("tip")}>
        <title>{t("geo.open")}</title>
        <circle className="target" cx={size} r={touch} />
        <circle className="ring" cx={size} r={ring} style={{ stroke: color }} />
      </g>
      <g className="geometry-head" data-part="head" role="button" aria-label={t("geo.draw")} onPointerDown={grab("head")}>
        <title>{t("geo.draw")}</title>
        <circle className="target" cx={top.x} cy={top.y - 0.35 * stem} r={Math.max(touch, 0.9 * CM)} />
        <circle cx={top.x} cy={top.y} r={0.48 * CM} />
        <circle className="dot" cx={top.x} cy={top.y} r={0.16 * CM} />
      </g>
    </>
  );
}
