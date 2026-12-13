/**
 * Recherche plein texte. Le texte de chaque page (couche texte de PDF.js) est « replié »
 * (minuscules, sans accents, ligatures décomposées, espaces regroupés) en gardant, pour chaque
 * caractère replié, sa position d'origine : les résultats se surlignent exactement.
 */
import { getTextContent } from "../../state/registry";
import { getTab, useApp, type SearchMatch } from "../../state/store";

export interface TextPiece {
  str: string;
  hasEOL?: boolean;
}

export interface FoldedText {
  text: string;
  /** Pour chaque caractère de `text` : [index de l'élément, décalage dans l'élément]. */
  map: [number, number][];
}

function foldChar(ch: string, matchCase: boolean): string {
  let out = ch.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  if (!matchCase) out = out.toLowerCase();
  return out;
}

export function foldItems(items: TextPiece[], matchCase: boolean): FoldedText {
  let text = "";
  const map: [number, number][] = [];
  const pushSpace = (pos: [number, number]) => {
    if (text.length > 0 && text[text.length - 1] !== " ") {
      text += " ";
      map.push(pos);
    }
  };
  items.forEach((item, i) => {
    let offset = 0;
    for (const ch of item.str) {
      if (/\s/.test(ch)) {
        pushSpace([i, offset]);
      } else {
        for (const f of foldChar(ch, matchCase)) {
          text += f;
          map.push([i, offset]);
        }
      }
      offset += ch.length;
    }
    if (item.hasEOL) pushSpace([i, offset]);
  });
  return { text, map };
}

export function foldQuery(query: string, matchCase: boolean): string {
  return foldItems([{ str: query.trim() }], matchCase).text.trim();
}

/** Résultats d'une page. */
export function findInItems(items: TextPiece[], query: string, matchCase: boolean): Omit<SearchMatch, "page">[] {
  const needle = foldQuery(query, matchCase);
  if (!needle) return [];
  const { text, map } = foldItems(items, matchCase);
  const out: Omit<SearchMatch, "page">[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(needle, from);
    if (at < 0) break;
    const [si, so] = map[at];
    const [ei, eo] = map[at + needle.length - 1];
    const lastChar = items[ei]?.str.codePointAt(eo);
    const width = lastChar !== undefined && lastChar > 0xffff ? 2 : 1;
    out.push({ start: [si, so], end: [ei, Math.min(eo + width, items[ei]?.str.length ?? eo + width)] });
    from = at + needle.length;
  }
  return out;
}

let generation = 0;

/** Lance (ou relance) la recherche dans l'onglet actif, page après page. */
export async function runSearch(tabId: string) {
  const run = ++generation;
  const { search, setSearch } = useApp.getState();
  const tab = getTab(tabId);
  const query = search.query;
  if (!tab || tab.status !== "ready" || !foldQuery(query, search.matchCase)) {
    setSearch({ matches: [], current: -1, running: false });
    return;
  }
  setSearch({ running: true, matches: [], current: -1 });
  const pages = tab.model.pages;
  const matches: SearchMatch[] = [];
  const startPage = tab.view.page;
  let lastPublish = performance.now();
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (page.kind !== "pdf" || !page.source) continue;
    let items: TextPiece[];
    try {
      const content = await getTextContent(tabId, page.source, page.index);
      items = content.items.map((it) => ("str" in it ? { str: it.str, hasEOL: it.hasEOL } : { str: "" }));
    } catch {
      continue;
    }
    if (run !== generation) return;
    for (const m of findInItems(items, query, search.matchCase)) matches.push({ page: i, ...m });
    if (performance.now() - lastPublish > 250) {
      lastPublish = performance.now();
      publish(matches, startPage, true);
    }
  }
  if (run !== generation) return;
  publish(matches, startPage, false);
}

function publish(matches: SearchMatch[], startPage: number, running: boolean) {
  const { search, setSearch } = useApp.getState();
  let current = search.current;
  let reveal = search.revealToken;
  if (current < 0 && matches.length > 0) {
    // Premier résultat à partir de la page courante.
    const index = matches.findIndex((m) => m.page >= startPage);
    current = index >= 0 ? index : running ? -1 : 0;
    if (current >= 0) reveal++;
  }
  setSearch({ matches: matches.slice(), current, running, revealToken: reveal });
}

export function cancelSearch() {
  generation++;
}

/** Passe au résultat suivant ou précédent. */
export function stepSearch(direction: 1 | -1) {
  const { search, setSearch } = useApp.getState();
  const n = search.matches.length;
  if (n === 0) return;
  const current = search.current < 0 ? (direction > 0 ? 0 : n - 1) : (search.current + direction + n) % n;
  setSearch({ current, revealToken: search.revealToken + 1 });
}
