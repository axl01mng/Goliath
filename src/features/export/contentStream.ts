/**
 * Lecture des flux de contenu PDF (et des CMap, qui ont la même syntaxe) : une suite
 * d'opérations « opérandes… opérateur », avec la position de chacune dans le flux pour pouvoir
 * en remplacer certaines sans toucher au reste.
 */

export type CsValue =
  | { t: "num"; v: number }
  | { t: "name"; v: string }
  | { t: "str"; v: Uint8Array }
  | { t: "arr"; v: CsValue[] }
  | { t: "dict"; v: Map<string, CsValue> }
  | { t: "bool"; v: boolean }
  | { t: "null" };

export interface CsOperation {
  op: string;
  operands: CsValue[];
  /** Octets [start, end[ de l'opération, opérandes compris. */
  start: number;
  end: number;
}

const WHITESPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIMITERS = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

const isRegular = (c: number) => !WHITESPACE.has(c) && !DELIMITERS.has(c);

class Lexer {
  i = 0;
  constructor(readonly b: Uint8Array) {}

  skipSpace() {
    const b = this.b;
    while (this.i < b.length) {
      const c = b[this.i];
      if (WHITESPACE.has(c)) this.i++;
      else if (c === 0x25) {
        while (this.i < b.length && b[this.i] !== 0x0a && b[this.i] !== 0x0d) this.i++;
      } else break;
    }
  }

  regular(): string {
    const start = this.i;
    while (this.i < this.b.length && isRegular(this.b[this.i])) this.i++;
    return String.fromCharCode(...this.b.subarray(start, this.i));
  }

  name(): string {
    this.i++; // « / »
    const raw = this.regular();
    return raw.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  }

  literal(): Uint8Array {
    const b = this.b;
    const out: number[] = [];
    let depth = 1;
    this.i++; // « ( »
    while (this.i < b.length) {
      const c = b[this.i++];
      if (c === 0x5c) {
        const e = b[this.i++];
        if (e === undefined) break;
        if (e >= 0x30 && e <= 0x37) {
          let v = e - 0x30;
          for (let k = 0; k < 2 && b[this.i] >= 0x30 && b[this.i] <= 0x37; k++) v = v * 8 + (b[this.i++] - 0x30);
          out.push(v & 0xff);
        } else if (e === 0x0d) {
          if (b[this.i] === 0x0a) this.i++;
        } else if (e !== 0x0a) {
          const map: Record<number, number> = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12 };
          out.push(map[e] ?? e);
        }
      } else if (c === 0x28) {
        depth++;
        out.push(c);
      } else if (c === 0x29) {
        if (--depth === 0) break;
        out.push(c);
      } else {
        out.push(c);
      }
    }
    return Uint8Array.from(out);
  }

  hex(): Uint8Array {
    const b = this.b;
    this.i++; // « < »
    let digits = "";
    while (this.i < b.length && b[this.i] !== 0x3e) {
      const c = b[this.i++];
      if (!WHITESPACE.has(c)) digits += String.fromCharCode(c);
    }
    this.i++; // « > »
    if (digits.length % 2) digits += "0";
    const out = new Uint8Array(digits.length / 2);
    for (let k = 0; k < out.length; k++) out[k] = parseInt(digits.slice(2 * k, 2 * k + 2), 16) || 0;
    return out;
  }

  /** Valeur (opérande) ; `keyword` si le jeton est un mot-clé. */
  value(): CsValue | { t: "keyword"; v: string } | null {
    this.skipSpace();
    const b = this.b;
    if (this.i >= b.length) return null;
    const c = b[this.i];
    if (c === 0x2f) return { t: "name", v: this.name() };
    if (c === 0x28) return { t: "str", v: this.literal() };
    if (c === 0x3c) {
      if (b[this.i + 1] === 0x3c) {
        this.i += 2;
        const v = new Map<string, CsValue>();
        for (;;) {
          this.skipSpace();
          if (this.i >= b.length) break;
          if (b[this.i] === 0x3e && b[this.i + 1] === 0x3e) {
            this.i += 2;
            break;
          }
          const key = this.value();
          if (!key) break;
          if (key.t !== "name") continue;
          const val = this.value();
          if (val && val.t !== "keyword") v.set(key.v, val);
        }
        return { t: "dict", v };
      }
      return { t: "str", v: this.hex() };
    }
    if (c === 0x5b) {
      this.i++;
      const v: CsValue[] = [];
      for (;;) {
        this.skipSpace();
        if (this.i >= b.length) break;
        if (b[this.i] === 0x5d) {
          this.i++;
          break;
        }
        const item = this.value();
        if (!item) break;
        if (item.t !== "keyword") v.push(item);
      }
      return { t: "arr", v };
    }
    if (!isRegular(c)) {
      // Délimiteur isolé (« ) », « > », « ] », « { », « } ») : ignoré.
      this.i++;
      return { t: "keyword", v: "" };
    }
    const word = this.regular();
    if (NUMBER.test(word)) return { t: "num", v: parseFloat(word) };
    if (word === "true" || word === "false") return { t: "bool", v: word === "true" };
    if (word === "null") return { t: "null" };
    return { t: "keyword", v: word };
  }

  /** Saute les données binaires d'une image en ligne (après « ID ») jusqu'à « EI ». */
  skipInlineImage() {
    const b = this.b;
    this.i++; // un blanc après ID
    while (this.i < b.length) {
      if (
        b[this.i] === 0x45 &&
        b[this.i + 1] === 0x49 &&
        WHITESPACE.has(b[this.i - 1]) &&
        (this.i + 2 >= b.length || WHITESPACE.has(b[this.i + 2]) || DELIMITERS.has(b[this.i + 2]))
      ) {
        this.i += 2;
        return;
      }
      this.i++;
    }
  }
}

