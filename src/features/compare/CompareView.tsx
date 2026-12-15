/** Comparaison affichée : les deux documents côte à côte et la liste des différences. */
import { ChevronDown, ChevronUp, FileDown, Link2, Link2Off, X, ZoomIn, ZoomOut } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT, type MessageKey } from "../../i18n";
import { stripPdfExtension } from "../../lib/bytes";
import { toast, useApp } from "../../state/store";
import { Button, cx, IconButton, Separator } from "../../components/ui";
import { backend } from "../system/backend";
import { shortcutLabel } from "../system/shortcuts";
import { RenderingCancelledException } from "../viewer/pdfjs";
import type { Change, PagePair } from "./compareText";
import { changesAsText, closeCompare, useCompare, type CompareDoc, type CompareState } from "./session";

type Kind = Change["kind"];
type Which = "a" | "b";

/** Signe et couleur dans la liste, couleur du surlignage de chaque côté. */
const LOOK: Record<Kind, { sign: string; text: string; a: string; b: string }> = {
  added: { sign: "+", text: "text-green-700 dark:text-green-400", a: "34,197,94", b: "34,197,94" },
  removed: { sign: "−", text: "text-red-700 dark:text-red-400", a: "239,68,68", b: "239,68,68" },
  replaced: { sign: "≠", text: "text-amber-700 dark:text-amber-400", a: "239,68,68", b: "34,197,94" },
  moved: { sign: "↕", text: "text-sky-700 dark:text-sky-400", a: "14,165,233", b: "14,165,233" },
  visual: { sign: "▣", text: "text-fuchsia-700 dark:text-fuchsia-400", a: "192,38,211", b: "192,38,211" },
};
const KINDS: Kind[] = ["replaced", "added", "removed", "moved", "visual"];
const GAP = 14;
const PADDING = 14;
const MAX_CANVAS_PIXELS = 16_000_000;

interface Layout {
  scale: number;
  tops: number[];
  heights: number[];
  total: number;
  /** Largeur du contenu défilant. */
  width: number;
}

interface PaneHandle {
  el: HTMLDivElement;
  layout: Layout;
}

function layoutOf(doc: CompareDoc, width: number, zoom: number): Layout {
  const widest = Math.max(1, ...doc.sizes.map((s) => s.w));
  const scale = (Math.max(120, width - 2 * PADDING) / widest) * zoom;
  const tops: number[] = [];
  const heights: number[] = [];
  let y = PADDING;
  for (const s of doc.sizes) {
    tops.push(y);
    heights.push(s.h * scale);
    y += s.h * scale + GAP;
  }
  return { scale, tops, heights, total: y - GAP + PADDING, width: Math.max(width, widest * scale + 2 * PADDING) };
}

const ComparePage = memo(function ComparePage({ doc, index, scale }: { doc: CompareDoc; index: number; scale: number }) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    const el = holder.current;
    const timer = setTimeout(async () => {
      try {
        const page = await doc.pdf.getPage(index + 1);
        if (cancelled) return;
        const size = doc.sizes[index];
        const output = Math.min(scale * (window.devicePixelRatio || 1), Math.sqrt(MAX_CANVAS_PIXELS / (size.w * size.h)));
        const viewport = page.getViewport({ scale: output });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        canvas.style.cssText = "width:100%;height:100%;display:block";
        canvas.setAttribute("aria-hidden", "true");
        task = page.render({ canvas, viewport });
        await task.promise;
        if (!cancelled) el?.replaceChildren(canvas);
      } catch (err) {
        if (!cancelled && !(err instanceof RenderingCancelledException)) console.warn("Rendu de page impossible", err);
      }
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      task?.cancel();
    };
  }, [doc, index, scale]);
  return <div ref={holder} className="absolute inset-0 bg-white" />;
});

interface Item {
  change: Change;
  index: number;
}

