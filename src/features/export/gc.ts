import { PDFArray, PDFDict, PDFDocument, PDFObject, PDFRef, PDFStream } from "pdf-lib";

/**
 * Supprime les objets que plus rien ne référence (pages supprimées, annotations retirées,
 * pièces jointes remplacées). pdf-lib écrit tous les objets connus : sans ce nettoyage, le
 * fichier grossirait à chaque cycle d'ouverture et d'enregistrement.
 *
 * Renvoie le nombre d'objets supprimés.
 */
export function collectGarbage(doc: PDFDocument): number {
  const { context } = doc;
  const reachable = new Set<string>();
  const stack: (PDFObject | undefined)[] = [
    context.trailerInfo.Root,
    context.trailerInfo.Info,
    context.trailerInfo.Encrypt,
  ];
  while (stack.length) {
    const obj = stack.pop();
    if (!obj) continue;
    if (obj instanceof PDFRef) {
      const key = obj.toString();
      if (reachable.has(key)) continue;
      reachable.add(key);
      stack.push(context.lookup(obj));
    } else if (obj instanceof PDFDict) {
      for (const [, value] of obj.entries()) stack.push(value);
    } else if (obj instanceof PDFArray) {
      for (const value of obj.asArray()) stack.push(value);
    } else if (obj instanceof PDFStream) {
      stack.push(obj.dict);
    }
  }
  let removed = 0;
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reachable.has(ref.toString())) {
      context.delete(ref);
      removed++;
    }
  }
  return removed;
}
