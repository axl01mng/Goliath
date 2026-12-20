/**
 * Sommaire (signets) : opérations sur l'arbre des signets. Fonctions pures, partagées par
 * l'interface et par l'export.
 *
 * Tant qu'on ne le modifie pas, le sommaire du fichier reste tel quel. À la première
 * modification, il est repris dans le modèle (`DocModel.outline`), avec des destinations
 * exprimées en pages du modèle : il suit alors les pages déplacées, et il est réécrit en entier à
 * l'enregistrement.
 */
import type { Bookmark, PageModel } from "../../state/types";

export const MAX_TITLE = 300;

/** Nettoie un titre : une seule ligne, sans espaces superflus. */
export function cleanTitle(title: string): string {
  return title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
}

/** Chemin d'un signet dans l'arbre : indices successifs depuis la racine. */
export type TreePath = number[];

export function findPath(tree: Bookmark[], id: string): TreePath | null {
  for (let i = 0; i < tree.length; i++) {
    if (tree[i].id === id) return [i];
    const sub = findPath(tree[i].items, id);
    if (sub) return [i, ...sub];
  }
  return null;
}

export function findBookmark(tree: Bookmark[], id: string): Bookmark | null {
  const path = findPath(tree, id);
  return path ? at(tree, path) : null;
}

function at(tree: Bookmark[], path: TreePath): Bookmark {
  let node = tree[path[0]];
  for (const i of path.slice(1)) node = node.items[i];
  return node;
}

/** Remplace la liste de frères qui contient `path`, sans modifier l'arbre d'origine. */
function withSiblings(tree: Bookmark[], path: TreePath, change: (siblings: Bookmark[], index: number) => Bookmark[]): Bookmark[] {
  if (path.length === 1) return change(tree.slice(), path[0]);
  const [head, ...rest] = path;
  return tree.map((node, i) => (i === head ? { ...node, items: withSiblings(node.items, rest, change) } : node));
}

/** Modifie un signet. */
export function updateBookmark(tree: Bookmark[], id: string, patch: Partial<Omit<Bookmark, "id" | "items">>): Bookmark[] {
  const path = findPath(tree, id);
  if (!path) return tree;
  return withSiblings(tree, path, (siblings, i) => {
    siblings[i] = { ...siblings[i], ...patch };
    return siblings;
  });
}

export function renameBookmark(tree: Bookmark[], id: string, title: string): Bookmark[] {
  const clean = cleanTitle(title);
  const node = findBookmark(tree, id);
  if (!node || !clean || clean === node.title) return tree;
  return updateBookmark(tree, id, { title: clean });
}

/** Supprime un signet et ses sous-signets. */
export function removeBookmark(tree: Bookmark[], id: string): Bookmark[] {
  const path = findPath(tree, id);
  if (!path) return tree;
  return withSiblings(tree, path, (siblings, i) => {
    siblings.splice(i, 1);
    return siblings;
  });
}

/** Insère un signet juste après `after` (même niveau), ou à la place `index` de la racine. */
export function insertBookmark(tree: Bookmark[], bookmark: Bookmark, where: { after: string } | { index: number }): Bookmark[] {
  if ("after" in where) {
    const path = findPath(tree, where.after);
    if (path) {
      return withSiblings(tree, path, (siblings, i) => {
        siblings.splice(i + 1, 0, bookmark);
        return siblings;
      });
    }
  }
  const index = "index" in where ? Math.max(0, Math.min(where.index, tree.length)) : tree.length;
  const out = tree.slice();
  out.splice(index, 0, bookmark);
  return out;
}

/** Monte (-1) ou descend (1) un signet parmi ses frères. */
export function moveBookmark(tree: Bookmark[], id: string, direction: -1 | 1): Bookmark[] {
  const path = findPath(tree, id);
  if (!path) return tree;
  return withSiblings(tree, path, (siblings, i) => {
    const j = i + direction;
    if (j < 0 || j >= siblings.length) return siblings;
    [siblings[i], siblings[j]] = [siblings[j], siblings[i]];
    return siblings;
  });
}

