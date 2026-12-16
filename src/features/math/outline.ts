/**
 * Équation LaTeX → contours. MathJax compose la formule avec ses propres polices ; l'arbre SVG
 * obtenu est aplati en un seul tracé, sans police ni texte. Tout se passe sur l'ordinateur.
 * Ce module est lourd : il n'est chargé qu'à l'ouverture de l'éditeur d'équations.
 */
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import "mathjax-full/js/input/tex/ams/AmsConfiguration.js";
import "mathjax-full/js/input/tex/base/BaseConfiguration.js";
import "mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "mathjax-full/js/input/tex/cancel/CancelConfiguration.js";
import "mathjax-full/js/input/tex/configmacros/ConfigMacrosConfiguration.js";
import { mathjax } from "mathjax-full/js/mathjax.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { compose, formatPath, IDENTITY, parsePath, pathExtent, transformPath, type Affine, type PathCommand } from "./path";

export interface MathOutline {
  /** Contours, axe vertical vers le bas, 1000 unités par cadratin. */
  d: string;
  w: number;
  h: number;
}

export type MathFailure = { error: "empty" | "syntax" } | { error: "char"; char: string };

/** Marge autour des signes : certains débordent de leur boîte. */
const MARGIN = 40;

/** Commandes propres à l'éditeur, notations françaises et noms d'ensembles. */
const MACROS: Record<string, string | [string, number] | [string, number, string]> = {
  placeholder: ["{\\square}", 1],
  differentialD: "\\mathrm{d}",
  exponentialE: "\\mathrm{e}",
  imaginaryI: "\\mathrm{i}",
  imaginaryJ: "\\mathrm{j}",
  mleft: "\\left",
  mright: "\\right",
  degree: "{}^{\\circ}",
  R: "\\mathbb{R}",
  N: "\\mathbb{N}",
  Z: "\\mathbb{Z}",
  Q: "\\mathbb{Q}",
  C: "\\mathbb{C}",
  D: "\\mathbb{D}",
  upright: ["\\mathrm{#1}", 1],
  mathup: ["\\mathrm{#1}", 1],
  bold: ["\\mathbf{#1}", 1],
  euro: "\\text{€}",
};

// ---------------------------------------------------------------------------------------------
// Signes absents des polices de MathJax : lettres accentuées, guillemets, euro
// ---------------------------------------------------------------------------------------------

type CharData = [number, number, number, { p?: string; sk?: number }?];

const ACCENTS: Record<string, number> = { "\u0300": 0x2cb, "\u0301": 0x2ca, "\u0302": 0x2c6, "\u0308": 0xa8, "\u0303": 0x2dc };
const ACCENTED = "àâäãáéèêëîïíôöõóûùüúÿñÀÂÄÁÉÈÊËÎÏÍÔÖÓÛÙÜÚÑ";
const CEDILLA = "M222 5L208 -52Q272 -58 272 -108Q272 -170 176 -170Q142 -170 118 -160L126 -134Q148 -142 170 -142Q206 -142 206 -112Q206 -84 152 -80L182 5Z";

const CHEVRON = "M45 218L228 58L258 88L122 218L258 348L228 378Z";

