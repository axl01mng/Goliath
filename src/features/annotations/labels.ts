/** Libellés des annotations (panneau de propriétés, liste des commentaires). */
import type { MessageKey } from "../../i18n";
import type { Annotation, ReviewStatus } from "../../state/types";

/** Nom du type d'une annotation, au plus près de l'outil qui l'a créée. */
export function annotationLabel(a: Annotation): MessageKey {
  switch (a.type) {
    case "strikeout":
      return a.replace ? "annot.replace" : "annot.strikeout";
    case "text":
      if (a.cover) return "annot.textEdit";
      if (a.callout) return "annot.callout";
      return a.border ? "annot.textbox" : "annot.text";
    case "image":
      return a.signature ? "annot.signature" : "annot.image";
    case "measure":
      return a.kind === "area" ? "annot.measureArea" : a.kind === "perimeter" ? "annot.measurePerimeter" : "annot.measureDistance";
    case "mark":
      return a.shape === "check" ? "annot.check" : a.shape === "cross" ? "annot.cross" : "annot.dot";
    case "stamp":
      return a.grade !== undefined ? "annot.grade" : "annot.stamp";
    case "field":
      return `form.kind.${a.kind}` as MessageKey;
    default:
      return `annot.${a.type}` as MessageKey;
  }
}

export const REVIEW_STATUSES: ReviewStatus[] = ["none", "accepted", "rejected", "cancelled", "completed"];

export const statusLabel = (status: ReviewStatus): MessageKey => `comments.status.${status}` as MessageKey;

/** Texte principal d'une annotation : contenu d'une note ou d'une boîte, sinon commentaire. */
export function annotationText(a: Annotation): string {
  if (a.type === "note" || a.type === "text") return a.text;
  if (a.type === "stamp") return a.comment || a.label;
  return a.comment ?? "";
}

/** Texte du document concerné (texte surligné, barré…). */
export function quotedText(a: Annotation): string | undefined {
  return a.type === "highlight" || a.type === "underline" || a.type === "strikeout" ? a.text : undefined;
}
