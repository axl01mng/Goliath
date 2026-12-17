/** Cartes à découper : huit par feuille A4, réponses au dos (recto verso, bord long). */
import { PDFDocument, PDFOperator, PDFOperatorNames, beginText, endText, rgb, setFillingRgbColor, setFontAndSize, setTextMatrix, type PDFPage } from "pdf-lib";
import type { FontFiles } from "../export/fontFiles";
import { UnicodeFont } from "../export/unicodeFont";

const PAGE = { w: 595.28, h: 841.89 };
const COLS = 2;
const ROWS = 4;
export const CARDS_PER_PAGE = COLS * ROWS;
const PADDING = 16;
const LEADING = 1.25;
const CUT = rgb(0.6, 0.6, 0.6);

/** Coupe un texte en lignes de la largeur donnée ; un mot trop long est coupé lui aussi. */
function wrap(text: string, font: UnicodeFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (font.width(longer, size) <= width) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const ch of word) {
        if (line && font.width(line + ch, size) > width) {
          lines.push(line);
          line = "";
        }
        line += ch;
      }
    }
    lines.push(line);
  }
  return lines;
}

export async function cardsPdf(title: string, cards: { front: string; back: string }[], fonts: FontFiles): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const regular = new UnicodeFont(doc, fonts.regular, "LiberationSans");
  const bold = new UnicodeFont(doc, fonts.bold, "LiberationSans-Bold");
  const [w, h] = [PAGE.w / COLS, PAGE.h / ROWS];

  const write = (page: PDFPage, font: UnicodeFont, text: string, column: number, row: number, largest: number) => {
    let size = largest;
    let lines = wrap(text, font, size, w - 2 * PADDING);
    while (size > 6 && lines.length * size * LEADING > h - 2 * PADDING) {
      size -= 0.5;
      lines = wrap(text, font, size, w - 2 * PADDING);
    }
    const middle = PAGE.h - (row + 0.5) * h;
    const top = middle + (lines.length * size * LEADING) / 2;
    page.node.setFontDictionary(font.key, font.ref);
    lines.forEach((line, i) => {
      if (!line) return;
      const x = (column + 0.5) * w - font.width(line, size) / 2;
      const y = top - i * size * LEADING - size * 0.93;
      page.pushOperators(beginText(), setFillingRgbColor(0.07, 0.09, 0.15), setFontAndSize(font.key, size), setTextMatrix(1, 0, 0, 1, x, y), PDFOperator.of(PDFOperatorNames.ShowText, [font.encode(line)]), endText());
    });
  };
  const cutLines = (page: PDFPage) => {
    const line = (x1: number, y1: number, x2: number, y2: number) => page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.5, color: CUT, dashArray: [4, 4] });
    for (let c = 1; c < COLS; c++) line(c * w, 0, c * w, PAGE.h);
    for (let r = 1; r < ROWS; r++) line(0, r * h, PAGE.w, r * h);
  };

  for (let start = 0; start < cards.length; start += CARDS_PER_PAGE) {
    const group = cards.slice(start, start + CARDS_PER_PAGE);
    const front = doc.addPage([PAGE.w, PAGE.h]);
    const back = doc.addPage([PAGE.w, PAGE.h]);
    cutLines(front);
    group.forEach((card, i) => {
      const [column, row] = [i % COLS, Math.floor(i / COLS)];
      write(front, bold, card.front, column, row, 15);
      write(back, regular, card.back, COLS - 1 - column, row, 14);
    });
  }
  regular.finish();
  bold.finish();
  doc.setTitle(title);
  doc.setCreator("Goliath");
  doc.setProducer("Goliath");
  return doc.save();
}
