/** Papiers d'école : réglures dessinées en tracés, à leurs vraies dimensions. */
import { PDFDocument, PDFName, PDFOperator, PDFOperatorNames as Ops, PDFNumber } from "pdf-lib";

export type Ruling = "blank" | "seyes" | "seyesLarge" | "small" | "lines" | "millimetre" | "dots" | "music";
export const RULINGS: Ruling[] = ["blank", "seyes", "seyesLarge", "small", "lines", "millimetre", "dots", "music"];

export const MM = 72 / 25.4;

/** Segments d'une même couleur et d'une même épaisseur ; des points si `dot`. Origine en haut à gauche. */
export interface RulingLayer {
  color: string;
  width: number;
  lines: [x1: number, y1: number, x2: number, y2: number][];
  dot?: boolean;
}

const VIOLET = "#8f86cf";
const PALE = "#bcd7ee";
const RED = "#e2607a";
const BLUE = "#a7bbdf";
const ORANGE = "#e58f5e";

const steps = (from: number, to: number, step: number) => Array.from({ length: Math.max(0, Math.floor((to - from) / step + 1e-6) + 1) }, (_, k) => from + k * step);

/** Réglure Seyès (grands carreaux) : interligne de 2 mm, ou 3 mm pour les petites classes. */
function seyes(w: number, h: number, line: number): RulingLayer[] {
  const square = 4 * line;
  const margin = w > 170 * MM ? 35 * MM : 24 * MM;
  const top = 26 * MM;
  const bottom = h - 12 * MM;
  const strong = steps(top, bottom, square);
  const last = strong[strong.length - 1];
  const fine = steps(top - 3 * line, last, line).filter((y) => !strong.some((s) => Math.abs(s - y) < 0.1));
  const vertical = [...steps(margin, w, square), ...steps(square - margin, 0, square).map((x) => -x)];
  return [
    { color: PALE, width: 0.3, lines: fine.map((y) => [0, y, w, y]) },
    { color: VIOLET, width: 0.45, lines: [...strong.map((y): RulingLayer["lines"][number] => [0, y, w, y]), ...vertical.map((x): RulingLayer["lines"][number] => [x, 0, x, h])] },
    { color: RED, width: 0.8, lines: [[margin, 0, margin, h]] },
  ];
}

export function rulingLayers(kind: Ruling, w: number, h: number): RulingLayer[] {
  switch (kind) {
    case "blank":
      return [];
    case "seyes":
      return seyes(w, h, 2 * MM);
    case "seyesLarge":
      return seyes(w, h, 3 * MM);
    case "small":
      return [{ color: BLUE, width: 0.35, lines: [...steps(5 * MM, w - 1, 5 * MM).map((x): RulingLayer["lines"][number] => [x, 0, x, h]), ...steps(5 * MM, h - 1, 5 * MM).map((y): RulingLayer["lines"][number] => [0, y, w, y])] }];
    case "lines": {
      const margin = w > 170 * MM ? 25 * MM : 18 * MM;
      return [
        { color: BLUE, width: 0.45, lines: steps(25 * MM, h - 12 * MM, 8 * MM).map((y) => [0, y, w, y]) },
        { color: RED, width: 0.8, lines: [[margin, 0, margin, h]] },
      ];
    }
    case "millimetre": {
      // Un nombre entier de centimètres, centré, pour que la dernière case soit complète.
      const across = Math.floor((w / MM - 14) / 10) * 10;
      const down = Math.floor((h / MM - 14) / 10) * 10;
      const [x0, y0] = [(w - across * MM) / 2, (h - down * MM) / 2];
      const [x1, y1] = [x0 + across * MM, y0 + down * MM];
      const pick = (test: (k: number) => boolean): RulingLayer["lines"] => [
        ...steps(0, across, 1).filter(test).map((k): RulingLayer["lines"][number] => [x0 + k * MM, y0, x0 + k * MM, y1]),
        ...steps(0, down, 1).filter(test).map((k): RulingLayer["lines"][number] => [x0, y0 + k * MM, x1, y0 + k * MM]),
      ];
      return [
        // À l'écran, une ligne fait au moins un pixel : la couleur, plus que l'épaisseur, les distingue.
        { color: "#f9dfcf", width: 0.22, lines: pick((k) => k % 5 !== 0) },
        { color: "#f2b998", width: 0.35, lines: pick((k) => k % 10 === 5) },
        { color: ORANGE, width: 0.6, lines: pick((k) => k % 10 === 0) },
      ];
    }
    case "dots":
      return [{ color: "#8a94a6", width: 0.9, dot: true, lines: steps(5 * MM, h - 1, 5 * MM).flatMap((y) => steps(5 * MM, w - 1, 5 * MM).map((x): RulingLayer["lines"][number] => [x, y, x, y])) }];
    case "music": {
      const side = 15 * MM;
      const staves = steps(22 * MM, h - 22 * MM, 22 * MM);
      return [{ color: "#4b5563", width: 0.45, lines: staves.flatMap((y) => steps(0, 4, 1).map((k): RulingLayer["lines"][number] => [side, y + k * 2 * MM, w - side, y + k * 2 * MM])) }];
    }
  }
}

/** PDF de `count` pages réglées. La réglure n'y est écrite qu'une fois. */
export async function ruledPdf(kind: Ruling, w: number, h: number, count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const n = (v: number) => PDFNumber.of(Math.round(v * 1000) / 1000);
  const ops: PDFOperator[] = [];
  for (const layer of rulingLayers(kind, w, h)) {
    const [r, g, b] = [1, 3, 5].map((i) => n(parseInt(layer.color.slice(i, i + 2), 16) / 255));
    ops.push(PDFOperator.of(Ops.StrokingColorRgb, [r, g, b]), PDFOperator.of(Ops.SetLineWidth, [n(layer.width)]), PDFOperator.of(Ops.SetLineCapStyle, [n(layer.dot ? 1 : 0)]));
    for (const [x1, y1, x2, y2] of layer.lines) ops.push(PDFOperator.of(Ops.MoveTo, [n(x1), n(h - y1)]), PDFOperator.of(Ops.LineTo, [n(x2), n(h - y2)]));
    ops.push(PDFOperator.of(Ops.StrokePath));
  }
  const paper = context.register(context.formXObject(ops, { BBox: context.obj([0, 0, w, h]) }));
  for (let i = 0; i < count; i++) {
    const page = doc.addPage([w, h]);
    page.node.setXObject(PDFName.of("Papier"), paper);
    page.node.addContentStream(context.register(context.contentStream([PDFOperator.of(Ops.DrawObject, [PDFName.of("Papier")])])));
  }
  doc.setCreator("Goliath");
  doc.setProducer("Goliath");
  return doc.save();
}
