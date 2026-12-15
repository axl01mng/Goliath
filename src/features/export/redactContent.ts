/**
 * Caviardage du contenu d'une page : tout ce qui se trouve dans les zones est retiré du flux de
 * contenu (texte visible ou non, tracés, images), y compris dans les formulaires XObject.
 *
 * Différences avec la modification de texte (textEdit.ts) :
 * - un glyphe est retiré dès qu'il est touché, et les positions du texte voisin sont réécrites en
 *   absolu : les avances des glyphes retirés (qui permettraient de les deviner) disparaissent ;
 * - ce qui ne peut pas être nettoyé avec certitude est signalé dans `unsafe` : la page doit alors
 *   être convertie en image.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFContext } from "pdf-lib";
import type { Point } from "../../state/types";
import { applyEdits, hexString, parseContent, pdfNumber, type ByteEdit, type CsValue } from "./contentStream";
import { applyMatrix, IDENTITY, invert, multiply, type Matrix } from "./coords";
import { redactedImage, type JpegPainter, type UnitRect } from "./imageEdit";
import { codeOf, fontInfo, streamBytes, type FontInfo } from "./pdfFonts";
import { MAX_DEPTH, newScope, type Scope } from "./textEdit";

/** Zone à caviarder, dans l'espace utilisateur de la page. */
export interface Region {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Raison pour laquelle une page ne peut pas être nettoyée élément par élément. */
export type UnsafeReason = "font" | "image" | "vector" | "clip" | "pattern" | "mask" | "depth" | "content" | "verify";

export interface RedactionResult {
  /** Texte retiré, par zone. */
  texts: string[];
  /** Nombre de glyphes et de tracés retirés, et d'images retirées ou modifiées. */
  removed: { glyphs: number; paths: number; images: number };
  unsafe: Set<UnsafeReason>;
}

interface State {
  ctm: Matrix;
  tc: number;
  tw: number;
  th: number;
  tl: number;
  font: FontInfo | null;
  tfs: number;
  tr: number;
  ts: number;
  lineWidth: number;
  /** Motif (carrelage) utilisé comme couleur de remplissage ou de trait. */
  tiling: boolean;
}

const initialState = (): State => ({ ctm: IDENTITY, tc: 0, tw: 0, th: 1, tl: 0, font: null, tfs: 0, tr: 0, ts: 0, lineWidth: 1, tiling: false });

interface Subpath {
  ops: { start: number; end: number }[];
  box: Region;
  /** Boîte de chaque segment : un grand tracé peut passer loin de la zone qu'il entoure. */
  segments: Region[];
}

/** Tracé trop simple pour révéler un contenu (cadre, filet, fond aux coins arrondis). */
const SIMPLE_SEGMENTS = 10;
/** Taille maximale d'un tracé traité comme un glyphe vectorisé : retiré s'il est touché. */
const GLYPH_LIKE = 72;

const PAINT_OPS = new Set(["S", "s", "f", "F", "f*", "B", "B*", "b", "b*", "n"]);
const STROKE_OPS = new Set(["S", "s", "B", "B*", "b", "b*"]);

/** Clés de contenu balisé qui recopient le texte affiché. */
const TEXT_COPIES = ["ActualText", "Alt", "E"];

const boxOf = (points: Point[]): Region => {
  const r: Region = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    r.x0 = Math.min(r.x0, p.x);
    r.y0 = Math.min(r.y0, p.y);
    r.x1 = Math.max(r.x1, p.x);
    r.y1 = Math.max(r.y1, p.y);
  }
  return r;
};

const overlaps = (a: Region, b: Region, margin = 0) => a.x0 - margin < b.x1 && a.x1 + margin > b.x0 && a.y0 - margin < b.y1 && a.y1 + margin > b.y0;
const contains = (outer: Region, inner: Region, margin = 0.01) =>
  inner.x0 >= outer.x0 - margin && inner.x1 <= outer.x1 + margin && inner.y0 >= outer.y0 - margin && inner.y1 <= outer.y1 + margin;

