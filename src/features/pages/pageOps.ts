/**
 * Gestion des pages : fonctions pures sur le calque de modifications. Le PDF d'origine n'est
 * pas touché ; l'export applique l'ordre, les rotations et les pages ajoutées.
 */
import { normalizeRotation, rotatedSize } from "../../lib/geometry";
import { uid } from "../../lib/id";
import type { Annotation, DocModel, PageModel, Rotation, ViewBox } from "../../state/types";
import { detachedField } from "../forms/fields";

/** Format A4 en points, utilisé pour une page vierge sans voisine. */
export const A4: [number, number] = [595.28, 841.89];

export interface SourcePageInfo {
  /** Zone visible [x0, y0, x1, y1] (CropBox) de la page. */
  view: ViewBox;
  /** Rotation intrinsèque /Rotate. */
  rotate: number;
}

/** Construit les pages du modèle à partir des pages d'un document source. */
export function pagesFromSource(sourceKey: string, infos: SourcePageInfo[]): PageModel[] {
  return infos.map((info, index) => {
    const baseRotation = normalizeRotation(info.rotate);
    const [x0, y0, x1, y1] = info.view;
    const size = rotatedSize(Math.abs(x1 - x0), Math.abs(y1 - y0), baseRotation);
    return {
      id: uid("p"),
      kind: "pdf",
      source: sourceKey,
      index,
      width: size.w,
      height: size.h,
      baseRotation,
      view: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)],
      rotation: 0,
    } satisfies PageModel;
  });
}

/** Taille affichée d'une page (rotation de l'utilisateur comprise). */
export function displaySize(page: PageModel): { w: number; h: number } {
  return rotatedSize(page.width, page.height, page.rotation);
}

export function blankPage(width = A4[0], height = A4[1]): PageModel {
  return {
    id: uid("p"),
    kind: "blank",
    source: null,
    index: 0,
    width,
    height,
    baseRotation: 0,
    view: [0, 0, width, height],
    rotation: 0,
  };
}

/** Fait pivoter les pages indiquées (delta en degrés, multiple de 90). */
export function rotatePages(model: DocModel, ids: Iterable<string>, delta: number): DocModel {
  const set = new Set(ids);
  if (set.size === 0) return model;
  let changed = false;
  const pages = model.pages.map((p) => {
    if (!set.has(p.id)) return p;
    changed = true;
    return { ...p, rotation: normalizeRotation(p.rotation + delta) as Rotation };
  });
  return changed ? { ...model, pages } : model;
}

/**
 * Supprime les pages indiquées et leurs annotations. Un document garde toujours au moins une
 * page : si toutes les pages sont visées, le modèle est renvoyé inchangé.
 */
export function deletePages(model: DocModel, ids: Iterable<string>): DocModel {
  const set = new Set(ids);
  const pages = model.pages.filter((p) => !set.has(p.id));
  if (pages.length === model.pages.length || pages.length === 0) return model;
  return { ...model, pages, annotations: model.annotations.filter((a) => !set.has(a.pageId)) };
}

/** Duplique les pages indiquées : chaque copie est insérée juste après son original. */
export function duplicatePages(model: DocModel, ids: Iterable<string>): { model: DocModel; created: string[] } {
  const set = new Set(ids);
  const pages: PageModel[] = [];
  const annotations: Annotation[] = [...model.annotations];
  const created: string[] = [];
  for (const page of model.pages) {
    pages.push(page);
    if (!set.has(page.id)) continue;
    const copy: PageModel = { ...page, id: uid("p") };
    pages.push(copy);
    created.push(copy.id);
    for (const a of model.annotations) {
      if (a.pageId === page.id) annotations.push(cloneAnnotation(a, copy.id));
    }
  }
  if (created.length === 0) return { model, created };
  return { model: { ...model, pages, annotations }, created };
}

function cloneAnnotation(a: Annotation, pageId: string): Annotation {
  // Un champ de formulaire copié n'est plus lié au champ du fichier.
  return { ...structuredClone(a.type === "field" ? detachedField(a) : a), id: uid("a"), pageId };
}

/**
 * Insère une page vierge à la position `at` (0 : en tête). Sa taille reprend celle de la page
 * voisine telle qu'elle est affichée, ou le format A4.
 */
export function insertBlankPage(model: DocModel, at: number): { model: DocModel; created: string } {
  const index = Math.max(0, Math.min(at, model.pages.length));
  const neighbour = model.pages[index - 1] ?? model.pages[index];
  const size = neighbour ? displaySize(neighbour) : { w: A4[0], h: A4[1] };
  const page = blankPage(size.w, size.h);
  const pages = model.pages.slice();
  pages.splice(index, 0, page);
  return { model: { ...model, pages }, created: page.id };
}

/**
 * Déplace les pages indiquées (dans leur ordre actuel) pour les placer avant la page qui se
 * trouvait à l'index `to` ; `to = pages.length` les place à la fin.
 */
export function movePages(model: DocModel, ids: Iterable<string>, to: number): DocModel {
  const set = new Set(ids);
  const moving = model.pages.filter((p) => set.has(p.id));
  if (moving.length === 0) return model;
  const target = Math.max(0, Math.min(to, model.pages.length));
  // Position d'insertion parmi les pages restantes.
  const before = model.pages.slice(0, target).filter((p) => !set.has(p.id)).length;
  const rest = model.pages.filter((p) => !set.has(p.id));
  const pages = [...rest.slice(0, before), ...moving, ...rest.slice(before)];
  if (pages.every((p, i) => p === model.pages[i])) return model;
  return { ...model, pages };
}

/** Insère des pages (d'une autre source, par exemple) à la position `at`. */
export function insertPages(model: DocModel, newPages: PageModel[], at = model.pages.length): DocModel {
  if (newPages.length === 0) return model;
  const index = Math.max(0, Math.min(at, model.pages.length));
  const pages = model.pages.slice();
  pages.splice(index, 0, ...newPages);
  return { ...model, pages };
}

/** Sous-ensemble du modèle limité à certaines pages (extraction, découpage). */
export function subsetModel(model: DocModel, indices: number[]): DocModel {
  const pages = indices.map((i) => model.pages[i]).filter((p): p is PageModel => !!p);
  const ids = new Set(pages.map((p) => p.id));
  // Une page extraite deux fois garde le même identifiant : on la duplique pour l'export.
  const seen = new Set<string>();
  const finalPages: PageModel[] = [];
  const annotations: Annotation[] = model.annotations.filter((a) => ids.has(a.pageId));
  for (const page of pages) {
    if (!seen.has(page.id)) {
      seen.add(page.id);
      finalPages.push(page);
      continue;
    }
    const copy = { ...page, id: uid("p") };
    finalPages.push(copy);
    for (const a of model.annotations) if (a.pageId === page.id) annotations.push(cloneAnnotation(a, copy.id));
  }
  return { ...model, pages: finalPages, annotations };
}

/** Sources réellement utilisées par le modèle. */
export function usedSources(model: DocModel): string[] {
  return [...new Set(model.pages.filter((p) => p.kind === "pdf" && p.source).map((p) => p.source!))];
}
