/**
 * Barre latérale : miniatures (rendues à la demande, réordonnables par glisser-déposer ou au
 * clavier) et table des matières du PDF.
 */
import { ChevronRight, Copy, FileOutput, FilePlus, Layers, LayoutGrid, ListTree, Paperclip, RotateCcw, RotateCw, Trash } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n";
import { isMac } from "../../lib/platform";
import { getPdfPage, resources } from "../../state/registry";
import { usePrefs, type SidebarPanelPref } from "../../state/prefs";
import { useApp } from "../../state/store";
import type { PageModel, Tab } from "../../state/types";
import { cx, IconButton } from "../../components/ui";
import { baseToDisplayMatrix } from "../../lib/geometry";
import { fieldsOf } from "../forms/fields";
import { fieldRenderMode } from "../forms/forms";
import { duplicate, insertBlank, removePages, rotate } from "../system/commands";
import { resolveDestination } from "../viewer/destinations";
import { openExternalLink } from "../viewer/links";
import { goToPage } from "../viewer/viewerEvents";
import { displaySize, movePages } from "./pageOps";
import { AttachmentsPanel, LayersPanel } from "./SidebarPanels";

const THUMB_WIDTH = 132;

// File de rendu des miniatures : deux à la fois, pour laisser la priorité aux pages affichées.
type Job = () => Promise<void>;
const queue: Job[] = [];
let running = 0;
function enqueue(job: Job) {
  queue.push(job);
  pump();
}
function pump() {
  while (running < 2 && queue.length) {
    const job = queue.shift()!;
    running++;
    void job().finally(() => {
      running--;
      pump();
    });
  }
}

