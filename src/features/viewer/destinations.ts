/**
 * Destinations PDF (signets, liens internes) : conversion en position dans le modèle.
 */
import { resources } from "../../state/registry";
import { getTab } from "../../state/store";
import type { PageModel } from "../../state/types";
import { baseToDisplay } from "../../lib/geometry";
import { pageMatrix } from "../export/coords";
import type { NavPosition } from "../../state/types";

export type PdfDest = string | unknown[] | null | undefined;

/** Hauteur relative (0 = haut) d'un point PDF de destination dans la page du modèle. */
export function destFraction(page: Pick<PageModel, "view" | "baseRotation" | "height">, x: number | null, y: number): number {
  const m = pageMatrix(page);
  const det = m[0] * m[3] - m[1] * m[2];
  const px = x ?? page.view[0];
  const by = (-m[1] * (px - m[4]) + m[0] * (y - m[5])) / det;
  return Math.max(0, Math.min(1, by / page.height));
}

/**
 * Position désignée par une destination du document source `sourceKey`, ou null si la page
 * visée n'est plus dans le document (supprimée).
 */
export async function resolveDestination(tabId: string, sourceKey: string, dest: PdfDest): Promise<NavPosition | null> {
  const pdf = resources(tabId).sources.get(sourceKey)?.pdf;
  const tab = getTab(tabId);
  if (!pdf || !tab || !dest) return null;
  const explicit = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
  if (!explicit?.length) return null;
  const ref = explicit[0] as { num: number; gen: number } | number;
  const sourceIndex = typeof ref === "number" ? ref : await pdf.getPageIndex(ref as never);
  const pageIndex = tab.model.pages.findIndex((p) => p.source === sourceKey && p.index === sourceIndex);
  if (pageIndex < 0) return null;
  const page = tab.model.pages[pageIndex];
  const kind = (explicit[1] as { name?: string } | undefined)?.name;
  let fraction = 0;
  if (kind === "XYZ" && typeof explicit[3] === "number") {
    fraction = destFraction(page, typeof explicit[2] === "number" ? explicit[2] : null, explicit[3]);
  } else if ((kind === "FitH" || kind === "FitBH") && typeof explicit[2] === "number") {
    fraction = destFraction(page, null, explicit[2]);
  } else if (kind === "FitR" && typeof explicit[5] === "number") {
    fraction = destFraction(page, typeof explicit[2] === "number" ? explicit[2] : null, explicit[5]);
  }
  return { page: pageIndex, fraction };
}

/** Hauteur relative (0 = haut de la page affichée) d'un point de l'espace de base. */
export function displayFraction(page: Pick<PageModel, "width" | "height" | "rotation">, p: { x: number; y: number }): number {
  const d = baseToDisplay(p, page.width, page.height, page.rotation);
  const h = page.rotation % 180 === 0 ? page.height : page.width;
  return Math.max(0, Math.min(1, d.y / h));
}
