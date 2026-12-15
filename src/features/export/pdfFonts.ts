/**
 * Polices d'un PDF existant, vues par le remplacement de texte : découpage des chaînes en codes,
 * avance de chaque glyphe, correspondance avec Unicode (dans les deux sens).
 */
import { Encodings, Font, FontNames, type EncodingType } from "@pdf-lib/standard-fonts";
import { PDFArray, PDFDict, PDFFlateStream, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream } from "pdf-lib";
import { parseContent, type CsValue } from "./contentStream";
import { undoPredictor } from "./predictor";

export interface FontInfo {
  /** Nom PostScript, sans le préfixe de sous-ensemble. */
  baseFont: string;
  dict: PDFDict;
  /** Référence du dictionnaire de police (null s'il est direct). */
  ref: PDFRef | null;
  /** Faux si les positions des glyphes ne peuvent pas être calculées. */
  supported: boolean;
  vertical: boolean;
  type3: boolean;
  /** Police incorporée en sous-ensemble : seuls les glyphes utilisés sont présents. */
  subset: boolean;
  /** Hauteurs au-dessus et au-dessous de la ligne de base, en fractions de la taille. */
  ascent: number;
  descent: number;
  /** Découpe une chaîne en codes (octets de chaque code). */
  split(bytes: Uint8Array): Uint8Array[];
  /** Avance du glyphe, en fractions de la taille de police. */
  width(code: number): number;
  unicode(code: number): string | undefined;
  /** Octets du code qui produit ce caractère, s'il existe. */
  encode(ch: string): Uint8Array | undefined;
}

export const codeOf = (bytes: Uint8Array) => bytes.reduce((n, b) => n * 256 + b, 0);

/** Contenu décodé d'un flux. */
export function streamBytes(stream: PDFStream): Uint8Array {
  if (stream instanceof PDFRawStream) return undoPredictor(stream, decodePDFRawStream(stream).decode());
  if (stream instanceof PDFFlateStream) return stream.getUnencodedContents();
  return stream.getContents();
}

const num = (obj: unknown, fallback: number) => (obj instanceof PDFNumber ? obj.asNumber() : fallback);
const nameOf = (obj: unknown) => (obj instanceof PDFName ? obj.decodeText() : undefined);

/* ---------- Encodages simples et noms de glyphes ---------- */

interface CodeTable {
  names: (string | undefined)[];
  unicode: (number | undefined)[];
}

const tables = new Map<EncodingType, CodeTable>();
function table(enc: EncodingType): CodeTable {
  let t = tables.get(enc);
  if (!t) {
    t = { names: [], unicode: [] };
    for (const cp of enc.supportedCodePoints) {
      const { code, name } = enc.encodeUnicodeCodePoint(cp);
      if (t.names[code] === undefined) {
        t.names[code] = name;
        t.unicode[code] = cp;
      }
    }
    tables.set(enc, t);
  }
  return t;
}

let glyphNames: Map<string, number> | null = null;
const EXTRA_GLYPHS: Record<string, number> = {
  fi: 0xfb01,
  fl: 0xfb02,
  ff: 0xfb00,
  ffi: 0xfb03,
  ffl: 0xfb04,
  minus: 0x2212,
  nbspace: 0xa0,
  sfthyphen: 0xad,
  dotlessi: 0x131,
  Lslash: 0x141,
  lslash: 0x142,
  quotesingle: 0x27,
  grave: 0x60,
};
/** Unicode d'un nom de glyphe (liste Adobe, réduite aux écritures latines, et uniXXXX). */
export function glyphUnicode(name: string): number | undefined {
  if (!glyphNames) {
    glyphNames = new Map(Object.entries(EXTRA_GLYPHS));
    const t = table(Encodings.WinAnsi);
    t.names.forEach((n, code) => {
      if (n && !glyphNames!.has(n)) glyphNames!.set(n, t.unicode[code]!);
    });
  }
  const known = glyphNames.get(name);
  if (known !== undefined) return known;
  const uni = /^uni([0-9A-Fa-f]{4})/.exec(name) ?? /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  return uni ? parseInt(uni[1], 16) : undefined;
}

/* ---------- Polices standard (sans largeurs dans le PDF) ---------- */

