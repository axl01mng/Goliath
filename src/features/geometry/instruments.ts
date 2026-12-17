/**
 * Instruments de géométrie posés sur la page : règle, équerre, rapporteur et compas. Ils sont à
 * l'échelle de la feuille imprimée (1 cm = 1 cm) et guident le stylo : un trait commencé près d'un
 * bord le suit exactement. Rien n'est enregistré dans le PDF, sauf les tracés.
 *
 * Repère d'un instrument : son origine (zéro de la règle, angle droit de l'équerre, centre du
 * rapporteur, pointe sèche du compas), X le long de son grand bord, Y vers le bas.
 */
import type { Annotation, Point } from "../../state/types";

export const CM = 72 / 2.54;
export const MM = CM / 10;

export type InstrumentKind = "ruler" | "square" | "protractor" | "compass";
export const INSTRUMENTS: InstrumentKind[] = ["ruler", "square", "protractor", "compass"];

export interface Instrument {
  kind: InstrumentKind;
  tabId: string;
  pageId: string;
  /** Origine, dans l'espace de base de la page. */
  x: number;
  y: number;
  /** Rotation horaire, en degrés. */
  angle: number;
  /** Longueur de la règle, grand côté de l'équerre, rayon du rapporteur, ouverture du compas. */
  size: number;
  /** Compas : la tête est de l'autre côté des pointes. */
  flip?: boolean;
}

/** Largeur de la règle, et dépassement avant le zéro et après la dernière graduation. */
export const RULER = { height: 2.4 * CM, margin: 0.5 * CM };
/** Moitié du petit trait de repère laissé par un appui sur un bord. */
const TICK = 1.5 * MM;
/** Petit côté de l'équerre à 30° et 60°. */
export const shortSide = (size: number) => size * Math.tan(Math.PI / 6);
export const COMPASS = { min: 0.5 * CM, max: 25 * CM };

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;

function turn(p: Point, angle: number): Point {
  const [c, s] = [Math.cos(rad(angle)), Math.sin(rad(angle))];
  return { x: c * p.x - s * p.y, y: s * p.x + c * p.y };
}

export function fromLocal(i: Instrument, p: Point): Point {
  const q = turn(p, i.angle);
  return { x: i.x + q.x, y: i.y + q.y };
}

export const toLocal = (i: Instrument, p: Point): Point => turn(minus(p, i), -i.angle);

/** Angle de `from` vers `to`, en degrés horaires. */
export const bearing = (from: Point, to: Point) => deg(Math.atan2(to.y - from.y, to.x - from.x));

/** Écart entre deux angles, entre -180 et 180. */
export const angleDelta = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

interface Edge {
  a: Point;
  b: Point;
  /** Position du zéro des graduations (absente : bord sans graduation). */
  zero?: Point;
}

/** Bords droits le long desquels on peut tracer. */
function edges({ kind, size }: Instrument): Edge[] {
  switch (kind) {
    case "ruler":
      return [
        { a: { x: -RULER.margin, y: 0 }, b: { x: size + RULER.margin, y: 0 }, zero: { x: 0, y: 0 } },
        { a: { x: -RULER.margin, y: RULER.height }, b: { x: size + RULER.margin, y: RULER.height } },
      ];
    case "square": {
      const top = { x: 0, y: -shortSide(size) };
      const end = { x: size, y: 0 };
      const corner = { x: 0, y: 0 };
      return [
        { a: corner, b: end, zero: corner },
        { a: corner, b: top, zero: corner },
        { a: top, b: end },
      ];
    }
    case "protractor":
      return [{ a: { x: -size, y: 0 }, b: { x: size, y: 0 }, zero: { x: 0, y: 0 } }];
    case "compass":
      return [];
  }
}

/** Point au cœur de l'instrument, dans son repère. */
export function inside({ kind, size }: Instrument): Point {
  if (kind === "ruler") return { x: size / 2, y: RULER.height / 2 };
  if (kind === "square") return { x: size / 3, y: -shortSide(size) / 3 };
  if (kind === "compass") return { x: 0, y: 0 };
  return { x: 0, y: -size / 2 };
}

// ---------------------------------------------------------------------------------------------
// Tracé guidé
// ---------------------------------------------------------------------------------------------

