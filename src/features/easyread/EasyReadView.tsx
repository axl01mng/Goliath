/**
 * Lecture facile : le texte de la page, remis en paragraphes, dans une police et avec des
 * espacements choisis par le lecteur. Le document lui-même n'est pas modifié.
 */
import { AArrowDown, AArrowUp, ArrowLeft, ArrowRight, FileText, RulerDimensionLine, Square, Volume2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./fonts.css";
import { Button, cx, IconButton, inputClass, Separator, Spinner } from "../../components/ui";
import { useT, type MessageKey } from "../../i18n";
import { clamp } from "../../lib/geometry";
import { usePrefs } from "../../state/prefs";
import { getTab, useApp } from "../../state/store";
import type { Tab } from "../../state/types";
import { openOcr } from "../ocr/open";
import { can } from "../security/access";
import { runCommand } from "../system/commands";
import { shortcutLabel } from "../system/shortcuts";
import { readAloud, stopReading } from "../viewer/readAloud";
import { onGoTo, onStepPages } from "../viewer/viewerEvents";
import type { Block } from "./blocks";
import { pageBlocks } from "./pageBlocks";
import { ReadingRuler } from "./ReadingRuler";
import { EASY_FONTS, EASY_PAPERS, EASY_SIZES, EASY_SPACINGS, nextSize, type EasyReadStyle } from "./style";

/** Nom de la mise en évidence des résultats de recherche (API CSS Custom Highlight). */
const SEARCH_HIGHLIGHT = "goliath-search";

export function EasyReadView({ tab }: { tab: Tab }) {
  const t = useT();
  const style = usePrefs((s) => s.easyRead);
  const setPrefs = usePrefs((s) => s.set);
  const rulerOn = usePrefs((s) => s.readingRuler);
  const tool = useApp((s) => s.tool);
  const reading = useApp((s) => s.reading);
  const scroller = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLElement>(null);
  const count = tab.model.pages.length;
  const page = clamp(tab.view.page, 0, Math.max(0, count - 1));
  const model = tab.model.pages[page];
  const { annotations } = tab.model;

  const [content, setContent] = useState<{ pageId: string; blocks: Block[] } | null>(null);
  useEffect(() => {
    let alive = true;
    void pageBlocks(tab.id, page).then((blocks) => alive && setContent({ pageId: model?.id ?? "", blocks }));
    return () => {
      alive = false;
    };
  }, [tab.id, page, model, annotations]);
  const blocks = content && content.pageId === (model?.id ?? "") ? content.blocks : null;

  const show = useCallback(
    (index: number) => {
      const current = getTab(tab.id);
      const last = (current?.model.pages.length ?? 1) - 1;
      const target = clamp(index, 0, Math.max(0, last));
      if (!current || target === current.view.page) return;
      useApp.getState().updateTab(tab.id, (x) => ({ view: { ...x.view, page: target, moved: true } }));
    },
    [tab.id],
  );

  // Navigation : vignettes, plan, champ de page, flèches.
  useEffect(() => {
    const offGoTo = onGoTo((request) => request.tabId === tab.id && show(request.page));
    const offStep = onStepPages((tabId, direction) => {
      if (tabId !== tab.id) return;
      const current = getTab(tab.id);
      if (!current) return;
      show(direction === "first" ? 0 : direction === "last" ? current.model.pages.length - 1 : current.view.page + direction);
    });
    return () => {
      offGoTo();
      offStep();
    };
  }, [tab.id, show]);

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [page]);

  // Les flèches et Page suivante font défiler le texte dès l'ouverture.
  useEffect(() => scroller.current?.focus({ preventScroll: true }), []);

  // Un outil d'annotation n'a pas de prise ici : la page d'origine revient avec lui.
  useEffect(() => {
    if (tool !== "select" && tool !== "hand") useApp.setState({ easyRead: false });
  }, [tool]);

  useSearchHighlight(article, tab.id, page, blocks, show);

  const here = reading && reading.tabId === tab.id && reading.page === page && reading.block !== undefined ? reading : null;
  // La phrase lue reste visible.
  useEffect(() => {
    const el = here ? article.current?.querySelector<HTMLElement>(".easy-spoken") : null;
    const box = scroller.current?.getBoundingClientRect();
    if (!el || !box) return;
    const at = el.getBoundingClientRect();
    if (at.top < box.top + 24 || at.bottom > box.bottom - 60) el.scrollIntoView({ block: "center", behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here?.block, here?.from]);

  const set = (patch: Partial<EasyReadStyle>) => setPrefs({ easyRead: { ...style, ...patch } });
  const listen = () => {
    if (reading) {
      stopReading();
      return;
    }
    // Lecture à partir du premier paragraphe visible.
    const top = scroller.current?.getBoundingClientRect().top ?? 0;
    const items = [...(article.current?.querySelectorAll<HTMLElement>("[data-block]") ?? [])];
    const first = items.find((el) => el.getBoundingClientRect().bottom > top + 8);
    void readAloud(tab.id, "document", Number(first?.dataset.block ?? 0));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="toolbar" aria-label={t("easy.title")} className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--panel-border)] bg-[var(--panel-bg)] px-3 py-1">
        <select aria-label={t("easy.font")} title={t("easy.font")} className={`${inputClass} w-[150px]`} value={style.font} onChange={(e) => set({ font: e.target.value as EasyReadStyle["font"] })}>
          {EASY_FONTS.map((f) => (
            <option key={f} value={f}>
              {t(`easy.font.${f}` as MessageKey)}
            </option>
          ))}
        </select>
        <IconButton label={t("easy.smaller")} shortcut={shortcutLabel("zoom_out")} disabled={style.size <= EASY_SIZES[0]} onClick={() => set({ size: nextSize(style.size, -1) })}>
          <AArrowDown size={18} />
        </IconButton>
        <IconButton label={t("easy.bigger")} shortcut={shortcutLabel("zoom_in")} disabled={style.size >= EASY_SIZES[EASY_SIZES.length - 1]} onClick={() => set({ size: nextSize(style.size, 1) })}>
          <AArrowUp size={18} />
        </IconButton>
        <select aria-label={t("easy.spacing")} title={t("easy.spacing")} className={`${inputClass} w-[168px]`} value={style.spacing} onChange={(e) => set({ spacing: e.target.value as EasyReadStyle["spacing"] })}>
          {EASY_SPACINGS.map((s) => (
            <option key={s} value={s}>
              {t(`easy.spacing.${s}` as MessageKey)}
            </option>
          ))}
        </select>
        <div role="radiogroup" aria-label={t("easy.paper")} className="mx-1 flex items-center gap-1">
          {EASY_PAPERS.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={style.paper === p}
              aria-label={t(`easy.paper.${p}` as MessageKey)}
              title={t(`easy.paper.${p}` as MessageKey)}
              onClick={() => set({ paper: p })}
              className={cx(`easy-paper-${p} h-6 w-6 rounded-full border text-[11px] leading-none font-semibold`, style.paper === p ? "border-accent-600 ring-2 ring-accent-500/50" : "border-[var(--panel-border)]")}
            >
              a
            </button>
          ))}
        </div>
        <Separator />
        <IconButton label={t("ruler.title")} shortcut={shortcutLabel("reading_ruler")} active={rulerOn} onClick={() => runCommand("reading_ruler")}>
          <RulerDimensionLine size={17} />
        </IconButton>
        <IconButton label={t(reading ? "speech.stop" : "easy.listen")} active={!!reading} disabled={!reading && !blocks?.length} onClick={listen}>
          {reading ? <Square size={15} /> : <Volume2 size={17} />}
        </IconButton>
        <div className="flex-1" />
        <Button onClick={() => useApp.setState({ easyRead: false })} title={shortcutLabel("escape")}>
          <FileText size={15} aria-hidden="true" />
          {t("easy.exit")}
        </Button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={scroller} tabIndex={0} className={`easy-read scroll-thin absolute inset-0 overflow-auto outline-none easy-paper-${style.paper} easy-font-${style.font} easy-spacing-${style.spacing}`} style={{ fontSize: style.size }}>
          <article ref={article} className={cx("easy-page", can(tab, "copy") && "easy-selectable")} aria-label={t("easy.page", { n: page + 1, count })}>
            {blocks === null ? (
              <div className="flex justify-center py-16">
                <Spinner label={t("common.loading")} />
              </div>
            ) : blocks.length === 0 ? (
              <div className="easy-note">
                <p>{t(model?.kind === "pdf" ? "easy.noText" : "easy.blank")}</p>
                {model?.kind === "pdf" && (
                  <Button variant="primary" onClick={openOcr}>
                    {t("ocr.menu")}
                  </Button>
                )}
              </div>
            ) : (
              blocks.map((block, i) => <EasyBlock key={i} block={block} index={i} spoken={here?.block === i ? here : null} />)
            )}
          </article>
          <nav className="easy-nav" aria-label={t("easy.pages")}>
            <Button disabled={page <= 0} onClick={() => show(page - 1)}>
              <ArrowLeft size={15} aria-hidden="true" />
              {t("toolbar.prevPage")}
            </Button>
            <span className="tabular-nums">{t("easy.page", { n: page + 1, count })}</span>
            <Button disabled={page >= count - 1} onClick={() => show(page + 1)}>
              {t("toolbar.nextPage")}
              <ArrowRight size={15} aria-hidden="true" />
            </Button>
          </nav>
        </div>
        <ReadingRuler />
      </div>
    </div>
  );
}

