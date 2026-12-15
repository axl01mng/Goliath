/**
 * Modification réelle du texte d'origine : les glyphes situés dans les zones modifiées sont
 * retirés du flux de contenu de la page (et des formulaires XObject qu'elle utilise). Chaque
 * glyphe retiré est remplacé par un décalage équivalent dans un opérateur TJ, si bien que le
 * reste de la ligne ne bouge pas. Le nouveau texte est ensuite dessiné par l'export.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFPage, PDFRef, PDFStream, type PDFContext } from "pdf-lib";
import type { Point } from "../../state/types";
import { applyEdits, hexString, parseContent, pdfNumber, type ByteEdit, type CsValue } from "./contentStream";
import { applyMatrix, IDENTITY, multiply, type Matrix } from "./coords";
import { codeOf, fontInfo, streamBytes, type FontInfo } from "./pdfFonts";

export interface GlyphRecord {
  font: FontInfo;
  code: number;
  /** Début du glyphe sur la ligne de base (espace utilisateur de la page). */
  origin: Point;
  /** Taille effective du texte dans l'espace de la page. */
  size: number;
  /** Sens d'écriture (vecteur unitaire, espace de la page). */
  dir: Point;
}

export interface RegionResult {
  /** Glyphes visibles retirés, dans l'ordre du flux. */
  glyphs: GlyphRecord[];
  /** Glyphes invisibles retirés (texte de reconnaissance de caractères sur un scan). */
  hidden: number;
  /** Du texte de la zone n'a pas pu être retiré (police non prise en charge, texte de découpe…). */
  blocked: boolean;
}

export interface PageTextEdit {
  regions: RegionResult[];
  /** Codes affichés par chaque police de la page (avant suppression). */
  used: Map<FontInfo, Set<number>>;
}

interface TextState {
  ctm: Matrix;
  tc: number;
  tw: number;
  th: number;
  tl: number;
  font: FontInfo | null;
  tfs: number;
  tr: number;
  ts: number;
}

/**
 * Ressources d'un flux en cours de lecture. Les formulaires modifiés ne sont pas écrits dans ce
 * dictionnaire, qui peut être partagé avec d'autres pages : ils sont ajoutés à une copie (voir
 * `rebuiltResources`), d'où l'ancien formulaire est retiré s'il n'est plus appelé.
 */
export interface Scope {
  resources: PDFDict | undefined;
  /** Copies modifiées de formulaires, par nouveau nom. */
  added: Map<string, PDFRef>;
  /** Noms de formulaires remplacés par une copie lors d'au moins un appel. */
  replaced: Set<string>;
  /** Noms encore appelés tels quels. */
  kept: Set<string>;
}

export const newScope = (resources: PDFDict | undefined): Scope => ({ resources, added: new Map(), replaced: new Set(), kept: new Set() });

/**
 * Copie des ressources avec les formulaires modifiés, sans les formulaires d'origine qui ne sont
 * plus appelés : non référencés, ceux-ci (et le texte retiré qu'ils contiennent) disparaissent du
 * fichier à l'enregistrement. `null` si rien n'a été remplacé.
 */
export function rebuiltResources(context: PDFContext, scope: Scope): PDFDict | null {
  const xobjects = scope.resources?.lookup(PDFName.of("XObject"));
  if (!scope.resources || !(xobjects instanceof PDFDict) || scope.added.size === 0) return null;
  const resources = scope.resources.clone(context);
  const copy = xobjects.clone(context);
  for (const name of scope.replaced) if (!scope.kept.has(name)) copy.delete(PDFName.of(name));
  for (const [name, ref] of scope.added) copy.set(PDFName.of(name), ref);
  resources.set(PDFName.of("XObject"), copy);
  return resources;
}

export const MAX_DEPTH = 6;

const initialState = (): TextState => ({ ctm: IDENTITY, tc: 0, tw: 0, th: 1, tl: 0, font: null, tfs: 0, tr: 0, ts: 0 });

/** Vrai si `p` est dans le polygone (règle pair-impair). */
export function insidePolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

class Remover {
  readonly result: PageTextEdit;
  private stack = new Set<PDFStream>();
  private counter = 0;

  constructor(
    private context: PDFContext,
    private regions: Point[][],
    /** Appelé pour chaque glyphe affiché (lecture du texte d'une page). */
    private observer?: (glyph: PageGlyph) => void,
  ) {
    this.result = { regions: regions.map(() => ({ glyphs: [], hidden: 0, blocked: false })), used: new Map() };
  }

  private regionAt(p: Point): number {
    return this.regions.findIndex((poly) => insidePolygon(p, poly));
  }

