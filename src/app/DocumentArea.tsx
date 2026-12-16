import { ChevronDown, ChevronUp, FileExclamationPoint, List, Lock, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { useApp } from "../state/store";
import type { Tab } from "../state/types";
import { Button, cx, IconButton, Spinner } from "../components/ui";
import { EasyReadView } from "../features/easyread/EasyReadView";
import { ReadingRuler } from "../features/easyread/ReadingRuler";
import { openOcr } from "../features/ocr/open";
import { PasswordField } from "../features/security/SecurityDialogs";
import { discardTab, retryTab, submitPassword } from "../features/system/documents";
import { shortcutLabel } from "../features/system/shortcuts";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { cancelSearch, runSearch, stepSearch } from "../features/viewer/search";
import { Viewer } from "../features/viewer/Viewer";
import { onFocusRequest } from "../features/viewer/viewerEvents";

function PasswordPrompt({ tab }: { tab: Tab }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setBusy(false), [tab.passwordRetry, tab.status]);
  return (
    <div className="flex h-full items-center justify-center p-6">
      <form
        className="w-[380px] rounded-xl border border-[var(--panel-border)] bg-[var(--panel-bg)] p-6 shadow-lg"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void submitPassword(tab.id, password);
        }}
      >
        <div className="mb-3 flex items-center gap-2">
          <Lock size={18} className="text-accent-600" aria-hidden="true" />
          <h2 className="text-[15px] font-semibold">{t("password.title")}</h2>
        </div>
        <p className="mb-4 text-[var(--text-muted)]">{t("password.message", { name: tab.title })}</p>
        <PasswordField label={t("password.label")} value={password} onChange={setPassword} error={tab.passwordRetry ? t("password.wrong") : null} autoFocus />
        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={() => void discardTab(tab.id)}>{t("password.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={!password || busy}>
            {t("password.open")}
          </Button>
        </div>
      </form>
    </div>
  );
}

function ErrorView({ tab }: { tab: Tab }) {
  const t = useT();
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div role="alert" className="w-[440px] rounded-xl border border-[var(--panel-border)] bg-[var(--panel-bg)] p-6 shadow-lg">
        <div className="mb-3 flex items-center gap-2">
          <FileExclamationPoint size={20} className="text-red-600" aria-hidden="true" />
          <h2 className="text-[15px] font-semibold">{t("error.title")}</h2>
        </div>
        <p className="leading-relaxed">{tab.error?.message}</p>
        {tab.filePath && <p className="mt-2 truncate text-[12px] text-[var(--text-muted)]" title={tab.filePath}>{tab.filePath}</p>}
        <div className="mt-5 flex justify-end gap-2">
          {tab.filePath && tab.error?.code !== "NOT_PDF" && tab.error?.code !== "CORRUPT" && <Button onClick={() => void retryTab(tab.id)}>{t("error.retry")}</Button>}
          <Button variant="primary" autoFocus onClick={() => void discardTab(tab.id)}>
            {t("error.closeTab")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function SearchBar({ tab }: { tab: Tab }) {
  const t = useT();
  const search = useApp((s) => s.search);
  const setSearch = useApp((s) => s.setSearch);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => onFocusRequest((id) => id === "search-input" && (inputRef.current?.focus(), inputRef.current?.select())), []);

  // Relance la recherche quand la requête, la casse ou les pages changent.
  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void runSearch(tab.id), 220);
    return () => clearTimeout(timer.current);
  }, [search.query, search.matchCase, search.wholeWords, tab.id, tab.model.pages]);

  useEffect(() => () => cancelSearch(), []);

  const status = search.running && search.matches.length === 0
    ? t("search.searching")
    : search.query.trim() && search.matches.length === 0
      ? t("search.none")
      : search.matches.length
        ? t("search.count", { i: search.current + 1 || "–", n: search.matches.length })
        : "";

  return (
    <div className="absolute top-2 right-4 z-30 flex flex-col items-stretch gap-1">
    <div role="search" aria-label={t("search.label")} className="flex items-center gap-1 rounded-lg border border-[var(--panel-border)] bg-[var(--panel-bg)] p-1 shadow-lg">
      <input
        ref={inputRef}
        type="search"
        autoFocus
        aria-label={t("search.label")}
        placeholder={t("search.placeholder")}
        value={search.query}
        onChange={(e) => setSearch({ query: e.target.value, current: -1 })}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            stepSearch(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setSearch({ open: false });
          }
        }}
        className="h-7 w-56 rounded-md bg-[var(--app-bg)] px-2"
      />
      <span className="min-w-[72px] px-1 text-center text-[12px] text-[var(--text-muted)] tabular-nums" aria-live="polite">
        {status}
      </span>
      <IconButton
        label={t("search.matchCase")}
        active={search.matchCase}
        onClick={() => setSearch({ matchCase: !search.matchCase, current: -1 })}
        className="text-[12px] font-semibold"
      >
        Aa
      </IconButton>
      <IconButton
        label={t("search.wholeWords")}
        active={search.wholeWords}
        onClick={() => setSearch({ wholeWords: !search.wholeWords, current: -1 })}
        className="text-[11.5px] font-semibold underline decoration-1 underline-offset-2"
      >
        ab
      </IconButton>
      <IconButton label={t("search.results")} active={search.showResults} onClick={() => setSearch({ showResults: !search.showResults })} disabled={!search.matches.length}>
        <List size={16} />
      </IconButton>
      <IconButton label={t("search.prev")} shortcut={shortcutLabel("find_prev")} onClick={() => stepSearch(-1)} disabled={!search.matches.length}>
        <ChevronUp size={16} />
      </IconButton>
      <IconButton label={t("search.next")} shortcut={shortcutLabel("find_next")} onClick={() => stepSearch(1)} disabled={!search.matches.length}>
        <ChevronDown size={16} />
      </IconButton>
      <IconButton label={t("search.close")} onClick={() => setSearch({ open: false })}>
        <X size={16} />
      </IconButton>
    </div>
    {!search.running && search.query.trim() !== "" && search.matches.length === 0 && search.withoutText > 0 && (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--panel-border)] bg-[var(--panel-bg)] py-1.5 pr-1.5 pl-3 text-[12px] text-[var(--text-muted)] shadow-lg">
        <span>{t("ocr.searchHint", { n: search.withoutText })}</span>
        <Button onClick={openOcr}>{t("ocr.menu")}</Button>
      </div>
    )}
    {search.showResults && search.matches.length > 0 && (
        <ErrorBoundary>
          <SearchResults />
        </ErrorBoundary>
      )}
    </div>
  );
}

