/**
 * Éditeur d'équations : saisie visuelle (une fraction se tape « 1/2 », une racine « racine »),
 * palette de signes par thème, et LaTeX pour ceux qui le préfèrent. Chargé à la demande.
 */
import { MathfieldElement } from "mathlive";
import "mathlive/fonts.css";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button, cx, Dialog } from "../../components/ui";
import { useT, type MessageKey } from "../../i18n";
import { usePrefs } from "../../state/prefs";
import { getTab, toolStyle, useApp } from "../../state/store";
import type { MathAnnotation } from "../../state/types";
import { insertMath, updateMath } from "./actions";
import { mathOutline } from "./outline";
import { PALETTE_TABS, type PaletteKey, type PaletteTab } from "./palette";

// Les polices viennent de fonts.css. Pas de sons, pas de lecture vocale (elle pourrait employer
// une voix en ligne), pas de moteur de calcul.
MathfieldElement.fontsDirectory = null;
MathfieldElement.soundsDirectory = null;
MathfieldElement.keypressSound = null;
MathfieldElement.plonkSound = null;
MathfieldElement.speakHook = () => {};
MathfieldElement.computeEngine = null;

const close = () => useApp.getState().closeDialog();

/** Mots et signes reconnus pendant la frappe, en plus de ceux de l'éditeur. */
const SHORTCUTS: Record<string, string> = {
  "*": "\\times",
  racine: "\\sqrt{#?}",
  infini: "\\infty",
  vecteur: "\\overrightarrow{#?}",
  vec: "\\overrightarrow{#?}",
  angle: "\\widehat{#?}",
  somme: "\\sum_{#?}^{#?}",
  "!=": "\\neq",
};

function Formula({ latex, height }: { latex: string; height: number }) {
  const outline = useMemo(() => mathOutline(latex), [latex]);
  if ("error" in outline) return <span>{latex}</span>;
  // Les petites formules ne sont pas agrandies au-delà de la taille du texte.
  const scale = Math.min(0.02, height / outline.h);
  return (
    <svg width={outline.w * scale} height={outline.h * scale} viewBox={`0 0 ${outline.w} ${outline.h}`} aria-hidden="true">
      <path d={outline.d} fill="currentColor" />
    </svg>
  );
}