  private font(resources: PDFDict | undefined, name: string): FontInfo | null {
    const fonts = resources?.lookup(PDFName.of("Font"));
    if (!(fonts instanceof PDFDict)) return null;
    const raw = fonts.get(PDFName.of(name));
    const dict = this.context.lookup(raw);
    if (!(dict instanceof PDFDict)) return null;
    try {
      return fontInfo(dict, raw instanceof PDFRef ? raw : null);
    } catch (err) {
      console.warn("Police illisible", name, err);
      return null;
    }
  }

  private uniqueName(dict: PDFDict, taken: Map<string, unknown>, prefix: string): string {
    for (;;) {
      const name = `${prefix}${++this.counter}`;
      if (!dict.has(PDFName.of(name)) && !taken.has(name)) return name;
    }
  }

  /** Parcourt un flux de contenu ; renvoie les remplacements à y faire. */
  run(bytes: Uint8Array, scope: Scope, initial: TextState, depth: number): ByteEdit[] {
    const resources = scope.resources;
    const edits: ByteEdit[] = [];
    // Un formulaire XObject hérite de l'état graphique au moment de son appel.
    let gs: TextState = { ...initial };
    const saved: TextState[] = [];
    let tm: Matrix = IDENTITY;
    let tlm: Matrix = IDENTITY;
    const nums = (o: CsValue[]) => o.map((v) => (v.t === "num" ? v.v : 0));

    const newLine = (tx: number, ty: number) => {
      tlm = multiply(tlm, [1, 0, 0, 1, tx, ty]);
      tm = tlm;
    };

    /** Affiche une suite de chaînes et de décalages ; renvoie le TJ de remplacement s'il le faut. */
    const show = (items: (Uint8Array | number)[]): string | null => {
      const font = gs.font;
      const out: (Uint8Array | number)[] = [];
      let changed = false;
      if (!font || !font.supported || font.vertical) {
        // Positions incalculables : on ne retire rien, mais on signale la zone touchée.
        const at = this.regionAt(applyMatrix(multiply(gs.ctm, tm), { x: 0, y: gs.ts }));
        if (at >= 0) this.result.regions[at].blocked = true;
        return null;
      }
      let used = this.result.used.get(font);
      if (!used) this.result.used.set(font, (used = new Set()));
      const visible = gs.tr !== 3 && gs.tr !== 7;
      const clipping = gs.tr >= 4;
      for (const item of items) {
        if (typeof item === "number") {
          tm = multiply(tm, [1, 0, 0, 1, -(item / 1000) * gs.tfs * gs.th, 0]);
          out.push(item);
          continue;
        }
        for (const bytes of font.split(item)) {
          const code = codeOf(bytes);
          used.add(code);
          const w0 = font.width(code);
          const spacing = bytes.length === 1 && code === 32 ? gs.tw : 0;
          const advance = (w0 * gs.tfs + gs.tc + spacing) * gs.th;
          const m = multiply(gs.ctm, tm);
          if (this.observer) {
            const len = Math.hypot(m[0], m[1]) || 1;
            this.observer({
              font,
              code,
              origin: applyMatrix(m, { x: 0, y: gs.ts }),
              size: Math.abs(gs.tfs) * Math.hypot(m[2], m[3]),
              dir: { x: m[0] / len, y: m[1] / len },
              text: font.unicode(code) ?? "\ufffd",
              visible,
              end: applyMatrix(m, { x: w0 * gs.tfs * gs.th, y: gs.ts }),
            });
          }
          const midY = ((font.ascent + font.descent) / 2) * gs.tfs + gs.ts;
          let region = this.regionAt(applyMatrix(m, { x: (w0 / 2) * gs.tfs * gs.th, y: midY }));
          // Une espace n'est retirée que si elle est entière dans la zone (entre deux mots remplacés) :
          // celles qui bordent le texte remplacé restent, pour que le texte copié garde ses espaces.
          const blank = (bytes.length === 1 && code === 32) || /^\s$/.test(font.unicode(code) ?? "");
          if (region >= 0 && blank) {
            const left = this.regionAt(applyMatrix(m, { x: 0, y: midY }));
            const right = this.regionAt(applyMatrix(m, { x: w0 * gs.tfs * gs.th, y: midY }));
            if (left !== region || right !== region) region = -1;
          }
          if (region >= 0 && gs.tfs !== 0) {
            const r = this.result.regions[region];
            if (clipping) {
              r.blocked = true;
              out.push(bytes);
            } else {
              changed = true;
              // Décalage TJ équivalent à l'avance du glyphe retiré (espacements compris).
              out.push((-(w0 * gs.tfs + gs.tc + spacing) * 1000) / gs.tfs);
              if (visible) {
                const len = Math.hypot(m[0], m[1]) || 1;
                r.glyphs.push({
                  font,
                  code,
                  origin: applyMatrix(m, { x: 0, y: gs.ts }),
                  size: Math.abs(gs.tfs) * Math.hypot(m[2], m[3]),
                  dir: { x: (m[0] / len) * Math.sign(gs.th || 1), y: (m[1] / len) * Math.sign(gs.th || 1) },
                });
              } else {
                r.hidden++;
              }
            }
          } else {
            out.push(bytes);
          }
          tm = multiply(tm, [1, 0, 0, 1, advance, 0]);
        }
      }
      if (!changed) return null;
      // Codes consécutifs regroupés, décalages consécutifs additionnés.
      const parts: string[] = [];
      let run: number[] = [];
      let pending = 0;
      const flushRun = () => {
        if (run.length) parts.push(hexString(Uint8Array.from(run)));
        run = [];
      };
      for (const item of out) {
        if (typeof item === "number") {
          flushRun();
          pending += item;
        } else {
          if (pending) parts.push(pdfNumber(pending));
          pending = 0;
          run.push(...item);
        }
      }
      flushRun();
      if (pending) parts.push(pdfNumber(pending));
      return parts.length ? `[${parts.join(" ")}] TJ` : "";
    };

    const showItems = (v: CsValue | undefined): (Uint8Array | number)[] => {
      if (!v) return [];
      if (v.t === "str") return [v.v];
      if (v.t === "arr") return v.v.flatMap((x): (Uint8Array | number)[] => (x.t === "str" ? [x.v] : x.t === "num" ? [x.v] : []));
      return [];
    };

    for (const op of parseContent(bytes)) {
      const o = op.operands;
      switch (op.op) {
        case "q":
          saved.push({ ...gs });
          break;
        case "Q":
          gs = saved.pop() ?? gs;
          break;
        case "cm": {
          const [a, b, c, d, e, f] = nums(o);
          if (o.length === 6) gs.ctm = multiply(gs.ctm, [a, b, c, d, e, f]);
          break;
        }
        case "BT":
          tm = IDENTITY;
          tlm = IDENTITY;
          break;
        case "Tc":
          gs.tc = nums(o)[0] ?? 0;
          break;
        case "Tw":
          gs.tw = nums(o)[0] ?? 0;
          break;
        case "Tz":
          gs.th = (nums(o)[0] ?? 100) / 100;
          break;
        case "TL":
          gs.tl = nums(o)[0] ?? 0;
          break;
        case "Tr":
          gs.tr = nums(o)[0] ?? 0;
          break;
        case "Ts":
          gs.ts = nums(o)[0] ?? 0;
          break;
        case "Tf": {
          const name = o[0]?.t === "name" ? o[0].v : "";
          gs.font = this.font(resources, name);
          gs.tfs = o[1]?.t === "num" ? o[1].v : 0;
          break;
        }
        case "Td": {
          const [tx, ty] = nums(o);
          newLine(tx ?? 0, ty ?? 0);
          break;
        }
        case "TD": {
          const [tx, ty] = nums(o);
          gs.tl = -(ty ?? 0);
          newLine(tx ?? 0, ty ?? 0);
          break;
        }
        case "Tm": {
          const [a, b, c, d, e, f] = nums(o);
          if (o.length === 6) {
            tm = [a, b, c, d, e, f];
            tlm = tm;
          }
          break;
        }
        case "T*":
          newLine(0, -gs.tl);
          break;
        case "Tj":
        case "TJ": {
          const replacement = show(showItems(o[0]));
          if (replacement !== null) edits.push({ start: op.start, end: op.end, text: replacement });
          break;
        }
        case "'": {
          newLine(0, -gs.tl);
          const replacement = show(showItems(o[0]));
          if (replacement !== null) edits.push({ start: op.start, end: op.end, text: `T* ${replacement}` });
          break;
        }
        case '"': {
          const [aw, ac] = nums(o);
          gs.tw = aw ?? 0;
          gs.tc = ac ?? 0;
          newLine(0, -gs.tl);
          const replacement = show(showItems(o[2]));
          if (replacement !== null) edits.push({ start: op.start, end: op.end, text: `${pdfNumber(gs.tw)} Tw ${pdfNumber(gs.tc)} Tc T* ${replacement}` });
          break;
        }
        case "Do": {
          if (o[0]?.t !== "name") break;
          const name = o[0].v;
          const fresh = depth < MAX_DEPTH ? this.form(scope, name, gs, depth) : null;
          if (fresh) {
            edits.push({ start: op.start, end: op.end, text: `/${fresh} Do` });
            scope.replaced.add(name);
          } else {
            scope.kept.add(name);
          }
          break;
        }
      }
    }
    return edits;
  }