/** Intersection d'un parallélogramme (quatre sommets dans l'ordre) et d'un rectangle droit. */
export function quadTouches(quad: Point[], r: Region): boolean {
  if (!overlaps(boxOf(quad), r)) return false;
  const corners: Point[] = [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x1, y: r.y1 },
    { x: r.x0, y: r.y1 },
  ];
  // Axes séparateurs portés par les côtés du parallélogramme (ceux du rectangle sont déjà testés).
  for (let i = 0; i < 2; i++) {
    const a = quad[i];
    const b = quad[i + 1];
    const axis = { x: -(b.y - a.y), y: b.x - a.x };
    if (!axis.x && !axis.y) continue;
    const range = (pts: Point[]) => {
      const d = pts.map((p) => p.x * axis.x + p.y * axis.y);
      return [Math.min(...d), Math.max(...d)];
    };
    const [a0, a1] = range(quad);
    const [b0, b1] = range(corners);
    if (a1 <= b0 || b1 <= a0) return false;
  }
  return true;
}

const matrixText = (m: Matrix) => m.map((v) => (Number.isFinite(v) ? Number(v.toFixed(6)).toString().replace(/e.*$/, "") : "0")).join(" ");

/** Écrit une valeur (dictionnaires de contenu balisé). */
function writeValue(v: CsValue): string {
  switch (v.t) {
    case "num":
      return pdfNumber(v.v);
    case "name":
      return `/${v.v.replace(/[^!-~]|[#()<>[\]{}/%]/g, (c) => `#${c.charCodeAt(0).toString(16).padStart(2, "0")}`)}`;
    case "str":
      return hexString(v.v);
    case "arr":
      return `[${v.v.map(writeValue).join(" ")}]`;
    case "dict":
      return `<<${[...v.v].map(([k, x]) => `${writeValue({ t: "name", v: k })} ${writeValue(x)}`).join(" ")}>>`;
    case "bool":
      return String(v.v);
    case "null":
      return "null";
  }
}

const num = (v: CsValue | undefined, fallback = 0) => (v?.t === "num" ? v.v : fallback);

export class Redactor {
  readonly result: RedactionResult;
  /** « Q » sans « q » correspondant, et « q » restés ouverts, dans le flux de la page. */
  balance = { extraQ: 0, openQ: 0 };
  private stack = new Set<PDFStream>();
  private counter = 0;
  private last: { x: number; y: number; size: number; region: number } | null = null;

  constructor(
    private context: PDFContext,
    private regions: Region[],
    private paintJpeg?: JpegPainter,
  ) {
    this.result = { texts: regions.map(() => ""), removed: { glyphs: 0, paths: 0, images: 0 }, unsafe: new Set() };
  }

  private font(resources: PDFDict | undefined, name: string): FontInfo | null {
    const fonts = resources?.lookup(PDFName.of("Font"));
    if (!(fonts instanceof PDFDict)) return null;
    const raw = fonts.get(PDFName.of(name));
    const dict = this.context.lookup(raw);
    if (!(dict instanceof PDFDict)) return null;
    try {
      return fontInfo(dict, raw instanceof PDFRef ? raw : null);
    } catch {
      return null;
    }
  }

  private uniqueName(scope: Scope, dict: PDFDict, prefix: string): string {
    for (;;) {
      const name = `${prefix}${++this.counter}`;
      if (!dict.has(PDFName.of(name)) && !scope.added.has(name)) return name;
    }
  }

  private touching(box: Region, margin = 0): Region[] {
    return this.regions.filter((r) => overlaps(box, r, margin));
  }

  /** Texte retiré d'une zone, avec une espace entre les mots et les lignes. */
  private record(region: number, font: FontInfo, code: number, origin: Point, size: number, end: Point) {
    const text = font.unicode(code) ?? "";
    const prev = this.last;
    const apart = prev && (prev.region !== region || Math.abs(prev.y - origin.y) > size * 0.4 || Math.abs(prev.x - origin.x) > size * 0.2);
    if (apart && this.result.texts[region]) this.result.texts[region] += " ";
    this.result.texts[region] += text;
    this.last = { x: end.x, y: end.y, size, region };
    this.result.removed.glyphs++;
  }

