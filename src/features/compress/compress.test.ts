import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, StandardFonts, type PDFObject } from "pdf-lib";
import { beforeEach, describe, expect, it } from "vitest";
import { streamBytes } from "../export/pdfFonts";
import { COMPRESS_LEVELS, compressPdf, isDrawing, shrinkAsset, shrinkGray, targetSize, type ImageCodec, type Pixels } from "./compress";

const N = (s: string) => PDFName.of(s);
const { medium } = COMPRESS_LEVELS;

/** Image bruitée : elle a les couleurs d'une photo. */
function photo(width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([(i * 7) % 251, (i * 13) % 241, (i * 3) % 239, 255], i);
  return { data, width, height };
}

/** Faux codec : les « JPEG » portent leurs dimensions dans leurs quatre premiers octets. */
const calls: string[] = [];
const codec: ImageCodec = {
  async decode(bytes) {
    const [w, h] = [bytes[0] * 256 + bytes[1], bytes[2] * 256 + bytes[3]];
    calls.push(`lire ${w}×${h}`);
    return photo(w, h);
  },
  async encode(_pixels, w, h, quality) {
    calls.push(`écrire ${w}×${h} ${quality}`);
    return fakeJpeg(w, h, w * h * 0.05);
  },
};
const fakeJpeg = (w: number, h: number, size = w * h * 0.4) => {
  const bytes = new Uint8Array(Math.round(size)).fill(1);
  bytes.set([w >> 8, w & 255, h >> 8, h & 255]);
  return bytes;
};

beforeEach(() => void (calls.length = 0));

async function build(content: string, images: (doc: PDFDocument) => Record<string, PDFRef>, more?: (doc: PDFDocument) => void) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("Texte de la page", { x: 50, y: 700, font });
  const { context } = doc;
  const existing = page.node.Contents()!;
  page.node.set(N("Contents"), context.obj([...(existing as unknown as { asArray(): PDFObject[] }).asArray(), context.register(context.stream(content))]));
  const xobjects = context.obj(images(doc) as never);
  page.node.Resources()!.set(N("XObject"), xobjects);
  more?.(doc);
  return doc.save();
}

const jpeg = (doc: PDFDocument, w: number, h: number, extra: Record<string, unknown> = {}) =>
  doc.context.register(doc.context.stream(fakeJpeg(w, h), { Type: "XObject", Subtype: "Image", Width: w, Height: h, BitsPerComponent: 8, ColorSpace: "DeviceRGB", Filter: "DCTDecode", ...extra } as never));

async function imagesOf(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return doc.context
    .enumerateIndirectObjects()
    .map(([, o]) => o)
    .filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.lookup(N("Subtype")) === N("Image"))
    .map((o) => ({
      w: (o.dict.lookup(N("Width")) as PDFNumber).asNumber(),
      h: (o.dict.lookup(N("Height")) as PDFNumber).asNumber(),
      filter: String(o.dict.lookup(N("Filter"))),
      space: String(o.dict.lookup(N("ColorSpace"))),
      stream: o,
    }));
}