export interface Guide {
  /** Bord droit : les traits et les flèches peuvent aussi le suivre. */
  straight: boolean;
  /** Point du bord le plus proche, sur une graduation s'il y en a. */
  project(p: Point): Point;
  /** Tracé le long du bord, entre deux points. Points confondus : petit trait de repère. */
  path(from: Point, to: Point): Point[];
  /** Mesure à afficher : longueur ou angle du tracé, ou graduation si les points sont confondus. */
  describe(from: Point, to: Point, decimal: string): string;
}

const cm = (length: number, decimal: string) => `${(length / CM).toFixed(1).replace(".", decimal)} cm`;

/** Petit trait de repère en travers d'un bord ; son milieu est le point marqué. */
const tick = (p: Point, normal: Point): Point[] => [
  { x: p.x - normal.x * TICK, y: p.y - normal.y * TICK },
  p,
  { x: p.x + normal.x * TICK, y: p.y + normal.y * TICK },
];

function straightGuide(i: Instrument, { a, b, zero }: Edge, anchors: Point[], tolerance: number): Guide {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const origin = zero ? dot(minus(zero, a), u) : 0;
  // Points déjà tracés que le bord touche : le trait s'y arrête exactement.
  const stops = anchors.flatMap((p) => {
    const v = minus(toLocal(i, p), a);
    const t = dot(v, u);
    return Math.abs(v.x * u.y - v.y * u.x) < 0.6 && t >= 0 && t <= length ? [t] : [];
  });
  const along = (p: Point) => {
    const t = Math.min(length, Math.max(0, dot(minus(toLocal(i, p), a), u)));
    const stop = stops.reduce((best, x) => (Math.abs(x - t) < Math.abs(best - t) ? x : best), Infinity);
    if (Math.abs(stop - t) <= tolerance / 2) return stop;
    if (!zero) return t;
    // Au millimètre : un segment de 5 cm mesure vraiment 5 cm.
    const snapped = origin + Math.round((t - origin) / MM) * MM;
    return snapped < -1e-6 || snapped > length + 1e-6 ? t : snapped;
  };
  const point = (t: number) => fromLocal(i, { x: a.x + u.x * t, y: a.y + u.y * t });
  const across = turn({ x: -u.y, y: u.x }, i.angle);
  return {
    straight: true,
    project: (p) => point(along(p)),
    path(from, to) {
      const [s, t] = [along(from), along(to)];
      return s === t ? tick(point(s), across) : [point(s), point(t)];
    },
    describe(from, to, decimal) {
      const [s, t] = [along(from), along(to)];
      if (s === t && !zero) return "";
      return cm(Math.abs(s === t ? t - origin : t - s), decimal);
    },
  };
}

/** Points d'un arc de cercle, tous les deux degrés. Angles horaires. */
export function arcPoints(center: Point, radius: number, start: number, sweep: number): Point[] {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / 2));
  return Array.from({ length: n + 1 }, (_, k) => {
    const at = rad(start + (sweep * k) / n);
    return { x: center.x + radius * Math.cos(at), y: center.y + radius * Math.sin(at) };
  });
}

function arcGuide(i: Instrument): Guide {
  /** Graduation du rapporteur (0 à droite, 180 à gauche), au degré. */
  const mark = (p: Point) => {
    const q = toLocal(i, p);
    if (q.y > 0) return q.x >= 0 ? 0 : 180;
    return Math.round(deg(Math.atan2(-q.y, q.x)));
  };
  const at = (degrees: number): Point => arcPoints(i, i.size, i.angle - degrees, 0)[0];
  return {
    straight: false,
    project: (p) => at(mark(p)),
    path(from, to) {
      const [s, t] = [mark(from), mark(to)];
      if (s !== t) return arcPoints(i, i.size, i.angle - s, s - t);
      const p = at(s);
      return tick(p, { x: (p.x - i.x) / i.size, y: (p.y - i.y) / i.size });
    },
    describe(from, to) {
      const [s, t] = [mark(from), mark(to)];
      return s === t ? `${t}° · ${180 - t}°` : `${Math.abs(t - s)}°`;
    },
  };
}