interface Spoken {
  from?: number;
  to?: number;
  word?: [number, number] | null;
}

const TAGS = { title: "h2", subtitle: "h3", item: "div", row: "div", text: "p" } as const;

function EasyBlock({ block, index, spoken }: { block: Block; index: number; spoken: Spoken | null }) {
  const Tag = TAGS[block.kind];
  return (
    <Tag data-block={index} className={cx(`easy-${block.kind}`, block.tight && "easy-tight")}>
      {spoken ? <SpokenText text={block.text} spoken={spoken} /> : block.text}
    </Tag>
  );
}

/** Paragraphe en cours de lecture : phrase surlignée, mot prononcé mis en valeur. */
function SpokenText({ text, spoken }: { text: string; spoken: Spoken }) {
  const from = spoken.from ?? 0;
  const to = spoken.to ?? text.length;
  const word = spoken.word;
  return useMemo(
    () => (
      <>
        {text.slice(0, from)}
        <span className="easy-spoken">
          {word ? (
            <>
              {text.slice(from, word[0])}
              <span className="easy-word">{text.slice(word[0], word[1])}</span>
              {text.slice(word[1], to)}
            </>
          ) : (
            text.slice(from, to)
          )}
        </span>
        {text.slice(to)}
      </>
    ),
    [text, from, to, word],
  );
}

