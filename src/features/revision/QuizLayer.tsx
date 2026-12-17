/** Caches posés sur les passages surlignés d'une page, et barre pour les montrer un par un. */
import { ChevronLeft, Eye, EyeOff, X } from "lucide-react";
import { useEffect } from "react";
import { useT } from "../../i18n";
import { baseToDisplay, CSS_UNITS, rectFromPoints } from "../../lib/geometry";
import { useApp } from "../../state/store";
import type { PageModel } from "../../state/types";
import { Button, cx, IconButton } from "../../components/ui";
import { isTextInput } from "../system/commands";
import { quizAll, quizBack, quizNext, stopQuiz, togglePassage, useQuiz } from "./quiz";

export function QuizLayer({ tabId, page, zoom }: { tabId: string; page: PageModel; zoom: number }) {
  const t = useT();
  const quiz = useQuiz((s) => (s.quiz?.tabId === tabId ? s.quiz : null));
  if (!quiz) return null;
  const s = zoom * CSS_UNITS;
  return (
    <div className="quiz-layer">
      {quiz.passages.map((p, n) => {
        if (p.pageId !== page.id) return null;
        const shown = quiz.shown.has(p.id);
        return p.rects.map((r, i) => {
          const corner = (x: number, y: number) => baseToDisplay({ x, y }, page.width, page.height, page.rotation);
          const box = rectFromPoints(corner(r.x - 1, r.y - 1), corner(r.x + r.w + 1, r.y + r.h + 1));
          return (
            <button
              key={`${p.id}-${i}`}
              type="button"
              data-quiz={p.id}
              tabIndex={i ? -1 : 0}
              aria-hidden={i > 0 || undefined}
              aria-label={t(shown ? "quiz.hideOne" : "quiz.showOne", { n: n + 1 })}
              className={cx("quiz-mask", shown && "shown", n === quiz.current && "current")}
              style={{ left: box.x * s, top: box.y * s, width: box.w * s, height: box.h * s, background: shown ? undefined : p.color }}
              onClick={() => togglePassage(p.id)}
            />
          );
        });
      })}
    </div>
  );
}

export function QuizBar({ tabId, raised }: { tabId: string; raised: boolean }) {
  const t = useT();
  const quiz = useQuiz((s) => (s.quiz?.tabId === tabId ? s.quiz : null));
  const active = !!quiz;

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as Element | null;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTextInput(target) || useApp.getState().dialog) return;
      // Un bouton garde sa touche Espace, sauf un cache : Espace fait toujours avancer.
      if (target?.closest("button, select, a") && !target.closest(".quiz-mask")) return;
      if (e.key === " " && !e.shiftKey) quizNext();
      else if (e.key === "Backspace" || (e.key === " " && e.shiftKey)) quizBack();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  if (!quiz) return null;
  const total = quiz.passages.length;
  const seen = quiz.passages.filter((p) => quiz.shown.has(p.id)).length;
  const here = quiz.passages[quiz.current];
  const done = seen === total;
  return (
    <div
      role="toolbar"
      aria-label={t("quiz.title")}
      className={cx(
        "fade-in fixed left-1/2 z-40 flex -translate-x-1/2 items-center gap-1.5 rounded-xl border border-[var(--panel-border)] bg-[var(--panel-bg)] py-1.5 pr-1.5 pl-3.5 shadow-xl",
        raised ? "bottom-20" : "bottom-5",
      )}
    >
      <span role="status" className="min-w-[104px] text-[12.5px] whitespace-nowrap tabular-nums">{done ? t("quiz.done", { n: total }) : t("quiz.seen", { i: seen, n: total })}</span>
      <IconButton label={t("quiz.back")} shortcut={t("quiz.backKey")} disabled={quiz.current <= 0} onClick={quizBack}>
        <ChevronLeft size={17} />
      </IconButton>
      <Button variant="primary" disabled={done} title={t("quiz.space")} onClick={quizNext}>
        {t(here && !quiz.shown.has(here.id) ? "quiz.show" : "quiz.next")}
      </Button>
      <IconButton label={t("quiz.showAll")} disabled={done} onClick={() => quizAll(true)}>
        <Eye size={17} />
      </IconButton>
      <IconButton label={t("quiz.hideAll")} disabled={!seen} onClick={() => quizAll(false)}>
        <EyeOff size={17} />
      </IconButton>
      <IconButton label={t("quiz.quit")} onClick={stopQuiz}>
        <X size={17} />
      </IconButton>
    </div>
  );
}
