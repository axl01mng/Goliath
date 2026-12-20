/**
 * Données d'édition Goliath intégrées au PDF.
 *
 * Quand les annotations sont gardées modifiables, Goliath écrit des annotations PDF standard
 * (lisibles par tous les lecteurs) et joint au fichier une pièce jointe JSON qui décrit son
 * propre calque. À la réouverture, ces annotations sont retirées du PDF affiché et recréées
 * dans le calque : elles redeviennent modifiables, sans être dessinées deux fois.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
  decodePDFRawStream,
} from "pdf-lib";
import { base64ToBytes, bytesToBase64 } from "../../lib/bytes";
import type { Annotation, DocModel, Grading, ImageAsset } from "../../state/types";
import { sanitizeScale } from "../annotations/measure";
import { normalizeDecor, type PageDecor } from "../decor/decor";
import { removeDecor } from "../decor/writeDecor";
import { normalizeGrading } from "../grading/grading";
import { isSafePath } from "../math/path";
import { collectGarbage } from "./gc";
import { removeMathText } from "./mathText";
import type { AssetInput } from "./painter";

export const GOLIATH_ATTACHMENT = "goliath-edits.json";
export const GOLIATH_NM_PREFIX = "goliath:";
const FORMAT = "goliath-edits";

export type StoredAnnotation = Omit<Annotation, "pageId"> & { pageIndex: number };

interface EditsFile {
  format: typeof FORMAT;
  version: 1;
  annotations: StoredAnnotation[];
  assets: Record<string, { mime: ImageAsset["mime"]; data: string }>;
  grading?: Grading;
  decor?: PageDecor;
}

export function serializeEdits(model: DocModel, assets: Record<string, AssetInput>): Uint8Array {
  const pageIndex = new Map(model.pages.map((p, i) => [p.id, i]));
  const used = new Set<string>();
  const annotations: StoredAnnotation[] = [];
  for (const a of model.annotations) {
    const index = pageIndex.get(a.pageId);
    // Texte existant modifié : il fait désormais partie du contenu de la page.
    if (index === undefined || (a.type === "text" && a.cover)) continue;
    const { pageId: _omit, ...rest } = a;
    void _omit;
    annotations.push({ ...rest, pageIndex: index } as StoredAnnotation);
    if (a.type === "image") used.add(a.assetId);
  }
  const file: EditsFile = {
    format: FORMAT,
    version: 1,
    annotations,
    ...(model.grading ? { grading: model.grading } : {}),
    ...(model.decor ? { decor: model.decor } : {}),
    assets: Object.fromEntries(
      [...used].filter((id) => assets[id]).map((id) => [id, { mime: assets[id].mime as ImageAsset["mime"], data: bytesToBase64(assets[id].bytes) }]),
    ),
  };
  return new TextEncoder().encode(JSON.stringify(file));
}

const KNOWN_TYPES = new Set<string>([
  "highlight", "underline", "strikeout", "ink", "rect", "ellipse", "arrow", "line", "note", "text", "image", "math",
  "polygon", "polyline", "cloud", "measure", "stamp", "mark", "caret",
  "redact",
]);

const isPoint = (p: unknown): boolean => !!p && typeof p === "object" && Number.isFinite((p as { x: unknown }).x) && Number.isFinite((p as { y: unknown }).y);

/** Équation lue dans un fichier : contours sûrs, boîte et formule utilisables. */
function isMath(a: Record<string, unknown>): boolean {
  const box = a.box as { w?: unknown; h?: unknown } | null | undefined;
  const positive = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n > 0;
  return typeof a.latex === "string" && a.latex.length < 20_000 && typeof a.color === "string" && isSafePath(a.path) && !!box && positive(box.w) && positive(box.h);
}

/** Vérifie une annotation lue dans un fichier (types connus, sommets, échelle, réponses). */
function normalizeStored(raw: object): StoredAnnotation | null {
  const a: Record<string, unknown> = { ...raw };
  const type = a.type;
  if (typeof a.id !== "string" || typeof a.pageIndex !== "number" || typeof type !== "string" || !KNOWN_TYPES.has(type)) return null;
  if (type === "polygon" || type === "polyline" || type === "cloud" || type === "measure") {
    if (!Array.isArray(a.points) || a.points.length < 2 || !a.points.every(isPoint)) return null;
  }
  if (type === "measure") {
    if (typeof a.kind !== "string" || !["distance", "perimeter", "area"].includes(a.kind)) return null;
    a.scale = sanitizeScale(a.scale);
  }
  if (type === "math" && !isMath(a)) return null;
  if (type === "stamp" && typeof a.label !== "string") return null;
  if (a.grade !== undefined && (type !== "stamp" || typeof a.grade !== "string")) a.grade = undefined;
  if (type === "redact" && (!Array.isArray(a.rects) || !a.rects.length || typeof a.color !== "string")) return null;
  if (type === "caret" && !isPoint(a.at)) return null;
  if (type === "text" && a.callout != null && !isPoint(a.callout)) a.callout = null;
  if (type === "mark" && a.rotation !== undefined && ![0, 90, 180, 270].includes(a.rotation as number)) a.rotation = undefined;
  if (a.leading !== undefined && !(typeof a.leading === "number" && a.leading > 0 && a.leading < 500)) a.leading = undefined;
  if (a.blank !== undefined) {
    const b = a.blank as Record<string, unknown> | null;
    if (!b || ![b.lines, b.size, b.drop, b.room ?? 0].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0)) a.blank = undefined;
  }
  if (a.replies !== undefined) {
    a.replies = Array.isArray(a.replies)
      ? a.replies
          .filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && typeof r.id === "string" && typeof r.text === "string")
          .map((r) => ({ id: r.id, text: r.text, createdAt: Number(r.createdAt) || 0, ...(typeof r.author === "string" ? { author: r.author } : {}) }))
      : undefined;
  }
  if (a.comment !== undefined && typeof a.comment !== "string") a.comment = undefined;
  return a as unknown as StoredAnnotation;
}