/** Met en évidence les résultats de la recherche dans le texte affiché et suit le résultat courant. */
function useSearchHighlight(root: React.RefObject<HTMLElement | null>, tabId: string, page: number, blocks: Block[] | null, show: (page: number) => void) {
  const search = useApp((s) => s.search);
  const target = search.open ? search.matches[search.current]?.page : undefined;
  useEffect(() => {
    if (target !== undefined) show(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.revealToken]);

  const query = search.open ? search.query.trim() : "";
  useEffect(() => {
    const registry = (globalThis.CSS as (typeof CSS & { highlights?: Map<string, unknown> }) | undefined)?.highlights;
    if (!registry || typeof Highlight === "undefined" || !root.current || !query || !blocks) return;
    const fold = (s: string) => (search.matchCase ? s : s.toLowerCase());
    const needle = fold(query);
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(root.current, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = fold(node.nodeValue ?? "");
      if (text.length !== (node.nodeValue ?? "").length) continue;
      for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + needle.length);
        ranges.push(range);
      }
    }
    registry.set(SEARCH_HIGHLIGHT, new Highlight(...ranges));
    // Rang du résultat courant parmi ceux de la page.
    const { matches, current } = useApp.getState().search;
    if (matches[current]?.page === page && ranges.length) {
      const rank = matches.slice(0, current).filter((m) => m.page === page).length;
      const el = ranges[Math.min(rank, ranges.length - 1)].startContainer.parentElement;
      el?.scrollIntoView({ block: "nearest" });
    }
    return () => void registry.delete(SEARCH_HIGHLIGHT);
  }, [root, tabId, page, blocks, query, search.matchCase, search.revealToken]);
}
