/** Gestes sur les instruments : déplacer, tourner, écarter le compas et tracer un arc. */
import { t } from "../../i18n";
import { getTab, toolStyle } from "../../state/store";
import type { Point, Rotation } from "../../state/types";
import { addAnnotation, newAnnotationBase } from "../annotations/actions";
import { anchorPoints, angleDelta, arcPoints, bearing, CM, COMPASS, headUp, magnetAngle, MM, nearestAnchor, settle, tilt, twoFingers, type Instrument } from "./instruments";
import { decimalMark, findInstrument, raiseInstrument, setInstrument, setReadout, useGeometry } from "./store";

export type Part = "body" | "turn" | "tip" | "head";

/** Page affichée sous l'instrument, au moment de chaque événement. */
export interface Place {
  toBase(clientX: number, clientY: number): Point;
  /** Pixels par point. */
  scale: number;
  rotation: Rotation;
  /** Rattache l'instrument à la page où il vient d'être posé. */
  drop(i: Instrument): Instrument;
}

/** Distance d'attraction, en pixels. */
const MAGNET = 8;
/** Au-delà, le compas referme le cercle. */
const CLOSE_AT = 350;

export const radiusText = (size: number) => t("geo.radius", { r: (size / CM).toFixed(1).replace(".", decimalMark()) });

let active: { kind: Instrument["kind"]; part: Part; join(id: number, p: Point): void; cancel(): void } | null = null;
let lastTap = 0;

function drawArc(i: Instrument, start: number, sweep: number) {
  const { color, width, opacity } = toolStyle("ink");
  addAnnotation(i.tabId, { ...newAnnotationBase(i.pageId), type: "ink", paths: [arcPoints(i, i.size, start, sweep)], color, width, opacity }, false);
}

/** Cercle entier au compas (double-clic sur la tête, ou Entrée). */
export const drawCircle = (i: Instrument) => drawArc(i, i.angle, 360);

export function beginGesture(e: PointerEvent, part: Part, start: Instrument, place: () => Place) {
  const at = (ev: PointerEvent) => place().toBase(ev.clientX, ev.clientY);
  if (active) {
    // Second doigt sur le même instrument : il le fait tourner.
    if (active.kind === start.kind && active.part === "body" && part === "body" && e.pointerType === "touch") active.join(e.pointerId, at(e));
    return;
  }
  const others = useGeometry.getState().list.filter((i) => i.tabId === start.tabId && i.pageId === start.pageId && i.kind !== start.kind);
  const anchors = anchorPoints(getTab(start.tabId)?.model.annotations ?? [], start.pageId);
  const current = () => findInstrument(start.tabId, start.kind) ?? start;
  const now = new Map([[e.pointerId, at(e)]]);
  /** Position de l'instrument et des doigts quand leur nombre a changé pour la dernière fois. */
  let origin = start;
  let from = new Map(now);
  const restart = () => {
    origin = current();
    from = new Map(now);
  };
  const first = at(e);
  let heading = bearing(start, first);
  let sweep = 0;

  const read = (p: Point, text: string) => setReadout({ pageId: start.pageId, at: p, text });
  const readAngle = (p: Point, i: Instrument) => read(p, `${String(tilt(i.angle + place().rotation)).replace(".", decimalMark())}°`);

  const move = (ev: PointerEvent) => {
    if (!now.has(ev.pointerId)) return;
    const p = at(ev);
    now.set(ev.pointerId, p);
    const reach = ev.altKey ? 0 : MAGNET / place().scale;
    switch (part) {
      case "body": {
        const [a, b] = [...now.keys()];
        if (b === undefined) {
          const p0 = from.get(a)!;
          setInstrument(settle({ ...origin, x: origin.x + p.x - p0.x, y: origin.y + p.y - p0.y }, others, anchors, reach));
          return;
        }
        const raw = twoFingers(origin, from.get(a)!, from.get(b)!, now.get(a)!, now.get(b)!);
        const next = settle({ ...raw, angle: magnetAngle(raw.angle) }, others, anchors, reach);
        setInstrument(next);
        if (start.kind !== "compass") readAngle(p, next);
        return;
      }
      case "turn": {
        const raw = start.angle + angleDelta(heading, bearing(start, p));
        const next = { ...start, angle: ev.altKey ? raw : magnetAngle(raw, start, anchors, reach) };
        setInstrument(next);
        readAngle(p, next);
        return;
      }
      case "tip": {
        const tip = arcPoints(start, start.size, start.angle, 0)[0];
        const free = { x: tip.x + p.x - first.x, y: tip.y + p.y - first.y };
        const point = nearestAnchor(anchors, free, reach);
        const gap = Math.hypot((point ?? free).x - start.x, (point ?? free).y - start.y);
        if (gap < MM) return;
        const size = Math.min(COMPASS.max, Math.max(COMPASS.min, point ? gap : Math.round(gap / MM) * MM));
        const next = headUp({ ...current(), size, angle: bearing(start, point ?? free) }, place().rotation);
        setInstrument(next);
        read(p, radiusText(size));
        return;
      }
      case "head": {
        if (Math.hypot(p.x - start.x, p.y - start.y) < 3 * MM) return;
        const to = bearing(start, p);
        sweep = Math.min(365, Math.max(-365, sweep + angleDelta(heading, to)));
        heading = to;
        const turned = whole(sweep);
        setInstrument({ ...start, angle: start.angle + turned });
        const points = arcPoints(start, start.size, start.angle, turned);
        useGeometry.setState({ arc: { pageId: start.pageId, points } });
        read(points[points.length - 1], `${radiusText(start.size)} · ${Math.round(Math.abs(turned))}°`);
      }
    }
  };

  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    active = null;
    useGeometry.setState({ arc: null, readout: null });
    raiseInstrument(start.tabId, start.kind);
  };
  const up = (ev: PointerEvent) => {
    if (!now.delete(ev.pointerId)) return;
    if (now.size) return restart();
    stop();
    if (part === "body") setInstrument(headUp(place().drop(current()), place().rotation));
    if (part !== "head") return;
    if (ev.type === "pointercancel") return setInstrument(start);
    if (Math.abs(sweep) >= 2) {
      setInstrument(headUp(current(), place().rotation));
      return drawArc(start, start.angle, whole(sweep));
    }
    setInstrument(start);
    if (ev.timeStamp - lastTap < 450) {
      lastTap = 0;
      drawCircle(start);
    } else lastTap = ev.timeStamp;
  };
  active = {
    kind: start.kind,
    part,
    join(id, p) {
      if (now.size > 1) return;
      now.set(id, p);
      restart();
    },
    cancel() {
      stop();
      setInstrument(start);
    },
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** Échap pendant un geste : l'instrument revient à sa place. */
export function cancelGesture(): boolean {
  if (!active) return false;
  active.cancel();
  return true;
}

const whole = (sweep: number) => (Math.abs(sweep) > CLOSE_AT ? Math.sign(sweep) * 360 : sweep);