export interface ImportedEdits {
  annotations: StoredAnnotation[];
  assets: { id: string; mime: ImageAsset["mime"]; bytes: Uint8Array }[];
  grading?: Grading;
  decor?: PageDecor;
}

export function parseEdits(bytes: Uint8Array): ImportedEdits | null {
  try {
    const file = JSON.parse(new TextDecoder().decode(bytes)) as EditsFile;
    if (file?.format !== FORMAT || !Array.isArray(file.annotations)) return null;
    const grading = normalizeGrading(file.grading);
    const decor = normalizeDecor(file.decor);
    return {
      ...(grading ? { grading } : {}),
      ...(decor ? { decor } : {}),
      annotations: file.annotations.flatMap((a) => {
        const ok = a && typeof a === "object" ? normalizeStored(a) : null;
        return ok ? [ok] : [];
      }),
      assets: Object.entries(file.assets ?? {}).map(([id, v]) => ({ id, mime: v.mime, bytes: base64ToBytes(v.data) })),
    };
  } catch {
    return null;
  }
}

function decodeName(obj: unknown): string | null {
  if (obj instanceof PDFHexString || obj instanceof PDFString) return obj.decodeText();
  return null;
}

/** Cherche (et retire si demandé) la pièce jointe Goliath dans un arbre de noms. */
function findInNameTree(doc: PDFDocument, node: PDFDict, remove: boolean): Uint8Array | null {
  const names = node.lookupMaybe(PDFName.of("Names"), PDFArray);
  if (names) {
    for (let i = 0; i + 1 < names.size(); i += 2) {
      if (decodeName(names.lookup(i)) !== GOLIATH_ATTACHMENT) continue;
      const specRef = names.get(i + 1);
      const spec = names.lookupMaybe(i + 1, PDFDict);
      const stream = spec?.lookupMaybe(PDFName.of("EF"), PDFDict)?.lookup(PDFName.of("F"));
      const content = stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : null;
      if (remove) {
        names.remove(i + 1);
        names.remove(i);
        const af = doc.catalog.lookupMaybe(PDFName.of("AF"), PDFArray);
        if (af && specRef instanceof PDFRef) {
          for (let j = af.size() - 1; j >= 0; j--) {
            const entry = af.get(j);
            if (entry instanceof PDFRef && entry.toString() === specRef.toString()) af.remove(j);
          }
        }
      }
      return content;
    }
  }
  const kids = node.lookupMaybe(PDFName.of("Kids"), PDFArray);
  if (kids) {
    for (let i = 0; i < kids.size(); i++) {
      const kid = kids.lookupMaybe(i, PDFDict);
      const found = kid && findInNameTree(doc, kid, remove);
      if (found) return found;
    }
  }
  return null;
}

const attachmentTree = (doc: PDFDocument) => doc.catalog.lookupMaybe(PDFName.of("Names"), PDFDict)?.lookupMaybe(PDFName.of("EmbeddedFiles"), PDFDict);

/** Barème et points d'une copie enregistrée, sans rien modifier. */
export async function readGrading(bytes: Uint8Array): Promise<Grading | null> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const tree = attachmentTree(doc);
  const raw = tree && findInNameTree(doc, tree, false);
  return (raw && parseEdits(raw)?.grading) || null;
}

/**
 * Retire du PDF les annotations créées par Goliath et la pièce jointe d'édition.
 * Renvoie null si le fichier ne contient pas de données Goliath. `keepDecor` : les pages vont dans un
 * autre document, et y gardent leurs numéros et leur filigrane tels quels.
 */
export async function stripGoliathEdits(bytes: Uint8Array, keepDecor = false): Promise<{ bytes: Uint8Array; edits: ImportedEdits } | null> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const tree = attachmentTree(doc);
  if (!tree) return null;
  const raw = findInNameTree(doc, tree, true);
  const edits = raw ? parseEdits(raw) : null;
  if (!edits) return null;

  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const dict = annots.lookupMaybe(i, PDFDict);
      const nm = decodeName(dict?.lookup(PDFName.of("NM")));
      if (nm?.startsWith(GOLIATH_NM_PREFIX)) {
        annots.remove(i);
      }
    }
  }
  // Texte des équations : réécrit au prochain enregistrement, avec les équations reprises.
  removeMathText(doc);
  // Habillage effacé ou refait par un autre logiciel : il ne faut pas le dessiner une seconde fois.
  if (edits.decor && (!removeDecor(doc, keepDecor) || keepDecor)) delete edits.decor;
  collectGarbage(doc);
  const clean = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return { bytes: clean, edits };
}
