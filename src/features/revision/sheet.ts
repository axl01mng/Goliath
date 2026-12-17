/** Mise en page de la fiche de révision : un PDF A4, une ou deux pages autant que possible. */
import {
  PDFDocument,
  PDFOperator,
  PDFOperatorNames,
  beginText,
  endText,
  rgb,
  setFillingRgbColor,
  setFontAndSize,
  setTextMatrix,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import { hexToRgb01 } from "../../lib/color";
import type { FontFiles } from "../export/fontFiles";
import { UnicodeFont } from "../export/unicodeFont";
import type { Span } from "./passages";

export interface SheetItem {
  color: string;
  text: string;
  /** Mots à faire ressortir dans la phrase (aucun : le texte entier est le passage surligné). */
  marks: Span[];
  /** Numéros des pages d'origine. */
  pages: number[];
  note?: string;
  image?: { jpeg: Uint8Array; width: number; height: number };
}

export interface SheetSection {
  /** Titre, absent pour une fiche dans l'ordre du cours. */
  title?: string;
  color?: string;
  items: SheetItem[];
}

export interface SheetInput {
  title: string;
  subtitle: string;
  sections: SheetSection[];
  /** Rappel des couleurs, pour une fiche dans l'ordre du cours. */
  legend: { color: string; name: string }[];
  columns: 1 | 2;
  /** Abréviation de « page ». */
  pageLabel: string;
}

export interface SheetResult {
  bytes: Uint8Array;
  pages: number;
  /** Des caractères manquaient dans la police. */
  missing: boolean;
}

const PAGE = { w: 595.28, h: 841.89 };
const MARGIN = 42;
const GUTTER = 22;
const FOOTER = 22;
/** Tailles essayées, de la plus confortable à la plus serrée. */
const SIZES = [11, 10.5, 10, 9.5, 9, 8.5];
const COMFORT = 10;
const GRAY = "#6b7280";
const INK = "#111827";

type Draw = (page: PDFPage) => void;

interface Token {
  text: string;
  width: number;
  marked: boolean;
  gray: boolean;
  /** Largeur de la fin du mot laissée sans couleur (ponctuation). */
  bare: number;
}

interface Line {
  tokens: Token[];
  width: number;
}

/** Teinte claire d'une couleur de surligneur : le texte noir reste lisible dessus. */
function tint(hex: string, strength = 0.6) {
  const { r, g, b } = hexToRgb01(hex);
  const mix = (v: number) => 1 - (1 - v) * strength;
  return rgb(mix(r), mix(g), mix(b));
}

class Composer {
  /** Dessins de chaque page, dans l'ordre. */
  readonly pages: Draw[][] = [];
  private current: Draw[] = [];
  private column = 0;
  private y = 0;
  private top = 0;

  constructor(
    private readonly columns: 1 | 2,
    private readonly size: number,
    private readonly regular: UnicodeFont,
    private readonly bold: UnicodeFont,
    /** Bas des colonnes. */
    private readonly floor: number,
  ) {
    this.newPage();
  }

  private newPage() {
    this.current = [];
    this.pages.push(this.current);
    this.column = 0;
    this.top = PAGE.h - MARGIN;
    this.y = this.top;
  }

  private draw(draw: Draw) {
    this.current.push(draw);
  }

  private get x() {
    return MARGIN + this.column * (this.columnWidth + GUTTER);
  }

  get columnWidth() {
    return (PAGE.w - 2 * MARGIN - (this.columns - 1) * GUTTER) / this.columns;
  }

  /** Passe à la colonne ou à la page suivante s'il ne reste pas `height`. */
  private room(height: number) {
    if (this.y - height >= this.floor || this.y === this.top) return;
    if (this.column + 1 < this.columns) {
      this.column++;
      this.y = this.top;
    } else this.newPage();
  }

  private space(height: number) {
    if (this.y !== this.top) this.y -= height;
  }

  private text(font: UnicodeFont, size: number, color: string, x: number, y: number, text: string) {
    this.draw((page) => {
      page.node.setFontDictionary(font.key, font.ref);
      const { r, g, b } = hexToRgb01(color);
      page.pushOperators(
        beginText(),
        setFillingRgbColor(r, g, b),
        setFontAndSize(font.key, size),
        setTextMatrix(1, 0, 0, 1, x, y),
        PDFOperator.of(PDFOperatorNames.ShowText, [font.encode(text)]),
        endText(),
      );
    });
  }

  private box(color: ReturnType<typeof rgb>, x: number, y: number, width: number, height: number) {
    this.draw((page) => page.drawRectangle({ x, y, width, height, color }));
  }

  /** Coupe en lignes ; un mot plus long que la colonne est coupé. */
  private wrap(tokens: (Token | "break")[], font: UnicodeFont, size: number, width: number): Line[] {
    const space = font.width(" ", size);
    const lines: Line[] = [{ tokens: [], width: 0 }];
    for (const token of tokens) {
      let line = lines[lines.length - 1];
      if (token === "break") {
        lines.push({ tokens: [], width: 0 });
        continue;
      }
      let rest: Token | null = token;
      while (rest) {
        const gap = line.tokens.length ? space : 0;
        if (line.width + gap + rest.width <= width) {
          line.tokens.push(rest);
          line.width += gap + rest.width;
          break;
        }
        if (line.tokens.length) {
          line = { tokens: [], width: 0 };
          lines.push(line);
          continue;
        }
        const chars: string[] = Array.from(rest.text);
        let n = 1;
        while (n < chars.length && font.width(chars.slice(0, n + 1).join(""), size) <= width) n++;
        const head = chars.slice(0, n).join("");
        const headWidth = font.width(head, size);
        line.tokens.push({ ...rest, text: head, width: headWidth, bare: 0 });
        line.width = headWidth;
        const tail: string = chars.slice(n).join("");
        if (!tail) break;
        rest = { ...rest, text: tail, width: font.width(tail, size) };
        line = { tokens: [], width: 0 };
        lines.push(line);
      }
    }
    return lines.filter((line) => line.tokens.length);
  }

  private tokens(text: string, font: UnicodeFont, size: number, options: { marks?: Span[]; gray?: boolean } = {}): (Token | "break")[] {
    const out: (Token | "break")[] = [];
    for (const m of text.matchAll(/\n|[^\s]+(?:[  ][^\s]+)*/g)) {
      if (m[0] === "\n") out.push("break");
      else {
        const mark = options.marks?.find(([a, b]) => m.index < b && m.index + m[0].length > a);
        const bare = mark ? font.width(m[0].slice(Math.max(0, mark[1] - m.index)), size) : 0;
        out.push({ text: m[0], width: font.width(m[0], size), marked: !!mark, gray: !!options.gray, bare });
      }
    }
    return out;
  }

  private paint(lines: Line[], font: UnicodeFont, size: number, indent: number, color: string, highlight?: string) {
    const leading = size * 1.32;
    const space = font.width(" ", size);
    for (const line of lines) {
      this.room(leading);
      this.y -= leading;
      const base = this.y + size * 0.3;
      let x = this.x + indent;
      // Mots voisins de même aspect : écrits d'un trait, et un seul fond de couleur.
      for (let i = 0; i < line.tokens.length; ) {
        const { marked, gray } = line.tokens[i];
        let j = i;
        let width = 0;
        while (j < line.tokens.length && line.tokens[j].marked === marked && line.tokens[j].gray === gray) {
          width += line.tokens[j].width + (j > i ? space : 0);
          j++;
        }
        if (marked && highlight) this.box(tint(highlight), x - 1, base - size * 0.24, width - line.tokens[j - 1].bare + 2, size * 1.14);
        this.text(font, size, gray ? GRAY : color, x, base, line.tokens.slice(i, j).map((token) => token.text).join(" "));
        x += width + space;
        i = j;
      }
    }
  }

  header(input: SheetInput) {
    const width = PAGE.w - 2 * MARGIN;
    const size = 18;
    for (const line of this.wrap(this.tokens(input.title, this.bold, size), this.bold, size, width)) {
      this.y -= size * 1.2;
      this.text(this.bold, size, INK, MARGIN, this.y + size * 0.25, line.tokens.map((token) => token.text).join(" "));
    }
    this.y -= 14;
    this.text(this.regular, 9, GRAY, MARGIN, this.y + 3, input.subtitle);
    if (input.legend.length) {
      this.y -= 18;
      let x = MARGIN;
      for (const { color, name } of input.legend) {
        const w = this.regular.width(name, 9);
        if (x > MARGIN && x + 13 + w > MARGIN + width) {
          x = MARGIN;
          this.y -= 14;
        }
        this.box(tint(color, 1), x, this.y + 2, 9, 9);
        this.text(this.regular, 9, INK, x + 13, this.y + 3, name);
        x += 13 + w + 16;
      }
    }
    this.y -= 12;
    // Les colonnes de la première page commencent sous le titre.
    this.top = this.y;
  }

  section(title: string, color: string) {
    const size = this.size * 1.2;
    const height = size * 1.5;
    this.space(this.size * 1.1);
    // Un titre ne reste pas seul en bas de colonne.
    this.room(height + this.size * 3.4);
    this.y -= height;
    const y = this.y;
    this.box(tint(color, 1), this.x, y, 4, height - 3);
    const [first] = this.wrap(this.tokens(title, this.bold, size), this.bold, size, this.columnWidth - 12);
    this.text(this.bold, size, INK, this.x + 11, y + size * 0.32, first?.tokens.map((token) => token.text).join(" ") ?? "");
    this.y -= this.size * 0.25;
  }

  item(item: SheetItem, image: PDFImage | null, pageLabel: string) {
    const { size, regular } = this;
    const indent = size * 1.15;
    const width = this.columnWidth - indent;
    const page = this.tokens(`${pageLabel} ${item.pages.join(", ")}`, regular, size, { gray: true });
    const lines = this.wrap([...this.tokens(item.text, regular, size, { marks: item.marks }), ...page], regular, size, width);
    const note = item.note ? this.wrap(this.tokens(item.note, regular, size * 0.92), regular, size * 0.92, width - 8) : [];

    this.space(size * 0.42);
    if (image && item.image) {
      const scale = Math.min(1, width / item.image.width, 260 / item.image.height);
      const [w, h] = [item.image.width * scale, item.image.height * scale];
      this.room(h + 4 + size * 1.32);
      this.bullet(item.color);
      this.y -= h + 4;
      const [x, y] = [this.x + indent, this.y + 2];
      this.draw((target) => target.drawImage(image, { x, y, width: w, height: h }));
    } else {
      this.room(size * 1.32 * Math.min(2, lines.length));
      this.bullet(item.color);
    }
    this.paint(lines, regular, size, indent, INK, item.color);
    if (note.length) {
      this.room(size * 1.3);
      const before = this.pages.length * 2 + this.column;
      const top = this.y - size * 0.15;
      this.paint(note, regular, size * 0.92, indent + 8, "#4b5563");
      // Filet le long de la note, si elle tient dans la même colonne.
      if (before === this.pages.length * 2 + this.column) this.box(rgb(0.82, 0.84, 0.87), this.x + indent, this.y, 1.2, top - this.y);
    }
  }

  private bullet(color: string) {
    const side = this.size * 0.55;
    this.box(tint(color, 1), this.x, this.y - this.size * 0.98, side, side);
  }

  footer(title: string) {
    const size = 8;
    const total = this.pages.length;
    if (total < 2) return;
    let short = title;
    while (short.length > 4 && this.regular.width(short, size) > PAGE.w - 2 * MARGIN - 60) short = `${short.slice(0, -2).trimEnd()}…`;
    this.pages.forEach((draws, i) => {
      const number = `${i + 1} / ${total}`;
      const y = MARGIN - 8;
      this.current = draws;
      if (i) this.text(this.regular, size, GRAY, MARGIN, y, short);
      this.text(this.regular, size, GRAY, PAGE.w - MARGIN - this.regular.width(number, size), y, number);
    });
  }
}

export async function revisionSheet(input: SheetInput, fonts: FontFiles): Promise<SheetResult> {
  const doc = await PDFDocument.create();
  const regular = new UnicodeFont(doc, fonts.regular, "LiberationSans");
  const bold = new UnicodeFont(doc, fonts.bold, "LiberationSans-Bold");
  const images = new Map<SheetItem, PDFImage>();
  for (const item of input.sections.flatMap((s) => s.items)) if (item.image) images.set(item, await doc.embedJpg(item.image.jpeg));

  const compose = (size: number, floor = MARGIN + FOOTER) => {
    const composer = new Composer(input.columns, size, regular, bold, floor);
    composer.header(input);
    for (const section of input.sections) {
      if (section.title) composer.section(section.title, section.color ?? "#9ca3af");
      for (const item of section.items) composer.item(item, images.get(item) ?? null, input.pageLabel);
    }
    return composer;
  };
  // La plus grande taille qui tient en une page, sinon en deux ; au-delà, une taille confortable.
  const tries = SIZES.map((size) => ({ size, composer: compose(size) }));
  const roomy = tries.filter((entry) => entry.size >= COMFORT);
  const best =
    roomy.find((entry) => entry.composer.pages.length === 1) ??
    tries.find((entry) => entry.composer.pages.length <= 2) ??
    tries.find((entry) => entry.size === COMFORT)!;
  let { composer } = best;
  if (input.columns === 2 && composer.pages.length === 1) {
    // Peu de contenu : les deux colonnes sont remplies à la même hauteur.
    let [low, high] = [MARGIN + FOOTER, PAGE.h - MARGIN];
    for (let i = 0; i < 9; i++) {
      const middle = (low + high) / 2;
      const shorter = compose(best.size, middle);
      if (shorter.pages.length === 1) {
        composer = shorter;
        low = middle;
      } else high = middle;
    }
  }
  composer.footer(input.title);

  for (const draws of composer.pages) {
    const page = doc.addPage([PAGE.w, PAGE.h]);
    for (const draw of draws) draw(page);
  }
  regular.finish();
  bold.finish();
  doc.setTitle(input.title);
  doc.setCreator("Goliath");
  doc.setProducer("Goliath");
  return { bytes: await doc.save(), pages: composer.pages.length, missing: regular.missing || bold.missing };
}
