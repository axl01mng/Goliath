/** Texte d'une page du document, remis en paragraphes, avec le texte ajouté dans Goliath. */
import { getPageText } from "../../state/registry";
import { getTab } from "../../state/store";
import type { Annotation, TextAnnotation } from "../../state/types";
import { textBlocks, type Block, type TextPiece } from "./blocks";

/** Textes ajoutés sur la page, de haut en bas puis de gauche à droite. */
export function addedBlocks(annotations: Annotation[], pageId: string): Block[] {
  return annotations
    .filter((a): a is TextAnnotation => a.type === "text" && a.pageId === pageId && !!a.text.trim())
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x)
    .flatMap((a) =>
      a.text
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((text, i): Block => ({ kind: a.size >= 20 ? "title" : "text", text, tight: i > 0 })),
    );
}

/** Paragraphes d'une page (aucun pour une page sans texte ou illisible). */
export async function pageBlocks(tabId: string, pageIndex: number): Promise<Block[]> {
  const model = getTab(tabId)?.model;
  const page = model?.pages[pageIndex];
  if (!model || !page) return [];
  let blocks: Block[] = [];
  if (page.kind === "pdf" && page.source) {
    try {
      const content = await getPageText(tabId, page, model.annotations);
      blocks = textBlocks(content.items as TextPiece[], page.view as [number, number, number, number]);
    } catch {
      /* page illisible : seuls les textes ajoutés sont repris */
    }
  }
  return [...blocks, ...addedBlocks(model.annotations, page.id)];
}
