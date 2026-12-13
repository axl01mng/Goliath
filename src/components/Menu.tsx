/**
 * Menus déroulants de la barre d'outils : menu simple (bouton + liste) et bouton d'outil
 * « groupé » (l'outil courant du groupe, plus une flèche qui ouvre la liste du groupe).
 */
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx, IconButton } from "./ui";

export interface MenuEntry {
  id: string;
  label: string;
  shortcut?: string;
  icon?: ReactNode;
  /** Élément coché (choix exclusif ou option activée). */
  checked?: boolean;
  disabled?: boolean;
  /** Séparateur avant l'élément. */
  separator?: boolean;
  /** Intitulé de section affiché avant l'élément. */
  heading?: string;
  onSelect: () => void;
}

/** Liste du menu, en position fixe sous le bouton (elle échappe ainsi aux zones défilantes). */
function MenuList({ items, onClose, width, align, anchor }: { items: MenuEntry[]; onClose: () => void; width: string; align: "left" | "right"; anchor: DOMRect }) {
  const ref = useRef<HTMLDivElement>(null);
  const hasChecks = items.some((i) => i.checked !== undefined);
  const hasIcons = items.some((i) => i.icon);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[role^=menuitem]:not([disabled])")?.focus();
  }, []);
  return (
    <div
      ref={ref}
      role="menu"
      style={{
        position: "fixed",
        top: anchor.bottom + 4,
        left: align === "left" ? Math.max(4, anchor.left) : undefined,
        right: align === "right" ? Math.max(4, window.innerWidth - anchor.right) : undefined,
      }}
      className={cx("fade-in z-50 max-h-[70vh] overflow-y-auto rounded-lg border border-[var(--panel-border)] bg-[var(--panel-bg)] py-1 shadow-xl", width)}
      onKeyDown={(e) => {
        const list = [...(ref.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not([disabled])") ?? [])];
        const index = list.indexOf(document.activeElement as HTMLElement);
        if (e.key === "ArrowDown") list[(index + 1) % list.length]?.focus();
        else if (e.key === "ArrowUp") list[(index - 1 + list.length) % list.length]?.focus();
        else if (e.key === "Home") list[0]?.focus();
        else if (e.key === "End") list[list.length - 1]?.focus();
        else if (e.key === "Escape" || e.key === "Tab") onClose();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {items.map((item) => (
        <div key={item.id}>
          {item.separator && <div className="my-1 border-t border-[var(--panel-border)]" role="separator" />}
          {item.heading && <div className="px-3 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">{item.heading}</div>}
          <button
            type="button"
            role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={item.checked === undefined ? undefined : item.checked}
            disabled={item.disabled}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-black/5 focus:bg-black/5 focus:outline-none disabled:opacity-40 dark:hover:bg-white/10 dark:focus:bg-white/10"
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {hasChecks && <span className="w-4 shrink-0">{item.checked && <Check size={14} aria-hidden="true" />}</span>}
            {hasIcons && <span className="flex w-4 shrink-0 justify-center text-[var(--text-muted)]">{item.icon}</span>}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.shortcut && <span className="shrink-0 text-[11px] text-[var(--text-muted)]">{item.shortcut}</span>}
          </button>
        </div>
      ))}
    </div>
  );
}

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    const onScroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", onScroll);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);
  return ref;
}

/** Bouton d'icône qui ouvre un menu. */
export function MenuButton({
  label,
  icon,
  items,
  disabled,
  active,
  width = "w-64",
  align = "right",
}: {
  label: string;
  icon: ReactNode;
  items: MenuEntry[];
  disabled?: boolean;
  active?: boolean;
  width?: string;
  align?: "left" | "right";
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const open = anchor !== null;
  const ref = useOutsideClose(open, () => setAnchor(null));
  return (
    <div ref={ref} className="relative shrink-0">
      <IconButton
        label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        active={active || undefined}
        disabled={disabled}
        onClick={(e) => setAnchor(open ? null : e.currentTarget.getBoundingClientRect())}
      >
        {icon}
      </IconButton>
      {anchor && <MenuList items={items} onClose={() => setAnchor(null)} width={width} align={align} anchor={anchor} />}
    </div>
  );
}

/**
 * Outil d'un groupe : le bouton principal active l'outil affiché (le dernier choisi dans le
 * groupe) ; la flèche ouvre la liste des outils du groupe.
 */
export function ToolGroupButton({
  label,
  groupLabel,
  shortcut,
  icon,
  active,
  disabled,
  onClick,
  items,
}: {
  label: string;
  groupLabel: string;
  shortcut?: string;
  icon: ReactNode;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  items: MenuEntry[];
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const open = anchor !== null;
  const ref = useOutsideClose(open, () => setAnchor(null));
  return (
    <div ref={ref} className="relative flex shrink-0 items-center">
      <IconButton label={label} shortcut={shortcut} active={active} disabled={disabled} onClick={onClick} className="rounded-r-none pr-0.5">
        {icon}
      </IconButton>
      <button
        type="button"
        aria-label={groupLabel}
        title={groupLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setAnchor(open ? null : ref.current!.getBoundingClientRect())}
        className={cx(
          "inline-flex h-8 w-4 items-center justify-center rounded-r-md text-[var(--text-muted)] transition-colors disabled:cursor-not-allowed disabled:opacity-35",
          active ? "bg-accent-100 text-accent-800 dark:bg-accent-900/60 dark:text-accent-200" : "hover:bg-black/5 dark:hover:bg-white/10",
        )}
      >
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {anchor && <MenuList items={items} onClose={() => setAnchor(null)} width="w-60" align="left" anchor={anchor} />}
    </div>
  );
}