const Thumbnail = memo(function Thumbnail({ tabId, page, width, height }: { tabId: string; page: PageModel; width: number; height: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const model = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.model);
  const taken = model?.takenFields;
  // Les champs modifiés ou créés ici ne sont plus dessinés par PDF.js : leur cadre est ajouté par-dessus.
  const fields = useMemo(() => (model ? fieldsOf(model).filter((f) => f.pageId === page.id) : []), [model, page.id]);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setVisible(true), { rootMargin: "300px 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || page.kind !== "pdf" || !page.source) return;
    let cancelled = false;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    enqueue(async () => {
      if (cancelled) return;
      try {
        const pdfPage = await getPdfPage(tabId, page.source!, page.index);
        const base = pdfPage.getViewport({ scale: 1, rotation: (pdfPage.rotate + page.rotation) % 360 });
        const scale = (width / base.width) * Math.min(2, window.devicePixelRatio || 1);
        const viewport = pdfPage.getViewport({ scale, rotation: (pdfPage.rotate + page.rotation) % 360 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
        task = pdfPage.render({ canvas, viewport, annotationMode: fieldRenderMode(tabId, page.source!, taken) });
        await task.promise;
        if (cancelled || !holder.current) return;
        holder.current.replaceChildren(canvas);
      } catch {
        /* rendu annulé ou page illisible */
      }
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [visible, tabId, page.kind, page.source, page.index, page.rotation, width, height, taken]);

  return (
    <div className="relative bg-white" style={{ width, height }} aria-hidden="true">
      <div ref={holder} />
      {fields.length > 0 && (
        <svg className="absolute inset-0" width={width} height={height}>
          <g transform={`matrix(${baseToDisplayMatrix(page.width, page.height, page.rotation, width / displaySize(page).w).join(" ")})`}>
            {fields.map(({ id, rect: r, rotation, kind, border, background }) => (
              <rect
                key={id}
                x={r.x}
                y={r.y}
                width={r.w}
                height={r.h}
                rx={kind === "radio" ? Math.min(r.w, r.h) / 2 : 0}
                fill={background ?? "none"}
                stroke={border ?? "#9ca3af"}
                strokeWidth={1.5}
                transform={rotation ? `rotate(${rotation} ${r.x + r.w / 2} ${r.y + r.h / 2})` : undefined}
              />
            ))}
          </g>
        </svg>
      )}
    </div>
  );
});

function ThumbnailList({ tab }: { tab: Tab }) {
  const t = useT();
  const listRef = useRef<HTMLDivElement>(null);
  const updateTab = useApp((s) => s.updateTab);
  const edit = useApp((s) => s.edit);
  const pages = tab.model.pages;
  const selected = useMemo(() => new Set(tab.selectedPages), [tab.selectedPages]);
  const anchor = useRef<number>(tab.view.page);
  const [drop, setDrop] = useState<number | null>(null);
  const drag = useRef<{ ids: string[]; x: number; y: number; active: boolean } | null>(null);
  const locked = tab.locked;

  // La page courante reste visible dans la liste.
  useEffect(() => {
    if (drag.current?.active) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${tab.view.page}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [tab.view.page]);

  const select = (index: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    const id = pages[index].id;
    let next: string[];
    if (e.shiftKey) {
      const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)];
      next = pages.slice(a, b + 1).map((p) => p.id);
    } else if (isMac ? e.metaKey : e.ctrlKey) {
      next = selected.has(id) ? tab.selectedPages.filter((x) => x !== id) : [...tab.selectedPages, id];
      anchor.current = index;
    } else {
      next = [id];
      anchor.current = index;
    }
    updateTab(tab.id, { selectedPages: next });
  };

  const dropIndexAt = (clientY: number): number => {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-index]") ?? [])];
    for (const el of items) {
      const r = el.getBoundingClientRect();
      if (clientY < r.top + r.height / 2) return Number(el.dataset.index);
    }
    return pages.length;
  };

  const onPointerDown = (e: React.PointerEvent, index: number) => {
    if (e.button !== 0) return;
    const id = pages[index].id;
    const ids = selected.has(id) ? pages.filter((p) => selected.has(p.id)).map((p) => p.id) : [id];
    drag.current = { ids, x: e.clientX, y: e.clientY, active: false };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || locked) return;
      if (!d.active && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      d.active = true;
      setDrop(dropIndexAt(e.clientY));
      // Défilement automatique près des bords.
      const list = listRef.current;
      if (list) {
        const r = list.getBoundingClientRect();
        if (e.clientY < r.top + 40) list.scrollTop -= 12;
        else if (e.clientY > r.bottom - 40) list.scrollTop += 12;
      }
    };
    const onUp = (e: PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d?.active) return;
      const target = dropIndexAt(e.clientY);
      setDrop(null);
      edit(tab.id, (m) => movePages(m, d.ids, target));
      updateTab(tab.id, { selectedPages: d.ids });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, pages, locked]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const current = Math.min(tab.view.page, pages.length - 1);
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.altKey && !locked) {
      e.preventDefault();
      const ids = tab.selectedPages.length ? tab.selectedPages : [pages[current].id];
      const indices = pages.map((p, i) => (ids.includes(p.id) ? i : -1)).filter((i) => i >= 0);
      const target = e.key === "ArrowUp" ? Math.max(0, indices[0] - 1) : Math.min(pages.length, indices[indices.length - 1] + 2);
      edit(tab.id, (m) => movePages(m, ids, target));
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next =
        e.key === "Home" ? 0 : e.key === "End" ? pages.length - 1 : Math.max(0, Math.min(pages.length - 1, current + (e.key === "ArrowDown" ? 1 : -1)));
      select(next, { shiftKey: e.shiftKey, ctrlKey: false, metaKey: false });
      goToPage({ tabId: tab.id, page: next });
    } else if ((e.key === "Delete" || e.key === "Backspace") && !locked) {
      e.preventDefault();
      e.stopPropagation();
      removePages(tab.id);
    }
  };

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label={t("sidebar.thumbnails")}
      aria-multiselectable="true"
      aria-activedescendant={pages[tab.view.page] ? `thumb-${pages[tab.view.page].id}` : undefined}
      tabIndex={0}
      onKeyDown={onKeyDown}
      title={t("sidebar.moveHint")}
      className="scroll-thin relative min-h-0 flex-1 overflow-y-auto px-3 py-3 outline-none"
    >
      {pages.map((page, index) => {
        const size = displaySize(page);
        const height = Math.round((THUMB_WIDTH * size.h) / size.w);
        const isCurrent = index === tab.view.page;
        const isSelected = selected.has(page.id);
        return (
          <div key={page.id}>
            {drop === index && <div className="mx-2 mb-1 h-0.5 rounded bg-accent-600" aria-hidden="true" />}
            <div
              id={`thumb-${page.id}`}
              data-index={index}
              role="option"
              aria-selected={isSelected}
              aria-label={page.kind === "blank" ? `${t("sidebar.pageN", { n: index + 1 })} — ${t("sidebar.blankPage")}` : t("sidebar.pageN", { n: index + 1 })}
              onPointerDown={(e) => onPointerDown(e, index)}
              onClick={(e) => {
                select(index, e);
                goToPage({ tabId: tab.id, page: index });
              }}
              className="mb-3 flex cursor-pointer flex-col items-center gap-1 select-none"
            >
              <div
                className={cx(
                  "thumb overflow-hidden rounded-sm shadow ring-offset-2 ring-offset-[var(--panel-bg)]",
                  isSelected ? "ring-2 ring-accent-600" : isCurrent ? "ring-2 ring-accent-300 dark:ring-accent-800" : "ring-1 ring-black/10",
                )}
              >
                <Thumbnail tabId={tab.id} page={page} width={THUMB_WIDTH} height={height} />
              </div>
              <span className={cx("text-[11.5px] tabular-nums", isCurrent ? "font-semibold text-[var(--text)]" : "text-[var(--text-muted)]")}>{index + 1}</span>
            </div>
          </div>
        );
      })}
      {drop === pages.length && <div className="mx-2 h-0.5 rounded bg-accent-600" aria-hidden="true" />}
    </div>
  );
}

