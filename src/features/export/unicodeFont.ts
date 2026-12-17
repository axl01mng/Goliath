/**
 * Police TrueType incorporée dans un PDF produit par Goliath. Les polices standard du PDF ne
 * connaissent que les lettres d'Europe de l'Ouest ; un cours de maths ou de grec a besoin de plus.
 * Seuls les glyphes utilisés sont écrits dans le fichier.
 */
import { PDFDocument, PDFHexString, PDFName, type PDFRef } from "pdf-lib";

interface Table {
  at: number;
  length: number;
}

/** Tables nécessaires à l'affichage ; les autres (mise en page, noms) ne servent pas dans un PDF. */
const KEPT = ["cvt ", "fpgm", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "prep"];

/** Caractères rares remplacés par un équivalent présent dans toutes les polices. */
const EQUIVALENTS: Record<string, string> = {
  " ": " ",
  " ": " ",
  " ": " ",
  " ": " ",
  "‐": "-",
  "‑": "-",
  "−": "–",
  "": "•",
  "": "→",
};

export class UnicodeFont {
  readonly ref: PDFRef;
  readonly name: string;
  /** Vrai si un caractère manquait et a été remplacé par « ? ». */
  missing = false;
  private readonly view: DataView;
  private readonly tables = new Map<string, Table>();
  private readonly unitsPerEm: number;
  private readonly metrics: number;
  private readonly glyphCount: number;
  private readonly longLoca: boolean;
  private readonly glyphs = new Map<number, number>();
  /** Glyphes utilisés et leur texte. */
  private readonly used = new Map<number, string>();

  constructor(
    private readonly doc: PDFDocument,
    private readonly bytes: Uint8Array,
    name: string,
  ) {
    this.ref = doc.context.nextRef();
    this.name = `GOLIAT+${name}`;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = this.view.getUint16(4);
    for (let i = 0; i < count; i++) {
      const at = 12 + i * 16;
      this.tables.set(String.fromCharCode(...bytes.subarray(at, at + 4)), { at: this.view.getUint32(at + 8), length: this.view.getUint32(at + 12) });
    }
    const head = this.table("head").at;
    this.unitsPerEm = this.view.getUint16(head + 18);
    this.longLoca = this.view.getInt16(head + 50) === 1;
    this.metrics = this.view.getUint16(this.table("hhea").at + 34);
    this.glyphCount = this.view.getUint16(this.table("maxp").at + 4);
    this.readCharacters();
  }

  private table(tag: string): Table {
    const table = this.tables.get(tag);
    if (!table) throw new Error(`Police incomplète : table ${tag} absente.`);
    return table;
  }

  /** Correspondance caractère → glyphe (table « cmap », formats 4 et 12). */
  private readCharacters() {
    const { view } = this;
    const { at } = this.table("cmap");
    for (let i = 0; i < view.getUint16(at + 2); i++) {
      const sub = at + view.getUint32(at + 4 + i * 8 + 4);
      const format = view.getUint16(sub);
      if (format === 12) {
        for (let g = 0; g < view.getUint32(sub + 12); g++) {
          const group = sub + 16 + g * 12;
          const [first, last, glyph] = [view.getUint32(group), view.getUint32(group + 4), view.getUint32(group + 8)];
          for (let c = first; c <= last; c++) this.glyphs.set(c, glyph + c - first);
        }
      } else if (format === 4) {
        const segments = view.getUint16(sub + 6) / 2;
        for (let s = 0; s < segments; s++) {
          const last = view.getUint16(sub + 14 + s * 2);
          const first = view.getUint16(sub + 16 + (segments + s) * 2);
          const delta = view.getUint16(sub + 16 + (2 * segments + s) * 2);
          const rangeAt = sub + 16 + (3 * segments + s) * 2;
          const range = view.getUint16(rangeAt);
          for (let c = first; c <= last && c !== 0xffff; c++) {
            const glyph = range ? view.getUint16(rangeAt + range + (c - first) * 2) : c;
            if (glyph || !range) this.glyphs.set(c, (glyph + delta) & 0xffff);
          }
        }
      }
    }
  }

  private advance(glyph: number): number {
    return this.view.getUint16(this.table("hmtx").at + Math.min(glyph, this.metrics - 1) * 4) / this.unitsPerEm;
  }

  private glyphOf(ch: string): number {
    const known = this.glyphs.get(ch.codePointAt(0)!);
    if (known) return known;
    const other = EQUIVALENTS[ch];
    if (other) return this.glyphs.get(other.codePointAt(0)!) ?? 0;
    // Marques invisibles : rien à dessiner.
    if (/\p{Cf}|\p{Cc}/u.test(ch)) return -1;
    this.missing = true;
    const unknown = this.glyphs.get(63) ?? 0;
    this.used.set(unknown, "?");
    return unknown;
  }

  width(text: string, size: number): number {
    let sum = 0;
    for (const ch of text.normalize("NFC")) {
      const glyph = this.glyphOf(ch);
      if (glyph >= 0) sum += this.advance(glyph);
    }
    return sum * size;
  }

  encode(text: string): PDFHexString {
    let hex = "";
    for (const ch of text.normalize("NFC")) {
      const glyph = this.glyphOf(ch);
      if (glyph < 0) continue;
      if (!this.used.has(glyph)) this.used.set(glyph, ch);
      hex += glyph.toString(16).padStart(4, "0");
    }
    return PDFHexString.of(hex);
  }

  private glyphRange(glyph: number): [number, number] {
    const { at } = this.table("loca");
    return this.longLoca
      ? [this.view.getUint32(at + glyph * 4), this.view.getUint32(at + glyph * 4 + 4)]
      : [this.view.getUint16(at + glyph * 2) * 2, this.view.getUint16(at + glyph * 2 + 2) * 2];
  }