  /** Formulaire XObject : s'il contient du texte à retirer, copie modifiée sous un nouveau nom. */
  private form(scope: Scope, name: string, gs: TextState, depth: number): string | null {
    const xobjects = scope.resources?.lookup(PDFName.of("XObject"));
    if (!(xobjects instanceof PDFDict)) return null;
    const stream = xobjects.lookup(PDFName.of(name));
    if (!(stream instanceof PDFStream) || this.stack.has(stream)) return null;
    if (stream.dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Form")) return null;
    const matrix = stream.dict.lookup(PDFName.of("Matrix"));
    const fm: Matrix =
      matrix instanceof PDFArray && matrix.size() === 6
        ? (matrix.asArray().map((x) => (this.context.lookup(x) as PDFNumber)?.asNumber?.() ?? 0) as Matrix)
        : IDENTITY;
    const own = stream.dict.lookup(PDFName.of("Resources"));
    let bytes: Uint8Array;
    try {
      bytes = streamBytes(stream);
    } catch {
      return null;
    }
    // Sans ressources propres, le formulaire utilise celles de l'appelant (même portée).
    const inner = own instanceof PDFDict ? newScope(own) : scope;
    this.stack.add(stream);
    const edits = this.run(bytes, inner, { ...gs, ctm: multiply(gs.ctm, fm) }, depth + 1);
    this.stack.delete(stream);
    if (edits.length === 0) return null;
    const entries: Record<string, unknown> = {};
    for (const [key, value] of stream.dict.entries()) {
      const k = key.decodeText();
      if (k !== "Length" && k !== "Filter" && k !== "DecodeParms") entries[k] = value;
    }
    if (inner !== scope) {
      const rebuilt = rebuiltResources(this.context, inner);
      if (rebuilt) entries.Resources = rebuilt;
    }
    const copy = this.context.flateStream(applyEdits(bytes, edits), entries as never);
    const fresh = this.uniqueName(xobjects, scope.added, "GolTx");
    scope.added.set(fresh, this.context.register(copy));
    return fresh;
  }
}

/** Contenu (décodé et concaténé) d'une page. */
export function pageContent(page: PDFPage): Uint8Array | null {
  const contents = page.node.Contents();
  const streams: PDFStream[] = [];
  if (contents instanceof PDFStream) streams.push(contents);
  else if (contents instanceof PDFArray) {
    for (const item of contents.asArray()) {
      const s = page.doc.context.lookup(item);
      if (s instanceof PDFStream) streams.push(s);
    }
  }
  const parts: Uint8Array[] = [];
  for (const s of streams) {
    try {
      parts.push(streamBytes(s));
    } catch {
      return null;
    }
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0));
  let k = 0;
  for (const p of parts) {
    out.set(p, k);
    k += p.length;
    out[k++] = 0x0a;
  }
  return out;
}

