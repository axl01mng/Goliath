/**
 * Texte des équations dans le PDF enregistré : écrit en texte invisible (mode de rendu 3) sur
 * chaque équation, pour que la recherche la trouve et que la copie la colle dans tous les lecteurs.
 *
 * Comme l'habillage des pages, il est dessiné dans un objet à part, appelé par des flux marqués :
 * tant que les équations restent modifiables, Goliath retire ce texte à la réouverture et le
 * réécrit à l'enregistrement suivant (sinon il s'accumulerait). Équations aplaties : il reste.
 *
 * Les signes absents d'Helvetica (π, √, ≤, ∑…) sont écrits avec la police standard Symbol, que
 * tous les lecteurs connaissent et savent relire en Unicode ; le reste, au plus proche.
 */
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFStream,
  StandardFonts,
  TextRenderingMode,
  beginText,
  concatTransformationMatrix,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setCharacterSqueeze,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  type PDFFont,
  type PDFObject,
  type PDFOperator,
  type PDFPage,
  type PDFRef,
} from "pdf-lib";
import { Encodings } from "@pdf-lib/standard-fonts";
import type { DocModel, MathAnnotation } from "../../state/types";
import { equationText, MATH_STYLE } from "../math/textItems";
import { boxLocalMatrix, pageMatrix } from "./coords";
import { DictSink, type DocResources } from "./painter";

const N = (name: string) => PDFName.of(name);
/** Clé des flux ajoutés : nom de l'objet dessiné, ou « true » pour le flux d'ouverture. */
const FLAG = N("GoliathMath");

export interface TextRun {
  symbol: boolean;
  text: string;
}

/** Équivalents lisibles des signes qu'aucune des deux polices ne connaît. */
const PLAIN: Record<string, string> = {
  "∛": "3√", "∜": "4√", "∓": "-+", "≃": "≈", "≪": "<<", "≫": ">>", "∋": "∋", "∤": "∤", "↦": "→", "↗": "/", "↘": "\\",
  "∄": "¬∃", "ℏ": "h", "ℓ": "l", "⋯": "…", "⋮": ":", "⋱": "…", "□": "_", "△": "Δ", "⟨": "<", "⟩": ">", "‖": "||",
  "∬": "∫∫", "∭": "∫∫∫", "∮": "∫", "∘": "°", "′": "'", "ϑ": "θ", "ς": "σ", "ϖ": "π", "✓": "v", "⊕": "⊕", "⊗": "⊗",
};

/**
 * Découpe un texte en suites d'une même police : Helvetica quand elle a le signe, sinon Symbol,
 * sinon un équivalent (« ℝ » → « R », « ∛ » → « 3√ »).
 */
export function textRuns(text: string, plain: Set<number>, symbol: Set<number>): TextRun[] {
  const runs: TextRun[] = [];
  const push = (symbolic: boolean, ch: string) => {
    const last = runs[runs.length - 1];
    if (last && last.symbol === symbolic) last.text += ch;
    else runs.push({ symbol: symbolic, text: ch });
  };
  const place = (ch: string, depth: number) => {
    const code = ch.codePointAt(0)!;
    if (plain.has(code)) return push(false, ch);
    if (symbol.has(code)) return push(true, ch);
    if (depth > 1) return;
    const other = PLAIN[ch] ?? ch.normalize("NFKD").replace(/\p{M}/gu, "");
    if (other && other !== ch) for (const c of other) place(c, depth + 1);
    else if (ch.trim()) push(false, "?");
  };
  for (const ch of text) place(ch, 0);
  return runs;
}

export interface MathTextOptions {
  /** Retirable à la réouverture (les équations restent modifiables) ; sinon pour de bon. */
  live: boolean;
}

