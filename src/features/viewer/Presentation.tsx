/** Mode présentation : plein écran, une page à la fois sur fond noir. */
import { X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { CSS_UNITS, rotatedSize } from "../../lib/geometry";
import { togglePresentation } from "../system/commands";
import type { Tab } from "../../state/types";
import { PageView } from "./PageView";
import { goToPage } from "./viewerEvents";

export function Presentation({ tab }: { tab: Tab }) {
  const t = useT();
  const count = tab.model.pages.length;
  const [index, setIndex] = useState(() => Math.min(tab.view.page, count - 1));
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [hint, setHint] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const indexRef = useRef(index);
  indexRef.current = index;

  const go = useCallback((delta: number | "first" | "last") => {
    setIndex((i) => {
      if (delta === "first") return 0;
      if (delta === "last") return count - 1;
      return Math.max(0, Math.min(count - 1, i + delta));
    });
  }, [count]);

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    const timer = setTimeout(() => setHint(false), 3500);
    rootRef.current?.focus();
    return () => {
      window.removeEventListener("resize", onResize);
      clearTimeout(timer);
      // En quittant, la vue normale revient sur la page présentée.
      goToPage({ tabId: tab.id, page: indexRef.current });
    };
  }, [tab.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const keys: Record<string, number | "first" | "last"> = {
        ArrowRight: 1,
        ArrowDown: 1,
        PageDown: 1,
        " ": 1,
        Enter: 1,
        ArrowLeft: -1,
        ArrowUp: -1,
        PageUp: -1,
        Backspace: -1,
        Home: "first",
        End: "last",
      };
      const delta = keys[e.key];
      if (delta === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      go(e.shiftKey && e.key === " " ? -1 : delta);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  // Si des pages disparaissent (annulation), l'index reste valide.
  useLayoutEffect(() => {
    if (index > count - 1) setIndex(Math.max(0, count - 1));
  }, [count, index]);

  const page = tab.model.pages[index];
  if (!page) return null;
  const rotated = rotatedSize(page.width, page.height, page.rotation);
  const zoom = Math.min(size.w / (rotated.w * CSS_UNITS), size.h / (rotated.h * CSS_UNITS));
  const width = Math.round(rotated.w * zoom * CSS_UNITS);
  const height = Math.round(rotated.h * zoom * CSS_UNITS);
  const box = { top: Math.round((size.h - height) / 2), left: Math.round((size.w - width) / 2), width, height };

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={t("toolbar.presentation")}
      className="presentation fixed inset-0 z-[60] overflow-hidden bg-black outline-none select-none"
      onClick={(e) => {
        if ((e.target as Element).closest("button")) return;
        go(e.clientX < size.w / 4 ? -1 : 1);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        go(-1);
      }}
      onWheel={(e) => {
        if (Math.abs(e.deltaY) > 20) go(e.deltaY > 0 ? 1 : -1);
      }}
    >
      <PageView key={page.id} tabId={tab.id} page={page} pageIndex={index} box={box} zoom={zoom} interactive={false} showForms={false} />
      <div className="group absolute top-0 right-0 p-3">
        <button
          type="button"
          aria-label={t("presentation.exit")}
          title={t("presentation.exit")}
          onClick={() => void togglePresentation(false)}
          className="rounded-full bg-black/60 p-2 text-white opacity-40 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
        >
          <X size={20} />
        </button>
      </div>
      <div aria-live="polite" className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-[12px] text-white shadow">
        {hint ? `${t("presentation.hint")} — ` : ""}
        {t("status.page", { i: index + 1, n: count })}
      </div>
    </div>
  );
}