/**
 * Retire de la page le texte situé dans les zones (polygones dans l'espace utilisateur PDF de
 * la page). Le contenu de la page n'est remplacé que si du texte a été retiré.
 */
export function removeTextInRegions(page: PDFPage, regions: Point[][]): PageTextEdit {
  const context = page.doc.context;
  const remover = new Remover(context, regions);
  const bytes = pageContent(page);
  if (!bytes) {
    remover.result.regions.forEach((r) => (r.blocked = true));
    return remover.result;
  }
  const raw = page.node.getInheritableAttribute(PDFName.of("Resources"));
  const resources = context.lookup(raw);
  const scope = newScope(resources instanceof PDFDict ? resources : undefined);
  const edits = remover.run(bytes, scope, initialState(), 0);
  if (edits.length) {
    // L'ancien contenu n'est plus référencé : il ne sera pas écrit dans le fichier.
    const stream = context.flateStream(applyEdits(bytes, edits));
    page.node.set(PDFName.of("Contents"), context.obj([context.register(stream)]));
    const rebuilt = rebuiltResources(context, scope);
    if (rebuilt) page.node.set(PDFName.of("Resources"), rebuilt);
  }
  return remover.result;
}

export interface PageGlyph extends GlyphRecord {
  text: string;
  visible: boolean;
  /** Fin du glyphe sur la ligne de base, sans l'espacement ajouté entre les caractères. */
  end: Point;
}

/** Glyphes affichés par une page, dans l'ordre du flux (texte et position). */
export function listGlyphs(page: PDFPage): PageGlyph[] {
  const glyphs: PageGlyph[] = [];
  const context = page.doc.context;
  const remover = new Remover(context, [], (g) => glyphs.push(g));
  const bytes = pageContent(page);
  if (!bytes) return glyphs;
  const resources = context.lookup(page.node.getInheritableAttribute(PDFName.of("Resources")));
  remover.run(bytes, newScope(resources instanceof PDFDict ? resources : undefined), initialState(), 0);
  return glyphs;
}