/** Compose les signes manquants à partir de ceux qui existent (lettre et accent centré dessus). */
function addMissingChars(output: InstanceType<typeof SVG<unknown, unknown, unknown>>) {
  const font = (output as unknown as { font: { variant: Record<string, { chars: Record<number, CharData> }>; getChar(v: string, n: number): CharData | null } }).font;
  for (const variant of ["normal", "bold", "italic"]) {
    const chars = font.variant[variant]?.chars;
    if (!chars) continue;
    const get = (code: number): CharData | null => {
      const c = font.getChar(variant, code) ?? font.getChar("normal", code);
      return c?.[3]?.p ? c : null;
    };
    // Les données des polices omettent le « M » initial et le « Z » final.
    const at = (c: CharData, dx: number, dy: number, s = 1) => formatPath(transformPath(parsePath(`M${c[3]!.p}Z`), [s, 0, 0, s, dx, dy]));
    const define = (char: string, h: number, d: number, w: number, path: string) => {
      const code = char.codePointAt(0)!;
      if (!font.getChar(variant, code)?.[3]?.p) chars[code] = [h, d, w, { p: path.replace(/^M|Z$/g, "") }];
    };
    for (const char of ACCENTED) {
      const [base, mark] = char.normalize("NFD");
      const dotless = base === "i" ? get(0x131) : null;
      const letter = dotless ?? get(base.codePointAt(0)!);
      const accent = get(ACCENTS[mark]);
      if (!letter || !accent) continue;
      // Même règle que TeX : l'accent monte de ce dont la lettre dépasse la hauteur d'un « x ».
      const up = Math.max(0, letter[0] - 0.442);
      const path = at(letter, 0, 0) + at(accent, ((letter[2] - accent[2]) / 2) * 1000, up * 1000);
      define(char, accent[0] + up, letter[1], letter[2], path);
    }
    for (const [char, base] of [["ç", "c"], ["Ç", "C"]] as const) {
      const letter = get(base.codePointAt(0)!);
      if (letter) define(char, letter[0], 0.17, letter[2], at(letter, 0, 0) + formatPath(transformPath(parsePath(CEDILLA), [1, 0, 0, 1, letter[2] * 500 - 190, 0])));
    }
    const pair = (char: string, a: string, b: string, overlap: number) => {
      const [left, right] = [get(a.codePointAt(0)!), get(b.codePointAt(0)!)];
      if (left && right) define(char, Math.max(left[0], right[0]), Math.max(left[1], right[1]), left[2] + right[2] - overlap, at(left, 0, 0) + at(right, (left[2] - overlap) * 1000, 0));
    };
    pair("œ", "o", "e", 0.07);
    pair("Œ", "O", "E", 0.1);
    pair("æ", "a", "e", 0.07);
    define("«", 0.39, 0, 0.5, CHEVRON + formatPath(transformPath(parsePath(CHEVRON), [1, 0, 0, 1, 190, 0])));
    define("»", 0.39, 0, 0.5, formatPath(transformPath(parsePath(CHEVRON), [-1, 0, 0, 1, 310, 0])) + formatPath(transformPath(parsePath(CHEVRON), [-1, 0, 0, 1, 500, 0])));
    const c = get(0x43);
    if (c) define("€", c[0], c[1], c[2] + 0.03, at(c, 30, 0) + "M0 390L520 390L508 345L0 345ZM0 290L490 290L478 245L0 245Z");
  }
}

// ---------------------------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------------------------

const adaptor = liteAdaptor();
type Node = Parameters<typeof adaptor.kind>[0];

const createDocument = () => {
  RegisterHTMLHandler(adaptor);
  const input = new TeX({
    packages: ["base", "ams", "boldsymbol", "cancel", "configmacros"],
    macros: MACROS,
    maxBuffer: 20_000,
    formatError: (_jax: unknown, error: Error) => {
      throw error;
    },
  });
  const output = new SVG({ fontCache: "none" });
  addMissingChars(output as never);
  return mathjax.document("", { InputJax: input, OutputJax: output });
};
let document: ReturnType<typeof createDocument> | null = null;

/** Transformations d'un attribut SVG (translate, scale, rotate, matrix), de gauche à droite. */
function parseTransform(value: string | null | undefined): Affine {
  let m: Affine = IDENTITY;
  for (const [, name, args] of (value ?? "").matchAll(/(\w+)\(([^)]*)\)/g)) {
    const v = args.trim().split(/[\s,]+/).map(Number);
    if (v.some((n) => !Number.isFinite(n))) continue;
    if (name === "translate") m = compose(m, [1, 0, 0, 1, v[0], v[1] ?? 0]);
    else if (name === "scale") m = compose(m, [v[0], 0, 0, v[1] ?? v[0], 0, 0]);
    else if (name === "matrix" && v.length === 6) m = compose(m, v as unknown as Affine);
    else if (name === "rotate") {
      const [cos, sin] = [Math.cos((v[0] * Math.PI) / 180), Math.sin((v[0] * Math.PI) / 180)];
      m = compose(m, [cos, sin, -sin, cos, 0, 0]);
    }
  }
  return m;
}

const box = (x0: number, y0: number, x1: number, y1: number): PathCommand[] => [
  { op: "M", at: [x0, y0] },
  { op: "L", at: [x1, y0] },
  { op: "L", at: [x1, y1] },
  { op: "L", at: [x0, y1] },
  { op: "Z", at: [] },
];

class MissingChar extends Error {}

type Clip = { x0: number; y0: number; x1: number; y1: number };

