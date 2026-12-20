/**
 * Équation LaTeX → texte lisible sur une ligne : « (a+b)² = a²+2ab+b² », « √(x+1) », « 1/2 ».
 * C'est ce texte que la recherche trouve et que la copie colle, dans Goliath comme dans les
 * autres lecteurs (texte invisible écrit sur l'équation). Léger : sans MathJax.
 */

const SYMBOLS: Record<string, string> = {
  // Lettres grecques
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ",
  iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ", varrho: "ρ", sigma: "σ",
  varsigma: "ς", tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  // Opérations
  times: "×", div: "÷", cdot: "·", pm: "±", mp: "∓", ast: "*", star: "*", circ: "∘", bullet: "•", setminus: "\\",
  cup: "∪", cap: "∩", wedge: "∧", land: "∧", vee: "∨", lor: "∨", oplus: "⊕", otimes: "⊗",
  // Relations
  leq: "≤", le: "≤", leqslant: "≤", geq: "≥", ge: "≥", geqslant: "≥", neq: "≠", ne: "≠", approx: "≈", simeq: "≃", sim: "∼",
  equiv: "≡", propto: "∝", ll: "≪", gg: "≫", in: "∈", notin: "∉", ni: "∋", subset: "⊂", subseteq: "⊆", supset: "⊃",
  supseteq: "⊇", perp: "⊥", parallel: "∥", mid: "|", nmid: "∤",
  // Flèches
  to: "→", rightarrow: "→", leftarrow: "←", gets: "←", Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", iff: "⇔",
  implies: "⇒", leftrightarrow: "↔", mapsto: "↦", longrightarrow: "→", Longrightarrow: "⇒", longmapsto: "↦",
  uparrow: "↑", downarrow: "↓", nearrow: "↗", searrow: "↘",
  // Divers
  infty: "∞", partial: "∂", nabla: "∇", forall: "∀", exists: "∃", nexists: "∄", emptyset: "∅", varnothing: "∅",
  neg: "¬", lnot: "¬", angle: "∠", widehat: "", prime: "′", ldots: "…", cdots: "⋯", dots: "…", vdots: "⋮", ddots: "⋱",
  sum: "∑", prod: "∏", int: "∫", iint: "∬", iiint: "∭", oint: "∮", square: "□", Box: "□", triangle: "△", degree: "°",
  hbar: "ℏ", ell: "ℓ", aleph: "ℵ", Re: "ℜ", Im: "ℑ", wp: "℘", checkmark: "✓", dagger: "†", euro: "€",
  R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", D: "𝔻",
  // Délimiteurs
  langle: "⟨", rangle: "⟩", lbrace: "{", rbrace: "}", lvert: "|", rvert: "|", vert: "|", lVert: "‖", rVert: "‖", Vert: "‖",
  lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉", backslash: "\\",
};

const FUNCTIONS = new Set([
  "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "coth", "ln", "log", "lg",
  "exp", "lim", "liminf", "limsup", "min", "max", "sup", "inf", "det", "gcd", "deg", "dim", "ker", "arg", "Pr", "mod", "bmod",
]);

/** Commandes dont on garde simplement le contenu (police, accent, mise en valeur). */
const CONTENT = new Set([
  "text", "textrm", "textit", "textbf", "textsf", "texttt", "textup", "mbox", "mathrm", "mathit", "mathbf", "mathsf", "mathtt",
  "mathcal", "mathscr", "mathfrak", "boldsymbol", "bm", "operatorname", "upright", "mathup", "bold", "emph", "hbox",
  "overline", "underline", "bar", "vec", "overrightarrow", "overleftarrow", "hat", "widehat", "tilde", "widetilde", "dot",
  "ddot", "acute", "grave", "breve", "check", "cancel", "bcancel", "xcancel", "sout", "boxed", "displaystyle", "textstyle",
  "phantom", "underbrace", "overbrace", "color",
]);

/** Ensembles écrits avec \mathbb. */
const BLACKBOARD: Record<string, string> = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", D: "𝔻", K: "𝕂", P: "ℙ" };

/** Grands opérateurs : leurs bornes les suivent, puis une espace. */
const BIG = new Set(["sum", "prod", "coprod", "int", "iint", "iiint", "oint", "bigcup", "bigcap", "bigoplus", "bigotimes"]);
/** Commandes en mode texte : les espaces y comptent. */
const TEXT_MODE = new Set(["text", "textrm", "textit", "textbf", "textsf", "texttt", "textup", "mbox", "hbox", "emph"]);

