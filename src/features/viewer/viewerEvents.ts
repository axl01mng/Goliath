/** Demandes de navigation adressées à la visionneuse d'un onglet. */

export interface GoToRequest {
  tabId: string;
  /** Index de la page dans le modèle. */
  page: number;
  /** Position verticale dans la page (0 = haut, 1 = bas). */
  fraction?: number;
}

const target = new EventTarget();

export function goToPage(request: GoToRequest) {
  target.dispatchEvent(new CustomEvent<GoToRequest>("goto", { detail: request }));
}

export function onGoTo(handler: (request: GoToRequest) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<GoToRequest>).detail);
  target.addEventListener("goto", listener);
  return () => target.removeEventListener("goto", listener);
}

/** Demande de mise au point d'un champ de l'interface (saisie de page, recherche). */
export function requestFocus(id: "page-input" | "search-input") {
  target.dispatchEvent(new CustomEvent("focus", { detail: id }));
}

export function onFocusRequest(handler: (id: string) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<string>).detail);
  target.addEventListener("focus", listener);
  return () => target.removeEventListener("focus", listener);
}