  /** Parcourt un flux de contenu ; renvoie les remplacements à y faire. */
  async run(bytes: Uint8Array, scope: Scope, initial: State = initialState(), depth = 0): Promise<ByteEdit[]> {
    const edits: ByteEdit[] = [];
    let gs: State = { ...initial };
    const saved: State[] = [];
    let extraQ = 0;

    /* ----- Texte ----- */
    let tm: Matrix = IDENTITY;
    let tlm: Matrix = IDENTITY;
    // Réécriture d'un objet texte en positions absolues, utilisée si un glyphe en est retiré.
    let absolute: ByteEdit[] = [];
    let touched = false;
    const endTextObject = () => {
      if (touched) edits.push(...absolute);
      absolute = [];
      touched = false;
    };
    const newLine = (tx: number, ty: number) => {
      tlm = multiply(tlm, [1, 0, 0, 1, tx, ty]);
      tm = tlm;
    };

    /** Affiche des chaînes et des décalages ; renvoie l'écriture absolue de ce qui reste. */
    const show = (value: CsValue | undefined): string => {
      const items = !value ? [] : value.t === "arr" ? value.v : [value];
      const font = gs.font;
      if (!font || !font.supported || font.vertical) {
        // Positions incalculables : on ne peut pas savoir ce que ce texte recouvre.
        if (items.some((x) => x.t === "str" && x.v.length)) this.result.unsafe.add("font");
        return "";
      }
      const parts: string[] = [];
      let start: Matrix = tm;
      let segment: string[] = [];
      let run: number[] = [];
      const flushRun = () => {
        if (run.length) segment.push(hexString(Uint8Array.from(run)));
        run = [];
      };
      const flush = () => {
        flushRun();
        if (segment.some((s) => s.startsWith("<"))) parts.push(`${matrixText(start)} Tm [${segment.join(" ")}] TJ`);
        segment = [];
      };
      const ascent = Math.min(1, Math.max(0.5, font.ascent || 0.8));
      let previousRemoved = -1;
      for (const item of items) {
        if (item.t === "num") {
          tm = multiply(tm, [1, 0, 0, 1, -(item.v / 1000) * gs.tfs * gs.th, 0]);
          if (segment.length || run.length) {
            flushRun();
            segment.push(pdfNumber(item.v));
          }
          continue;
        }
        if (item.t !== "str") continue;
        for (const glyph of font.split(item.v)) {
          const code = codeOf(glyph);
          const w0 = font.width(code);
          const spacing = glyph.length === 1 && code === 32 ? gs.tw : 0;
          const m = multiply(gs.ctm, tm);
          const width = w0 * gs.tfs * gs.th;
          // Cœur du glyphe : les caractères et lignes voisins, seulement effleurés, restent.
          // Largeur nulle (accent combinant) ou inconnue : on teste un quart de cadratin de chaque côté.
          const em = Math.abs(gs.tfs * gs.th);
          const [left, right] = w0 ? [width * 0.12, width * 0.88] : [-0.25 * em, 0.25 * em];
          const [low, high] = [gs.ts, gs.ts + 0.7 * ascent * gs.tfs];
          const quad = [
            { x: left, y: low },
            { x: right, y: low },
            { x: right, y: high },
            { x: left, y: high },
          ].map((p) => applyMatrix(m, p));
          // Un accent combinant suit aussi le sort du caractère qui le porte.
          const hit = this.regions.findIndex((r) => quadTouches(quad, r));
          const region = hit < 0 && w0 === 0 ? previousRemoved : hit;
          previousRemoved = region;
          const next = multiply(tm, [1, 0, 0, 1, (w0 * gs.tfs + gs.tc + spacing) * gs.th, 0]);
          if (region >= 0) {
            touched = true;
            flush();
            const size = Math.abs(gs.tfs) * Math.hypot(m[2], m[3]);
            this.record(region, font, code, applyMatrix(m, { x: 0, y: gs.ts }), size, applyMatrix(m, { x: width, y: gs.ts }));
          } else {
            if (!segment.length && !run.length) start = tm;
            run.push(...glyph);
          }
          tm = next;
        }
      }
      flush();
      return parts.join(" ");
    };

    /* ----- Tracés ----- */
    let path: Subpath[] = [];
    let current: Point = { x: 0, y: 0 };
    let origin: Point = { x: 0, y: 0 };
    let clipping = false;
    const page = (x: number, y: number) => applyMatrix(gs.ctm, { x, y });

    const addSegment = (points: Point[], at: { start: number; end: number }) => {
      let sub = path[path.length - 1];
      if (!sub) path.push((sub = { ops: [], box: boxOf([current]), segments: [] }));
      const box = boxOf([current, ...points]);
      sub.segments.push(box);
      sub.box = boxOf([
        { x: sub.box.x0, y: sub.box.y0 },
        { x: sub.box.x1, y: sub.box.y1 },
        { x: box.x0, y: box.y0 },
        { x: box.x1, y: box.y1 },
      ]);
      sub.ops.push(at);
      current = points[points.length - 1];
    };

    const paint = (op: string, at: { start: number; end: number }) => {
      const scale = Math.sqrt(Math.abs(gs.ctm[0] * gs.ctm[3] - gs.ctm[1] * gs.ctm[2]));
      const margin = STROKE_OPS.has(op) ? (gs.lineWidth * scale) / 2 : 0;
      const doomed: Subpath[] = [];
      for (const sub of path) {
        const regions = this.touching(sub.box, margin);
        if (!regions.length) continue;
        if (clipping) {
          // La forme d'un masque de découpe se lit aussi dans le fichier.
          if (sub.segments.length > SIMPLE_SEGMENTS && sub.segments.some((s) => this.touching(s).length)) this.result.unsafe.add("clip");
          continue;
        }
        if (op !== "n" && gs.tiling) this.result.unsafe.add("pattern");
        if (op === "n" || regions.some((r) => contains(r, sub.box))) {
          doomed.push(sub);
          continue;
        }
        if (!sub.segments.some((s) => this.touching(s, margin).length)) continue; // la zone est à l'intérieur
        const { x0, y0, x1, y1 } = sub.box;
        const straight = sub.segments.length <= 5 && sub.segments.every((s) => s.x1 - s.x0 < 0.5 || s.y1 - s.y0 < 0.5);
        if (straight || (sub.segments.length <= SIMPLE_SEGMENTS && Math.max(x1 - x0, y1 - y0) > GLYPH_LIKE)) continue;
        if (x1 - x0 <= GLYPH_LIKE && y1 - y0 <= GLYPH_LIKE) doomed.push(sub);
        else this.result.unsafe.add("vector");
      }
      if (doomed.length) {
        for (const sub of doomed) for (const o of sub.ops) edits.push({ ...o, text: "" });
        if (doomed.length === path.length) edits.push({ ...at, text: "" });
        if (op !== "n") this.result.removed.paths += doomed.length;
      }
      path = [];
      clipping = false;
    };

    for (const op of parseContent(bytes)) {
      const o = op.operands;
      const at = { start: op.start, end: op.end };
      switch (op.op) {
        case "q":
          saved.push({ ...gs });
          break;
        case "Q":
          if (!saved.length) extraQ++;
          gs = saved.pop() ?? gs;
          break;
        case "cm":
          if (o.length === 6) gs.ctm = multiply(gs.ctm, o.map((v) => num(v)) as Matrix);
          break;
        case "w":
          gs.lineWidth = num(o[0], 1);
          break;
        case "gs":
          if (o[0]?.t === "name") await this.extGState(scope, o[0].v, gs, depth);
          break;
        case "scn":
        case "SCN": {
          const name = o[o.length - 1];
          gs.tiling = name?.t === "name" && this.isTiling(scope.resources, name.v);
          break;
        }
        case "sc":
        case "SC":
        case "g":
        case "G":
        case "rg":
        case "RG":
        case "k":
        case "K":
          gs.tiling = false;
          break;

        case "BT":
          endTextObject();
          tm = IDENTITY;
          tlm = IDENTITY;
          break;
        case "ET":
          endTextObject();
          break;
        case "Tc":
          gs.tc = num(o[0]);
          break;
        case "Tw":
          gs.tw = num(o[0]);
          break;
        case "Tz":
          gs.th = num(o[0], 100) / 100;
          break;
        case "TL":
          gs.tl = num(o[0]);
          break;
        case "Tr":
          gs.tr = num(o[0]);
          break;
        case "Ts":
          gs.ts = num(o[0]);
          break;
        case "Tf":
          gs.font = this.font(scope.resources, o[0]?.t === "name" ? o[0].v : "");
          gs.tfs = num(o[1]);
          break;
        case "Td":
          newLine(num(o[0]), num(o[1]));
          absolute.push({ ...at, text: "" });
          break;
        case "TD":
          gs.tl = -num(o[1]);
          newLine(num(o[0]), num(o[1]));
          absolute.push({ ...at, text: `${pdfNumber(gs.tl)} TL` });
          break;
        case "Tm":
          if (o.length === 6) {
            tm = o.map((v) => num(v)) as Matrix;
            tlm = tm;
          }
          absolute.push({ ...at, text: "" });
          break;
        case "T*":
          newLine(0, -gs.tl);
          absolute.push({ ...at, text: "" });
          break;
        case "Tj":
        case "TJ":
          absolute.push({ ...at, text: show(o[0]) });
          break;
        case "'":
          newLine(0, -gs.tl);
          absolute.push({ ...at, text: show(o[0]) });
          break;
        case '"':
          gs.tw = num(o[0]);
          gs.tc = num(o[1]);
          newLine(0, -gs.tl);
          absolute.push({ ...at, text: `${pdfNumber(gs.tw)} Tw ${pdfNumber(gs.tc)} Tc ${show(o[2])}` });
          break;

        case "m":
          current = origin = page(num(o[0]), num(o[1]));
          path.push({ ops: [at], box: boxOf([current]), segments: [] });
          break;
        case "l":
          addSegment([page(num(o[0]), num(o[1]))], at);
          break;
        case "c":
          addSegment([page(num(o[0]), num(o[1])), page(num(o[2]), num(o[3])), page(num(o[4]), num(o[5]))], at);
          break;
        case "v":
        case "y":
          addSegment([page(num(o[0]), num(o[1])), page(num(o[2]), num(o[3]))], at);
          break;
        case "h":
          if (path.length) addSegment([origin], at);
          break;
        case "re": {
          const [x, y, w, h] = [num(o[0]), num(o[1]), num(o[2]), num(o[3])];
          const c = [page(x, y), page(x + w, y), page(x + w, y + h), page(x, y + h)];
          path.push({ ops: [at], box: boxOf(c), segments: c.map((p, i) => boxOf([p, c[(i + 1) % 4]])) });
          current = origin = c[0];
          break;
        }
        case "W":
        case "W*":
          clipping = true;
          break;

        case "BDC":
        case "DP": {
          const props = o[1];
          if (props?.t === "dict" && TEXT_COPIES.some((k) => props.v.has(k))) {
            const clean = new Map([...props.v].filter(([k]) => !TEXT_COPIES.includes(k)));
            edits.push({ ...at, text: `${writeValue(o[0])} ${writeValue({ t: "dict", v: clean })} ${op.op}` });
          }
          break;
        }

        case "BI": {
          const quad = [page(0, 0), page(1, 0), page(1, 1), page(0, 1)];
          if (!this.regions.some((r) => quadTouches(quad, r))) break;
          if (this.regions.some((r) => contains(r, boxOf(quad)))) {
            edits.push({ ...at, text: "" });
            this.result.removed.images++;
          } else {
            this.result.unsafe.add("image");
          }
          break;
        }
        case "Do": {
          if (o[0]?.t !== "name") break;
          const name = o[0].v;
          const change = await this.xobject(scope, name, gs, depth);
          if (change === null) scope.kept.add(name);
          else {
            edits.push({ ...at, text: change ? `/${change} Do` : "" });
            scope.replaced.add(name);
          }
          break;
        }
        default:
          if (PAINT_OPS.has(op.op)) paint(op.op, at);
      }
    }
    endTextObject();
    if (depth === 0) this.balance = { extraQ, openQ: saved.length };
    return edits;
  }