const SPACING = new Set([",", ":", ";", " ", "quad", "qquad", "enspace", "thinspace", "medspace", "thickspace", "space", "nobreakspace"]);
const IGNORED = new Set(["left", "right", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "biggl", "biggr", "middle", "limits", "nolimits", "!", "displaystyle", "textstyle", "scriptstyle", "mleft", "mright", "notag", "nonumber"]);

/** Relations : entourées d'une espace pour se lire comme on les écrit. */
const RELATIONS = new Set(["=", "<", ">", "≤", "≥", "≠", "≈", "≃", "∼", "≡", "∝", "∈", "∉", "⊂", "⊆", "⊃", "⊇", "→", "←", "⇒", "⇐", "⇔", "↔", "↦"]);

const SUPERSCRIPT: Record<string, string> = { "1": "¹", "2": "²", "3": "³", "°": "°", "∘": "°", "′": "′", "'": "′" };

type Token = { kind: "cmd"; name: string } | { kind: "char"; ch: string };

function tokenize(latex: string): Token[] {
  const tokens: Token[] = [];
  const chars = [...latex];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "%") {
      while (i < chars.length && chars[i] !== "\n") i++;
      continue;
    }
    if (ch !== "\\") {
      tokens.push({ kind: "char", ch });
      continue;
    }
    let name = "";
    let j = i + 1;
    while (j < chars.length && /[a-zA-Z]/.test(chars[j])) name += chars[j++];
    if (!name && j < chars.length) name = chars[j++];
    tokens.push({ kind: "cmd", name });
    i = j - 1;
  }
  return tokens;
}

/** Le texte se lit sans parenthèses : un nombre, un mot, une lettre et ses indices. */
const atomic = (s: string) => /^[\p{L}\p{N}.,′°²³¹]+$/u.test(s) || /^[\p{L}\p{N}]+_[\p{L}\p{N}]+$/u.test(s);
const wrap = (s: string) => (atomic(s) ? s : `(${s})`);