/** Surlignages d'une différence sur une page. */
function Marks({ item, side, page, scale, on, onSelect }: { item: Item; side: Which; page: number; scale: number; on: boolean; onSelect: (change: Change) => void }) {
  const { change } = item;
  const color = LOOK[change.kind][side];
  // Rien à surligner de ce côté : un trait montre l'endroit correspondant.
  if (!change[side].length) {
    if (!on || change.at[side].page !== page) return null;
    return <div className="pointer-events-none absolute inset-x-0" style={{ top: change.at[side].y * scale - 2, borderTop: `2px dashed rgb(${color})` }} />;
  }
  const visual = change.kind === "visual";
  return change[side]
    .filter((p) => p.page === page)
    .flatMap((p) => p.rects)
    .map((r, k) => (
      <div
        key={k}
        onClick={() => onSelect(change)}
        className="absolute cursor-pointer rounded-[2px]"
        style={{
          left: r.x * scale - 1,
          top: r.y * scale - 1,
          width: r.w * scale + 2,
          height: r.h * scale + 2,
          background: `rgba(${color},${visual ? 0.08 : on ? 0.45 : 0.26})`,
          boxShadow: on ? `0 0 0 2px rgb(${color})` : visual ? `0 0 0 1px rgba(${color},0.8)` : undefined,
        }}
      />
    ));
}

interface PaneProps {
  doc: CompareDoc;
  side: Which;
  label: string;
  zoom: number;
  items: Item[];
  current: Change | null;
  onSelect: (change: Change) => void;
  onScroll: (side: Which) => void;
  register: (side: Which, pane: PaneHandle | null) => void;
}