  private isTiling(resources: PDFDict | undefined, name: string): boolean {
    const patterns = resources?.lookup(PDFName.of("Pattern"));
    const pattern = patterns instanceof PDFDict ? patterns.lookup(PDFName.of(name)) : undefined;
    const type = pattern instanceof PDFStream ? pattern.dict.lookup(PDFName.of("PatternType")) : undefined;
    return type instanceof PDFNumber && type.asNumber() === 1;
  }

  /** Masque de transparence : son contenu dessine aussi la page. On vérifie qu'il n'a rien dans les zones. */
  private async extGState(scope: Scope, name: string, gs: State, depth: number) {
    const states = scope.resources?.lookup(PDFName.of("ExtGState"));
    const state = states instanceof PDFDict ? states.lookup(PDFName.of(name)) : undefined;
    if (!(state instanceof PDFDict)) return;
    const width = state.lookup(PDFName.of("LW"));
    if (width instanceof PDFNumber) gs.lineWidth = width.asNumber();
    const font = state.lookup(PDFName.of("Font"));
    if (font instanceof PDFArray) this.result.unsafe.add("font");
    const mask = state.lookup(PDFName.of("SMask"));
    const group = mask instanceof PDFDict ? mask.lookup(PDFName.of("G")) : undefined;
    if (!(group instanceof PDFStream) || this.stack.has(group)) return;
    const probe = new Redactor(this.context, this.regions);
    const own = group.dict.lookup(PDFName.of("Resources"));
    try {
      const inner = newScope(own instanceof PDFDict ? own : scope.resources);
      const found = await probe.run(streamBytes(group), inner, { ...initialState(), ctm: multiply(gs.ctm, formMatrix(this.context, group)) }, depth + 1);
      if (found.length || probe.result.unsafe.size) this.result.unsafe.add("mask");
    } catch {
      this.result.unsafe.add("mask");
    }
  }

