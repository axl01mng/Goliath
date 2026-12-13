/** Documents de test générés à la volée (aucun fichier binaire dans le dépôt). */
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { pagesFromSource } from "../features/pages/pageOps";
import type { DocModel } from "../state/types";

export interface FixturePage {
  width?: number;
  height?: number;
  rotate?: number;
  crop?: [number, number, number, number];
  label?: string;
}

/** PDF dont chaque page porte le texte « Page N » (ou `label`) et une taille propre. */
export async function makePdf(pages: FixturePage[] | number): Promise<Uint8Array> {
  const list: FixturePage[] = typeof pages === "number" ? Array.from({ length: pages }, () => ({})) : pages;
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  list.forEach((p, i) => {
    const page = doc.addPage([p.width ?? 300 + i * 10, p.height ?? 400]);
    page.drawText(p.label ?? `Page ${i + 1}`, { x: 40, y: 300, size: 18, font, color: rgb(0, 0, 0) });
    if (p.crop) page.setCropBox(...p.crop);
    if (p.rotate) page.setRotation(degrees(p.rotate));
  });
  return doc.save();
}

/** PDF avec un formulaire : champ texte « nom », case « accord », liste « pays », boutons « choix ». */
export async function makeFormPdf(pageCount = 2): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) doc.addPage([400, 500]);
  const form = doc.getForm();
  const [first, second] = doc.getPages();
  form.createTextField("nom").addToPage(first, { x: 40, y: 400, width: 200, height: 24 });
  form.createCheckBox("accord").addToPage(first, { x: 40, y: 360, width: 16, height: 16 });
  const pays = form.createDropdown("pays");
  pays.addOptions(["France", "Belgique", "Suisse"]);
  pays.addToPage(first, { x: 40, y: 320, width: 150, height: 24 });
  const choix = form.createRadioGroup("choix");
  choix.addOptionToPage("a", first, { x: 40, y: 280, width: 14, height: 14 });
  choix.addOptionToPage("b", first, { x: 70, y: 280, width: 14, height: 14 });
  if (second) form.createTextField("remarque").addToPage(second, { x: 40, y: 400, width: 200, height: 24 });
  return doc.save();
}

/** Lit les dimensions de pages comme le fait l'application (via PDF.js). */
export async function modelFor(bytes: Uint8Array, key = "base"): Promise<DocModel> {
  const pdf = await openPdf(bytes);
  try {
    const infos = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      infos.push({ view: page.view as [number, number, number, number], rotate: page.rotate });
    }
    return { pages: pagesFromSource(key, infos), annotations: [], formValues: {} };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

export function openPdf(bytes: Uint8Array) {
  return pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, verbosity: 0 }).promise;
}

/** Texte de chaque page, extrait par PDF.js. */
export async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const pdf = await openPdf(bytes);
  try {
    const out: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      out.push(
        content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim(),
      );
    }
    return out;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** Annotations de chaque page, vues par PDF.js. */
export async function pageAnnotations(bytes: Uint8Array) {
  const pdf = await openPdf(bytes);
  try {
    const out = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      out.push(await page.getAnnotations());
    }
    return out;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** PNG valide de w×h pixels (non compressé dans un flux zlib « stored »). */
export function makePng(w: number, h: number, seed = 1): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (type: string, data: number[]) => {
    const body = new Uint8Array([...type].map((c) => c.charCodeAt(0)).concat(data));
    return [...u32(data.length), ...body, ...u32(crc(body))];
  };
  // Données brutes : un octet de filtre (0) par ligne puis RGB pseudo-aléatoire.
  const raw: number[] = [];
  let x = seed;
  for (let row = 0; row < h; row++) {
    raw.push(0);
    for (let col = 0; col < w * 3; col++) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      raw.push(x & 255);
    }
  }
  // zlib « stored » par blocs de 65535 octets.
  const z: number[] = [0x78, 0x01];
  for (let i = 0; i < raw.length; i += 65535) {
    const block = raw.slice(i, i + 65535);
    const last = i + 65535 >= raw.length ? 1 : 0;
    z.push(last, block.length & 255, block.length >>> 8, ~block.length & 255, (~block.length >>> 8) & 255);
    for (const v of block) z.push(v);
  }
  let a = 1;
  let b = 0;
  for (const v of raw) {
    a = (a + v) % 65521;
    b = (b + a) % 65521;
  }
  z.push(...u32(((b << 16) | a) >>> 0));
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", [...u32(w), ...u32(h), 8, 2, 0, 0, 0]),
    ...chunk("IDAT", z),
    ...chunk("IEND", []),
  ]);
}
