/** Demandes de navigation adressées à la visionneuse d'un onglet. */
import type { NavPosition } from "../../state/types";

export interface GoToRequest {
  tabId: string;
  /** Index de la page dans le modèle. */
  page: number;
  /** Position verticale dans la page (0 = haut, 1 = bas). */
  fraction?: number;
  /** Mémorise la position de départ dans l'historique (vue précédente). */
  record?: boolean;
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

/** Vue précédente (-1) ou suivante (1) dans l'historique de navigation. */
export function navigateHistory(tabId: string, direction: 1 | -1) {
  target.dispatchEvent(new CustomEvent("history", { detail: { tabId, direction } }));
}

export function onNavigateHistory(handler: (tabId: string, direction: 1 | -1) => void): () => void {
  const listener = (e: Event) => {
    const { tabId, direction } = (e as CustomEvent<{ tabId: string; direction: 1 | -1 }>).detail;
    handler(tabId, direction);
  };
  target.addEventListener("history", listener);
  return () => target.removeEventListener("history", listener);
}

/** Page suivante (1) ou précédente (-1), selon la disposition (une ou deux pages par rangée). */
export function stepPages(tabId: string, direction: 1 | -1 | "first" | "last") {
  target.dispatchEvent(new CustomEvent("step", { detail: { tabId, direction } }));
}

export function onStepPages(handler: (tabId: string, direction: 1 | -1 | "first" | "last") => void): () => void {
  const listener = (e: Event) => {
    const { tabId, direction } = (e as CustomEvent<{ tabId: string; direction: 1 | -1 | "first" | "last" }>).detail;
    handler(tabId, direction);
  };
  target.addEventListener("step", listener);
  return () => target.removeEventListener("step", listener);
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

/** Défilement automatique : vitesse en pixels par seconde (0 = arrêté). */
export function setAutoScroll(tabId: string, speed: number) {
  target.dispatchEvent(new CustomEvent("autoscroll", { detail: { tabId, speed } }));
}

export function onAutoScroll(handler: (tabId: string, speed: number) => void): () => void {
  const listener = (e: Event) => {
    const { tabId, speed } = (e as CustomEvent<{ tabId: string; speed: number }>).detail;
    handler(tabId, speed);
  };
  target.addEventListener("autoscroll", listener);
  return () => target.removeEventListener("autoscroll", listener);
}

/** Position de lecture de chaque visionneuse affichée (signets, reprise de lecture). */
const positions = new Map<string, () => NavPosition>();

/** Déclare la fonction qui donne la position de lecture d'un onglet ; renvoie de quoi la retirer. */
export function providePosition(tabId: string, get: () => NavPosition): () => void {
  positions.set(tabId, get);
  return () => {
    if (positions.get(tabId) === get) positions.delete(tabId);
  };
}

/** Haut de la zone visible d'un onglet (page du modèle et hauteur relative), si sa visionneuse est affichée. */
export function currentPosition(tabId: string): NavPosition | null {
  return positions.get(tabId)?.() ?? null;
}
