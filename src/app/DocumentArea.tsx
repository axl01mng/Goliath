import { ChevronDown, ChevronUp, FileExclamationPoint, Lock, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { useApp } from "../state/store";
import type { Tab } from "../state/types";
import { Button, cx, IconButton, Spinner } from "../components/ui";
import { discardTab, retryTab, submitPassword } from "../features/system/documents";
import { shortcutLabel } from "../features/system/shortcuts";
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
        <label className="mb-1 block font-medium" htmlFor={`pw-${tab.id}`}>
          {t("password.label")}
        </label>
        <input
          id={`pw-${tab.id}`}
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={tab.passwordRetry || undefined}
          aria-describedby={tab.passwordRetry ? `pw-err-${tab.id}` : undefined}
          className="h-9 w-full rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2.5"
        />
        {tab.passwordRetry && (
          <p id={`pw-err-${tab.id}`} role="alert" className="mt-2 text-red-600 dark:text-red-400">
            {t("password.wrong")}
          </p>
        )}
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
  }, [search.query, search.matchCase, tab.id, tab.model.pages]);

  useEffect(() => () => cancelSearch(), []);

  const status = search.running && search.matches.length === 0
    ? t("search.searching")
    : search.query.trim() && search.matches.length === 0
      ? t("search.none")
      : search.matches.length
        ? t("search.count", { i: search.current + 1 || "–", n: search.matches.length })
        : "";

  return (
    <div role="search" aria-label={t("search.label")} className="absolute top-2 right-4 z-30 flex items-center gap-1 rounded-lg border border-[var(--panel-border)] bg-[var(--panel-bg)] p-1 shadow-lg">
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
  );
}

/** Zone principale d'un onglet, selon son état. */
export function DocumentArea({ tab }: { tab: Tab }) {
  const t = useT();
  const searchOpen = useApp((s) => s.search.open);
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
      <Viewer key={tab.id} tab={tab} />
    </div>
  );
}