function walk(node: Node, m: Affine, clip: Clip | null, out: PathCommand[]) {
  const kind = adaptor.kind(node);
  if (kind === "#text" || kind === "#comment") return;
  const attr = (name: string) => (adaptor.getAttribute(node as never, name) as string | undefined) ?? "";
  const num = (name: string) => Number.parseFloat(attr(name)) || 0;
  const here = compose(m, parseTransform(attr("transform")));
  const add = (path: PathCommand[]) => {
    // Les barres extensibles (accolades, racines) dépassent de leur cadre : elles y sont ramenées.
    const clamped = clip
      ? transformPath(path, parseTransform(attr("transform"))).map(({ op, at }) => ({
          op,
          at: at.map((v, i) => (i % 2 ? Math.min(clip.y1, Math.max(clip.y0, v)) : Math.min(clip.x1, Math.max(clip.x0, v)))),
        }))
      : null;
    out.push(...(clamped ? transformPath(clamped, m) : transformPath(path, here)));
  };
  switch (kind) {
    case "path": {
      const d = attr("d");
      if (d) add(parsePath(d));
      return;
    }
    case "rect": {
      const [x, y, w, h] = [num("x"), num("y"), num("width"), num("height")];
      // Cadre d'une formule ou d'un tableau : seul le bord est tracé.
      const frame = attr("fill") === "none" || attr("data-frame") !== "";
      const stroke = num("stroke-width") || 60;
      if (frame) {
        // Contour extérieur, puis intérieur dans l'autre sens.
        const s = stroke / 2;
        add(box(x - s, y - s, x + w + s, y + h + s));
        add([{ op: "M", at: [x + s, y + s] }, { op: "L", at: [x + s, y + h - s] }, { op: "L", at: [x + w - s, y + h - s] }, { op: "L", at: [x + w - s, y + s] }, { op: "Z", at: [] }]);
      } else if (w > 0 && h > 0) add(box(x, y, x + w, y + h));
      return;
    }
    case "line": {
      const [x1, y1, x2, y2] = [num("x1"), num("y1"), num("x2"), num("y2")];
      const length = Math.hypot(x2 - x1, y2 - y1);
      if (!length) return;
      const half = (num("stroke-width") || 60) / 2;
      const [nx, ny] = [(-(y2 - y1) / length) * half, ((x2 - x1) / length) * half];
      add([{ op: "M", at: [x1 + nx, y1 + ny] }, { op: "L", at: [x2 + nx, y2 + ny] }, { op: "L", at: [x2 - nx, y2 - ny] }, { op: "L", at: [x1 - nx, y1 - ny] }, { op: "Z", at: [] }]);
      return;
    }
    case "text": {
      const char = adaptor.textContent(node as never).trim();
      if (char) throw new MissingChar(char);
      return;
    }
    case "svg": {
      const [vx, vy, vw, vh] = attr("viewBox").split(/[\s,]+/).map(Number);
      if (!(vw > 0) || !(vh > 0)) return;
      const inner = compose(here, compose([1, 0, 0, 1, num("x"), num("y")], compose([num("width") / vw, 0, 0, num("height") / vh, 0, 0], [1, 0, 0, 1, -vx, -vy])));
      for (const child of adaptor.childNodes(node as never)) walk(child as Node, inner, { x0: vx, y0: vy, x1: vx + vw, y1: vy + vh }, out);
      return;
    }
    default:
      for (const child of adaptor.childNodes(node as never)) walk(child as Node, here, clip, out);
  }
}

const cache = new Map<string, MathOutline | MathFailure>();

/** Contours d'une équation, ou la raison pour laquelle elle ne peut pas être dessinée. */
export function mathOutline(latex: string): MathOutline | MathFailure {
  const key = latex.trim();
  if (!key) return { error: "empty" };
  let result = cache.get(key);
  if (!result) {
    result = compute(key);
    if (cache.size > 400) cache.clear();
    cache.set(key, result);
  }
  return result;
}

function compute(latex: string): MathOutline | MathFailure {
  try {
    document ??= createDocument();
    const container = document.convert(latex, { display: true }) as Node;
    const svg = adaptor.firstChild(container as never) as Node;
    const path: PathCommand[] = [];
    // La racine n'a pas d'unité utile : ses enfants sont déjà en millièmes de cadratin.
    for (const child of adaptor.childNodes(svg as never)) walk(child as Node, IDENTITY, null, path);
    const extent = pathExtent(path);
    if (!extent || extent.x1 - extent.x0 < 1 || extent.y1 - extent.y0 < 1) return { error: "empty" };
    const d = formatPath(transformPath(path, [1, 0, 0, 1, MARGIN - extent.x0, MARGIN - extent.y0]));
    return { d, w: Math.round(extent.x1 - extent.x0 + 2 * MARGIN), h: Math.round(extent.y1 - extent.y0 + 2 * MARGIN) };
  } catch (err) {
    return err instanceof MissingChar ? { error: "char", char: [...err.message][0] } : { error: "syntax" };
  }
}
