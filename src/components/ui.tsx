/** Composants d'interface partagés : boutons, boîtes de dialogue, logo, couleurs. */
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useT } from "../i18n";

export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent-700 text-white hover:bg-accent-600 disabled:bg-accent-300 dark:disabled:bg-accent-900",
  secondary:
    "border border-[var(--panel-border)] bg-[var(--panel-bg)] text-[var(--text)] hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-50",
  ghost: "text-[var(--text)] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40",
  danger: "bg-red-600 text-white hover:bg-red-500 disabled:opacity-50",
};

export function Button({ variant = "secondary", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...props}
      className={cx("inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed", VARIANTS[variant], className)}
    />
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  shortcut?: string;
  active?: boolean;
  children: ReactNode;
}

/** Bouton d'icône avec libellé accessible et info-bulle (raccourci compris). */
export function IconButton({ label, shortcut, active, className, children, ...props }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      title={shortcut ? `${label} (${shortcut})` : label}
      {...props}
      className={cx(
        "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-[var(--text)] transition-colors disabled:cursor-not-allowed disabled:opacity-35",
        active ? "bg-accent-100 text-accent-800 dark:bg-accent-900/60 dark:text-accent-200" : "hover:bg-black/5 dark:hover:bg-white/10",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Champ de saisie compact des panneaux. */
export const inputClass = "h-8 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-1.5";

/** Ligne d'un panneau de propriétés : intitulé, puis réglage. */
export function PropertyRow({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="mb-4">
      <label htmlFor={htmlFor} className="mb-1.5 block text-[11.5px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
        {label}
      </label>
      {children}
    </div>
  );
}

export function Separator() {
  return <div className="mx-1 h-5 w-px shrink-0 bg-[var(--panel-border)]" aria-hidden="true" />;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  /** Fermeture par Échap ou clic à l'extérieur (vrai par défaut). */
  dismissable?: boolean;
  describedBy?: string;
}

/** Boîte de dialogue modale : focus piégé, Échap pour fermer, focus restauré à la fermeture. */
export function Dialog({ title, onClose, children, footer, width = "w-[460px]", dismissable = true, describedBy }: DialogProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Élément actif avant l'ouverture (lu au rendu, avant l'autoFocus de React) : rendu à la fermeture.
  const [previous] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));

  useEffect(() => {
    const el = ref.current;
    // Un élément avec autoFocus a déjà le focus : on le garde. Sinon, premier champ du contenu.
    if (el && !el.contains(document.activeElement)) {
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = items.find((x) => x.hasAttribute("data-autofocus")) ?? items.find((x) => !x.closest("[data-dialog-header]")) ?? items[0];
      (first ?? el).focus();
    }
    return () => previous?.focus?.();
  }, [previous]);

  // L'élément qui avait le focus a pu disparaître (contenu remplacé) : la fenêtre reprend le clavier.
  const closing = useRef<(() => void) | null>(null);
  closing.current = dismissable ? onClose : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = ref.current;
      const all = document.querySelectorAll("[role=dialog]");
      if (!el || document.activeElement !== document.body || all[all.length - 1] !== el) return;
      el.focus();
      if (e.key !== "Escape" || !closing.current) return;
      e.preventDefault();
      closing.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && dismissable) {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const items = [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((x) => x.offsetParent !== null);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && dismissable) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={cx("fade-in flex max-h-[90vh] max-w-full flex-col rounded-xl border border-[var(--panel-border)] bg-[var(--panel-bg)] shadow-2xl outline-none", width)}
      >
        <div data-dialog-header className="flex items-center justify-between gap-3 border-b border-[var(--panel-border)] px-5 py-3">
          <h2 id={titleId} className="text-[15px] font-semibold">
            {title}
          </h2>
          {dismissable && (
            <IconButton label={t("common.close")} onClick={onClose} className="-mr-2">
              <X size={16} />
            </IconButton>
          )}
        </div>
        <div className="scroll-thin min-h-0 overflow-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-[var(--panel-border)] px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/** Le logo de Goliath (même dessin que l'icône de l'application). */
export function Logo({ size = 64, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 1024 1024" className={className} aria-hidden="true">
      <path fill="#4338CA" d="M236 64H628L880 316V868A92 92 0 0 1 788 960H236A92 92 0 0 1 144 868V156A92 92 0 0 1 236 64Z" />
      <path fill="#A5B4FC" d="M628 64V244A72 72 0 0 0 700 316H880Z" />
      <g fill="none" stroke="#FFFFFF" strokeLinecap="round" strokeLinejoin="round" strokeWidth={136}>
        <path d="M635 401A232 232 0 1 0 744 598" />
        <path d="M744 598H566" />
      </g>
    </svg>
  );
}

interface ColorPickerProps {
  value: string | null;
  colors: string[];
  onChange: (color: string | null) => void;
  label: string;
  allowNone?: boolean;
  noneLabel?: string;
}

/** Palette de couleurs avec choix libre (sélecteur natif). */
export function ColorPicker({ value, colors, onChange, label, allowNone, noneLabel }: ColorPickerProps) {
  const t = useT();
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {allowNone && (
        <button
          type="button"
          role="radio"
          aria-checked={value === null}
          aria-label={noneLabel}
          title={noneLabel}
          onClick={() => onChange(null)}
          className={cx(
            "relative h-6 w-6 rounded-full border border-gray-300 bg-white dark:border-gray-600 dark:bg-gray-800",
            value === null && "ring-2 ring-accent-500 ring-offset-1 ring-offset-[var(--panel-bg)]",
          )}
        >
          <span className="absolute inset-x-0 top-1/2 h-px -rotate-45 bg-red-500" />
        </button>
      )}
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value?.toLowerCase() === c}
          aria-label={c}
          title={c}
          onClick={() => onChange(c)}
          className={cx(
            "h-6 w-6 rounded-full border border-black/15 dark:border-white/20",
            value?.toLowerCase() === c && "ring-2 ring-accent-500 ring-offset-1 ring-offset-[var(--panel-bg)]",
          )}
          style={{ background: c }}
        />
      ))}
      <label className="relative h-6 w-6 cursor-pointer overflow-hidden rounded-full border border-dashed border-gray-400" title={t("props.customColor")}>
        <span className="sr-only">{t("props.customColor")}</span>
        <input
          type="color"
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          value={value ?? "#000000"}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="pointer-events-none absolute inset-0 bg-[conic-gradient(red,yellow,lime,cyan,blue,magenta,red)] opacity-80" />
      </label>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 text-[var(--text-muted)]">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-accent-200 border-t-accent-700" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
