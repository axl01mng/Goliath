/**
 * Barres flottantes : commandes du mode lecture (interface masquée) et de la lecture à voix
 * haute (pause, arrêt).
 */
import { ChevronDown, ChevronUp, Maximize2, MoveHorizontal, Pause, Play, Square, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { usePrefs } from "../state/prefs";
import { useApp } from "../state/store";
import type { Tab } from "../state/types";
import { cx, IconButton } from "../components/ui";
import { runCommand } from "../features/system/commands";
import { shortcutLabel } from "../features/system/shortcuts";

/** Délai avant de masquer la barre du mode lecture quand la souris ne bouge plus. */
const IDLE_MS = 2500;

export function ReadModeBar({ tab }: { tab: Tab }) {
  const t = useT();
  const [visible, setVisible] = useState(true);
  const hovered = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const show = () => {
      setVisible(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        if (!hovered.current && !document.activeElement?.closest(".read-mode-bar")) setVisible(false);
      }, IDLE_MS);
    };
    show();
    window.addEventListener("pointermove", show);
    window.addEventListener("keydown", show);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("pointermove", show);
      window.removeEventListener("keydown", show);
    };
  }, []);

  const easyRead = useApp((s) => s.easyRead);
  const easySize = usePrefs((s) => s.easyRead.size);
  const count = tab.model.pages.length;
  return (
    <div
      role="toolbar"
      aria-label={t("view.readMode")}
      onPointerEnter={() => (hovered.current = true)}
      onPointerLeave={() => (hovered.current = false)}
      className={cx(
        "read-mode-bar fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-[var(--panel-border)] bg-[var(--panel-bg)]/95 px-1.5 py-1 shadow-xl backdrop-blur transition-opacity duration-300",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <IconButton label={t("toolbar.prevPage")} shortcut={shortcutLabel("prev_page")} onClick={() => runCommand("prev_page")} disabled={tab.view.page <= 0}>
        <ChevronUp size={17} />
      </IconButton>
      <span className="min-w-[64px] text-center text-[12.5px] tabular-nums">
        {Math.min(tab.view.page + 1, count)} / {count}
      </span>
      <IconButton label={t("toolbar.nextPage")} shortcut={shortcutLabel("next_page")} onClick={() => runCommand("next_page")} disabled={tab.view.page >= count - 1}>
        <ChevronDown size={17} />
      </IconButton>
      <div className="mx-1 h-5 w-px bg-[var(--panel-border)]" />
      <IconButton label={t("toolbar.zoomOut")} shortcut={shortcutLabel("zoom_out")} onClick={() => runCommand("zoom_out")}>
        <ZoomOut size={17} />
      </IconButton>
      <span className="min-w-[44px] text-center text-[12.5px] tabular-nums">{easyRead ? easySize : `${Math.round(tab.view.zoom * 100)} %`}</span>
      <IconButton label={t("toolbar.zoomIn")} shortcut={shortcutLabel("zoom_in")} onClick={() => runCommand("zoom_in")}>
        <ZoomIn size={17} />
      </IconButton>
      {!easyRead && (
        <>
          <IconButton label={t("toolbar.fitWidth")} active={tab.view.fit === "width"} onClick={() => runCommand("fit_width")}>
            <MoveHorizontal size={17} />
          </IconButton>
          <IconButton label={t("toolbar.fitPage")} active={tab.view.fit === "page"} onClick={() => runCommand("fit_page")}>
            <Maximize2 size={17} />
          </IconButton>
        </>
      )}
      <div className="mx-1 h-5 w-px bg-[var(--panel-border)]" />
      <IconButton label={t("view.exitReadMode")} shortcut={shortcutLabel("escape")} onClick={() => useApp.setState({ readMode: false })}>
        <X size={17} />
      </IconButton>
    </div>
  );
}

export function ReadAloudBar() {
  const t = useT();
  const reading = useApp((s) => s.reading);
  if (!reading) return null;
  return (
    <div
      role="status"
      aria-label={t("speech.title")}
      className="fade-in fixed right-5 bottom-5 z-40 flex items-center gap-1 rounded-xl border border-[var(--panel-border)] bg-[var(--panel-bg)] py-1 pr-1 pl-3 shadow-xl"
    >
      <span className="mr-1 text-[12.5px]">{t(reading.paused ? "speech.paused" : "speech.reading", { n: reading.page + 1 })}</span>
      <IconButton label={t(reading.paused ? "speech.resume" : "speech.pause")} shortcut={shortcutLabel("read_pause")} onClick={() => runCommand("read_pause")}>
        {reading.paused ? <Play size={16} /> : <Pause size={16} />}
      </IconButton>
      <IconButton label={t("speech.stop")} shortcut={shortcutLabel("read_stop")} onClick={() => runCommand("read_stop")}>
        <Square size={15} />
      </IconButton>
    </div>
  );
}
