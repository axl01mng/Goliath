/**
 * Recherche plein texte. Le texte de chaque page (couche texte de PDF.js) est « replié »
 * (minuscules, sans accents, ligatures décomposées, espaces regroupés) en gardant, pour chaque
 * caractère replié, sa position d'origine : les résultats se surlignent exactement.
 */
import { getPageText } from "../../state/registry";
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

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/** Résultats d'une page. Avec `wholeWords`, le résultat ne doit pas toucher une lettre ou un chiffre. */
export function findInItems(items: TextPiece[], query: string, matchCase: boolean, wholeWords = false): Omit<SearchMatch, "page">[] {
  const needle = foldQuery(query, matchCase);
  if (!needle) return [];
  const { text, map } = foldItems(items, matchCase);
  const out: Omit<SearchMatch, "page">[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(needle, from);
    if (at < 0) break;
    if (wholeWords) {
      const before = text[at - 1];
      const after = text[at + needle.length];
      const edgeOk = (ch: string | undefined, inner: string) => ch === undefined || !WORD_CHAR.test(ch) || !WORD_CHAR.test(inner);
      if (!edgeOk(before, needle[0]) || !edgeOk(after, needle[needle.length - 1])) {
        from = at + 1;
        continue;
      }
    }
    const [si, so] = map[at];
    const [ei, eo] = map[at + needle.length - 1];
    const lastChar = items[ei]?.str.codePointAt(eo);
    const width = lastChar !== undefined && lastChar > 0xffff ? 2 : 1;
    out.push({ start: [si, so], end: [ei, Math.min(eo + width, items[ei]?.str.length ?? eo + width)] });
    from = at + needle.length;
  }
  return out;
}

/** Texte d'origine autour d'un résultat, pour la liste des résultats. */
export function matchSnippet(items: TextPiece[], m: Pick<SearchMatch, "start" | "end">, radius = 40): { before: string; text: string; after: string } {
  const starts: number[] = [];
  let full = "";
  items.forEach((item) => {
    starts.push(full.length);
    full += item.str;
    if (item.hasEOL) full += " ";
  });
  const s = (starts[m.start[0]] ?? 0) + m.start[1];
  const e = (starts[m.end[0]] ?? 0) + m.end[1];
  const clean = (x: string) => x.replace(/\s+/g, " ");
  const head = s - radius > 0;
  const tail = e + radius < full.length;
  return {
    before: (head ? "…" : "") + clean(full.slice(Math.max(0, s - radius), s)).trimStart(),
    text: clean(full.slice(s, e)),
    after: clean(full.slice(e, e + radius)).trimEnd() + (tail ? "…" : ""),
  };
}

let generation = 0;

/** Lance (ou relance) la recherche dans l'onglet actif, page après page. */
export async function runSearch(tabId: string) {
  const run = ++generation;
  const { search, setSearch } = useApp.getState();
  const tab = getTab(tabId);
  const query = search.query;
  const { matchCase, wholeWords } = search;
  if (!tab || tab.status !== "ready" || !foldQuery(query, matchCase)) {
    setSearch({ matches: [], current: -1, running: false });
    return;
  }
  setSearch({ running: true, matches: [], withoutText: 0, current: -1 });
  let withoutText = 0;
  const pages = tab.model.pages;
  const matches: SearchMatch[] = [];
  const startPage = tab.view.page;
  let lastPublish = performance.now();
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (page.kind !== "pdf" || !page.source) continue;
    let items: TextPiece[];
    try {
      const content = await getPageText(tabId, page, tab.model.annotations);
      items = content.items.map((it) => ("str" in it ? { str: it.str, hasEOL: it.hasEOL } : { str: "" }));
    } catch {
      continue;
    }
    if (run !== generation) return;
    if (!items.some((item) => item.str.trim())) withoutText++;
    for (const m of findInItems(items, query, matchCase, wholeWords)) matches.push({ page: i, ...m, snippet: matchSnippet(items, m) });
    if (performance.now() - lastPublish > 250) {
      lastPublish = performance.now();
      publish(matches, startPage, true);
    }
  }
  if (run !== generation) return;
  setSearch({ withoutText });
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
