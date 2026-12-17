/** « Se tester » : les passages surlignés sont cachés dans le document, et montrés un par un. */
import { create } from "zustand";
import { t } from "../../i18n";
import { CSS_UNITS } from "../../lib/geometry";
import { getTab, toast, useApp } from "../../state/store";
import { displayFraction } from "../viewer/destinations";
import { goToPage } from "../viewer/viewerEvents";
import { collectPassages, type Passage } from "./collect";

export interface Quiz {
  tabId: string;
  passages: Passage[];
  /** Passages montrés. */
  shown: ReadonlySet<string>;
  /** Passage en cours (-1 : aucun). */
  current: number;
}

export const useQuiz = create<{ quiz: Quiz | null }>(() => ({ quiz: null }));

const patch = (change: Partial<Quiz>) => useQuiz.setState(({ quiz }) => ({ quiz: quiz && { ...quiz, ...change } }));

/** Amène le passage à l'écran, au tiers de la hauteur, sauf s'il y est déjà. */
function reveal(passage: Passage, tabId: string) {
  const viewer = document.querySelector(".viewer");
  const mask = document.querySelector(`[data-quiz="${CSS.escape(passage.id)}"]`);
  if (viewer && mask) {
    const [v, m] = [viewer.getBoundingClientRect(), mask.getBoundingClientRect()];
    if (m.top > v.top + 20 && m.bottom < v.bottom - 90) return;
  }
  const tab = getTab(tabId);
  const index = tab?.model.pages.findIndex((p) => p.id === passage.pageId) ?? -1;
  if (!tab || index < 0) return;
  const page = tab.model.pages[index];
  const height = (page.rotation % 180 ? page.width : page.height) * tab.view.zoom * CSS_UNITS;
  const at = Math.min(...passage.rects.flatMap((r) => [displayFraction(page, r), displayFraction(page, { x: r.x + r.w, y: r.y + r.h })]));
  goToPage({ tabId, page: index, fraction: Math.max(0, at - (viewer?.clientHeight ?? 600) / 3 / height) });
}

export function startQuiz(tabId: string, passages: Passage[]) {
  const tab = getTab(tabId);
  if (!tab || !passages.length) return;
  // Les caches se posent sur les pages : elles doivent être affichées.
  useApp.setState({ easyRead: false, tool: "select" });
  useApp.getState().updateTab(tabId, { selection: [] });
  const from = passages.findIndex((p) => p.pageIndex >= tab.view.page);
  const current = Math.max(0, from);
  useQuiz.setState({ quiz: { tabId, passages, shown: new Set(), current } });
  requestAnimationFrame(() => reveal(passages[current], tabId));
}

export const stopQuiz = () => useQuiz.setState({ quiz: null });

/** Cache ou montre tous les passages surlignés du document, sans passer par la fiche. */
export async function toggleQuiz(tabId: string) {
  if (useQuiz.getState().quiz?.tabId === tabId) return stopQuiz();
  const tab = getTab(tabId);
  if (!tab) return;
  const passages = await collectPassages(tab);
  if (passages.length) startQuiz(tabId, passages);
  else toast("info", t("revision.empty"), { timeout: 8000 });
}

export function togglePassage(id: string) {
  const { quiz } = useQuiz.getState();
  if (!quiz) return;
  const shown = new Set(quiz.shown);
  if (!shown.delete(id)) shown.add(id);
  patch({ shown, current: quiz.passages.findIndex((p) => p.id === id) });
}

/** Montre le passage en cours, ou va au prochain passage caché. */
export function quizNext() {
  const { quiz } = useQuiz.getState();
  if (!quiz) return;
  const { passages, shown, current, tabId } = quiz;
  const here = passages[current];
  if (here && !shown.has(here.id)) {
    patch({ shown: new Set([...shown, here.id]) });
    reveal(here, tabId);
    return;
  }
  for (let i = 1; i <= passages.length; i++) {
    const next = (current + i) % passages.length;
    if (shown.has(passages[next].id)) continue;
    patch({ current: next });
    reveal(passages[next], tabId);
    return;
  }
}

/** Revient au passage précédent et le cache de nouveau. */
export function quizBack() {
  const { quiz } = useQuiz.getState();
  if (!quiz || quiz.current <= 0) return;
  const current = quiz.current - 1;
  const shown = new Set(quiz.shown);
  shown.delete(quiz.passages[current].id);
  patch({ current, shown });
  reveal(quiz.passages[current], quiz.tabId);
}

export function quizAll(show: boolean) {
  const { quiz } = useQuiz.getState();
  if (quiz) patch({ shown: new Set(show ? quiz.passages.map((p) => p.id) : []), ...(show ? {} : { current: 0 }) });
  if (quiz && !show) reveal(quiz.passages[0], quiz.tabId);
}
