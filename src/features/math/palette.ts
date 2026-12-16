/** Palette de l'éditeur d'équations, par thème. */
import type { MessageKey } from "../../i18n";

export interface PaletteKey {
  id: string;
  /** Formule insérée : « #@ » reprend ce qui est sélectionné ou juste avant, « #? » est une case. */
  insert: string;
  /** Dessin de la touche, si ce n'est pas la formule elle-même. */
  icon?: string;
  /** Libellé traduit, ou nom du signe tel quel. */
  label: MessageKey | { name: string };
}

const key = (id: string, insert: string, icon?: string): PaletteKey => ({ id, insert, icon, label: `math.key.${id}` as MessageKey });
const greek = (name: string): PaletteKey => ({ id: name, insert: `\\${name}`, label: { name } });

export interface PaletteTab {
  id: "base" | "geometry" | "analysis" | "sets" | "greek" | "layout";
  keys: PaletteKey[];
}

const box = "\\square";

export const PALETTE_TABS: PaletteTab[] = [
  {
    id: "base",
    keys: [
      key("fraction", "\\frac{#@}{#?}", `\\frac{${box}}{${box}}`),
      key("square", "#@^{2}", `${box}^2`),
      key("power", "#@^{#?}", `${box}^{${box}}`),
      key("index", "#@_{#?}", `${box}_{${box}}`),
      key("sqrt", "\\sqrt{#@}", `\\sqrt{${box}}`),
      key("root", "\\sqrt[#?]{#@}", `\\sqrt[3]{${box}}`),
      key("parentheses", "\\left(#@\\right)", `(${box})`),
      key("absolute", "\\left|#@\\right|", `|${box}|`),
      key("times", "\\times"),
      key("divide", "\\div"),
      key("plusMinus", "\\pm"),
      key("notEqual", "\\neq"),
      key("lessEqual", "\\leqslant"),
      key("greaterEqual", "\\geqslant"),
      key("approx", "\\approx"),
      key("pi", "\\pi"),
      key("percent", "\\%"),
      key("euro", "\\text{€}", "\\euro"),
    ],
  },
  {
    id: "geometry",
    keys: [
      key("vector", "\\overrightarrow{#@}", "\\overrightarrow{AB}"),
      key("angle", "\\widehat{#@}", "\\widehat{ABC}"),
      key("degree", "\\degree", "90\\degree"),
      key("parallel", "\\parallel"),
      key("perpendicular", "\\perp"),
      key("triangle", "\\triangle"),
      key("overline", "\\overline{#@}", "\\overline{AB}"),
      key("norm", "\\left\\Vert #@\\right\\Vert", `\\Vert ${box}\\Vert`),
      key("coordinates", "\\begin{pmatrix}#?\\\\#?\\end{pmatrix}", "\\begin{pmatrix}x\\\\y\\end{pmatrix}"),
      key("cos", "\\cos\\left(#?\\right)", "\\cos"),
      key("sin", "\\sin\\left(#?\\right)", "\\sin"),
      key("tan", "\\tan\\left(#?\\right)", "\\tan"),
    ],
  },
  {
    id: "analysis",
    keys: [
      key("function", "f\\left(#?\\right)", "f(x)"),
      key("derivative", "f^{\\prime}\\left(#?\\right)", "f'(x)"),
      key("sum", "\\sum_{#?}^{#?}#?", "\\sum"),
      key("product", "\\prod_{#?}^{#?}#?", "\\prod"),
      key("integral", "\\int_{#?}^{#?}#?\\,\\differentialD x", "\\int"),
      key("limit", "\\lim_{#?\\to #?}", "\\lim"),
      key("exp", "\\exponentialE^{#?}", `\\mathrm{e}^{${box}}`),
      key("ln", "\\ln\\left(#?\\right)", "\\ln"),
      key("log", "\\log\\left(#?\\right)", "\\log"),
      key("infinity", "\\infty"),
      key("arrow", "\\to"),
      key("mapsto", "\\mapsto"),
      key("partial", "\\frac{\\partial #?}{\\partial #?}", "\\partial"),
    ],
  },
  {
    id: "sets",
    keys: [
      key("naturals", "\\mathbb{N}"),
      key("integers", "\\mathbb{Z}"),
      key("rationals", "\\mathbb{Q}"),
      key("reals", "\\mathbb{R}"),
      key("complexes", "\\mathbb{C}"),
      key("in", "\\in"),
      key("notIn", "\\notin"),
      key("subset", "\\subset"),
      key("union", "\\cup"),
      key("intersection", "\\cap"),
      key("empty", "\\varnothing"),
      key("without", "\\setminus"),
      key("interval", "\\left[#?\\,;#?\\right]", "[a\\,;b]"),
      key("forAll", "\\forall"),
      key("exists", "\\exists"),
      key("implies", "\\Rightarrow"),
      key("equivalent", "\\Leftrightarrow"),
      key("binomial", "\\binom{#?}{#?}", "\\binom{n}{k}"),
    ],
  },
  {
    id: "greek",
    keys: ["alpha", "beta", "gamma", "delta", "varepsilon", "theta", "lambda", "mu", "nu", "pi", "rho", "sigma", "tau", "varphi", "psi", "omega", "Gamma", "Delta", "Lambda", "Sigma", "Phi", "Omega"].map(greek),
  },
  {
    id: "layout",
    keys: [
      key("steps", "\\begin{aligned}#?&=#?\\\\&=#?\\end{aligned}", "\\begin{aligned}a&=b\\\\&=c\\end{aligned}"),
      key("system", "\\begin{cases}#?\\\\#?\\end{cases}", "\\begin{cases}x\\\\y\\end{cases}"),
      key("matrix", "\\begin{pmatrix}#?&#?\\\\#?&#?\\end{pmatrix}", "\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}"),
      key("cancel", "\\cancel{#@}", "\\cancel{6}"),
      key("boxed", "\\boxed{#@}", "\\boxed{x}"),
      key("blank", "\\placeholder{}", box),
    ],
  },
];