/** Bord d'instrument à suivre depuis le point `p`, à `tolerance` près. */
export function guideAt(list: Instrument[], p: Point, tolerance: number, { straightOnly = false, anchors = [] as Point[] } = {}): Guide | null {
  let best = tolerance;
  let guide: Guide | null = null;
  for (const i of list) {
    const q = toLocal(i, p);
    if (i.kind === "protractor" && !straightOnly && q.y < tolerance) {
      const gap = Math.abs(Math.hypot(q.x, q.y) - i.size);
      if (gap <= best) {
        best = gap;
        guide = arcGuide(i);
      }
    }
    for (const edge of edges(i)) {
      const length = Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y);
      const u = { x: (edge.b.x - edge.a.x) / length, y: (edge.b.y - edge.a.y) / length };
      const v = minus(q, edge.a);
      const t = dot(v, u);
      // Au-delà du bout, la distance augmente : au coin du rapporteur, l'arc l'emporte.
      const gap = Math.hypot(v.x * u.y - v.y * u.x, Math.max(0, -t, t - length));
      if (gap > best) continue;
      best = gap;
      guide = straightGuide(i, edge, anchors, tolerance);
    }
  }
  return guide;
}

// ---------------------------------------------------------------------------------------------
// Déplacements
// ---------------------------------------------------------------------------------------------

/**
 * Angle d'un instrument que l'on tourne autour de son origine : il s'aligne sur un point déjà tracé,
 * sinon sur les angles remarquables (tous les 15 degrés), sinon il avance par demi-degré.
 */
export function magnetAngle(angle: number, origin: Point = { x: 0, y: 0 }, anchors: Point[] = [], tolerance = 0): number {
  let best = tolerance;
  let found: number | null = null;
  for (const p of anchors) {
    const away = Math.hypot(p.x - origin.x, p.y - origin.y);
    if (away < CM / 2) continue;
    const delta = angleDelta(angle, bearing(origin, p));
    const gap = (Math.abs(delta) * Math.PI * away) / 180;
    if (gap >= best) continue;
    best = gap;
    found = angle + delta;
  }
  if (found !== null) return found;
  const near = Math.round(angle / 15) * 15;
  return Math.abs(near - angle) <= 2 ? near : Math.round(angle * 2) / 2;
}

interface Circle extends Point {
  r: number;
  /** Arc parcouru : direction de son milieu et demi-ouverture, en degrés. */
  middle: number;
  half: number;
}
type Trace = { a: Point; b: Point } | Circle;

/** Reconnaît un arc tracé au compas ou au rapporteur. */
function asCircle(path: Point[]): Circle | null {
  if (path.length < 4) return null;
  const [p, q, s] = [path[0], path[Math.floor(path.length / 3)], path[Math.floor((2 * path.length) / 3)]];
  const d = 2 * (p.x * (q.y - s.y) + q.x * (s.y - p.y) + s.x * (p.y - q.y));
  if (Math.abs(d) < 1e-6) return null;
  const [pp, qq, ss] = [dot(p, p), dot(q, q), dot(s, s)];
  const c = { x: (pp * (q.y - s.y) + qq * (s.y - p.y) + ss * (p.y - q.y)) / d, y: (pp * (s.x - q.x) + qq * (p.x - s.x) + ss * (q.x - p.x)) / d };
  const r = Math.hypot(p.x - c.x, p.y - c.y);
  if (path.some((v) => Math.abs(Math.hypot(v.x - c.x, v.y - c.y) - r) > 0.05)) return null;
  let sweep = 0;
  for (let k = 1; k < path.length; k++) sweep += angleDelta(bearing(c, path[k - 1]), bearing(c, path[k]));
  return { ...c, r, middle: bearing(c, p) + sweep / 2, half: Math.abs(sweep) / 2 };
}

/** Trait droit : fait à la règle, ou court et tracé à main levée (les branches d'une croix). */
function isStraight(path: Point[], span: number): boolean {
  if (path.length === 2) return span > 1;
  const [a, b] = [path[0], path[path.length - 1]];
  return span > 3 && span < 1.2 * CM && path.every((p) => Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / span < 0.06 * span);
}

/** Le point, sur la droite ou le cercle du tracé, est-il bien sur la partie dessinée ? */
function drawnAt(trace: Trace, p: Point): boolean {
  if ("r" in trace) return Math.abs(angleDelta(trace.middle, bearing(trace, p))) <= trace.half + 0.5;
  const d = minus(trace.b, trace.a);
  const t = dot(minus(p, trace.a), d) / dot(d, d);
  return t >= -0.005 && t <= 1.005;
}