describe("réduction des images", () => {
  it("réduit une photo à la finesse voulue, selon sa plus grande taille affichée", async () => {
    // 144 pt = 2 pouces, puis 288 pt = 4 pouces : 600 pixels à 150 points par pouce.
    const bytes = await build("q 144 0 0 108 50 500 cm /A Do Q q 288 0 0 216 50 100 cm /A Do Q", (doc) => ({ A: jpeg(doc, 2400, 1800) }));
    const steps: number[][] = [];
    const out = await compressPdf(bytes, medium, codec, (...p) => steps.push(p));
    expect(calls).toEqual(["lire 2400×1800", "écrire 600×450 0.68"]);
    expect(await imagesOf(out.bytes)).toMatchObject([{ w: 600, h: 450, filter: "/DCTDecode", space: "/DeviceRGB" }]);
    expect(out).toMatchObject({ images: 1, changed: 1, spot: { page: 0, x: 122, y: 554 } });
    expect(out.bytes.length).toBeLessThan(bytes.length / 4);
    expect(steps).toEqual([[0, 1], [1, 1]]);
  });

  it("suit les formulaires imbriqués, leur matrice et les annotations", async () => {
    const bytes = await build(
      "q 2 0 0 2 10 10 cm /F Do Q",
      (doc) => {
        const { context } = doc;
        const image = jpeg(doc, 2000, 1000);
        const content = context.flateStream("q 144 0 0 72 0 0 cm /A Do Q", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 200, 200], Matrix: [0.5, 0, 0, 0.5, 0, 0], Resources: { XObject: { A: image } } } as never);
        return { F: context.register(content) };
      },
      (doc) => {
        const { context } = doc;
        const form = context.flateStream("q 100 0 0 50 0 0 cm /B Do Q", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 100, 50], Resources: { XObject: { B: jpeg(doc, 1200, 600) } } } as never);
        doc.getPage(0).node.set(N("Annots"), context.obj([{ Type: "Annot", Subtype: "Stamp", Rect: [300, 300, 588, 444], AP: { N: context.register(form) } }]));
      },
    );
    await compressPdf(bytes, medium, codec);
    // Formulaire : 144 × 2 × 0,5 = 144 pt, soit 300 pixels ; annotation : 288 pt, soit 600 pixels.
    expect(calls.filter((c) => c.startsWith("écrire"))).toEqual(["écrire 300×150 0.68", "écrire 600×300 0.68"]);
  });

  it("ne touche pas à ce qu'un JPEG abîmerait ou qu'on ne sait pas lire", async () => {
    const draw = ["A", "B", "C", "D", "E"].map((n) => `q 72 0 0 72 50 50 cm /${n} Do Q`).join(" ");
    const bytes = await build(draw, (doc) => ({
      A: jpeg(doc, 900, 900, { ColorSpace: "DeviceCMYK" }),
      B: jpeg(doc, 900, 900, { Decode: [1, 0, 1, 0, 1, 0] }),
      C: jpeg(doc, 900, 900, { Mask: [0, 10, 0, 10, 0, 10] }),
      D: doc.context.register(doc.context.stream(new Uint8Array(20_000).fill(0xa5), { Type: "XObject", Subtype: "Image", Width: 400, Height: 400, BitsPerComponent: 1, ImageMask: true } as never)),
      E: doc.context.register(doc.context.stream(new Uint8Array(20_000), { Type: "XObject", Subtype: "Image", Width: 900, Height: 900, BitsPerComponent: 8, ColorSpace: "DeviceRGB", Filter: "JPXDecode" } as never)),
    }));
    const out = await compressPdf(bytes, medium, codec);
    expect(calls).toEqual([]);
    expect(out).toMatchObject({ images: 5, changed: 0, spot: null });
  });

  it("garde l'image d'origine quand le gain est trop faible", async () => {
    const bytes = await build("q 288 0 0 216 50 100 cm /A Do Q", (doc) => ({ A: jpeg(doc, 600, 450) }));
    const out = await compressPdf(bytes, medium, { ...codec, encode: async (_p, w, h) => fakeJpeg(w, h, w * h * 0.39) });
    expect(out.changed).toBe(0);
    expect((await imagesOf(out.bytes))[0].stream.contents.length).toBe(600 * 450 * 0.4);
  });

  it("convertit une photo sans perte et met son masque à la même taille", async () => {
    const { data } = photo(1000, 500);
    const rgb = new Uint8Array(1000 * 500 * 3).map((_, i) => data[Math.floor(i / 3) * 4 + (i % 3)]);
    const bytes = await build("q 240 0 0 120 50 100 cm /A Do Q", (doc) => {
      const { context } = doc;
      const mask = context.register(context.flateStream(new Uint8Array(500_000).map((_, i) => (i * 31) % 256), { Type: "XObject", Subtype: "Image", Width: 1000, Height: 500, BitsPerComponent: 8, ColorSpace: "DeviceGray" } as never));
      return { A: context.register(context.flateStream(rgb, { Type: "XObject", Subtype: "Image", Width: 1000, Height: 500, BitsPerComponent: 8, ColorSpace: "DeviceRGB", SMask: mask } as never)) };
    });
    const seen: Pixels[] = [];
    const out = await compressPdf(bytes, medium, { ...codec, encode: async (p, w, h, q) => (seen.push(p), codec.encode(p, w, h, q)) });
    expect([...seen[0].data.subarray(0, 8)]).toEqual([...data.subarray(0, 8)]);
    const images = await imagesOf(out.bytes);
    expect(images.map((i) => [i.w, i.h, i.filter]).sort()).toEqual([[500, 250, "/DCTDecode"], [500, 250, "/FlateDecode"]]);
    const main = images.find((i) => i.filter === "/DCTDecode")!;
    expect(main.stream.dict.lookup(N("SMask"))).toBe(images.find((i) => i.filter === "/FlateDecode")!.stream);
  });

  it("lit une image à palette, et laisse un schéma net quand sa finesse convient", async () => {
    const table = Uint8Array.from({ length: 48 }, (_, i) => i * 5);
    const samples = new Uint8Array(400 * 800).map((_, i) => (i * 37) & 255);
    const make = (width: number) =>
      build(`q ${width} 0 0 ${width} 50 100 cm /A Do Q`, (doc) => {
        const { context } = doc;
        const space = context.obj(["Indexed", "DeviceRGB", 15, context.register(context.stream(table))]);
        return { A: context.register(context.stream(samples, { Type: "XObject", Subtype: "Image", Width: 800, Height: 800, BitsPerComponent: 4, ColorSpace: space } as never)) };
      });
    expect((await compressPdf(await make(380), medium, codec)).changed).toBe(0);
    const seen: Pixels[] = [];
    const out = await compressPdf(await make(96), medium, { ...codec, encode: async (p, w, h, q) => (seen.push(p), codec.encode(p, w, h, q)) });
    expect(calls.at(-1)).toBe("écrire 200×200 0.85");
    const second = samples[0] & 15;
    expect([...seen[0].data.subarray(4, 8)]).toEqual([...table.subarray(second * 3, second * 3 + 3), 255]);
    expect((await imagesOf(out.bytes))[0]).toMatchObject({ w: 200, space: "/DeviceRGB" });
  });

  it("compresse les flux écrits en clair et retire les aperçus", async () => {
    const text = `${"0.5 0.5 0.5 rg 10 10 20 20 re f\n".repeat(400)}`;
    const bytes = await build(text, () => ({}), (doc) => {
      const thumb = doc.context.register(doc.context.stream(new Uint8Array(5000).fill(9), { Width: 50, Height: 100 } as never));
      doc.getPage(0).node.set(N("Thumb"), thumb);
    });
    const out = await compressPdf(bytes, medium, codec);
    expect(out.bytes.length).toBeLessThan(bytes.length / 4);
    const doc = await PDFDocument.load(out.bytes);
    const page = doc.getPage(0).node;
    expect(page.has(N("Thumb"))).toBe(false);
    const last = (page.Contents() as unknown as { lookup(i: number): PDFRawStream; size(): number });
    expect(new TextDecoder().decode(streamBytes(last.lookup(last.size() - 1)))).toBe(text);
  });
});

