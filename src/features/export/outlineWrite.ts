/**
 * Sommaire du PDF enregistré (ISO 32000-1, 12.3.3) et destinations vers des pages supprimées.
 *
 * - Sommaire modifié dans Goliath : il est réécrit en entier à partir du modèle.
 * - Sommaire du fichier gardé tel quel : les signets (et les liens) qui visent une page supprimée
 *   perdent leur destination. Sans cela, la page supprimée resterait dans le fichier, invisible
 *   mais lisible par qui l'ouvre avec un éditeur : elle est encore référencée.
 */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFPage, PDFRef, PDFString, type PDFObject } from "pdf-lib";
import type { Bookmark, PageModel } from "../../state/types";
import { applyMatrix, pageMatrix } from "./coords";

const N = (name: string) => PDFName.of(name);

/** Destination « XYZ » : la page, avec la hauteur visée quand elle est connue. */
function destination(doc: PDFDocument, page: PDFPage, pm: PageModel, fraction: number | undefined): PDFArray {
  const ctx = doc.context;
  let top: PDFObject = PDFNull;
  // Sur une page tournée d'un quart de tour, la hauteur de lecture est un axe horizontal du PDF.
  if (pm.baseRotation % 180 === 0) {
    const y = applyMatrix(pageMatrix(pm), { x: 0, y: (fraction ?? 0) * pm.height }).y;
    top = PDFNumber.of(Math.round(y * 100) / 100);
  }
  return ctx.obj([page.ref, N("XYZ"), PDFNull, top, PDFNull]);
}

/** Écrit le sommaire du modèle à la place de celui du fichier. */
export function writeOutline(doc: PDFDocument, outline: Bookmark[], pages: PageModel[], finalPages: PDFPage[]) {
  const ctx = doc.context;
  doc.catalog.delete(N("Outlines"));
  if (!outline.length) {
    // Un lecteur qui ouvrirait le panneau des signets ne montrerait plus rien.
    if (doc.catalog.lookupMaybe(N("PageMode"), PDFName) === N("UseOutlines")) doc.catalog.delete(N("PageMode"));
    return;
  }
  const index = new Map(pages.map((p, i) => [p.id, i]));

  /** Écrit une liste de frères ; renvoie le nombre de signets visibles (dépliés) qu'elle contient. */
  const writeLevel = (items: Bookmark[], parent: PDFRef): { first: PDFRef; last: PDFRef; visible: number } => {
    const refs = items.map(() => ctx.nextRef());
    let visible = 0;
    items.forEach((b, i) => {
      const dict = ctx.obj({}) as PDFDict;
      dict.set(N("Title"), PDFHexString.fromText(b.title));
      dict.set(N("Parent"), parent);
      if (i > 0) dict.set(N("Prev"), refs[i - 1]);
      if (i < refs.length - 1) dict.set(N("Next"), refs[i + 1]);
      let below = 0;
      if (b.items.length) {
        const sub = writeLevel(b.items, refs[i]);
        dict.set(N("First"), sub.first);
        dict.set(N("Last"), sub.last);
        // Positif : déplié ; négatif : replié (nombre de signets qu'il montrerait une fois déplié).
        dict.set(N("Count"), PDFNumber.of(b.open ? sub.visible : -sub.visible));
        below = b.open ? sub.visible : 0;
      }
      const at = b.pageId ? index.get(b.pageId) : undefined;
      if (at !== undefined && finalPages[at]) dict.set(N("Dest"), destination(doc, finalPages[at], pages[at], b.fraction));
      else if (b.url) dict.set(N("A"), ctx.obj({ S: "URI", URI: PDFString.of(b.url) }));
      const flags = (b.italic ? 1 : 0) | (b.bold ? 2 : 0);
      if (flags) dict.set(N("F"), PDFNumber.of(flags));
      ctx.assign(refs[i], dict);
      visible += 1 + below;
    });
    return { first: refs[0], last: refs[refs.length - 1], visible };
  };

  const rootRef = ctx.nextRef();
  const level = writeLevel(outline, rootRef);
  ctx.assign(rootRef, ctx.obj({ Type: "Outlines", First: level.first, Last: level.last, Count: level.visible }));
  doc.catalog.set(N("Outlines"), rootRef);
}