const loaded = new Map<FontNames, Font>();
function standardFont(baseFont: string): Font | null {
  const n = baseFont.toLowerCase();
  const bold = /bold|black|heavy/.test(n);
  const italic = /italic|oblique/.test(n);
  let name: FontNames | null = null;
  if (n.includes("courier")) name = [FontNames.Courier, FontNames.CourierBold, FontNames.CourierOblique, FontNames.CourierBoldOblique][(bold ? 1 : 0) + (italic ? 2 : 0)];
  else if (n.includes("times")) name = [FontNames.TimesRoman, FontNames.TimesRomanBold, FontNames.TimesRomanItalic, FontNames.TimesRomanBoldItalic][(bold ? 1 : 0) + (italic ? 2 : 0)];
  else if (n.includes("helvetica") || n.includes("arial")) name = [FontNames.Helvetica, FontNames.HelveticaBold, FontNames.HelveticaOblique, FontNames.HelveticaBoldOblique][(bold ? 1 : 0) + (italic ? 2 : 0)];
  else if (n === "symbol") name = FontNames.Symbol;
  else if (n.includes("zapfdingbats")) name = FontNames.ZapfDingbats;
  if (!name) return null;
  let font = loaded.get(name);
  if (!font) {
    font = Font.load(name);
    loaded.set(name, font);
  }
  return font;
}

/* ---------- CMap (ToUnicode et encodages des polices composites) ---------- */

interface CMap {
  codespaces: { len: number; lo: number[]; hi: number[] }[];
  unicode: Map<number, string>;
  /** Longueur en octets de chaque code de `unicode`. */
  lengths: Map<number, number>;
  cidRanges: { lo: number; hi: number; cid: number }[];
}

const utf16 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  if (bytes.length % 2) s += String.fromCharCode(bytes[bytes.length - 1]);
  return s;
};

const MAX_RANGE = 0x10000;

export function parseCMap(bytes: Uint8Array): CMap {
  const cmap: CMap = { codespaces: [], unicode: new Map(), lengths: new Map(), cidRanges: [] };
  const str = (v: CsValue | undefined) => (v?.t === "str" ? v.v : null);
  for (const op of parseContent(bytes)) {
    const o = op.operands;
    switch (op.op) {
      case "endcodespacerange":
        for (let i = 0; i + 1 < o.length; i += 2) {
          const lo = str(o[i]);
          const hi = str(o[i + 1]);
          if (lo && hi && lo.length === hi.length) cmap.codespaces.push({ len: lo.length, lo: [...lo], hi: [...hi] });
        }
        break;
      case "endbfchar":
        for (let i = 0; i + 1 < o.length; i += 2) {
          const src = str(o[i]);
          const dst = o[i + 1];
          if (!src) continue;
          const text = dst.t === "str" ? utf16(dst.v) : dst.t === "name" ? String.fromCodePoint(glyphUnicode(dst.v) ?? 0xfffd) : null;
          if (text === null) continue;
          cmap.unicode.set(codeOf(src), text);
          cmap.lengths.set(codeOf(src), src.length);
        }
        break;
      case "endbfrange":
        for (let i = 0; i + 2 < o.length; i += 3) {
          const lo = str(o[i]);
          const hi = str(o[i + 1]);
          const dst = o[i + 2];
          if (!lo || !hi) continue;
          const a = codeOf(lo);
          const b = codeOf(hi);
          if (b < a || b - a > MAX_RANGE) continue;
          for (let c = a; c <= b; c++) {
            let text: string | null = null;
            if (dst.t === "arr") {
              const item = dst.v[c - a];
              text = item?.t === "str" ? utf16(item.v) : null;
            } else if (dst.t === "str") {
              const base = utf16(dst.v);
              text = base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + (c - a));
            }
            if (text === null) continue;
            cmap.unicode.set(c, text);
            cmap.lengths.set(c, lo.length);
          }
        }
        break;
      case "endcidrange":
        for (let i = 0; i + 2 < o.length; i += 3) {
          const lo = str(o[i]);
          const hi = str(o[i + 1]);
          const cid = o[i + 2];
          if (lo && hi && cid.t === "num") cmap.cidRanges.push({ lo: codeOf(lo), hi: codeOf(hi), cid: cid.v });
        }
        break;
      case "endcidchar":
        for (let i = 0; i + 1 < o.length; i += 2) {
          const src = str(o[i]);
          const cid = o[i + 1];
          if (src && cid.t === "num") cmap.cidRanges.push({ lo: codeOf(src), hi: codeOf(src), cid: cid.v });
        }
        break;
    }
  }
  return cmap;
}

function splitWithCodespaces(bytes: Uint8Array, spaces: CMap["codespaces"]): Uint8Array[] {
  const out: Uint8Array[] = [];
  let i = 0;
  while (i < bytes.length) {
    let len = 0;
    for (const s of [...spaces].sort((a, b) => a.len - b.len)) {
      if (i + s.len > bytes.length) continue;
      let ok = true;
      for (let k = 0; k < s.len && ok; k++) ok = bytes[i + k] >= s.lo[k] && bytes[i + k] <= s.hi[k];
      if (ok) {
        len = s.len;
        break;
      }
    }
    if (!len) len = 1;
    out.push(bytes.subarray(i, i + len));
    i += len;
  }
  return out;
}

