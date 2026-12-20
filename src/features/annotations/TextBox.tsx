/** Zone de texte posée sur la page, modifiable sur place. */
import { useEffect, useRef } from "react";
import { getTab, useApp } from "../../state/store";
import type { TextAnnotation } from "../../state/types";
import { CSS_FONT, LINE_HEIGHT, TEXT_PADDING, wrapText } from "../export/text";
import { deleteAnnotations, updateAnnotations } from "./actions";
import { MIN_ANSWER_SIZE, withAnswerSize } from "../fill/answers";
import { textBoxStyle } from "./render";

export function TextBox({ tabId, a, editing, label, placeholder }: { tabId: string; a: TextAnnotation; editing: boolean; label: string; placeholder: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // Texte d'origine sur une ligne (outil « Modifier le texte ») : la boîte s'élargit en saisie.
  const singleLine = a.cover && a.rotation === 0 && !a.text.includes("\n") && a.rect.h <= a.size * LINE_HEIGHT * 1.6 + 2 * TEXT_PADDING;
  // Saisie en cours (texte et taille nécessaire), relevée à chaque frappe : l'édition peut se
  // terminer sans « blur » (clic ailleurs avec un outil, changement d'outil), et React remplace
  // alors le contenu du bloc avant qu'on puisse le relire.
  const draft = useRef<{ text: string; h: number; w: number } | null>(null);
  const pending = useRef(false);
  const live = useRef(false);

  /** Réponse sur une fiche : la taille diminue pour que le texte tienne à sa place. */
  const oneLine = a.blank?.lines === 1 && !a.blank.room && a.size > MIN_ANSWER_SIZE;
  const fit = (el: HTMLElement) => {
    if (!a.blank) return;
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx) ctx.font = `${a.italic ? "italic " : ""}${a.bold ? "bold " : ""}100px ${CSS_FONT[a.font]}`;
    const { lines, room } = a.blank;
    const inner = a.rect.w - 2 * TEXT_PADDING - 0.5;
    const width = (text: string) => (ctx ? ctx.measureText(text).width / 100 : 0);
    const text = (el.innerText ?? "").replace(/\n$/, "");
    // Dans une case, plusieurs lignes un peu plus petites se lisent mieux qu'une seule minuscule.
    const height = (s: number) => wrapText(text, inner, (x) => width(x) * s).length * s * LINE_HEIGHT + 2 * TEXT_PADDING;
    let size = a.blank.size;
    for (; size > MIN_ANSWER_SIZE; size -= 0.5) {
      el.style.fontSize = `${size}px`;
      // Même largeur que dans le PDF, où le texte passerait sinon à la ligne.
      if (room ? height(size) <= room : lines === 1 ? Math.max(...text.split("\n").map(width)) * size <= inner : el.scrollHeight <= a.rect.h + 1) break;
    }
    el.style.fontSize = `${size}px`;
    const h = room ? Math.max(height(size), LINE_HEIGHT * size + 2 * TEXT_PADDING) : undefined;
    if (size !== a.size || (h && Math.abs(h - a.rect.h) > 0.1)) updateAnnotations(tabId, [a.id], (x) => (x.type === "text" ? withAnswerSize(x, size, h) : x), `answer:${a.id}`);
  };

  const measure = () => {
    const el = ref.current;
    if (!el) return;
    fit(el);
    draft.current = { text: (el.innerText ?? "").replace(/\n$/, ""), h: el.scrollHeight, w: singleLine ? el.scrollWidth + 2 : 0 };
  };

  const commit = (fromDom: boolean) => {
    if (!pending.current) return;
    pending.current = false;
    if (fromDom) measure();
    if (useApp.getState().editingId === a.id) useApp.setState({ editingId: null });
    const current = getTab(tabId)?.model.annotations.find((x) => x.id === a.id);
    if (!current || current.type !== "text") return;
    const d = draft.current ?? { text: current.text, h: 0, w: 0 };
    if (!d.text.trim() && !current.cover) {
      deleteAnnotations(tabId, [a.id]);
      return;
    }
    // Agrandit la boîte si le texte dépasse.
    updateAnnotations(tabId, [a.id], (x) =>
      x.type === "text"
        ? x.text === d.text && x.rect.w >= d.w && x.rect.h >= d.h
          ? x
          : { ...x, text: d.text, rect: { ...x.rect, w: Math.max(x.rect.w, d.w), h: Math.max(x.rect.h, d.h) }, modifiedAt: Date.now() }
        : x,
    );
  };

  useEffect(() => {
    const el = ref.current;
    if (!el || !editing) return;
    pending.current = true;
    live.current = true;
    draft.current = null;
    el.textContent = a.text;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    if (a.text) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    return () => {
      // Fin d'édition sans « blur » : on valide la saisie relevée. Le délai laisse passer le
      // double montage du mode strict de React, qui ne termine pas l'édition.
      live.current = false;
      queueMicrotask(() => {
        if (!live.current) commit(false);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  return (
    <div
      ref={ref}
      className="annotation-text"
      role={editing ? "textbox" : undefined}
      aria-multiline={editing ? true : undefined}
      aria-label={label}
      data-placeholder={placeholder}
      contentEditable={editing ? "true" : undefined}
      suppressContentEditableWarning
      spellCheck={editing}
      style={{
        ...textBoxStyle(a),
        pointerEvents: editing ? "auto" : "none",
        minHeight: a.rect.h,
        height: editing ? "auto" : a.rect.h,
        ...(oneLine ? { whiteSpace: "pre" } : null),
        ...(editing && singleLine ? { width: "auto", minWidth: a.rect.w, whiteSpace: "pre" } : null),
      }}
      onBlur={editing ? () => commit(true) : undefined}
      onInput={editing ? measure : undefined}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          (e.target as HTMLElement).blur();
        }
      }}
      onPaste={(e) => {
        // Texte brut uniquement.
        e.preventDefault();
        document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
      }}
    >
      {editing ? undefined : a.text}
    </div>
  );
}
