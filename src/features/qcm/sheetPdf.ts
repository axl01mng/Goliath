/** Feuille de réponses à imprimer, d'après le plan de `sheet.ts`. */
import { PDFDocument, PDFOperator, PDFOperatorNames, beginText, endText, rgb, setFillingRgbColor, setFontAndSize, setTextMatrix, type PDFPage } from "pdf-lib";
import type { FontFiles } from "../export/fontFiles";
import { UnicodeFont } from "../export/unicodeFont";
import { BOX, boxAt, codeCell, CODE, CORNERS, encodeSpec, ID_DIGITS, ID_GRID, idBoxAt, letterOf, MARK, NAME_AREA, NUMBER, PAGE, WRITE_END, type SheetSpec } from "./sheet";

export interface SheetTexts {
  title: string;
  name: string;
  group: string;
  how: string;
  /** Grille du numéro : titre, puis noms des deux rangées. */
  number: string;
  tens: string;
  units: string;
}

const MM = 72 / 25.4;
const BLACK = rgb(0, 0, 0);

export async function mcqSheet(spec: SheetSpec, texts: SheetTexts, fonts: FontFiles): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const regular = new UnicodeFont(doc, fonts.regular, "LiberationSans");
  const bold = new UnicodeFont(doc, fonts.bold, "LiberationSans-Bold");
  const page = doc.addPage([PAGE.w * MM, PAGE.h * MM]);
  const Y = (mm: number) => (PAGE.h - mm) * MM;
  const square = (p: PDFPage, cx: number, cy: number, size: number) => p.drawRectangle({ x: (cx - size / 2) * MM, y: Y(cy + size / 2), width: size * MM, height: size * MM, color: BLACK });
  const write = (font: UnicodeFont, size: number, gray: number, x: number, y: number, text: string, align: "left" | "center" | "right" = "left") => {
    const width = font.width(text, size) / MM;
    const left = align === "center" ? x - width / 2 : align === "right" ? x - width : x;
    page.node.setFontDictionary(font.key, font.ref);
    page.pushOperators(beginText(), setFillingRgbColor(gray, gray, gray), setFontAndSize(font.key, size), setTextMatrix(1, 0, 0, 1, left * MM, Y(y)), PDFOperator.of(PDFOperatorNames.ShowText, [font.encode(text)]), endText());
  };
  const rule = (x1: number, x2: number, y: number) => page.drawLine({ start: { x: x1 * MM, y: Y(y) }, end: { x: x2 * MM, y: Y(y) }, thickness: 0.6, color: rgb(0.45, 0.45, 0.45) });

  for (const c of CORNERS) square(page, c.x, c.y, MARK);
  encodeSpec(spec).forEach((on, i) => on && square(page, codeCell(i).x, codeCell(i).y, CODE.size));

  // Nom et classe à gauche, numéro dans la liste à droite.
  const after = (text: string, x: number) => x + regular.width(text, 11) / MM + 2;
  write(regular, 11, 0, NAME_AREA.x, 30, texts.name);
  rule(after(texts.name, NAME_AREA.x), WRITE_END, 31);
  write(regular, 11, 0, NAME_AREA.x, 41, texts.group);
  rule(after(texts.group, NAME_AREA.x), WRITE_END, 42);
  write(regular, 7.5, 0.25, ID_GRID.x + ((ID_DIGITS - 1) * ID_GRID.pitch + ID_GRID.box) / 2, ID_GRID.y - 1.6, texts.number, "center");
  [texts.tens, texts.units].forEach((label, row) => {
    const top = idBoxAt(row, 0);
    write(regular, 6.5, 0.3, top.x - 1.4, top.y + ID_GRID.box - 1.1, label, "right");
    for (let digit = 0; digit < ID_DIGITS; digit++) {
      const { x, y } = idBoxAt(row, digit);
      write(regular, 7, 0.72, x + ID_GRID.box / 2, y + ID_GRID.box - 1.2, String(digit), "center");
      page.drawRectangle({ x: x * MM, y: Y(y + ID_GRID.box), width: ID_GRID.box * MM, height: ID_GRID.box * MM, borderWidth: 0.7, borderColor: rgb(0.15, 0.15, 0.15) });
    }
  });

  // Un titre trop long diminue, puis est coupé.
  let size = 15;
  while (size > 10 && bold.width(texts.title, size) / MM > 130) size -= 0.5;
  let title = texts.title;
  while (title.length > 4 && bold.width(`${title}…`, size) / MM > 130) title = title.slice(0, -1);
  write(bold, size, 0, 20, 56, title === texts.title ? title : `${title}…`);
  write(regular, 9, 0.3, 20, 63, texts.how);

  for (let q = 0; q < spec.questions; q++) {
    const first = boxAt(spec, q, 0);
    write(bold, 10.5, 0, first.x - 2.6, first.y + BOX - 1.3, String(q + 1), "right");
    for (let c = 0; c < spec.choices; c++) {
      const { x, y } = boxAt(spec, q, c);
      // La lettre est pâle : elle aide l'élève sans compter comme de l'encre.
      write(regular, 8, 0.72, x + BOX / 2, y + BOX - 1.55, letterOf(c), "center");
      page.drawRectangle({ x: x * MM, y: Y(y + BOX), width: BOX * MM, height: BOX * MM, borderWidth: 0.8, borderColor: rgb(0.15, 0.15, 0.15) });
    }
  }
  regular.finish();
  bold.finish();
  doc.setTitle(texts.title);
  doc.setCreator("Goliath");
  doc.setProducer("Goliath");
  return doc.save();
}

/** Place du numéro d'une question, pour y poser la correction. */
export const numberAt = (spec: Pick<SheetSpec, "questions" | "choices">, q: number) => {
  const { x, y } = boxAt(spec, q, 0);
  return { x: x - NUMBER, y: y + BOX / 2 };
};