/* ---------- Lecture d'un dictionnaire de police ---------- */

function readToUnicode(dict: PDFDict): CMap | null {
  const stream = dict.lookup(PDFName.of("ToUnicode"));
  if (!(stream instanceof PDFStream)) return null;
  try {
    return parseCMap(streamBytes(stream));
  } catch {
    return null;
  }
}

function descriptorMetrics(desc: PDFDict | undefined, fallback?: Font | null): { ascent: number; descent: number; missing: number; embedded: boolean } {
  let ascent = num(desc?.lookup(PDFName.of("Ascent")), 0) / 1000;
  let descent = num(desc?.lookup(PDFName.of("Descent")), 0) / 1000;
  if (!ascent && fallback?.Ascender) ascent = fallback.Ascender / 1000;
  if (!descent && fallback?.Descender) descent = fallback.Descender / 1000;
  if (!(ascent > 0.3 && ascent < 2)) ascent = 0.8;
  descent = -Math.abs(descent);
  if (!(descent < -0.05 && descent > -1)) descent = -0.2;
  const embedded = !!desc && ["FontFile", "FontFile2", "FontFile3"].some((k) => desc.get(PDFName.of(k)));
  return { ascent, descent, missing: num(desc?.lookup(PDFName.of("MissingWidth")), 0) / 1000, embedded };
}

/** Correspondance inverse Unicode → code, construite à la demande. */
function reverse(entries: Iterable<[number, string]>, lengthOf: (code: number) => number) {
  let map: Map<string, Uint8Array> | null = null;
  return (ch: string) => {
    if (!map) {
      map = new Map();
      for (const [code, text] of entries) {
        if (map.has(text)) continue;
        const len = lengthOf(code);
        const bytes = new Uint8Array(len);
        for (let k = len - 1, c = code; k >= 0; k--, c = Math.floor(c / 256)) bytes[k] = c & 0xff;
        map.set(text, bytes);
      }
    }
    return map.get(ch);
  };
}

function simpleFont(dict: PDFDict, ref: PDFRef | null, baseFont: string, subset: boolean, type3: boolean): FontInfo {
  const first = num(dict.lookup(PDFName.of("FirstChar")), 0);
  const widthsObj = dict.lookup(PDFName.of("Widths"));
  const widths = widthsObj instanceof PDFArray ? widthsObj.asArray().map((w) => num(dict.context.lookup(w), 0)) : null;
  const std = widths ? null : standardFont(baseFont);
  const desc = dict.lookup(PDFName.of("FontDescriptor"));
  const metrics = descriptorMetrics(desc instanceof PDFDict ? desc : undefined, std);
  // Type 3 : les largeurs sont exprimées dans l'espace des glyphes (FontMatrix).
  const fm = dict.lookup(PDFName.of("FontMatrix"));
  const scale = type3 && fm instanceof PDFArray ? num(dict.context.lookup(fm.get(0)), 0.001) : 0.001;

  // Encodage : table de base, puis /Differences.
  const enc = dict.lookup(PDFName.of("Encoding"));
  const base = std && (baseFont === "Symbol" || baseFont.includes("ZapfDingbats")) ? table(baseFont === "Symbol" ? Encodings.Symbol : Encodings.ZapfDingbats) : table(Encodings.WinAnsi);
  const names = [...base.names];
  if (enc instanceof PDFDict) {
    const diffs = enc.lookup(PDFName.of("Differences"));
    if (diffs instanceof PDFArray) {
      let code = 0;
      for (const item of diffs.asArray()) {
        const v = dict.context.lookup(item);
        if (v instanceof PDFNumber) code = v.asNumber();
        else if (v instanceof PDFName) names[code++] = v.decodeText();
      }
    }
  }
  const toUnicode = readToUnicode(dict);
  const unicode = (code: number): string | undefined => {
    const mapped = toUnicode?.unicode.get(code);
    if (mapped !== undefined) return mapped;
    const name = names[code];
    const cp = name ? glyphUnicode(name) : undefined;
    return cp !== undefined ? String.fromCodePoint(cp) : undefined;
  };
  const all: [number, string][] = [];
  for (let code = 0; code < 256; code++) {
    const u = unicode(code);
    if (u !== undefined) all.push([code, u]);
  }
  return {
    baseFont,
    dict,
    ref,
    supported: true,
    vertical: false,
    type3,
    subset,
    ascent: type3 ? 0.8 : metrics.ascent,
    descent: type3 ? -0.2 : metrics.descent,
    split: (bytes) => Array.from(bytes, (_, i) => bytes.subarray(i, i + 1)),
    width(code) {
      if (widths) {
        const w = widths[code - first];
        return w !== undefined ? w * scale : metrics.missing;
      }
      if (std) {
        const name = names[code];
        return name ? (std.getWidthOfGlyph(name) ?? 0) / 1000 : 0;
      }
      return 0.5;
    },
    unicode,
    encode: reverse(all, () => 1),
  };
}

