/** Endroits à compléter, montrés sur la page quand l'outil est actif. */
import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { CSS_UNITS } from "../../lib/geometry";
import { getTab, useApp } from "../../state/store";
import type { PageModel } from "../../state/types";
import { cx } from "../../components/ui";
import { answerAt, blankZone } from "./answers";
import type { Blank } from "./blanks";
import { openBlank, pageBlanks, stepBlank } from "./session";

export function FillLayer({ tabId, page, zoom }: { tabId: string; page: PageModel; zoom: number }) {
  const t = useT();
  const [blanks, setBlanks] = useState<Blank[] | null>(null);
  const annotations = useApp((s) => s.tabs.find((tab) => tab.id === tabId)?.model.annotations) ?? [];
  const editingId = useApp((s) => s.editingId);

  useEffect(() => {
    let alive = true;
    setBlanks(null);
    void pageBlanks(tabId, page).then((found) => alive && setBlanks(found));
    return () => {
      alive = false;
    };
  }, [tabId, page]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "Tab" && e.key !== "Enter") || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const { editingId: id } = useApp.getState();
      const a = id && getTab(tabId)?.model.annotations.find((x) => x.id === id);
      if (!a || a.type !== "text" || a.pageId !== page.id || !a.blank) return;
      // Sur plusieurs lignes, Entrée passe à la ligne.
      if (e.key === "Enter" && (a.blank.lines > 1 || e.shiftKey)) return;
      e.preventDefault();
      e.stopPropagation();
      void stepBlank(tabId, page, e.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [tabId, page]);

  if (!blanks) return null;
  const s = zoom * CSS_UNITS;
  return (
    <div className="fill-layer" data-empty={blanks.length === 0 || undefined}>
      {blanks.length === 0 && (
        <p role="status" className="fill-none">
          {t("fill.none")}
        </p>
      )}
      {blanks.map((b, i) => {
        const z = blankZone(b);
        const answer = answerAt(annotations, page, b);
        return (
          <button
            key={i}
            type="button"
            data-blank={i}
            aria-label={t(b.kind === "check" ? "fill.check" : "fill.blank", { n: i + 1 })}
            aria-pressed={b.kind === "check" ? !!answer : undefined}
            className={cx("fill-blank", b.kind, answer && "done", !!answer && answer.id === editingId && "busy")}
            style={{ left: z.x * s, top: z.y * s, width: z.w * s, height: z.h * s }}
            onPointerDown={(e) => {
              // Le focus reste à la réponse que l'on ouvre.
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={() => openBlank(tabId, page, b)}
          />
        );
      })}
    </div>
  );
}