/** Découpe un flux de contenu en opérations. */
export function parseContent(bytes: Uint8Array): CsOperation[] {
  const lexer = new Lexer(bytes);
  const ops: CsOperation[] = [];
  let operands: CsValue[] = [];
  let start = -1;
  for (;;) {
    lexer.skipSpace();
    const at = lexer.i;
    const token = lexer.value();
    if (!token) break;
    if (start < 0) start = at;
    if (token.t !== "keyword") {
      operands.push(token);
      continue;
    }
    if (token.v === "") {
      start = -1;
      operands = [];
      continue;
    }
    if (token.v === "BI") {
      // Image en ligne : paires clé/valeur jusqu'à ID, puis données binaires jusqu'à EI.
      for (;;) {
        const item = lexer.value();
        if (!item || (item.t === "keyword" && item.v === "ID")) break;
      }
      lexer.skipInlineImage();
      ops.push({ op: "BI", operands: [], start, end: lexer.i });
    } else {
      ops.push({ op: token.v, operands, start, end: lexer.i });
    }
    operands = [];
    start = -1;
  }
  return ops;
}

/** Nombre au format PDF (pas d'exposant, au plus 4 décimales). */
export function pdfNumber(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const r = Math.round(n * 10000) / 10000;
  return (Object.is(r, -0) ? 0 : r).toString().replace(/e.*$/, "");
}

export function hexString(bytes: Uint8Array): string {
  let s = "<";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s + ">";
}

export interface ByteEdit {
  start: number;
  end: number;
  text: string;
}

/** Applique des remplacements (positions dans `bytes`, sans chevauchement). */
export function applyEdits(bytes: Uint8Array, edits: ByteEdit[]): Uint8Array {
  if (edits.length === 0) return bytes;
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  const parts: Uint8Array[] = [];
  let pos = 0;
  const enc = new TextEncoder();
  for (const e of sorted) {
    if (e.start < pos) continue;
    parts.push(bytes.subarray(pos, e.start));
    // Blancs autour du remplacement : il ne doit pas se coller aux jetons voisins.
    parts.push(enc.encode(` ${e.text} `));
    pos = e.end;
  }
  parts.push(bytes.subarray(pos));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let k = 0;
  for (const p of parts) {
    out.set(p, k);
    k += p.length;
  }
  return out;
}
