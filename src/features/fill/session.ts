/** Outil « Compléter un exercice » : endroits trouvés sur chaque page, et passage de l'un à l'autre. */
import { getTab, toolStyle, useApp } from "../../state/store";
import type { PageModel } from "../../state/types";
import { addAnnotation, createTextBox, deleteAnnotations, newAnnotationBase, uprightRotation } from "../annotations/actions";
import { displaySize } from "../pages/pageOps";
import { pageCanvas } from "../viewer/pageImage";
import { goToPage } from "../viewer/viewerEvents";
import { answerAt, answerLayout, blankZone, checkRect, placeAnswer } from "./answers";
import { findBlanks, type Blank } from "./blanks";

const cache = new WeakMap<PageModel, Promise<Blank[]>>();
const MAX_PIXELS = 6_000_000;

/** Endroits à compléter d'une page, dans l'ordre de lecture. */
export function pageBlanks(tabId: string, page: PageModel): Promise<Blank[]> {
  let found = cache.get(page);
  if (!found) {
    found = (async () => {
      const { w, h } = displaySize(page);
      const scale = Math.min(2, Math.sqrt(MAX_PIXELS / (w * h)));
      const canvas = await pageCanvas(tabId, page, { scale });
      const { width, height } = canvas;
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
      canvas.width = 0;
      const gray = new Uint8Array(width * height);
      for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
      return findBlanks(gray, width, height, width / w);
    })().catch((err) => {
      console.warn("Recherche des pointillés impossible", err);
      cache.delete(page);
      return [];
    });
    cache.set(page, found);
  }
  return found;
}

/** Commence (ou reprend) la réponse à un endroit ; une case se coche et se décoche. */
export function openBlank(tabId: string, page: PageModel, blank: Blank) {
  const tab = getTab(tabId);
  if (!tab || tab.locked) return;
  const style = toolStyle("fillBlank");
  const answer = answerAt(tab.model.annotations, page, blank);
  if (blank.kind === "check") {
    if (answer) deleteAnnotations(tabId, [answer.id]);
    else addAnnotation(tabId, { ...newAnnotationBase(page.id), type: "mark", shape: "check", rect: checkRect(page, blank as Blank & { kind: "check" }), rotation: uprightRotation(page), color: style.color, width: 1.6 }, false);
    return;
  }
  if (answer) {
    useApp.setState({ editingId: answer.id });
    return;
  }
  const box = createTextBox(page, { x: 0, y: 0 }, "fillBlank", placeAnswer(page, answerLayout(blank, style)));
  addAnnotation(tabId, box, false);
  useApp.setState({ editingId: box.id });
}

/** Endroit suivant ou précédent après la réponse en cours, sur cette page ou les autres. */
export async function stepBlank(tabId: string, page: PageModel, direction: 1 | -1) {
  const tab = getTab(tabId);
  const current = tab?.model.annotations.find((a) => a.id === useApp.getState().editingId);
  if (!tab || !current) return;
  const here = await pageBlanks(tabId, page);
  let at = here.findIndex((b) => answerAt([current], page, b));
  if (at < 0) return;
  let list = here;
  let target = page;
  for (let i = tab.model.pages.indexOf(page); ; ) {
    at += direction;
    if (list[at]) break;
    i += direction;
    target = tab.model.pages[i];
    if (!target) {
      useApp.setState({ editingId: null });
      return;
    }
    list = await pageBlanks(tabId, target);
    at = direction > 0 ? -1 : list.length;
  }
  const blank = list[at];
  if (target !== page) {
    const fraction = Math.max(0, (blankZone(blank).y - 120) / displaySize(target).h);
    goToPage({ tabId, page: tab.model.pages.indexOf(target), fraction });
  }
  if (blank.kind !== "check") return openBlank(tabId, target, blank);
  // Une case ne se remplit pas toute seule : elle reçoit le focus, Espace la coche.
  useApp.setState({ editingId: null });
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-page-index="${tab.model.pages.indexOf(target)}"] [data-blank="${at}"]`)?.focus());
}