/** Nombre maximal de résultats listés (la navigation reste possible au-delà). */
const RESULTS_LIMIT = 500;

function SearchResults() {
  const t = useT();
  const search = useApp((s) => s.search);
  const setSearch = useApp((s) => s.setSearch);
  const list = search.matches.slice(0, RESULTS_LIMIT);
  const currentRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Accolades obligatoires : scrollIntoView peut renvoyer une promesse, que React prendrait pour un nettoyage.
    currentRef.current?.scrollIntoView({ block: "nearest" });
  }, [search.current]);
  return (
    <div role="listbox" aria-label={t("search.results")} className="scroll-thin max-h-[55vh] w-full overflow-y-auto rounded-lg border border-[var(--panel-border)] bg-[var(--panel-bg)] py-1 shadow-lg">
      {list.map((m, i) => (
        <button
          key={i}
          ref={i === search.current ? currentRef : undefined}
          type="button"
          role="option"
          aria-selected={i === search.current}
          onClick={() => setSearch({ current: i, revealToken: search.revealToken + 1 })}
          className={cx(
            "block w-full px-2.5 py-1.5 text-left text-[12px] leading-snug",
            i === search.current ? "bg-accent-50 dark:bg-accent-950/60" : "hover:bg-black/5 dark:hover:bg-white/5",
          )}
        >
          <span className="mr-1.5 text-[11px] font-semibold text-[var(--text-muted)] tabular-nums">{t("search.pageShort", { n: m.page + 1 })}</span>
          {m.snippet ? (
            <>
              <span className="text-[var(--text-muted)]">{m.snippet.before}</span>
              <mark className="rounded-sm bg-yellow-200 px-0.5 text-inherit dark:bg-yellow-700/70">{m.snippet.text}</mark>
              <span className="text-[var(--text-muted)]">{m.snippet.after}</span>
            </>
          ) : null}
        </button>
      ))}
      {search.matches.length > RESULTS_LIMIT && <p className="px-2.5 py-1.5 text-[11.5px] text-[var(--text-muted)]">{t("search.moreResults", { n: search.matches.length - RESULTS_LIMIT })}</p>}
    </div>
  );
}

/** Zone principale d'un onglet, selon son état. */
export function DocumentArea({ tab }: { tab: Tab }) {
  const t = useT();
  const searchOpen = useApp((s) => s.search.open);
  const easyRead = useApp((s) => s.easyRead);
  if (tab.status === "loading") {
    return (
      <div className="viewer flex h-full items-center justify-center">
        <Spinner label={t("common.loading")} />
      </div>
    );
  }
  if (tab.status === "password") return <PasswordPrompt tab={tab} />;
  if (tab.status === "error") return <ErrorView tab={tab} />;
  return (
    <div className={cx("relative flex h-full min-h-0 flex-col")}>
      {searchOpen && <SearchBar tab={tab} />}
      {easyRead ? (
        <ErrorBoundary key={`easy-${tab.id}`}>
          <EasyReadView tab={tab} />
        </ErrorBoundary>
      ) : (
        <>
          <Viewer key={tab.id} tab={tab} />
          <ReadingRuler />
        </>
      )}
    </div>
  );
}