  /** Nom du remplaçant d'un XObject, « » s'il faut le supprimer, null s'il reste tel quel. */
  private async xobject(scope: Scope, name: string, gs: State, depth: number): Promise<string | null> {
    const xobjects = scope.resources?.lookup(PDFName.of("XObject"));
    if (!(xobjects instanceof PDFDict)) return null;
    const stream = xobjects.lookup(PDFName.of(name));
    if (!(stream instanceof PDFStream)) return null;
    const subtype = stream.dict.lookup(PDFName.of("Subtype"));
    if (subtype === PDFName.of("Image")) return this.image(scope, xobjects, stream, gs);
    if (subtype !== PDFName.of("Form") || this.stack.has(stream)) return null;
    if (depth >= MAX_DEPTH) {
      this.result.unsafe.add("depth");
      return null;
    }
    const own = stream.dict.lookup(PDFName.of("Resources"));
    let bytes: Uint8Array;
    try {
      bytes = streamBytes(stream);
    } catch {
      this.result.unsafe.add("content");
      return null;
    }
    const inner = own instanceof PDFDict ? newScope(own) : scope;
    this.stack.add(stream);
    const edits = await this.run(bytes, inner, { ...gs, ctm: multiply(gs.ctm, formMatrix(this.context, stream)) }, depth + 1);
    this.stack.delete(stream);
    const resources = inner !== scope ? redactedResources(this.context, inner) : null;
    if (edits.length === 0 && !resources) return null;
    const entries: Record<string, unknown> = {};
    for (const [key, value] of stream.dict.entries()) {
      const k = key.decodeText();
      if (!["Length", "Filter", "DecodeParms", "PieceInfo", "Metadata", "OPI"].includes(k)) entries[k] = value;
    }
    if (resources) entries.Resources = resources;
    const fresh = this.uniqueName(scope, xobjects, "GolRd");
    scope.added.set(fresh, this.context.register(this.context.flateStream(applyEdits(bytes, edits), entries as never)));
    return fresh;
  }