/** Page visée par une destination explicite ([page, /XYZ…]), si c'en est une. */
function destPage(dest: PDFObject | undefined, doc: PDFDocument): PDFRef | null {
  const array = dest instanceof PDFRef ? doc.context.lookup(dest) : dest;
  if (!(array instanceof PDFArray) || array.size() === 0) return null;
  const first = array.get(0);
  return first instanceof PDFRef ? first : null;
}

/**
 * Retire les destinations qui visent une page qui n'est plus dans le document : signets du
 * fichier, liens des pages et destinations nommées. Renvoie le nombre de destinations retirées.
 */
export function pruneDeadDestinations(doc: PDFDocument, finalPages: PDFPage[]): number {
  const ctx = doc.context;
  const alive = new Set(finalPages.map((p) => p.ref.toString()));
  const dead = (dest: PDFObject | undefined) => {
    const ref = destPage(dest, doc);
    // Une destination vers un objet qui n'est pas une page (ou un numéro de page) reste telle quelle.
    if (!ref || alive.has(ref.toString())) return false;
    const target = ctx.lookup(ref);
    return target instanceof PDFDict && target.lookupMaybe(N("Type"), PDFName) === N("Page");
  };
  let removed = 0;
  /** Action « aller à » d'un signet ou d'un lien. */
  const pruneTarget = (dict: PDFDict) => {
    if (dead(dict.get(N("Dest")))) {
      dict.delete(N("Dest"));
      removed++;
    }
    const action = dict.lookupMaybe(N("A"), PDFDict);
    if (action && action.lookupMaybe(N("S"), PDFName) === N("GoTo") && dead(action.get(N("D")))) {
      dict.delete(N("A"));
      removed++;
    }
  };

  // Page affichée à l'ouverture.
  const open = doc.catalog.get(N("OpenAction"));
  const openDict = open instanceof PDFRef ? ctx.lookup(open) : open;
  if (openDict instanceof PDFDict) pruneTarget(openDict);
  else if (dead(open)) {
    doc.catalog.delete(N("OpenAction"));
    removed++;
  }

  // Signets du fichier.
  const seen = new Set<PDFDict>();
  const walk = (first: PDFObject | undefined) => {
    let item = first ? ctx.lookup(first) : undefined;
    while (item instanceof PDFDict && !seen.has(item)) {
      seen.add(item);
      pruneTarget(item);
      walk(item.get(N("First")));
      const next = item.get(N("Next"));
      item = next ? ctx.lookup(next) : undefined;
    }
  };
  const outlines = doc.catalog.lookupMaybe(N("Outlines"), PDFDict);
  if (outlines) walk(outlines.get(N("First")));

  // Liens des pages gardées.
  for (const page of finalPages) {
    const annots = page.node.Annots();
    for (let i = 0; annots && i < annots.size(); i++) {
      const annot = annots.lookupMaybe(i, PDFDict);
      if (annot?.lookupMaybe(N("Subtype"), PDFName) === N("Link")) pruneTarget(annot);
    }
  }

  // Destinations nommées : arbre /Names /Dests, ou dictionnaire /Dests (PDF 1.1).
  const pruneNamed = (node: PDFDict | undefined, depth = 0) => {
    if (!node || depth > 32) return;
    const names = node.lookupMaybe(N("Names"), PDFArray);
    if (names) {
      for (let i = names.size() - 2; i >= 0; i -= 2) {
        const value = names.get(i + 1);
        const resolved = value instanceof PDFRef ? ctx.lookup(value) : value;
        const dest = resolved instanceof PDFDict ? resolved.get(N("D")) : resolved;
        if (dead(dest)) {
          names.remove(i + 1);
          names.remove(i);
          removed++;
        }
      }
    }
    const kids = node.lookupMaybe(N("Kids"), PDFArray);
    for (let i = 0; kids && i < kids.size(); i++) pruneNamed(kids.lookupMaybe(i, PDFDict), depth + 1);
  };
  pruneNamed(doc.catalog.lookupMaybe(N("Names"), PDFDict)?.lookupMaybe(N("Dests"), PDFDict));
  const oldDests = doc.catalog.lookupMaybe(N("Dests"), PDFDict);
  if (oldDests) {
    for (const [key, value] of oldDests.entries()) {
      const resolved = value instanceof PDFRef ? ctx.lookup(value) : value;
      const dest = resolved instanceof PDFDict ? resolved.get(N("D")) : resolved;
      if (dead(dest)) {
        oldDests.delete(key);
        removed++;
      }
    }
  }
  return removed;
}