interface OutlineNode {
  title: string;
  bold?: boolean;
  italic?: boolean;
  dest: string | unknown[] | null;
  url?: string | null;
  items: OutlineNode[];
}

function OutlineTree({ tab }: { tab: Tab }) {
  const t = useT();
  const [nodes, setNodes] = useState<OutlineNode[] | null>(null);

  useEffect(() => {
    const res = resources(tab.id);
    const pdf = res.baseKey ? res.sources.get(res.baseKey)?.pdf : undefined;
    if (!pdf) {
      setNodes([]);
      return;
    }
    void pdf.getOutline().then((o) => setNodes((o as OutlineNode[] | null) ?? []), () => setNodes([]));
  }, [tab.id]);

  const navigate = async (node: OutlineNode) => {
    const key = resources(tab.id).baseKey;
    if (!key || !node.dest) {
      if (node.url) openExternalLink(node.url);
      return;
    }
    try {
      const target = await resolveDestination(tab.id, key, node.dest);
      if (target) goToPage({ tabId: tab.id, ...target, record: true });
    } catch (err) {
      console.warn("Destination introuvable", err);
    }
  };

  if (nodes === null) return null;
  if (nodes.length === 0) return <p className="p-4 text-[var(--text-muted)]">{t("sidebar.noOutline")}</p>;
  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto py-2" role="tree" aria-label={t("sidebar.outline")}>
      {nodes.map((n, i) => (
        <OutlineItem key={i} node={n} depth={0} onNavigate={navigate} />
      ))}
    </div>
  );
}

function OutlineItem({ node, depth, onNavigate }: { node: OutlineNode; depth: number; onNavigate: (n: OutlineNode) => void }) {
  const [open, setOpen] = useState(depth === 0 && node.items.length < 12);
  const hasChildren = node.items.length > 0;
  return (
    <div role="treeitem" aria-expanded={hasChildren ? open : undefined} aria-selected={false}>
      <div className="flex items-center pr-2" style={{ paddingLeft: 6 + depth * 14 }}>
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          className={cx("rounded p-0.5 text-[var(--text-muted)]", !hasChildren && "invisible")}
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronRight size={13} className={cx("transition-transform", open && "rotate-90")} />
        </button>
        <button
          type="button"
          onClick={() => onNavigate(node)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" && hasChildren) setOpen(true);
            if (e.key === "ArrowLeft" && hasChildren) setOpen(false);
          }}
          className={cx("min-w-0 flex-1 truncate rounded px-1 py-1 text-left hover:bg-black/5 dark:hover:bg-white/10", node.bold && "font-semibold", node.italic && "italic")}
          title={node.title}
        >
          {node.title}
        </button>
      </div>
      {open && hasChildren && (
        <div role="group">
          {node.items.map((child, i) => (
            <OutlineItem key={i} node={child} depth={depth + 1} onNavigate={onNavigate} />
          ))}
        </div>
      )}
    </div>
  );
}

