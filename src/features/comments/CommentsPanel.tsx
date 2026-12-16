/**
 * Liste des commentaires du document : par page, avec filtres, réponses et statut de révision.
 * Un clic sélectionne l'annotation et fait défiler la vue jusqu'à elle.
 */
import { MessageSquareReply, Search, Trash } from "lucide-react";
import { useMemo, useState } from "react";
import { useT } from "../../i18n";
import { uid } from "../../lib/id";
import { usePrefs } from "../../state/prefs";
import { useApp } from "../../state/store";
import type { Annotation, ReviewStatus, Tab } from "../../state/types";
import { cx, IconButton } from "../../components/ui";
import { deleteAnnotations, updateAnnotations } from "../annotations/actions";
import { annotationBounds } from "../annotations/geometry";
import { annotationLabel, annotationText, quotedText, REVIEW_STATUSES, statusLabel } from "../annotations/labels";
import { displayFraction } from "../viewer/destinations";
import { goToPage } from "../viewer/viewerEvents";

/** Annotations qui figurent dans la liste (le contenu ajouté au document n'y est pas). */
export function isComment(a: Annotation): boolean {
  if (a.type === "image" || a.type === "math" || a.type === "mark" || a.type === "redact" || a.type === "field") return false;
  if (a.type === "text" && a.cover) return false;
  return true;
}

function colorOf(a: Annotation): string {
  return "color" in a ? a.color : "#6b7280";
}

function formatDate(ms: number | undefined, lang: "fr" | "en"): string {
  if (!ms) return "";
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-US", { dateStyle: "short", timeStyle: "short" }).format(new Date(ms));
}

/** Correspondance d'un commentaire avec le texte recherché (contenu, réponses, auteur). */
export function commentMatches(a: Annotation, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  const haystack = [annotationText(a), quotedText(a) ?? "", a.author ?? "", ...(a.replies ?? []).map((r) => `${r.author ?? ""} ${r.text}`)].join("\n");
  return haystack.toLocaleLowerCase().includes(q);
}

function selectComment(tab: Tab, a: Annotation) {
  const app = useApp.getState();
  app.updateTab(tab.id, { selection: [a.id] });
  if (app.tool !== "select") app.setTool("select");
  const pageIndex = tab.model.pages.findIndex((p) => p.id === a.pageId);
  if (pageIndex < 0) return;
  const page = tab.model.pages[pageIndex];
  const b = annotationBounds(a);
  const corners = [
    { x: b.x, y: b.y },
    { x: b.x + b.w, y: b.y },
    { x: b.x, y: b.y + b.h },
    { x: b.x + b.w, y: b.y + b.h },
  ];
  const top = Math.min(...corners.map((c) => displayFraction(page, c)));
  goToPage({ tabId: tab.id, page: pageIndex, fraction: Math.max(0, top - 0.04), record: true });
}

function CommentItem({ tab, a, selected, locked }: { tab: Tab; a: Annotation; selected: boolean; locked: boolean }) {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const [reply, setReply] = useState("");
  const text = annotationText(a);
  const quote = quotedText(a);
  const status = a.status ?? "none";

  const addReply = () => {
    const value = reply.trim();
    if (!value || locked) return;
    const author = usePrefs.getState().author || undefined;
    updateAnnotations(tab.id, [a.id], (x) => ({
      ...x,
      replies: [...(x.replies ?? []), { id: uid("r"), text: value, createdAt: Date.now(), ...(author ? { author } : {}) }],
      modifiedAt: Date.now(),
    }));
    setReply("");
  };

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={() => selectComment(tab, a)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            selectComment(tab, a);
          }
        }}
        className={cx(
          "cursor-pointer rounded-md border px-2.5 py-2 outline-none focus-visible:ring-2 focus-visible:ring-accent-500",
          selected ? "border-accent-400 bg-accent-50 dark:border-accent-700 dark:bg-accent-950/50" : "border-transparent hover:bg-black/5 dark:hover:bg-white/5",
        )}
      >
        <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
          <span className="block h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/40" style={{ background: colorOf(a) }} aria-hidden="true" />
          <span className="font-semibold text-[var(--text)]">{t(annotationLabel(a))}</span>
          {a.author && <span className="truncate">· {a.author}</span>}
          <span className="ml-auto shrink-0 tabular-nums">{formatDate(a.modifiedAt ?? a.createdAt, lang)}</span>
        </div>
        {quote && <p className="mt-1 line-clamp-2 border-l-2 border-[var(--panel-border)] pl-2 text-[12px] text-[var(--text-muted)] italic">{quote}</p>}
        {text ? <p className={cx("mt-1 text-[12.5px] whitespace-pre-wrap", !selected && "line-clamp-3")}>{text}</p> : null}
        {status !== "none" && (
          <span className="mt-1.5 inline-block rounded bg-black/5 px-1.5 py-0.5 text-[11px] font-medium dark:bg-white/10">{t(statusLabel(status))}</span>
        )}
        {!selected && (a.replies?.length ?? 0) > 0 && (
          <p className="mt-1 text-[11.5px] text-[var(--text-muted)]">{t("comments.replies", { n: a.replies!.length })}</p>
        )}
      </div>
      {selected && (
        <div className="mt-1 mb-2 ml-3 border-l-2 border-[var(--panel-border)] pl-2.5">
          {(a.replies ?? []).map((r) => (
            <div key={r.id} className="group py-1">
              <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                <span className="font-semibold">{r.author || t("comments.anonymous")}</span>
                <span className="tabular-nums">· {formatDate(r.createdAt, lang)}</span>
                {!locked && (
                  <button
                    type="button"
                    aria-label={t("comments.deleteReply")}
                    title={t("comments.deleteReply")}
                    className="ml-auto opacity-0 group-hover:opacity-100 focus:opacity-100"
                    onClick={() => updateAnnotations(tab.id, [a.id], (x) => ({ ...x, replies: (x.replies ?? []).filter((y) => y.id !== r.id) }))}
                  >
                    <Trash size={12} aria-hidden="true" />
                  </button>
                )}
              </div>
              <p className="text-[12.5px] whitespace-pre-wrap">{r.text}</p>
            </div>
          ))}
          {!locked && (
            <>
              <div className="mt-1 flex items-start gap-1">
                <textarea
                  aria-label={t("comments.reply")}
                  placeholder={t("comments.replyPlaceholder")}
                  value={reply}
                  rows={2}
                  onChange={(e) => setReply(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      addReply();
                    }
                  }}
                  className="min-w-0 flex-1 resize-none rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] p-1.5 text-[12.5px]"
                />
                <IconButton label={t("comments.send")} onClick={addReply} disabled={!reply.trim()}>
                  <MessageSquareReply size={15} />
                </IconButton>
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                <label className="text-[11.5px] text-[var(--text-muted)]" htmlFor={`status-${a.id}`}>
                  {t("comments.status")}
                </label>
                <select
                  id={`status-${a.id}`}
                  value={status}
                  onChange={(e) => updateAnnotations(tab.id, [a.id], (x) => ({ ...x, status: e.target.value as ReviewStatus, modifiedAt: Date.now() }))}
                  className="h-7 min-w-0 flex-1 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-1 text-[12px]"
                >
                  {REVIEW_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t(statusLabel(s))}
                    </option>
                  ))}
                </select>
                <IconButton label={t("props.delete")} onClick={() => deleteAnnotations(tab.id, [a.id])}>
                  <Trash size={15} />
                </IconButton>
              </div>
            </>
          )}
        </div>
      )}
    </li>
  );
}

