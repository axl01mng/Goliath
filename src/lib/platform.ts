/** Détection de l'environnement : application Tauri ou simple navigateur (développement). */
export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
export const isMac = /Mac|iPhone|iPad/.test(ua);
export const isWindows = /Windows/.test(ua);

/** Vrai si la touche « commande » du système est enfoncée (Cmd sur macOS, Ctrl ailleurs). */
export const hasMod = (e: { metaKey: boolean; ctrlKey: boolean }) => (isMac ? e.metaKey : e.ctrlKey);

/** Paramètres transmis par Rust à une fenêtre détachée. */
export interface BootParams {
  session?: string | null;
}

export function bootParams(): BootParams {
  const w = window as unknown as { __GOLIATH_BOOT__?: BootParams };
  return w.__GOLIATH_BOOT__ ?? {};
}