export default function MathDialog({ tabId, annotationId }: { tabId: string; annotationId?: string }) {
  const t = useT();
  const hintId = useId();
  const language = usePrefs((s) => s.language);
  const [existing] = useState(() => getTab(tabId)?.model.annotations.find((a): a is MathAnnotation => a.id === annotationId && a.type === "math"));
  const [latex, setLatex] = useState(existing?.latex ?? "");
  const [palette, setPalette] = useState<PaletteTab["id"]>("base");
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  const submit = useRef(() => {});
  const escape = useRef(() => {});

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    MathfieldElement.locale = language;
    MathfieldElement.decimalSeparator = language === "fr" ? "," : ".";
    const mf = new MathfieldElement();
    field.current = mf;
    mf.className = "math-input";
    mf.smartFence = true;
    mf.mathVirtualKeyboardPolicy = "manual";
    mf.setAttribute("aria-label", t("math.field"));
    mf.setAttribute("aria-describedby", hintId);
    parent.append(mf);
    mf.menuItems = [];
    mf.inlineShortcuts = { ...mf.inlineShortcuts, ...SHORTCUTS, ...(language === "fr" ? { "<=": "\\leqslant", ">=": "\\geqslant" } : {}) };
    mf.setValue(existing?.latex ?? "", { silenceNotifications: true });
    const onInput = () => setLatex(mf.getValue("latex"));
    const onKey = (e: KeyboardEvent) => {
      // Dans l'éditeur, Échap ferait passer la saisie en LaTeX : ici, il ne sert qu'à fermer.
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        escape.current();
        return;
      }
      // Entrée valide ; dans un système ou des étapes de calcul, elle ajoute une ligne.
      if (e.key !== "Enter" || e.shiftKey) return;
      const rows = /\\begin\{/.test(mf.getValue("latex"));
      if (rows && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      submit.current();
    };
    mf.addEventListener("input", onInput);
    mf.addEventListener("keydown", onKey, { capture: true });
    const focus = setTimeout(() => mf.focus(), 30);
    return () => {
      clearTimeout(focus);
      mf.removeEventListener("input", onInput);
      mf.removeEventListener("keydown", onKey, { capture: true });
      mf.remove();
      field.current = null;
    };
    // L'éditeur est créé une seule fois ; la langue ne change pas pendant qu'il est ouvert.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const outline = useMemo(() => mathOutline(latex), [latex]);
  const changed = latex.trim() !== (existing?.latex ?? "").trim();
  const failed = "error" in outline ? outline : null;
  escape.current = () => {
    if (!changed) close();
  };
  submit.current = () => {
    if ("error" in outline) return;
    if (existing) updateMath(tabId, existing.id, latex, outline);
    else insertMath(tabId, latex, outline);
    close();
  };

  const insert = (key: PaletteKey) => {
    field.current?.insert(key.insert, { focus: true, feedback: false, selectionMode: "placeholder" });
    field.current?.focus();
  };
  const run = (command: "addRowAfter" | "removeRow") => {
    field.current?.executeCommand(command);
    field.current?.focus();
  };
  const inRows = /\\begin\{/.test(latex);
  const keys = PALETTE_TABS.find((x) => x.id === palette)!.keys;
  // Garde le curseur dans la formule quand on choisit un signe à la souris.
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  return (
    <Dialog
      title={t(existing ? "math.editTitle" : "math.title")}
      onClose={close}
      width="w-[720px]"
      // Une formule commencée ne se perd pas d'un clic à côté ou d'un appui sur Échap.
      dismissable={!changed}
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!!failed} onClick={() => submit.current()}>
            {t(existing ? "math.update" : "math.insert")}
          </Button>
        </>
      }
    >
      <div ref={host} className="math-host" data-autofocus />
      <p id={hintId} className="mt-1.5 text-[12px] text-[var(--text-muted)]">
        {t("math.hint")}
      </p>

      <div role="tablist" aria-label={t("math.palette")} className="mt-4 flex flex-wrap gap-1 border-b border-[var(--panel-border)]">
        {PALETTE_TABS.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={palette === x.id}
            onMouseDown={keepFocus}
            onClick={() => setPalette(x.id)}
            className={cx("-mb-px border-b-2 px-2.5 py-1.5 text-[12.5px]", palette === x.id ? "border-accent-600 font-semibold" : "border-transparent text-[var(--text-muted)] hover:text-[var(--text)]")}
          >
            {t(`math.tab.${x.id}` as MessageKey)}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="flex min-h-[104px] flex-wrap content-start gap-1.5 py-3">
        {keys.map((key) => {
          const label = typeof key.label === "string" ? t(key.label) : key.label.name;
          return (
            <button
              key={key.id}
              type="button"
              aria-label={label}
              title={label}
              onMouseDown={keepFocus}
              onClick={() => insert(key)}
              className="flex h-10 min-w-11 items-center justify-center rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2 hover:border-accent-400 hover:bg-accent-50 dark:hover:bg-accent-950/60"
            >
              <Formula latex={key.icon ?? key.insert} height={30} />
            </button>
          );
        })}
        {inRows && (
          <div className="flex w-full gap-2 pt-1">
            <Button onMouseDown={keepFocus} onClick={() => run("addRowAfter")}>
              {t("math.addRow")}
            </Button>
            <Button onMouseDown={keepFocus} onClick={() => run("removeRow")}>
              {t("math.removeRow")}
            </Button>
          </div>
        )}
      </div>

      <div className="flex min-h-[88px] items-center justify-center overflow-auto rounded-md border border-dashed border-[var(--panel-border)] bg-white p-3" aria-live="polite">
        {failed ? (
          <p className={cx("text-[12.5px]", failed.error === "empty" ? "text-gray-500" : "text-red-700")}>
            {failed.error === "char" ? t("math.error.char", { char: failed.char }) : t(failed.error === "empty" ? "math.error.empty" : "math.error.syntax")}
          </p>
        ) : (
          <span style={{ color: existing?.color ?? toolStyle("text").color }}>
            <Formula latex={latex} height={140} />
          </span>
        )}
      </div>

      <details className="mt-3 text-[12.5px]">
        <summary className="cursor-pointer text-[var(--text-muted)]">{t("math.latex")}</summary>
        <textarea
          aria-label={t("math.latex")}
          value={latex}
          spellCheck={false}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => {
            setLatex(e.target.value);
            field.current?.setValue(e.target.value, { silenceNotifications: true });
          }}
          className="mt-2 h-16 w-full resize-y rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] p-2 font-mono text-[12px]"
        />
      </details>
    </Dialog>
  );
}
