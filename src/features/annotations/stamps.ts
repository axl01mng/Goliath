/**
 * Tampons : libellés prédéfinis (en français ou en anglais selon la langue de l'interface),
 * tampons datés et tampon personnalisé. Le dessin est vectoriel (cadre arrondi et texte),
 * identique à l'écran et dans le PDF enregistré.
 */
import type { MessageKey } from "../../i18n";
import type { Rect, StampAnnotation } from "../../state/types";

export interface StampPreset {
  id: string;
  label: MessageKey;
  color: string;
  /** Ajoute l'auteur et la date sous le libellé. */
  dated?: boolean;
  /** Tampon de correction de copies. */
  school?: boolean;
  /** Nom d'icône standard du PDF (/Name), reconnu par les autres lecteurs. */
  pdfName: string;
}

export const STAMP_PRESETS: StampPreset[] = [
  { id: "approved", label: "stamp.approved", color: "#15803d", pdfName: "Approved" },
  { id: "rejected", label: "stamp.rejected", color: "#b91c1c", pdfName: "NotApproved" },
  { id: "draft", label: "stamp.draft", color: "#1d4ed8", pdfName: "Draft" },
  { id: "final", label: "stamp.final", color: "#15803d", pdfName: "Final" },
  { id: "confidential", label: "stamp.confidential", color: "#b91c1c", pdfName: "Confidential" },
  { id: "forComment", label: "stamp.forComment", color: "#1d4ed8", pdfName: "ForComment" },
  { id: "forReview", label: "stamp.forReview", color: "#1d4ed8", pdfName: "ForPublicRelease" },
  { id: "urgent", label: "stamp.urgent", color: "#b91c1c", pdfName: "Experimental" },
  { id: "copy", label: "stamp.copy", color: "#6d28d9", pdfName: "NotForPublicRelease" },
  { id: "receivedDated", label: "stamp.received", color: "#1d4ed8", dated: true, pdfName: "Approved" },
  { id: "approvedDated", label: "stamp.approved", color: "#15803d", dated: true, pdfName: "Approved" },
  { id: "paidDated", label: "stamp.paid", color: "#15803d", dated: true, pdfName: "Approved" },
  { id: "reviewedDated", label: "stamp.reviewed", color: "#1d4ed8", dated: true, pdfName: "Approved" },
  { id: "seen", label: "stamp.seen", color: "#1d4ed8", school: true, pdfName: "Approved" },
  { id: "good", label: "stamp.good", color: "#15803d", school: true, pdfName: "Approved" },
  { id: "veryGood", label: "stamp.veryGood", color: "#15803d", school: true, pdfName: "Approved" },
  { id: "keepGoing", label: "stamp.keepGoing", color: "#b45309", school: true, pdfName: "ForComment" },
  { id: "toReview", label: "stamp.toReview", color: "#b45309", school: true, pdfName: "ForComment" },
  { id: "toRedo", label: "stamp.toRedo", color: "#b91c1c", school: true, pdfName: "NotApproved" },
  { id: "unfinished", label: "stamp.unfinished", color: "#b91c1c", school: true, pdfName: "NotApproved" },
  { id: "late", label: "stamp.late", color: "#b91c1c", school: true, pdfName: "NotApproved" },
  { id: "toSign", label: "stamp.toSign", color: "#6d28d9", school: true, pdfName: "ForComment" },
];

export const CUSTOM_STAMP = "custom";

export function stampPreset(id: string): StampPreset | undefined {
  return STAMP_PRESETS.find((p) => p.id === id);
}

/** Nom /Name du PDF pour un tampon. */
export function stampPdfName(a: Pick<StampAnnotation, "preset">): string {
  return stampPreset(a.preset)?.pdfName ?? "Draft";
}

/** Largeur approximative d'un texte en Helvetica gras (em moyens par caractère). */
export function approxTextWidth(text: string, size: number, bold = true): number {
  let em = 0;
  for (const ch of text) {
    if (ch === " ") em += 0.28;
    else if (/[MWmw@]/.test(ch)) em += 0.86;
    else if (/[IJijlft.,:;'!|]/.test(ch)) em += 0.32;
    else if (/[A-Z0-9ÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸ]/.test(ch)) em += bold ? 0.71 : 0.66;
    else em += bold ? 0.59 : 0.54;
  }
  return em * size;
}

/** Ligne de détail d'un tampon daté : « Axel, 13/12/2026 14:05 » (date seule sans auteur). */
export function stampDetail(author: string, date: Date, lang: "fr" | "en"): string {
  const d = new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-US", { dateStyle: "short", timeStyle: "short" }).format(date);
  return author ? `${author}, ${d}` : d;
}

/** Mise en page du texte d'un tampon dans sa boîte (repère local, Y vers le bas). */
export interface StampLayout {
  border: number;
  radius: number;
  labelSize: number;
  labelWidth: number;
  labelBaseline: number;
  detailSize: number;
  detailWidth: number;
  detailBaseline: number;
}

export function stampLayout(rect: Pick<Rect, "w" | "h">, label: string, detail?: string): StampLayout {
  const { w, h } = rect;
  const border = Math.max(1, Math.min(w, h) * 0.06);
  const inner = w - 2 * border - Math.min(w, h) * 0.18;
  const hasDetail = !!detail;
  const labelSize = h * (hasDetail ? 0.42 : 0.56);
  const labelWidth = Math.max(1, Math.min(approxTextWidth(label, labelSize), inner));
  const detailSize = h * 0.17;
  const detailWidth = hasDetail ? Math.max(1, Math.min(approxTextWidth(detail!, detailSize, false), inner)) : 0;
  const labelBaseline = hasDetail ? h * 0.56 : h / 2 + labelSize * 0.36;
  const detailBaseline = h * 0.82;
  return { border, radius: Math.min(w, h) * 0.16, labelSize, labelWidth, labelBaseline, detailSize, detailWidth, detailBaseline };
}

/** Taille par défaut d'un tampon pour un libellé. */
export function defaultStampSize(label: string, detail?: string): { w: number; h: number } {
  const h = detail ? 44 : 34;
  const labelSize = h * (detail ? 0.42 : 0.56);
  const w = Math.max(approxTextWidth(label, labelSize), detail ? approxTextWidth(detail, h * 0.17, false) : 0) + h * 0.7;
  return { w: Math.round(w), h };
}
