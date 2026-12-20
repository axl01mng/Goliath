/**
 * Signets d'un onglet : lecture du sommaire du fichier, modifications (annulables) et navigation.
 */
import { create } from "zustand";
import { t } from "../../i18n";
import { uid } from "../../lib/id";
import { usePrefs } from "../../state/prefs";
import { resources } from "../../state/registry";
import { getTab, useApp } from "../../state/store";
import type { Bookmark } from "../../state/types";
import { ensure } from "../security/access";
import { resolveDestination } from "../viewer/destinations";
import { openExternalLink } from "../viewer/links";
import { currentPosition, goToPage } from "../viewer/viewerEvents";
import { cleanTitle, findBookmark, fromPdfOutline, insertBookmark, insertionIndex, targetIndex, updateBookmark, type PdfOutlineNode } from "./outline";

/** Signet sélectionné dans le panneau, et signet en cours de renommage. */
export const useOutlineUi = create<{ selected: string | null; renaming: string | null }>(() => ({ selected: null, renaming: null }));

/** Sommaire du fichier, repris en signets du modèle (une fois par onglet et par document source). */
const fromFile = new Map<string, Promise<Bookmark[]>>();

export function fileOutline(tabId: string): Promise<Bookmark[]> {
  const res = resources(tabId);
  const key = `${tabId}|${res.baseKey}`;
  let outline = fromFile.get(key);
  if (!outline) {
    const pdf = res.baseKey ? res.sources.get(res.baseKey)?.pdf : undefined;
    const baseKey = res.baseKey;
    outline = (async () => {
      const nodes = ((await pdf?.getOutline().catch(() => null)) ?? []) as PdfOutlineNode[];
      return fromPdfOutline(
        nodes,
        async (dest) => {
          const target = baseKey ? await resolveDestination(tabId, baseKey, dest) : null;
          const page = target ? getTab(tabId)?.model.pages[target.page] : undefined;
          return page ? { pageId: page.id, fraction: target!.fraction } : null;
        },
        () => uid("b"),
      );
    })();
    fromFile.set(key, outline);
    outline.catch(() => fromFile.delete(key));
  }
  return outline;
}

/** Sommaire actuel : celui du modèle s'il a été modifié, sinon celui du fichier. */
export async function currentOutline(tabId: string): Promise<Bookmark[]> {
  return getTab(tabId)?.model.outline ?? (await fileOutline(tabId));
}

/** Modifie le sommaire (le premier changement reprend celui du fichier dans le modèle). */
export async function editOutline(tabId: string, recipe: (outline: Bookmark[]) => Bookmark[]): Promise<void> {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || !ensure(tab, "modify")) return;
  const base = tab.model.outline ?? (await fileOutline(tabId));
  useApp.getState().edit(tabId, (m) => {
    const before = m.outline ?? base;
    const after = recipe(before);
    return after === before ? m : { ...m, outline: after };
  });
}

/** Texte sélectionné dans la page, pour servir de titre (comme dans les autres lecteurs). */
function selectedText(): string {
  const selection = typeof document !== "undefined" ? document.getSelection() : null;
  const node = selection?.anchorNode;
  const el = node instanceof Element ? node : node?.parentElement;
  if (!selection || selection.isCollapsed || !el?.closest(".textLayer")) return "";
  return cleanTitle(selection.toString()).slice(0, 120);
}

/**
 * Ajoute un signet vers l'endroit affiché. Il se place après le signet sélectionné, sinon dans
 * l'ordre des pages, puis se renomme aussitôt.
 */
export async function addBookmark(tabId: string): Promise<void> {
  const tab = getTab(tabId);
  if (!tab || tab.status !== "ready" || !ensure(tab, "modify")) return;
  const position = currentPosition(tabId) ?? { page: tab.view.page, fraction: 0 };
  const page = tab.model.pages[position.page];
  if (!page) return;
  const fraction = Math.round(position.fraction * 1000) / 1000;
  const bookmark: Bookmark = {
    id: uid("b"),
    title: selectedText() || t("outline.pageTitle", { n: position.page + 1 }),
    pageId: page.id,
    ...(fraction > 0.02 ? { fraction } : {}),
    items: [],
  };
  const { selected } = useOutlineUi.getState();
  await editOutline(tabId, (outline) =>
    insertBookmark(outline, bookmark, selected && findBookmark(outline, selected) ? { after: selected } : { index: insertionIndex(outline, getTab(tabId)!.model.pages, position.page, fraction) }),
  );
  usePrefs.getState().set({ sidebarOpen: true, sidebarPanel: "outline" });
  useOutlineUi.setState({ selected: bookmark.id, renaming: bookmark.id });
}

/** Fait viser au signet l'endroit affiché. */
export async function retargetBookmark(tabId: string, id: string): Promise<void> {
  const tab = getTab(tabId);
  if (!tab) return;
  const position = currentPosition(tabId) ?? { page: tab.view.page, fraction: 0 };
  const page = tab.model.pages[position.page];
  if (!page) return;
  const fraction = Math.round(position.fraction * 1000) / 1000;
  // Le lien web éventuel cède la place à la page.
  await editOutline(tabId, (outline) => updateBookmark(outline, id, { pageId: page.id, fraction: fraction > 0.02 ? fraction : undefined, url: undefined }));
}

/** Va à l'endroit visé par un signet (ou ouvre son lien web). */
export function goToBookmark(tabId: string, bookmark: Bookmark) {
  const tab = getTab(tabId);
  if (!tab) return;
  const index = targetIndex(bookmark, tab.model.pages);
  if (index >= 0) goToPage({ tabId, page: index, fraction: bookmark.fraction ?? 0, record: true });
  else if (bookmark.url) openExternalLink(bookmark.url);
}
