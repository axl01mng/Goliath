/**
 * Stylet et écran tactile. Dès qu'un stylet a servi, les doigts et la paume ne dessinent plus : ils
 * font défiler la page. Pendant que le stylet est proche de l'écran, ils sont ignorés.
 */
import { usePrefs } from "../../state/prefs";

const AWAY_MS = 700;

let seen = false;
let near = false;
let pressed = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function show() {
  const root = document.documentElement;
  const state = seen && usePrefs.getState().palmRejection ? (near ? "near" : "away") : "";
  if (state) root.dataset.pen = state;
  else delete root.dataset.pen;
}

function onPointer(e: PointerEvent) {
  if (e.pointerType !== "pen") return;
  if (e.type === "pointerdown") pressed = true;
  if (e.type === "pointerup" || e.type === "pointercancel") pressed = false;
  const changed = !seen || !near;
  seen = near = true;
  if (changed) show();
  clearTimeout(timer);
  timer = setTimeout(function away() {
    // Stylet posé sans bouger : il n'envoie plus rien, mais il est toujours là.
    if (pressed) timer = setTimeout(away, AWAY_MS);
    else {
      near = false;
      show();
    }
  }, AWAY_MS);
}

/** Suit le stylet dans toute la fenêtre. */
export function startPenTracking(): () => void {
  const types = ["pointermove", "pointerdown", "pointerup", "pointercancel"] as const;
  for (const type of types) window.addEventListener(type, onPointer, { capture: true, passive: true });
  const off = usePrefs.subscribe((a, b) => {
    if (a.palmRejection !== b.palmRejection) show();
  });
  return () => {
    for (const type of types) window.removeEventListener(type, onPointer, { capture: true });
    off();
    clearTimeout(timer);
  };
}

/** Contact tactile à ignorer pour le dessin : stylet en service, ou appui large comme une paume. */
export function isPalm(e: Pick<PointerEvent, "pointerType" | "width" | "height">): boolean {
  if (e.pointerType !== "touch" || !usePrefs.getState().palmRejection) return false;
  return seen || Math.max(e.width, e.height) > 60;
}

/** Bout « gomme » d'un stylet retourné. */
export const isEraserEnd = (e: Pick<PointerEvent, "pointerType" | "button" | "buttons">) => e.pointerType === "pen" && (e.button === 5 || (e.buttons & 32) !== 0);

/** Oublie le stylet (tests). */
export function resetPen() {
  seen = near = pressed = false;
  clearTimeout(timer);
}
