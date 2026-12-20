/** Fenêtre d'édition du commentaire d'une annotation, à côté d'elle. */
import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { baseToDisplay } from "../../lib/geometry";
import { getTab, useApp } from "../../state/store";
import type { Annotation, PageModel } from "../../state/types";
import { updateAnnotations } from "./actions";
import { annotationBounds } from "./geometry";

/** Position (pixels, dans la page) de la fenêtre d'édition : à droite de l'annotation. */
export function popupPosition(a: Annotation, page: PageModel, s: number): { left: number; top: number } {
  const b = annotationBounds(a);
  const corners = [
    { x: b.x, y: b.y },
    { x: b.x + b.w, y: b.y },
    { x: b.x, y: b.y + b.h },
    { x: b.x + b.w, y: b.y + b.h },
  ].map((p) => baseToDisplay(p, page.width, page.height, page.rotation));
  return { left: Math.max(...corners.map((c) => c.x)) * s + 6, top: Math.min(...corners.map((c) => c.y)) * s };
}

/** Fenêtre d'édition d'une note (son texte) ou du commentaire d'une autre annotation. */
export function PopupEditor({ tabId, a, left, top }: { tabId: string; a: Annotation; left: number; top: number }) {
  const t = useT();
  const isNote = a.type === "note";
  const initial = isNote ? a.text : (a.comment ?? "");
  const [value, setValue] = useState(initial);
  const label = isNote ? t("props.noteText") : a.type === "caret" ? t("annot.insertText") : a.type === "strikeout" && a.replace ? t("annot.replaceText") : t("props.comment");
  // La fenêtre peut se fermer sans « blur » (clic ailleurs, changement d'outil) : la saisie est
  // alors validée au démontage. `latest` suit la valeur, `pending` évite une double validation.
  const latest = useRef(value);
  latest.current = value;
  const start = useRef(initial);
  const pending = useRef(true);
  const live = useRef(false);
  const commit = () => {
    if (!pending.current) return;
    pending.current = false;
    if (useApp.getState().editingId === a.id) useApp.setState({ editingId: null });
    const text = latest.current;
    if (text === start.current) return;
    if (!getTab(tabId)?.model.annotations.some((x) => x.id === a.id)) return;
    updateAnnotations(tabId, [a.id], (x) => {
      if (x.type === "note") return { ...x, text, modifiedAt: Date.now() };
      return { ...x, comment: text, modifiedAt: Date.now() };
    });
  };
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      queueMicrotask(() => {
        if (!live.current) commit();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      className="note-editor fade-in absolute z-10 w-56 rounded-md border border-amber-300 bg-amber-50 p-1.5 shadow-lg dark:border-amber-600 dark:bg-amber-950"
      style={{ left, top, pointerEvents: "auto" }}
    >
      <textarea
        autoFocus
        aria-label={label}
        placeholder={isNote ? t("annot.notePlaceholder") : label}
        className="h-24 w-full resize-none rounded bg-transparent p-1 text-[13px] text-gray-900 outline-none dark:text-amber-50"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) (e.target as HTMLTextAreaElement).blur();
        }}
      />
    </div>
  );
}