export async function writeMathText(doc: PDFDocument, pages: PDFPage[], model: DocModel, res: DocResources, options: MathTextOptions): Promise<void> {
  const byPage = new Map<string, MathAnnotation[]>();
  for (const a of model.annotations) {
    if (a.type !== "math" || !equationText(a.latex)) continue;
    byPage.set(a.pageId, [...(byPage.get(a.pageId) ?? []), a]);
  }
  if (!byPage.size) return;
  const ctx = doc.context;
  const helvetica = await res.font("helvetica", false, false);
  const plain = res.charset(helvetica);
  let symbolFont: PDFFont | null = null;
  const symbol = async () => (symbolFont ??= await doc.embedFont(StandardFonts.Symbol));
  // Police ajoutée au fichier seulement si une équation en a besoin.
  const symbolSet = new Set(Encodings.Symbol.supportedCodePoints);
  const flagged = (content: string, value: PDFObject): PDFRef => {
    const stream = ctx.stream(content);
    if (options.live) stream.dict.set(FLAG, value);
    return ctx.register(stream);
  };
  const opening = flagged("q\n", PDFBool.True);

  for (let i = 0; i < pages.length; i++) {
    const pm = model.pages[i];
    const equations = byPage.get(pm.id);
    if (!equations) continue;
    const page = pages[i];
    const m = pageMatrix(pm);
    const sink = new DictSink();
    const ops: PDFOperator[] = [];
    for (const a of equations) {
      const runs = textRuns(equationText(a.latex), plain, symbolSet);
      if (!runs.length) continue;
      const size = a.rect.h / (MATH_STYLE.ascent - MATH_STYLE.descent);
      const fonts = await Promise.all(runs.map((r) => (r.symbol ? symbol() : helvetica)));
      const natural = runs.reduce((w, r, k) => w + fonts[k].widthOfTextAtSize(r.text, size), 0);
      if (!natural) continue;
      ops.push(
        pushGraphicsState(),
        concatTransformationMatrix(...m),
        concatTransformationMatrix(...boxLocalMatrix(a.rect, a.rotation)),
        beginText(),
        setTextRenderingMode(TextRenderingMode.Invisible),
        // Le texte est étiré ou resserré pour couvrir exactement l'équation.
        setCharacterSqueeze(Math.min(1000, Math.max(1, (100 * a.rect.w) / natural))),
        setTextMatrix(1, 0, 0, 1, 0, -MATH_STYLE.descent * size),
      );
      runs.forEach((r, k) => ops.push(setFontAndSize(sink.font(fonts[k].ref), size), showText(fonts[k].encodeText(r.text))));
      ops.push(endText(), popGraphicsState());
    }
    if (!ops.length) continue;
    const form = ctx.register(ctx.formXObject(ops, { BBox: [...pm.view], Matrix: [1, 0, 0, 1, 0, 0], Resources: sink.toDict(doc) }));

    // Ressources propres à la page : elles sont souvent partagées entre plusieurs pages.
    const resources = page.node.Resources()?.clone(ctx) ?? ctx.obj({});
    const xobjects = resources.lookupMaybe(N("XObject"), PDFDict)?.clone(ctx) ?? ctx.obj({});
    let name = "GolMath";
    for (let n = 2; xobjects.has(N(name)); n++) name = `GolMath${n}`;
    xobjects.set(N(name), form);
    resources.set(N("XObject"), xobjects);
    page.node.set(N("Resources"), resources);

    const call = flagged(`\nQ\nq /${name} Do Q\n`, N(name));
    const raw = page.node.get(N("Contents"));
    const contents = page.node.lookup(N("Contents"));
    const old = contents instanceof PDFArray ? contents.asArray() : raw ? [raw] : [];
    page.node.set(N("Contents"), ctx.obj([opening, ...old, call]));
  }
}

/** Retire le texte d'équations écrit par `writeMathText` en mode retirable. */
export function removeMathText(doc: PDFDocument): boolean {
  let found = false;
  for (const page of doc.getPages()) {
    const contents = page.node.lookup(N("Contents"));
    if (!(contents instanceof PDFArray)) continue;
    for (let i = contents.size() - 1; i >= 0; i--) {
      const stream = contents.lookup(i);
      const flag = stream instanceof PDFStream ? stream.dict.get(FLAG) : undefined;
      if (!flag) continue;
      found = true;
      contents.remove(i);
      if (flag instanceof PDFName) page.node.Resources()?.lookupMaybe(N("XObject"), PDFDict)?.delete(flag);
    }
  }
  return found;
}