  private async image(scope: Scope, xobjects: PDFDict, stream: PDFStream, gs: State): Promise<string | null> {
    const corners = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ].map((p) => applyMatrix(gs.ctm, p));
    const touched = this.regions.filter((r) => quadTouches(corners, r));
    if (!touched.length) return null;
    this.result.removed.images++;
    if (touched.some((r) => contains(r, boxOf(corners)))) return "";
    const back = invert(gs.ctm);
    const rects = touched.map((r): UnitRect => {
      const b = boxOf([
        applyMatrix(back, { x: r.x0, y: r.y0 }),
        applyMatrix(back, { x: r.x1, y: r.y0 }),
        applyMatrix(back, { x: r.x1, y: r.y1 }),
        applyMatrix(back, { x: r.x0, y: r.y1 }),
      ]);
      const clamp = (v: number) => Math.min(1, Math.max(0, v));
      // Les lignes d'une image vont de haut en bas, l'axe vertical du PDF de bas en haut.
      return { x0: clamp(b.x0), x1: clamp(b.x1), y0: clamp(1 - b.y1), y1: clamp(1 - b.y0) };
    });
    const ref = await redactedImage(this.context, stream, rects, this.paintJpeg);
    if (!ref) {
      this.result.unsafe.add("image");
      return null;
    }
    const fresh = this.uniqueName(scope, xobjects, "GolRd");
    scope.added.set(fresh, ref);
    return fresh;
  }
}