  /** Glyphes utilisés, avec ceux dont ils sont composés (« é » = « e » et l'accent). */
  private closure(): Set<number> {
    const kept = new Set<number>([0, ...this.used.keys()]);
    const { at } = this.table("glyf");
    for (const glyph of kept) {
      const [from, to] = this.glyphRange(glyph);
      if (to - from < 10 || this.view.getInt16(at + from) >= 0) continue;
      let p = at + from + 10;
      for (;;) {
        const flags = this.view.getUint16(p);
        kept.add(this.view.getUint16(p + 2));
        p += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
        if (!(flags & 0x20)) break;
      }
    }
    return kept;
  }

  /** Fichier de police réduit aux glyphes utilisés ; leur numéro ne change pas. */
  private subset(): Uint8Array {
    const kept = this.closure();
    const source = this.table("glyf");
    const loca = new DataView(new ArrayBuffer((this.glyphCount + 1) * 4));
    const parts: Uint8Array[] = [];
    let size = 0;
    for (let glyph = 0; glyph < this.glyphCount; glyph++) {
      loca.setUint32(glyph * 4, size);
      if (!kept.has(glyph)) continue;
      const [from, to] = this.glyphRange(glyph);
      parts.push(this.bytes.subarray(source.at + from, source.at + to));
      size += to - from;
    }
    loca.setUint32(this.glyphCount * 4, size);
    const glyf = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      glyf.set(part, offset);
      offset += part.length;
    }

    const contents = KEPT.filter((tag) => this.tables.has(tag)).map((tag): [string, Uint8Array] => {
      const { at, length } = this.table(tag);
      if (tag === "glyf") return [tag, glyf];
      if (tag === "loca") return [tag, new Uint8Array(loca.buffer)];
      const copy = this.bytes.slice(at, at + length);
      // Positions des glyphes réécrites sur 32 bits.
      if (tag === "head") new DataView(copy.buffer).setInt16(50, 1);
      return [tag, copy];
    });
    const padded = (length: number) => (length + 3) & ~3;
    const header = 12 + contents.length * 16;
    const out = new Uint8Array(header + contents.reduce((sum, [, data]) => sum + padded(data.length), 0));
    const view = new DataView(out.buffer);
    const power = Math.floor(Math.log2(contents.length));
    view.setUint32(0, 0x00010000);
    view.setUint16(4, contents.length);
    view.setUint16(6, 16 << power);
    view.setUint16(8, power);
    view.setUint16(10, contents.length * 16 - (16 << power));
    let at = header;
    contents.forEach(([tag, data], i) => {
      const entry = 12 + i * 16;
      for (let c = 0; c < 4; c++) out[entry + c] = tag.charCodeAt(c);
      out.set(data, at);
      let sum = 0;
      for (let p = at; p < at + padded(data.length); p += 4) sum = (sum + view.getUint32(p)) >>> 0;
      view.setUint32(entry + 4, sum);
      view.setUint32(entry + 8, at);
      view.setUint32(entry + 12, data.length);
      at += padded(data.length);
    });
    return out;
  }

  /** Écrit la police dans le document, une fois tout le texte placé. */
  finish(): void {
    const { context } = this.doc;
    const em = (units: number) => Math.round((units * 1000) / this.unitsPerEm);
    const head = this.table("head").at;
    const hhea = this.table("hhea").at;
    const file = this.subset();
    const fontFile = context.register(context.flateStream(file, { Length1: file.length }));
    const ascent = em(this.view.getInt16(hhea + 4));
    const descriptor = context.register(
      context.obj({
        Type: "FontDescriptor",
        FontName: this.name,
        Flags: 32,
        FontBBox: [36, 38, 40, 42].map((at) => em(this.view.getInt16(head + at))),
        ItalicAngle: 0,
        Ascent: ascent,
        Descent: em(this.view.getInt16(hhea + 6)),
        CapHeight: ascent,
        StemV: /bold/i.test(this.name) ? 140 : 80,
        FontFile2: fontFile,
      }),
    );
    const glyphs = [...this.used.keys()].sort((a, b) => a - b);
    const descendant = context.register(
      context.obj({
        Type: "Font",
        Subtype: "CIDFontType2",
        BaseFont: this.name,
        CIDSystemInfo: { Registry: PDFHexString.fromText("Adobe"), Ordering: PDFHexString.fromText("Identity"), Supplement: 0 },
        FontDescriptor: descriptor,
        CIDToGIDMap: "Identity",
        W: glyphs.flatMap((glyph) => [glyph, [Math.round(this.advance(glyph) * 1000)]]),
      }),
    );
    const hex4 = (n: number) => n.toString(16).padStart(4, "0");
    const utf16 = (ch: string) => Array.from({ length: ch.length }, (_, i) => hex4(ch.charCodeAt(i))).join("");
    const lines = glyphs.map((glyph) => `<${hex4(glyph)}> <${utf16(this.used.get(glyph)!)}>`);
    const blocks: string[] = [];
    for (let i = 0; i < lines.length; i += 100) {
      const block = lines.slice(i, i + 100);
      blocks.push(`${block.length} beginbfchar\n${block.join("\n")}\nendbfchar`);
    }
    const toUnicode = context.register(
      context.flateStream(
        `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n${blocks.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`,
      ),
    );
    context.assign(
      this.ref,
      context.obj({ Type: "Font", Subtype: "Type0", BaseFont: this.name, Encoding: "Identity-H", DescendantFonts: [descendant], ToUnicode: toUnicode }),
    );
  }

  /** Nom de la police dans les ressources d'une page. */
  readonly key = PDFName.of(`Gol${Math.random().toString(36).slice(2, 8)}`);
}