/** Fait d'un signet le dernier enfant du signet qui le précède. */
export function indentBookmark(tree: Bookmark[], id: string): Bookmark[] {
  const path = findPath(tree, id);
  if (!path || path[path.length - 1] === 0) return tree;
  const node = at(tree, path);
  return withSiblings(tree, path, (siblings, i) => {
    const previous = siblings[i - 1];
    siblings[i - 1] = { ...previous, open: true, items: [...previous.items, node] };
    siblings.splice(i, 1);
    return siblings;
  });
}

/** Remonte un signet d'un niveau : il suit son ancien parent. */
export function outdentBookmark(tree: Bookmark[], id: string): Bookmark[] {
  const path = findPath(tree, id);
  if (!path || path.length < 2) return tree;
  const node = at(tree, path);
  const parentPath = path.slice(0, -1);
  const without = withSiblings(tree, path, (siblings, i) => {
    siblings.splice(i, 1);
    return siblings;
  });
  return withSiblings(without, parentPath, (siblings, i) => {
    siblings.splice(i + 1, 0, node);
    return siblings;
  });
}

/** Signets dans l'ordre de lecture, avec leur profondeur. */
export function flatten(tree: Bookmark[], depth = 0): { bookmark: Bookmark; depth: number }[] {
  return tree.flatMap((bookmark) => [{ bookmark, depth }, ...flatten(bookmark.items, depth + 1)]);
}

/** Nombre total de signets. */
export const countBookmarks = (tree: Bookmark[]): number => flatten(tree).length;

/**
 * Place d'un nouveau signet de premier niveau pour la page `pageIndex` : après les signets des
 * pages précédentes, pour que le sommaire reste dans l'ordre du document.
 */
export function insertionIndex(tree: Bookmark[], pages: PageModel[], pageIndex: number, fraction = 0): number {
  const position = (b: Bookmark) => {
    const index = b.pageId ? pages.findIndex((p) => p.id === b.pageId) : -1;
    return index < 0 ? -1 : index + (b.fraction ?? 0) * 0.999;
  };
  let index = 0;
  tree.forEach((b, i) => {
    if (position(b) <= pageIndex + fraction * 0.999) index = i + 1;
  });
  return index;
}

/** Index dans le modèle de la page visée, ou -1 si elle n'y est plus. */
export function targetIndex(bookmark: Bookmark, pages: PageModel[]): number {
  return bookmark.pageId ? pages.findIndex((p) => p.id === bookmark.pageId) : -1;
}

/** Signet du fichier tel que le donne PDF.js (`getOutline`). */
export interface PdfOutlineNode {
  title: string;
  bold?: boolean;
  italic?: boolean;
  dest: string | unknown[] | null;
  url?: string | null;
  count?: number;
  items: PdfOutlineNode[];
}

/**
 * Reprend le sommaire du fichier dans le modèle. `resolve` donne la page du modèle (et la hauteur)
 * visée par une destination, ou null si elle n'y est plus.
 */
export async function fromPdfOutline(
  nodes: PdfOutlineNode[],
  resolve: (dest: string | unknown[]) => Promise<{ pageId: string; fraction: number } | null>,
  makeId: () => string,
): Promise<Bookmark[]> {
  // Identifiants dans l'ordre du sommaire, puis destinations résolues toutes ensemble.
  const ids = new Map<PdfOutlineNode, string>();
  const number = (list: PdfOutlineNode[]) =>
    list.forEach((node) => {
      ids.set(node, makeId());
      number(node.items);
    });
  number(nodes);
  const convert = async (node: PdfOutlineNode): Promise<Bookmark> => {
    const target = node.dest ? await resolve(node.dest).catch(() => null) : null;
    return {
      id: ids.get(node)!,
      title: cleanTitle(node.title) || "—",
      pageId: target?.pageId ?? null,
      ...(target && target.fraction > 0 ? { fraction: Math.round(target.fraction * 1000) / 1000 } : {}),
      ...(node.url ? { url: node.url } : {}),
      ...(node.bold ? { bold: true } : {}),
      ...(node.italic ? { italic: true } : {}),
      ...((node.count ?? 0) > 0 ? { open: true } : {}),
      items: await Promise.all(node.items.map(convert)),
    };
  };
  return Promise.all(nodes.map(convert));
}