/** Points communs à deux tracés de géométrie. */
function crossing(s: Trace, t: Trace): Point[] {
  const found: Point[] = [];
  if ("r" in s && "r" in t) {
    const d = Math.hypot(t.x - s.x, t.y - s.y);
    if (d < 1e-6 || d > s.r + t.r || d < Math.abs(s.r - t.r)) return [];
    const k = (s.r ** 2 - t.r ** 2 + d ** 2) / (2 * d);
    const h = Math.sqrt(Math.max(0, s.r ** 2 - k ** 2));
    const u = { x: (t.x - s.x) / d, y: (t.y - s.y) / d };
    for (const e of [h, -h]) found.push({ x: s.x + u.x * k - u.y * e, y: s.y + u.y * k + u.x * e });
  } else if ("r" in s || "r" in t) {
    const [c, line] = ("r" in s ? [s, t] : [t, s]) as [Circle, { a: Point; b: Point }];
    const d = minus(line.b, line.a);
    const v = minus(line.a, c);
    const [a, b] = [dot(d, d), dot(v, d)];
    const delta = b * b - a * (dot(v, v) - c.r ** 2);
    if (delta < 0) return [];
    for (const e of [1, -1]) {
      const k = (-b + e * Math.sqrt(delta)) / a;
      found.push({ x: line.a.x + d.x * k, y: line.a.y + d.y * k });
    }
  } else {
    const [d, e] = [minus(s.b, s.a), minus(t.b, t.a)];
    const det = d.x * e.y - d.y * e.x;
    if (Math.abs(det) < 1e-6 * Math.sqrt(dot(d, d) * dot(e, e))) return [];
    const v = minus(t.a, s.a);
    const k = (v.x * e.y - v.y * e.x) / det;
    found.push({ x: s.a.x + d.x * k, y: s.a.y + d.y * k });
  }
  return found.filter((p) => drawnAt(s, p) && drawnAt(t, p));
}

/** Nombre de tracés dont on cherche les croisements (les plus récents). */
const MAX_TRACES = 150;

/**
 * Points remarquables de la page : extrémités des tracés, petits traits de repère, et croisements
 * des droites et des arcs. Une pointe, un zéro ou un bord s'y pose exactement. L'écriture à la main
 * n'en crée pas : elle retiendrait les instruments partout.
 */
export function anchorPoints(annotations: Annotation[], pageId: string): Point[] {
  const out: Point[] = [];
  const traces: Trace[] = [];
  for (const a of annotations) {
    if (a.pageId !== pageId) continue;
    if (a.type === "ink") {
      for (const path of a.paths) {
        if (!path.length) continue;
        const [first, last] = [path[0], path[path.length - 1]];
        const span = Math.hypot(last.x - first.x, last.y - first.y);
        if (path.length === 3 && span < 2.2 * TICK) {
          out.push(path[1]);
          continue;
        }
        const circle = asCircle(path);
        if (circle) {
          traces.push(circle);
          // Un cercle entier n'a pas d'extrémité.
          if (circle.half < 179.5) out.push(first, last);
        } else if (isStraight(path, span)) {
          traces.push({ a: first, b: last });
          out.push(first, last);
        } else if (span < 1 && path.length < 4) out.push(first);
      }
    } else if (a.type === "line" || a.type === "arrow") {
      out.push(a.from, a.to);
      if (Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y) > 1) traces.push({ a: a.from, b: a.to });
    } else if (a.type === "polygon" || a.type === "polyline" || a.type === "measure") out.push(...a.points);
    else if (a.type === "mark") out.push({ x: a.rect.x + a.rect.w / 2, y: a.rect.y + a.rect.h / 2 });
  }
  const recent = traces.slice(-MAX_TRACES);
  recent.forEach((s, i) => {
    for (const t of recent.slice(i + 1)) out.push(...crossing(s, t));
  });
  return out;
}

export function nearestAnchor(anchors: Point[], p: Point, tolerance: number): Point | null {
  let best = tolerance;
  let found: Point | null = null;
  for (const a of anchors) {
    const gap = Math.hypot(a.x - p.x, a.y - p.y);
    if (gap <= best) {
      best = gap;
      found = a;
    }
  }
  return found;
}

/**
 * Colle un bord de l'instrument contre celui d'un autre, s'ils sont presque parallèles et presque
 * en contact : l'équerre glisse alors le long de la règle (dans la direction `rail`).
 */
