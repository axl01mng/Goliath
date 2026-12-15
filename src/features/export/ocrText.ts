/**
 * Texte reconnu sur une page numérisée : écrit en texte invisible (mode de rendu 3) par-dessus
 * l'image, mot à mot, pour que la recherche, la copie et la sélection fonctionnent dans tous les
 * lecteurs de PDF. L'aspect de la page ne change pas.
 */
import {
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setCharacterSqueeze,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  TextRenderingMode,
  type PDFOperator,
} from "pdf-lib";
import type { OcrText, Point } from "../../state/types";
import { leans, withoutWords, wordMatrix } from "../ocr/layout";
import { applyMatrix, type Matrix } from "./coords";
import type { DocResources, ResourceSink } from "./painter";
import { sanitizeForCharset } from "./text";

/** Écrit un caractère absent de la police avec ses équivalents (« ﬁ » → « fi »), si possible. */
function encodable(text: string, charset: Set<number>): string {
  let out = "";
  for (const ch of text) {
    if (charset.has(ch.codePointAt(0)!)) {
      out += ch;
      continue;
    }
    const plain = ch.normalize("NFKD").replace(/\p{M}/gu, "");
    out += plain && [...plain].every((c) => charset.has(c.codePointAt(0)!)) ? plain : ch;
  }
  return sanitizeForCharset(out, charset).text;
}

const inside = (polygon: Point[], p: Point) => {
  let sign = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [a, b] = [polygon[i], polygon[(i + 1) % polygon.length]];
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross * sign < 0) return false;
    if (cross) sign = Math.sign(cross);
  }
  return true;
};

/**
 * Opérateurs du texte reconnu. `replaced` : zones (espace PDF) dont le texte a été remplacé par
 * « Modifier le texte » ; l'ancien ne doit plus y être trouvé.
 */
export async function ocrTextOps(ocr: OcrText, m: Matrix, res: DocResources, sink: ResourceSink, replaced: Point[][]): Promise<PDFOperator[]> {
  const lines = replaced.length
    ? withoutWords(ocr.lines, (center) => {
        const p = applyMatrix(m, center);
        return replaced.some((zone) => inside(zone, p));
      })
    : ocr.lines;
  if (!lines.length) return [];
  const font = await res.font("helvetica", false, false);
  const charset = res.charset(font);
  const name = sink.font(font.ref);
  const ops: PDFOperator[] = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)];
  for (const line of lines) {
    // Ligne penchée : PDF.js fusionnerait ses mots en un seul bloc droit, décalé en bout de ligne.
    // Une taille qui change d'un millième à chaque mot garde un bloc par mot, sans effet visible.
    const steps = leans(line);
    if (!steps) ops.push(setFontAndSize(name, line.s));
    line.words.forEach(([raw, , length], i) => {
      if (steps) ops.push(setFontAndSize(name, line.s + (i % 2) / 1000));
      const text = encodable(raw, charset);
      const natural = font.widthOfTextAtSize(text, line.s);
      if (!text || !natural) return;
      // Le mot est étiré ou resserré pour couvrir exactement son image.
      ops.push(
        setCharacterSqueeze(Math.min(1000, Math.max(1, (100 * length) / natural))),
        setTextMatrix(...wordMatrix(line, i, m)),
        showText(font.encodeText(i < line.words.length - 1 ? `${text} ` : text)),
      );
    });
  }
  ops.push(endText(), popGraphicsState());
  return ops;
}