function compositeFont(dict: PDFDict, ref: PDFRef | null, baseFont: string, subset: boolean): FontInfo {
  const enc = dict.lookup(PDFName.of("Encoding"));
  const encName = nameOf(enc);
  let cmap: CMap | null = null;
  if (enc instanceof PDFStream) {
    try {
      cmap = parseCMap(streamBytes(enc));
    } catch {
      cmap = null;
    }
  }
  const identity = encName === "Identity-H" || encName === "Identity-V";
  const supported = identity || (!!cmap && cmap.codespaces.length > 0);
  const vertical = encName === "Identity-V" || (enc instanceof PDFStream && /-V$/.test(nameOf(enc.dict.lookup(PDFName.of("CMapName"))) ?? ""));

  const descendants = dict.lookup(PDFName.of("DescendantFonts"));
  const cidFont = descendants instanceof PDFArray ? dict.context.lookup(descendants.get(0)) : undefined;
  const cid = cidFont instanceof PDFDict ? cidFont : undefined;
  const dw = num(cid?.lookup(PDFName.of("DW")), 1000) / 1000;
  const widths = new Map<number, number>();
  const w = cid?.lookup(PDFName.of("W"));
  if (w instanceof PDFArray) {
    const items = w.asArray().map((x) => dict.context.lookup(x));
    for (let i = 0; i < items.length; ) {
      const a = items[i];
      const b = items[i + 1];
      if (!(a instanceof PDFNumber)) break;
      if (b instanceof PDFArray) {
        b.asArray().forEach((x, k) => widths.set(a.asNumber() + k, num(dict.context.lookup(x), dw * 1000) / 1000));
        i += 2;
      } else if (b instanceof PDFNumber && items[i + 2] instanceof PDFNumber) {
        const last = b.asNumber();
        const value = (items[i + 2] as PDFNumber).asNumber() / 1000;
        for (let c = a.asNumber(); c <= last && c - a.asNumber() <= MAX_RANGE; c++) widths.set(c, value);
        i += 3;
      } else break;
    }
  }
  const desc = cid?.lookup(PDFName.of("FontDescriptor"));
  const metrics = descriptorMetrics(desc instanceof PDFDict ? desc : undefined);
  const toCid = (code: number) => {
    if (identity || !cmap) return code;
    for (const r of cmap.cidRanges) if (code >= r.lo && code <= r.hi) return r.cid + (code - r.lo);
    return 0;
  };
  const toUnicode = readToUnicode(dict);
  return {
    baseFont,
    dict,
    ref,
    supported,
    vertical,
    type3: false,
    subset,
    ascent: metrics.ascent,
    descent: metrics.descent,
    split: (bytes) => (cmap && !identity ? splitWithCodespaces(bytes, cmap.codespaces) : splitWithCodespaces(bytes, [{ len: 2, lo: [0, 0], hi: [255, 255] }])),
    width: (code) => widths.get(toCid(code)) ?? dw,
    unicode: (code) => toUnicode?.unicode.get(code),
    encode: reverse(toUnicode?.unicode ?? [], (code) => toUnicode?.lengths.get(code) ?? 2),
  };
}

const cache = new WeakMap<PDFDict, FontInfo>();

/** Informations d'un dictionnaire de police (mises en cache). */
export function fontInfo(dict: PDFDict, ref: PDFRef | null): FontInfo {
  const known = cache.get(dict);
  if (known) return known;
  const subtype = nameOf(dict.lookup(PDFName.of("Subtype")));
  const raw = nameOf(dict.lookup(PDFName.of("BaseFont"))) ?? nameOf(dict.lookup(PDFName.of("Name"))) ?? "";
  const subset = /^[A-Z]{6}\+/.test(raw);
  const baseFont = raw.replace(/^[A-Z]{6}\+/, "");
  const info = subtype === "Type0" ? compositeFont(dict, ref, baseFont, subset) : simpleFont(dict, ref, baseFont, subset, subtype === "Type3");
  cache.set(dict, info);
  return info;
}
