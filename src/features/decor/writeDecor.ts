/**
 * Habillage des pages dans le PDF enregistré. Il est dessiné dans un objet à part, appelé par un
 * flux de contenu marqué : à la réouverture, Goliath retire ces flux et retrouve la page d'origine,
 * sans quoi une nouvelle numérotation s'écrirait par-dessus l'ancienne.
 */
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFStream,
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setFillingRgbColor,
  setFontAndSize,
  setGraphicsState,
  setTextMatrix,
  showText,
  type PDFObject,
  type PDFOperator,
  type PDFPage,
  type PDFRef,
} from "pdf-lib";
import { hexToRgb01 } from "../../lib/color";
import { baseToDisplayMatrix, rotatedSize } from "../../lib/geometry";
import type { DocModel } from "../../state/types";
import { invert, multiply, pageMatrix } from "../export/coords";
import { DictSink, type DocResources } from "../export/painter";
import { sanitizeForCharset } from "../export/text";
import { decorTexts } from "./decor";

const N = (name: string) => PDFName.of(name);
/** Clé des flux ajoutés : nom de l'objet dessiné, ou « true » pour le flux d'ouverture. */
const FLAG = N("GoliathDecor");

export interface DecorOptions {
  /** Retirable à la réouverture ; sinon l'habillage fait partie de la page pour de bon. */
  live: boolean;
  /** Place de chaque page dans le document entier (impression d'une partie des pages). */
  places?: { index: number; total: number }[];
}

export async function writeDecor(doc: PDFDocument, pages: PDFPage[], model: DocModel, res: DocResources, options: DecorOptions): Promise<void> {
  const { decor } = model;
  if (!decor) return;
  const ctx = doc.context;
  const [regular, bold] = await Promise.all([res.font("helvetica", false, false), res.font("helvetica", true, false)]);
  const fontOf = (strong: boolean) => (strong ? bold : regular);
  const readable = (text: string, strong: boolean) => {
    const clean = sanitizeForCharset(text, res.charset(fontOf(strong)));
    if (clean.replaced) res.warnings.add("chars");
    return clean.text;
  };
  const flagged = (content: string, value: PDFObject): PDFRef => {
    const stream = ctx.stream(content);
    if (options.live) stream.dict.set(FLAG, value);
    return ctx.register(stream);
  };
  const opening = flagged("q\n", PDFBool.True);
  const calls = new Map<string, PDFRef>();

  pages.forEach((page, i) => {
    const pm = model.pages[i];
    const size = rotatedSize(pm.width, pm.height, pm.rotation);
    const place = options.places?.[i] ?? { index: i, total: pages.length };
    const measure = (text: string, strong: boolean) => fontOf(strong).widthOfTextAtSize(readable(text, strong), 1);
    const texts = decorTexts(decor, { width: size.w, height: size.h, ...place }, measure);
    if (!texts.length) return;

    const toPdf = multiply(pageMatrix(pm), invert(baseToDisplayMatrix(pm.width, pm.height, pm.rotation, 1)));
    const sink = new DictSink();
    const ops: PDFOperator[] = [];
    for (const item of texts) {
      const font = fontOf(item.bold);
      const rad = (item.angle * Math.PI) / 180;
      const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
      // Repère du texte (X le long de la ligne, Y vers le haut) dans la page affichée.
      const at = multiply(toPdf, [cos, -sin, -sin, -cos, item.x, item.y]);
      const { r, g, b } = hexToRgb01(item.color);
      ops.push(
        pushGraphicsState(),
        ...(item.opacity < 1 ? [setGraphicsState(sink.extGState(res.graphicsState(item.opacity, false)))] : []),
        setFillingRgbColor(r, g, b),
        beginText(),
        setFontAndSize(sink.font(font.ref), item.size),
        setTextMatrix(...at),
        showText(font.encodeText(readable(item.text, item.bold))),
        endText(),
        popGraphicsState(),
      );
    }
    const form = ctx.register(ctx.formXObject(ops, { BBox: [...pm.view], Matrix: [1, 0, 0, 1, 0, 0], Resources: sink.toDict(doc) }));

    // Ressources propres à la page : elles sont souvent partagées entre plusieurs pages.
    const resources = page.node.Resources()?.clone(ctx) ?? ctx.obj({});
    const xobjects = resources.lookupMaybe(N("XObject"), PDFDict)?.clone(ctx) ?? ctx.obj({});
    let name = "GolDecor";
    for (let n = 2; xobjects.has(N(name)); n++) name = `GolDecor${n}`;
    xobjects.set(N(name), form);
    resources.set(N("XObject"), xobjects);
    page.node.set(N("Resources"), resources);

    let call = calls.get(name);
    if (!call) {
      call = flagged(`\nQ\n/Artifact BMC\nq /${name} Do Q\nEMC\n`, N(name));
      calls.set(name, call);
    }
    const raw = page.node.get(N("Contents"));
    const contents = page.node.lookup(N("Contents"));
    const old = contents instanceof PDFArray ? contents.asArray() : raw ? [raw] : [];
    page.node.set(N("Contents"), ctx.obj([opening, ...old, call]));
  });
}

/**
 * Retire l'habillage écrit par `writeDecor`. `keep` : il reste dans la page pour de bon (document
 * ajouté à un autre). Renvoie vrai s'il y en avait un.
 */
export function removeDecor(doc: PDFDocument, keep = false): boolean {
  let found = false;
  for (const page of doc.getPages()) {
    const contents = page.node.lookup(N("Contents"));
    if (!(contents instanceof PDFArray)) continue;
    for (let i = contents.size() - 1; i >= 0; i--) {
      const stream = contents.lookup(i);
      const flag = stream instanceof PDFStream ? stream.dict.get(FLAG) : undefined;
      if (!flag) continue;
      found = true;
      if (keep) continue;
      contents.remove(i);
      if (flag instanceof PDFName) page.node.Resources()?.lookupMaybe(N("XObject"), PDFDict)?.delete(flag);
    }
  }
  if (found && keep) {
    for (const [, object] of doc.context.enumerateIndirectObjects()) if (object instanceof PDFStream) object.dict.delete(FLAG);
  }
  return found;
}