function Pane({ doc, side, label, zoom, items, current, onSelect, onScroll, register }: PaneProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const layout = useMemo(() => layoutOf(doc, width, zoom), [doc, width, zoom]);

  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    setWidth(el.clientWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Seules les pages proches de la partie visible sont dessinées.
  const updateRange = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const [y0, y1] = [el.scrollTop - el.clientHeight, el.scrollTop + 2 * el.clientHeight];
    const first = Math.max(0, layout.tops.findIndex((top, i) => top + layout.heights[i] >= y0));
    let last = first;
    while (last + 1 < layout.tops.length && layout.tops[last + 1] <= y1) last++;
    setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
  }, [layout]);

  useLayoutEffect(() => {
    register(side, ref.current && width ? { el: ref.current, layout } : null);
    updateRange();
  }, [layout, register, side, updateRange, width]);

  const pages = doc.sizes.map((size, page) => ({ size, page })).slice(range[0], range[1] + 1);
  return (
    <section aria-label={label} className="flex min-w-0 flex-1 flex-col border-r border-[var(--panel-border)]">
      <h3 className="flex shrink-0 items-baseline gap-2 border-b border-[var(--panel-border)] bg-[var(--panel-bg)] px-3 py-1.5">
        <span className="shrink-0 text-[11px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">{label}</span>
        <span className="truncate font-medium" title={doc.name}>
          {doc.name}
        </span>
      </h3>
      <div
        ref={ref}
        tabIndex={0}
        className="scroll-thin relative min-h-0 flex-1 overflow-auto outline-none"
        onScroll={() => {
          updateRange();
          onScroll(side);
        }}
      >
        {width > 0 && (
          <div className="relative" style={{ height: layout.total, width: layout.width }}>
            {pages.map(({ size, page }) => (
              <div
                key={page}
                role="img"
                aria-label={t("redact.onPage", { n: page + 1 })}
                className="absolute shadow-md"
                style={{ top: layout.tops[page], left: (layout.width - size.w * layout.scale) / 2, width: size.w * layout.scale, height: size.h * layout.scale }}
              >
                <ComparePage doc={doc} index={page} scale={layout.scale} />
                {items.map((item) => (
                  <Marks key={item.index} item={item} side={side} page={page} scale={layout.scale} on={item.change === current} onSelect={onSelect} />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function ChangeRow({ change, active, onClick }: { change: Change; active: boolean; onClick: () => void }) {
  const t = useT();
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const look = LOOK[change.kind];
  const page = change.kind === "added" || change.kind === "visual" ? change.at.b.page : change.at.a.page;
  return (
    <li>
      <button
        ref={ref}
        type="button"
        aria-current={active || undefined}
        onClick={onClick}
        className={cx(
          "block w-full border-b border-[var(--panel-border)] px-3 py-2 text-left leading-snug",
          active ? "bg-accent-50 dark:bg-accent-950/60" : "hover:bg-black/5 dark:hover:bg-white/5",
        )}
      >
        <span className="mb-0.5 flex items-baseline justify-between gap-2 text-[11.5px]">
          <span className={cx("font-semibold", look.text)}>
            <span aria-hidden="true">{look.sign} </span>
            {t(`compare.kind.${change.kind}` as MessageKey)}
          </span>
          <span className="text-[var(--text-muted)] tabular-nums">{t("redact.onPage", { n: page + 1 })}</span>
        </span>
        {change.before && change.kind !== "moved" && <del className="line-clamp-3 decoration-red-500/60">{change.before}</del>}
        {change.after && <ins className="line-clamp-3 no-underline">{change.after}</ins>}
      </button>
    </li>
  );
}

/** Position équivalente dans l'autre document : même hauteur dans la page associée. */
function follow(from: Layout, to: Layout, y: number, pairs: PagePair[], side: Which): number {
  let page = 0;
  while (page + 1 < from.tops.length && from.tops[page + 1] <= y) page++;
  const fraction = Math.min(1, Math.max(0, (y - from.tops[page]) / (from.heights[page] || 1)));
  let best: PagePair | undefined;
  for (const p of pairs) if (p[side] <= page) best = p;
  const other = side === "a" ? "b" : "a";
  const target = Math.min(to.tops.length - 1, best ? best[other] + (page - best[side]) : page);
  return (to.tops[target] ?? 0) + fraction * (to.heights[target] ?? 0);
}

function Session({ session }: { session: CompareState }) {
  const t = useT();
  const dialogOpen = useApp((s) => s.dialog !== null);
  const [hidden, setHidden] = useState<Set<Kind>>(new Set());
  const [current, setCurrent] = useState<Change | null>(session.changes[0] ?? null);
  const [zoom, setZoom] = useState(1);
  const [linked, setLinked] = useState(true);
  const panes = useRef<Partial<Record<Which, PaneHandle>>>({});
  const echo = useRef<Partial<Record<Which, number>>>({});
  const rootRef = useRef<HTMLDivElement>(null);

  const items = useMemo(() => session.changes.map((change, index) => ({ change, index })).filter((x) => !hidden.has(x.change.kind)), [session.changes, hidden]);
  const position = items.findIndex((x) => x.change === current);

  const register = useCallback((side: Which, pane: PaneHandle | null) => {
    if (pane) panes.current[side] = pane;
    else delete panes.current[side];
  }, []);

  const scrollTo = useCallback((side: Which, top: number) => {
    const pane = panes.current[side];
    if (!pane) return;
    // Le défilement provoqué ici ne doit pas entraîner l'autre volet en retour.
    echo.current[side] = performance.now() + 150;
    pane.el.scrollTop = top;
  }, []);

  const onScroll = useCallback(
    (side: Which) => {
      if (!linked || performance.now() < (echo.current[side] ?? 0)) return;
      const other: Which = side === "a" ? "b" : "a";
      const [from, to] = [panes.current[side], panes.current[other]];
      if (!from || !to) return;
      const middle = from.el.clientHeight / 2;
      scrollTo(other, follow(from.layout, to.layout, from.el.scrollTop + middle, session.pairs, side) - middle);
    },
    [linked, scrollTo, session.pairs],
  );

  const select = useCallback(
    (change: Change | undefined) => {
      if (!change) return;
      setCurrent(change);
      for (const side of ["a", "b"] as const) {
        const pane = panes.current[side];
        if (!pane) continue;
        const first = change[side][0];
        const page = first?.page ?? change.at[side].page;
        const y = first?.rects[0]?.y ?? change.at[side].y;
        scrollTo(side, (pane.layout.tops[page] ?? 0) + y * pane.layout.scale - pane.el.clientHeight / 3);
      }
    },
    [scrollTo],
  );
  const step = useCallback(
    (delta: 1 | -1) => select(items[position < 0 ? 0 : (position + delta + items.length) % items.length]?.change),
    [select, items, position],
  );

  // Première différence affichée dès qu'il y en a une.
  const started = useRef(false);
  const first = session.changes[0];
  useEffect(() => {
    if (started.current || !first) return;
    const timer = setTimeout(() => {
      started.current = true;
      select(first);
    }, 80);
    return () => clearTimeout(timer);
  }, [select, first]);
  useEffect(() => rootRef.current?.focus(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialogOpen) return;
      if (e.key === "Escape") closeCompare();
      else if (e.key === "F3") step(e.shiftKey ? -1 : 1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [step, dialogOpen]);

  const save = async () => {
    try {
      const name = t("compare.reportName", { name: stripPdfExtension(session.b.name) });
      // Marque d'ordre des octets : le Bloc-notes reconnaît ainsi les accents.
      const text = `﻿${changesAsText(session).replace(/\n/g, "\r\n")}`;
      const path = await backend.exportFile(`${name}.txt`, new TextEncoder().encode(text), "text/plain");
      if (path) toast("success", t("compare.reportSaved"));
    } catch (err) {
      toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
    }
  };

  const toggle = (kind: Kind) =>
    setHidden((s) => {
      const next = new Set(s);
      if (!next.delete(kind)) next.add(kind);
      return next;
    });

  return (
    <div ref={rootRef} role="dialog" aria-modal="true" aria-label={t("compare.title")} tabIndex={-1} className="fixed inset-0 z-40 flex flex-col bg-[var(--app-bg)] outline-none">
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-[var(--panel-border)] bg-[var(--panel-bg)] px-3">
        <h2 className="mr-3 text-[14px] font-semibold">{t("compare.title")}</h2>
        <IconButton label={t("compare.prev")} shortcut={shortcutLabel("find_prev")} onClick={() => step(-1)} disabled={!items.length}>
          <ChevronUp size={17} />
        </IconButton>
        <IconButton label={t("compare.next")} shortcut={shortcutLabel("find_next")} onClick={() => step(1)} disabled={!items.length}>
          <ChevronDown size={17} />
        </IconButton>
        <span className="min-w-20 text-center text-[12.5px] text-[var(--text-muted)] tabular-nums" aria-live="polite">
          {items.length ? t("search.count", { i: position >= 0 ? position + 1 : "–", n: items.length }) : t("compare.count", { n: 0 })}
        </span>
        <Separator />
        <IconButton label={t("toolbar.zoomOut")} onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))} disabled={zoom <= 0.5}>
          <ZoomOut size={17} />
        </IconButton>
        <IconButton label={t("toolbar.zoomIn")} onClick={() => setZoom((z) => Math.min(4, z * 1.25))} disabled={zoom >= 4}>
          <ZoomIn size={17} />
        </IconButton>
        <IconButton label={t("compare.linked")} active={linked} onClick={() => setLinked(!linked)}>
          {linked ? <Link2 size={17} /> : <Link2Off size={17} />}
        </IconButton>
        <div className="flex-1" />
        {session.progress && (
          <span role="status" className="mr-2 text-[12px] text-[var(--text-muted)]">
            {t("compare.images", { i: session.progress.done, n: session.progress.total })}
          </span>
        )}
        <Button onClick={() => void save()} disabled={!session.changes.length}>
          <FileDown size={14} aria-hidden="true" /> {t("compare.saveList")}
        </Button>
        <Button variant="primary" onClick={closeCompare} className="ml-1">
          <X size={14} aria-hidden="true" /> {t("common.close")}
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        {(["a", "b"] as const).map((side) => (
          <Pane
            key={side}
            doc={session[side]}
            side={side}
            label={t(side === "a" ? "compare.left" : "compare.right")}
            zoom={zoom}
            items={items}
            current={current}
            onSelect={setCurrent}
            onScroll={onScroll}
            register={register}
          />
        ))}
        <aside aria-label={t("compare.list")} className="flex w-[290px] shrink-0 flex-col bg-[var(--panel-bg)]">
          {session.changes.length > 0 && (
            <div className="flex flex-wrap gap-1 border-b border-[var(--panel-border)] p-2">
              {KINDS.map((kind) => {
                const n = session.changes.filter((c) => c.kind === kind).length;
                if (!n) return null;
                const off = hidden.has(kind);
                return (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={!off}
                    onClick={() => toggle(kind)}
                    className={cx("rounded-full border border-[var(--panel-border)] px-2 py-0.5 text-[11.5px]", off ? "line-through opacity-45" : LOOK[kind].text)}
                  >
                    {LOOK[kind].sign} {t(`compare.kind.${kind}` as MessageKey)} · {n}
                  </button>
                );
              })}
            </div>
          )}
          {items.length ? (
            <ul className="scroll-thin min-h-0 flex-1 overflow-y-auto">
              {items.map((x) => (
                <ChangeRow key={x.index} change={x.change} active={x.change === current} onClick={() => select(x.change)} />
              ))}
            </ul>
          ) : (
            <p className="flex-1 p-4 leading-relaxed text-[var(--text-muted)]">
              {session.changes.length ? t("compare.allHidden") : session.progress ? t("compare.searching") : t("compare.identical")}
            </p>
          )}
          {session.scanned && <p className="border-t border-[var(--panel-border)] p-3 text-[12px] leading-snug text-[var(--text-muted)]">{t("compare.scanned")}</p>}
        </aside>
      </div>
    </div>
  );
}

export function CompareView() {
  const session = useCompare((s) => s.session);
  return session ? <Session key={session.id} session={session} /> : null;
}