export function PageSidebar({ tab }: { tab: Tab }) {
  const t = useT();
  const view = usePrefs((s) => s.sidebarPanel);
  const locked = tab.locked;
  const count = tab.selectedPages.length;
  const tabs: { id: SidebarPanelPref; label: string; icon: React.ReactNode }[] = [
    { id: "thumbs", label: t("sidebar.thumbnails"), icon: <LayoutGrid size={15} /> },
    { id: "outline", label: t("sidebar.outline"), icon: <ListTree size={15} /> },
    { id: "attachments", label: t("sidebar.attachments"), icon: <Paperclip size={15} /> },
    { id: "layers", label: t("sidebar.layers"), icon: <Layers size={15} /> },
  ];
  const current = tabs.find((x) => x.id === view) ?? tabs[0];
  return (
    <aside aria-label={t("sidebar.label")} className="flex w-[204px] shrink-0 flex-col border-r border-[var(--panel-border)] bg-[var(--panel-bg)]">
      <div role="tablist" aria-label={t("sidebar.label")} className="flex shrink-0 items-center gap-0.5 border-b border-[var(--panel-border)] p-1.5">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={current.id === x.id}
            aria-label={x.label}
            title={x.label}
            onClick={() => usePrefs.getState().set({ sidebarPanel: x.id })}
            className={cx(
              "flex h-7 flex-1 items-center justify-center rounded-md",
              current.id === x.id ? "bg-accent-50 text-accent-800 dark:bg-accent-900/50 dark:text-accent-200" : "text-[var(--text-muted)] hover:bg-black/5 dark:hover:bg-white/10",
            )}
          >
            {x.icon}
          </button>
        ))}
      </div>
      <div className="shrink-0 px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-[var(--text-muted)] uppercase" aria-hidden="true">
        {current.label}
      </div>
      {current.id === "thumbs" ? (
        <ThumbnailList tab={tab} />
      ) : current.id === "outline" ? (
        <OutlineTree tab={tab} />
      ) : current.id === "attachments" ? (
        <AttachmentsPanel tab={tab} />
      ) : (
        <LayersPanel tab={tab} />
      )}
      {current.id === "thumbs" && (
        <div className="shrink-0 border-t border-[var(--panel-border)] p-1">
          {count > 1 && <p className="px-1 pb-1 text-[11px] text-[var(--text-muted)]">{t("props.pages", { n: count })}</p>}
          <div className="flex justify-between" role="group" aria-label={t("toolbar.pages")}>
            <IconButton label={t("sidebar.rotateLeft")} disabled={locked} onClick={() => rotate(tab.id, -90)}>
              <RotateCcw size={15} />
            </IconButton>
            <IconButton label={t("sidebar.rotateRight")} disabled={locked} onClick={() => rotate(tab.id, 90)}>
              <RotateCw size={15} />
            </IconButton>
            <IconButton label={t("sidebar.duplicate")} disabled={locked} onClick={() => duplicate(tab.id)}>
              <Copy size={15} />
            </IconButton>
            <IconButton label={t("sidebar.insertBlank")} disabled={locked} onClick={() => insertBlank(tab.id)}>
              <FilePlus size={15} />
            </IconButton>
            <IconButton label={t("sidebar.extract")} onClick={() => useApp.getState().openDialog({ type: "extract" })}>
              <FileOutput size={15} />
            </IconButton>
            <IconButton label={t("sidebar.delete")} disabled={locked} onClick={() => removePages(tab.id)}>
              <Trash size={15} />
            </IconButton>
          </div>
        </div>
      )}
    </aside>
  );
}
