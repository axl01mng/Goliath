/**
 * Panneau « Sommaire » de la barre latérale : les signets du document, que l'on peut ajouter,
 * renommer, supprimer, déplacer et imbriquer. Tout est annulable (Ctrl+Z).
 *
 * Clavier, sur un signet : Entrée y va, F2 le renomme, Suppr le supprime, ↑ ↓ passent au signet
 * voisin, → ← déplient et replient, Alt + flèches le déplacent ou changent son niveau.
 */
import { ArrowDown, ArrowUp, BookmarkPlus, ChevronRight, Crosshair, IndentDecrease, IndentIncrease, Link2, Pencil, Trash } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { toast, useApp } from "../../state/store";
import type { Bookmark, Tab } from "../../state/types";
import { cx, IconButton } from "../../components/ui";
import { shortcutLabel } from "../system/shortcuts";
import { addBookmark, editOutline, fileOutline, goToBookmark, retargetBookmark, useOutlineUi } from "./actions";
import { findBookmark, findPath, flatten, indentBookmark, moveBookmark, outdentBookmark, removeBookmark, renameBookmark, targetIndex } from "./outline";

/** Déplié au départ : ce que dit le fichier, sinon les premiers niveaux courts. */
const openByDefault = (b: Bookmark, depth: number) => b.open ?? (depth === 0 && b.items.length < 12);