export function CommentsPanel({ tab }: { tab: Tab }) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ReviewStatus | "all">("all");
  const [author, setAuthor] = useState<string>("");
  const locked = tab.locked;

  const comments = useMemo(() => tab.model.annotations.filter(isComment), [tab.model.annotations]);
  const authors = useMemo(() => [...new Set(comments.map((a) => a.author ?? "").filter(Boolean))].sort(), [comments]);
  const groups = useMemo(() => {
    const filtered = comments.filter(
      (a) => (status === "all" || (a.status ?? "none") === status) && (!author || a.author === author) && commentMatches(a, query),
    );
    const order = new Map(tab.model.pages.map((p, i) => [p.id, i]));
    const byPage = new Map<number, Annotation[]>();
    for (const a of filtered) {
      const index = order.get(a.pageId);
      if (index === undefined) continue;
      byPage.set(index, [...(byPage.get(index) ?? []), a]);
    }
    // Dans une page : de haut en bas.
    return [...byPage.entries()]
      .sort((x, y) => x[0] - y[0])
      .map(([page, list]) => [page, list.sort((p, q) => annotationBounds(p).y - annotationBounds(q).y)] as const);
  }, [comments, status, author, query, tab.model.pages]);
  const shown = groups.reduce((n, [, list]) => n + list.length, 0);
  const filtering = !!query.trim() || status !== "all" || !!author;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-1.5 border-b border-[var(--panel-border)] p-2.5">
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
          <input
            type="search"
            aria-label={t("comments.search")}
            placeholder={t("comments.search")}
            value={query}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 w-full rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] pr-2 pl-7 text-[12.5px]"
          />
        </div>
        <div className="flex gap-1.5">
          <select
            aria-label={t("comments.filterStatus")}
            value={status}
            onChange={(e) => setStatus(e.target.value as ReviewStatus | "all")}
            className="h-7 min-w-0 flex-1 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-1 text-[12px]"
          >
            <option value="all">{t("comments.allStatuses")}</option>
            {REVIEW_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(statusLabel(s))}
              </option>
            ))}
          </select>
          <select
            aria-label={t("comments.filterAuthor")}
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            className="h-7 min-w-0 flex-1 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-1 text-[12px]"
          >
            <option value="">{t("comments.allAuthors")}</option>
            {authors.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <p className="text-[11.5px] text-[var(--text-muted)]" aria-live="polite">
          {filtering ? t("comments.countFiltered", { n: shown, total: comments.length }) : t("comments.count", { n: comments.length })}
        </p>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-2">
        {comments.length === 0 ? (
          <p className="p-2 leading-relaxed text-[var(--text-muted)]">{t("comments.empty")}</p>
        ) : shown === 0 ? (
          <p className="p-2 text-[var(--text-muted)]">{t("comments.noMatch")}</p>
        ) : (
          groups.map(([page, list]) => (
            <section key={page} aria-label={t("comments.page", { n: page + 1 })} className="mb-2">
              <h4 className="px-1 pb-1 text-[11px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">{t("comments.page", { n: page + 1 })}</h4>
              <ul className="space-y-0.5">
                {list.map((a) => (
                  <CommentItem key={a.id} tab={tab} a={a} selected={tab.selection.length === 1 && tab.selection[0] === a.id} locked={locked} />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