function slideAlong(moving: Instrument, others: Instrument[], tolerance: number): { at: Instrument; rail: Point } | null {
  let best = tolerance;
  let result: { at: Instrument; rail: Point } | null = null;
  for (const other of others) {
    for (const rail of edges(other)) {
      const [ra, rb] = [fromLocal(other, rail.a), fromLocal(other, rail.b)];
      const length = Math.hypot(rb.x - ra.x, rb.y - ra.y);
      const u = { x: (rb.x - ra.x) / length, y: (rb.y - ra.y) / length };
      const normal = { x: -u.y, y: u.x };
      const side = Math.sign(dot(minus(fromLocal(other, inside(other)), ra), normal));
      for (const edge of edges(moving)) {
        const lean = angleDelta(bearing(fromLocal(moving, edge.a), fromLocal(moving, edge.b)), bearing(ra, rb));
        const twist = Math.abs(lean) > 90 ? angleDelta(180, lean) : lean;
        if (Math.abs(twist) > 4) continue;
        const aligned = { ...moving, angle: moving.angle + twist };
        const [ma, mb] = [fromLocal(aligned, edge.a), fromLocal(aligned, edge.b)];
        const gap = dot(minus(ma, ra), normal);
        // Les deux instruments se touchent par l'extérieur, et sur une longueur commune.
        if (Math.sign(dot(minus(fromLocal(aligned, inside(aligned)), ma), normal)) === side) continue;
        const [s, t] = [dot(minus(ma, ra), u), dot(minus(mb, ra), u)];
        if (Math.max(s, t) < 0 || Math.min(s, t) > length || Math.abs(gap) > best) continue;
        best = Math.abs(gap);
        result = { at: { ...aligned, x: aligned.x - normal.x * gap, y: aligned.y - normal.y * gap }, rail: u };
      }
    }
  }
  return result;
}

/** Amène un bord exactement sur un point déjà tracé, en glissant le long du rail s'il y en a un. */
function passThrough(moving: Instrument, anchors: Point[], tolerance: number, rail: Point | null): Instrument {
  let best = tolerance;
  let result = moving;
  for (const edge of edges(moving)) {
    const [a, b] = [fromLocal(moving, edge.a), fromLocal(moving, edge.b)];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const normal = { x: -u.y, y: u.x };
    const way = rail ?? normal;
    const lead = dot(way, normal);
    if (Math.abs(lead) < 0.3) continue;
    for (const p of anchors) {
      const v = minus(p, a);
      const t = dot(v, u);
      const move = dot(v, normal) / lead;
      if (t < -tolerance || t > length + tolerance || Math.abs(move) >= best) continue;
      best = Math.abs(move);
      result = { ...moving, x: moving.x + way.x * move, y: moving.y + way.y * move };
    }
  }
  return result;
}

/** Position d'un instrument que l'on déplace, une fois attiré par ce qui l'entoure. */
export function settle(moving: Instrument, others: Instrument[], anchors: Point[], tolerance: number): Instrument {
  const point = nearestAnchor(anchors, moving, tolerance);
  if (point) return { ...moving, x: point.x, y: point.y };
  const slide = slideAlong(moving, others, tolerance);
  return passThrough(slide?.at ?? moving, anchors, tolerance, slide?.rail ?? null);
}

/** Garde la tête du compas au-dessus des pointes : elle sortirait sinon par le bas de l'écran. */
export function headUp(i: Instrument, rotation = 0): Instrument {
  if (i.kind !== "compass") return i;
  const up = Math.cos(rad(i.angle + rotation)) * (i.flip ? -1 : 1);
  return up < -0.1 ? { ...i, flip: !i.flip } : i;
}

/** Deux doigts sur l'instrument : il les suit, en glissant et en tournant. */
export function twoFingers(i: Instrument, a0: Point, b0: Point, a1: Point, b1: Point): Instrument {
  const twist = angleDelta(bearing(a0, b0), bearing(a1, b1));
  const offset = turn(minus(i, a0), twist);
  return { ...i, x: a1.x + offset.x, y: a1.y + offset.y, angle: i.angle + twist };
}

/** Inclinaison lue par l'élève : sens direct, entre 0 et 180 degrés. */
export function tilt(angle: number): number {
  const t = (((-angle % 180) + 180) % 180);
  return Math.round(t * 2) / 2 === 180 ? 0 : Math.round(t * 2) / 2;
}