function formMatrix(context: PDFContext, stream: PDFStream): Matrix {
  const matrix = stream.dict.lookup(PDFName.of("Matrix"));
  return matrix instanceof PDFArray && matrix.size() === 6
    ? (matrix.asArray().map((x) => {
        const v = context.lookup(x);
        return v instanceof PDFNumber ? v.asNumber() : 0;
      }) as Matrix)
    : IDENTITY;
}

/**
 * Copie des ressources après caviardage : XObjects remplacés ou retirés, et propriétés de contenu
 * balisé sans copie du texte. `null` si rien ne change.
 */
export function redactedResources(context: PDFContext, scope: Scope): PDFDict | null {
  const source = scope.resources;
  if (!source) return null;
  let copy: PDFDict | null = null;
  const xobjects = source.lookup(PDFName.of("XObject"));
  if (xobjects instanceof PDFDict && scope.replaced.size) {
    const next = xobjects.clone(context);
    for (const name of scope.replaced) if (!scope.kept.has(name)) next.delete(PDFName.of(name));
    for (const [name, ref] of scope.added) next.set(PDFName.of(name), ref);
    copy = source.clone(context);
    copy.set(PDFName.of("XObject"), next);
  }
  const properties = source.lookup(PDFName.of("Properties"));
  if (properties instanceof PDFDict) {
    let next: PDFDict | null = null;
    for (const [name] of properties.entries()) {
      const props = properties.lookup(name);
      if (!(props instanceof PDFDict) || !TEXT_COPIES.some((k) => props.has(PDFName.of(k)))) continue;
      const clean = props.clone(context);
      for (const k of TEXT_COPIES) clean.delete(PDFName.of(k));
      next ??= properties.clone(context);
      next.set(name, clean);
    }
    if (next) {
      copy ??= source.clone(context);
      copy.set(PDFName.of("Properties"), next);
    }
  }
  return copy;
}