class Reader {
  private i = 0;
  /** Profondeur de mode texte (\text{…}) : les espaces y sont gardées. */
  private text = 0;
  constructor(private tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.i];
  }

  private skipSpaces() {
    while (this.peek()?.kind === "char" && /\s/.test((this.peek() as { ch: string }).ch)) this.i++;
  }

  /** Toute la formule ; une accolade fermante en trop est ignorée. */
  all(): string {
    let out = this.sequence();
    while (this.peek()) {
      this.i++;
      out += this.sequence();
    }
    return out;
  }

  /** Suite d'éléments jusqu'à « } » ou à la fin (ou jusqu'à \end). */
  sequence(stopAtEnd = false): string {
    let out = "";
    for (;;) {
      const t = this.peek();
      if (!t) return out;
      if (t.kind === "char" && t.ch === "}") return out;
      if (stopAtEnd && t.kind === "cmd" && t.name === "end") return out;
      out += this.element(out);
    }
  }

  /** Argument : un groupe entre accolades, ou un seul élément. */
  argument(keepSpaces = false): string {
    this.skipSpaces();
    const t = this.peek();
    if (!t) return "";
    if (t.kind === "char" && t.ch === "{") {
      this.i++;
      const inner = this.sequence();
      if (this.peek()?.kind === "char") this.i++; // « } »
      return keepSpaces ? inner : inner.trim();
    }
    return this.element("").trim();
  }

  /** Argument facultatif entre crochets (racine n-ième). */
  private optional(): string | null {
    this.skipSpaces();
    const t = this.peek();
    if (t?.kind !== "char" || t.ch !== "[") return null;
    this.i++;
    let out = "";
    while (this.peek() && !(this.peek()!.kind === "char" && (this.peek() as { ch: string }).ch === "]")) out += this.element(out);
    this.i++;
    return out.trim();
  }

  /** Bornes d'un opérateur (indices, exposants, \limits). */
  private scripts(): string {
    let out = "";
    for (;;) {
      this.skipSpaces();
      const t = this.peek();
      if (t?.kind === "cmd" && (t.name === "limits" || t.name === "nolimits")) {
        this.i++;
        continue;
      }
      if (t?.kind !== "char" || (t.ch !== "^" && t.ch !== "_")) return out;
      this.i++;
      out += this.script(t.ch);
    }
  }

  private script(kind: "^" | "_"): string {
    const arg = this.argument();
    if (!arg) return "";
    if (kind === "^") {
      if (SUPERSCRIPT[arg]) return SUPERSCRIPT[arg];
      return arg.length === 1 ? `^${arg}` : `^(${arg})`;
    }
    return [...arg].length === 1 ? `_${arg}` : `_(${arg})`;
  }

  private environment(): string {
    const name = this.argument().replace(/\*$/, "");
    // Colonnes d'un tableau : {ccc}.
    if (name === "array" || name === "tabular") this.argument();
    const body = this.sequence(true);
    if (this.peek()?.kind === "cmd") {
      this.i++;
      this.argument();
    }
    const rows = body
      .split("\u0001")
      .map((r) => r.split("\u0002").map((c) => c.trim()).join(" "))
      .map((r) => r.trim())
      .filter(Boolean);
    const inner = rows.join(" ; ");
    switch (name) {
      case "pmatrix":
        return `(${inner})`;
      case "bmatrix":
        return `[${inner}]`;
      case "vmatrix":
        return `|${inner}|`;
      case "Vmatrix":
        return `‖${inner}‖`;
      case "cases":
        return `{ ${inner}`;
      default:
        return inner;
    }
  }

  private element(before: string): string {
    const t = this.tokens[this.i++];
    if (t.kind === "char") {
      switch (t.ch) {
        case "{": {
          const inner = this.sequence();
          if (this.peek()?.kind === "char") this.i++;
          return inner;
        }
        case "}":
          return "";
        case "^":
        case "_":
          return this.script(t.ch);
        case "&":
          return "\u0002";
        case "~":
          return " ";
        case "'":
          return "′";
        default:
          if (/\s/.test(t.ch)) return this.text ? " " : "";
          return RELATIONS.has(t.ch) ? ` ${t.ch} ` : t.ch === "-" ? "-" : t.ch;
      }
    }
    const name = t.name;
    if (name === "\\") return "\u0001";
    if (SPACING.has(name)) return " ";
    if (IGNORED.has(name)) return "";
    if (name === "frac" || name === "dfrac" || name === "tfrac" || name === "cfrac") {
      const num = this.argument();
      const den = this.argument();
      return `${wrap(num)}/${wrap(den)}`;
    }
    if (name === "binom" || name === "dbinom" || name === "tbinom") {
      const n = this.argument();
      const k = this.argument();
      return `C(${n}, ${k})`;
    }
    if (name === "sqrt") {
      const index = this.optional();
      const arg = this.argument();
      const root = !index ? "√" : index === "3" ? "∛" : index === "4" ? "∜" : `${index}√`;
      return root + wrap(arg);
    }
    if (name === "mathbb" || name === "Bbb") {
      const arg = this.argument();
      return [...arg].map((c) => BLACKBOARD[c] ?? c).join("");
    }
    if (name === "begin") return this.environment();
    if (name === "end") {
      this.argument();
      return "";
    }
    if (name === "placeholder") {
      this.argument();
      return "□";
    }
    if (name === "color" || name === "textcolor") {
      this.argument();
      return name === "textcolor" ? this.argument() : "";
    }
    if (TEXT_MODE.has(name)) {
      this.text++;
      const inner = this.argument(true);
      this.text--;
      return inner;
    }
    if (CONTENT.has(name)) return this.argument();
    if (FUNCTIONS.has(name) || BIG.has(name)) {
      const head = `${FUNCTIONS.has(name) && /[\p{L}\p{N})]$/u.test(before) ? " " : ""}${SYMBOLS[name] ?? name}${this.scripts()}`;
      this.skipSpaces();
      const next = this.peek();
      const opens = (next?.kind === "char" && next.ch === "(") || (next?.kind === "cmd" && /^(left|mleft|big|Big)$/.test(next.name));
      return opens ? head : `${head} `;
    }
    if (name === "differentialD") return "d";
    if (name === "exponentialE") return "e";
    if (name === "imaginaryI") return "i";
    if (name === "imaginaryJ") return "j";
    if (SYMBOLS[name] !== undefined) {
      const s = SYMBOLS[name];
      return RELATIONS.has(s) ? ` ${s} ` : s;
    }
    // Signe échappé : \{ \} \% \$ \& \# \_ \|
    if (name.length === 1 && !/[a-zA-Z]/.test(name)) return name === "|" ? "‖" : name;
    return name;
  }
}

/** Texte d'une équation, sur une ligne. Vide si la formule ne contient rien de lisible. */
export function mathPlainText(latex: string): string {
  if (!latex.trim()) return "";
  let text: string;
  try {
    text = new Reader(tokenize(latex.slice(0, 20_000))).all();
  } catch {
    return "";
  }
  return text
    .replace(/[\u0001\u0002]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\( /g, "(")
    .replace(/ \)/g, ")")
    .trim()
    .slice(0, 2000);
}