export function OutlinePanel({ tab }: { tab: Tab }) {
  const t = useT();
  const inModel = tab.model.outline;
  const [fromFile, setFromFile] = useState<Bookmark[] | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const selected = useOutlineUi((s) => s.selected);
  const renaming = useOutlineUi((s) => s.renaming);
  const treeRef = useRef<HTMLDivElement>(null);
  const editable = !tab.locked;

  useEffect(() => {
    if (inModel) return;
    let alive = true;
    void fileOutline(tab.id).then(
      (outline) => alive && setFromFile(outline),
      () => alive && setFromFile([]),
    );
    return () => {
      alive = false;
    };
  }, [tab.id, inModel]);

  // Un autre onglet : la sélection du panneau ne le concerne pas.
  useEffect(() => useOutlineUi.setState({ selected: null, renaming: null }), [tab.id]);

  const outline = inModel ?? fromFile;
  const isOpen = (b: Bookmark, depth: number) => expanded[b.id] ?? openByDefault(b, depth);
  /** Signets visibles, dans l'ordre (navigation au clavier). */
  const visible = (list: Bookmark[], depth = 0): Bookmark[] => list.flatMap((b) => [b, ...(isOpen(b, depth) ? visible(b.items, depth + 1) : [])]);

  // Le signet sélectionné reste visible : ses parents sont dépliés.
  useEffect(() => {
    if (!outline || !selected) return;
    const path = findPath(outline, selected);
    if (!path || path.length < 2) return;
    let list = outline;
    const parents: string[] = [];
    for (const i of path.slice(0, -1)) {
      parents.push(list[i].id);
      list = list[i].items;
    }
    setExpanded((cur) => (parents.every((id) => cur[id]) ? cur : { ...cur, ...Object.fromEntries(parents.map((id) => [id, true])) }));
  }, [outline, selected]);

  useEffect(() => {
    if (selected && !renaming) treeRef.current?.querySelector<HTMLElement>(`[data-bookmark="${selected}"]`)?.focus();
  }, [selected, renaming]);

  if (outline === null) return null;
  const current = selected && findBookmark(outline, selected) ? selected : null;
  const select = (id: string | null) => useOutlineUi.setState({ selected: id, renaming: null });
  const edit = (recipe: (o: Bookmark[]) => Bookmark[]) => void editOutline(tab.id, recipe);

  const remove = (id: string) => {
    const bookmark = findBookmark(outline, id);
    if (!bookmark) return;
    const list = visible(outline);
    const index = list.findIndex((b) => b.id === id);
    edit((o) => removeBookmark(o, id));
    // La sélection passe au signet suivant (ou précédent).
    select(list.slice(index + 1).find((b) => !findPath(bookmark.items, b.id))?.id ?? list[index - 1]?.id ?? null);
    toast("info", t("outline.deleted", { title: bookmark.title }), { action: { label: t("toolbar.undo"), run: () => useApp.getState().undo(tab.id) } });
  };

  const onKey = (e: React.KeyboardEvent, b: Bookmark, depth: number) => {
    const list = visible(outline);
    const index = list.findIndex((x) => x.id === b.id);
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.altKey && editable && e.key.startsWith("Arrow")) {
      stop();
      if (e.key === "ArrowUp") edit((o) => moveBookmark(o, b.id, -1));
      else if (e.key === "ArrowDown") edit((o) => moveBookmark(o, b.id, 1));
      else if (e.key === "ArrowRight") edit((o) => indentBookmark(o, b.id));
      else edit((o) => outdentBookmark(o, b.id));
      return;
    }
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        stop();
        const next = list[index + (e.key === "ArrowDown" ? 1 : -1)];
        if (next) select(next.id);
        return;
      }
      case "ArrowRight":
        stop();
        if (b.items.length && !isOpen(b, depth)) setExpanded((cur) => ({ ...cur, [b.id]: true }));
        else if (b.items.length) select(b.items[0].id);
        return;
      case "ArrowLeft": {
        stop();
        if (b.items.length && isOpen(b, depth)) setExpanded((cur) => ({ ...cur, [b.id]: false }));
        else {
          const path = findPath(outline, b.id)!;
          if (path.length > 1) select(findParent(outline, b.id)?.id ?? null);
        }
        return;
      }
      case "F2":
        if (!editable) return;
        stop();
        useOutlineUi.setState({ selected: b.id, renaming: b.id });
        return;
      case "Delete":
      case "Backspace":
        if (!editable) return;
        stop();
        remove(b.id);
        return;
      case "Enter":
        stop();
        goToBookmark(tab.id, b);
        return;
    }
  };

  const renderItem = (b: Bookmark, depth: number): React.ReactNode => {
    const open = isOpen(b, depth);
    const hasChildren = b.items.length > 0;
    const isSelected = current === b.id;
    const missing = targetIndex(b, tab.model.pages) < 0;
    const isRenaming = renaming === b.id;
    return (
      <div key={b.id} role="treeitem" aria-expanded={hasChildren ? open : undefined} aria-selected={isSelected} aria-level={depth + 1}>
        <div className={cx("group flex items-center rounded pr-1", isSelected && "bg-accent-50 dark:bg-accent-900/40")} style={{ paddingLeft: 4 + depth * 14 }}>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className={cx("shrink-0 rounded p-0.5 text-[var(--text-muted)]", !hasChildren && "invisible")}
            onClick={() => setExpanded((cur) => ({ ...cur, [b.id]: !open }))}
          >
            <ChevronRight size={13} className={cx("transition-transform", open && "rotate-90")} />
          </button>
          {isRenaming ? (
            <RenameField
              initial={b.title}
              label={t("outline.titleLabel")}
              onDone={(title) => {
                if (title !== null) edit((o) => renameBookmark(o, b.id, title));
                useOutlineUi.setState({ renaming: null });
              }}
            />
          ) : (
            <button
              type="button"
              data-bookmark={b.id}
              tabIndex={isSelected || (!current && depth === 0 && outline[0]?.id === b.id) ? 0 : -1}
              onClick={() => {
                select(b.id);
                goToBookmark(tab.id, b);
              }}
              onDoubleClick={() => editable && useOutlineUi.setState({ selected: b.id, renaming: b.id })}
              onKeyDown={(e) => onKey(e, b, depth)}
              className={cx(
                "flex min-w-0 flex-1 items-center gap-1 truncate rounded px-1 py-1 text-left hover:bg-black/5 dark:hover:bg-white/10",
                b.bold && "font-semibold",
                b.italic && "italic",
                missing && !b.url && "text-[var(--text-muted)] line-through decoration-[var(--text-muted)]/60",
              )}
              title={missing && !b.url ? `${b.title} — ${t("outline.noTarget")}` : b.url && missing ? t("outline.web", { url: b.url }) : b.title}
            >
              {b.url && missing && <Link2 size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden="true" />}
              <span className="truncate">{b.title}</span>
            </button>
          )}
        </div>
        {open && hasChildren && <div role="group">{b.items.map((child) => renderItem(child, depth + 1))}</div>}
      </div>
    );
  };

  const disabled = !editable || !current;
  const count = flatten(outline).length;
  return (
    <>
      <div ref={treeRef} data-own-keys className="scroll-thin min-h-0 flex-1 overflow-y-auto px-1 py-2" role="tree" aria-label={t("sidebar.outline")}>
        {count === 0 ? (
          <p className="p-3 text-[var(--text-muted)]">{editable ? t("outline.emptyEdit", { keys: shortcutLabel("add_bookmark") ?? "" }) : t("sidebar.noOutline")}</p>
        ) : (
          outline.map((b) => renderItem(b, 0))
        )}
      </div>
      {editable && (
        <div className="shrink-0 border-t border-[var(--panel-border)] p-1">
          <div className="flex justify-between" role="group" aria-label={t("sidebar.outline")}>
            <IconButton label={t("outline.add")} shortcut={shortcutLabel("add_bookmark")} onClick={() => void addBookmark(tab.id)}>
              <BookmarkPlus size={15} />
            </IconButton>
            <IconButton label={t("outline.rename")} shortcut="F2" disabled={disabled} onClick={() => current && useOutlineUi.setState({ renaming: current })}>
              <Pencil size={15} />
            </IconButton>
            <IconButton label={t("outline.retarget")} disabled={disabled} onClick={() => current && void retargetBookmark(tab.id, current)}>
              <Crosshair size={15} />
            </IconButton>
            <IconButton label={t("outline.up")} disabled={disabled} onClick={() => current && edit((o) => moveBookmark(o, current, -1))}>
              <ArrowUp size={15} />
            </IconButton>
            <IconButton label={t("outline.down")} disabled={disabled} onClick={() => current && edit((o) => moveBookmark(o, current, 1))}>
              <ArrowDown size={15} />
            </IconButton>
            <IconButton label={t("outline.outdent")} disabled={disabled} onClick={() => current && edit((o) => outdentBookmark(o, current))}>
              <IndentDecrease size={15} />
            </IconButton>
            <IconButton label={t("outline.indent")} disabled={disabled} onClick={() => current && edit((o) => indentBookmark(o, current))}>
              <IndentIncrease size={15} />
            </IconButton>
            <IconButton label={t("outline.delete")} disabled={disabled} onClick={() => current && remove(current)}>
              <Trash size={15} />
            </IconButton>
          </div>
        </div>
      )}
    </>
  );
}

function findParent(tree: Bookmark[], id: string): Bookmark | null {
  for (const b of tree) {
    if (b.items.some((c) => c.id === id)) return b;
    const found = findParent(b.items, id);
    if (found) return found;
  }
  return null;
}

/** Champ de renommage : Entrée valide, Échap annule, quitter le champ valide. */
function RenameField({ initial, label, onDone }: { initial: string; label: string; onDone: (title: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };
  return (
    <input
      aria-label={label}
      className="h-6 min-w-0 flex-1 rounded border border-accent-500 bg-[var(--app-bg)] px-1 text-[12.5px] outline-none"
      value={value}
      maxLength={300}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(value);
        if (e.key === "Escape") finish(null);
      }}
      onBlur={() => finish(value)}
    />
  );
}