describe("outils", () => {
  it("calcule la taille visée sans jamais agrandir", () => {
    expect(targetSize(1000, 500, 72, 36, 150)).toEqual({ width: 150, height: 75 });
    expect(targetSize(160, 80, 72, 36, 150)).toEqual({ width: 160, height: 80 });
    expect(targetSize(100, 50, 720, 360, 150)).toEqual({ width: 100, height: 50 });
    expect(targetSize(100, 50, 0, 0, 150)).toEqual({ width: 1, height: 1 });
  });

  it("distingue un schéma d'une photo, et moyenne un masque", () => {
    expect(isDrawing(photo(200, 200))).toBe(false);
    expect(isDrawing({ width: 100, height: 100, data: new Uint8ClampedArray(40_000).fill(200) })).toBe(true);
    expect([...shrinkGray(Uint8Array.from([0, 100, 200, 0, 100, 200, 0, 0]), 4, 2, 2, 1)]).toEqual([100, 50]);
  });

  it("allège une image insérée, sauf si elle est transparente", async () => {
    const photoAsset = { mime: "image/jpeg", bytes: fakeJpeg(1000, 800) };
    expect(await shrinkAsset(photoAsset, { w: 72, h: 57.6 }, medium, codec)).toMatchObject({ mime: "image/jpeg", bytes: { length: 150 * 120 * 0.05 } });
    const png = { mime: "image/png", bytes: fakeJpeg(1000, 800) };
    const clear: ImageCodec = { ...codec, decode: async () => ({ ...photo(1000, 800), data: photo(1000, 800).data.map((v, i) => (i % 4 === 3 ? 120 : v)) }) };
    expect(await shrinkAsset(png, { w: 72, h: 57.6 }, medium, clear)).toBe(png);
  });
});
