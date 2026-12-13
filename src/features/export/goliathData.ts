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
import type { Annotation, DocModel, ImageAsset } from "../../state/types";
import { collectGarbage } from "./gc";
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
}

export function serializeEdits(model: DocModel, assets: Record<string, AssetInput>): Uint8Array {
  const pageIndex = new Map(model.pages.map((p, i) => [p.id, i]));
  const used = new Set<string>();
  const annotations: StoredAnnotation[] = [];
  for (const a of model.annotations) {
    const index = pageIndex.get(a.pageId);
    if (index === undefined) continue;
    const { pageId: _omit, ...rest } = a;
    void _omit;
    annotations.push({ ...rest, pageIndex: index } as StoredAnnotation);
    if (a.type === "image") used.add(a.assetId);
  }
  const file: EditsFile = {
    format: FORMAT,
    version: 1,
    annotations,
    assets: Object.fromEntries(
      [...used].filter((id) => assets[id]).map((id) => [id, { mime: assets[id].mime as ImageAsset["mime"], data: bytesToBase64(assets[id].bytes) }]),
    ),
  };
  return new TextEncoder().encode(JSON.stringify(file));
}

export interface ImportedEdits {
  annotations: StoredAnnotation[];
  assets: { id: string; mime: ImageAsset["mime"]; bytes: Uint8Array }[];
}

export function parseEdits(bytes: Uint8Array): ImportedEdits | null {
  try {
    const file = JSON.parse(new TextDecoder().decode(bytes)) as EditsFile;
    if (file?.format !== FORMAT || !Array.isArray(file.annotations)) return null;
    return {
      annotations: file.annotations.filter((a) => typeof a?.id === "string" && typeof a.pageIndex === "number"),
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

/**
 * Retire du PDF les annotations créées par Goliath et la pièce jointe d'édition.
 * Renvoie null si le fichier ne contient pas de données Goliath.
 */
export async function stripGoliathEdits(bytes: Uint8Array): Promise<{ bytes: Uint8Array; edits: ImportedEdits } | null> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const tree = doc.catalog
    .lookupMaybe(PDFName.of("Names"), PDFDict)
    ?.lookupMaybe(PDFName.of("EmbeddedFiles"), PDFDict);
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
  collectGarbage(doc);
  const clean = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return { bytes: clean, edits };
}
