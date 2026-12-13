/**
 * Mises à jour automatiques (plugin updater de Tauri). Seule la vérification de version
 * contacte le serveur de mises à jour configuré ; aucun document n'est envoyé.
 */
import { t } from "../../i18n";
import { isTauri } from "../../lib/platform";
import { usePrefs } from "../../state/prefs";
import { toast, useApp } from "../../state/store";
import { backend } from "./backend";

type Update = Awaited<ReturnType<typeof import("@tauri-apps/plugin-updater").check>>;

let pending: NonNullable<Update> | null = null;

export async function checkForUpdates(manual: boolean) {
  if (!isTauri()) return;
  if (!(await backend.updaterConfigured())) {
    if (manual) toast("info", t("update.notConfigured"));
    return;
  }
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      if (manual) toast("success", t("update.upToDate"));
      return;
    }
    pending = update;
    useApp.getState().openDialog({ type: "update", version: update.version, notes: update.body ?? undefined });
  } catch (err) {
    if (manual) toast("error", t("update.failed", { message: err instanceof Error ? err.message : String(err) }));
    else console.warn("Recherche de mises à jour impossible", err);
  }
}

/** Télécharge et installe la mise à jour, puis redémarre. */
export async function installUpdate(onProgress: (percent: number) => void) {
  if (!pending) return;
  let total = 0;
  let received = 0;
  await pending.downloadAndInstall((event) => {
    if (event.event === "Started") total = event.data.contentLength ?? 0;
    else if (event.event === "Progress") {
      received += event.data.chunkLength;
      if (total) onProgress(Math.round((received / total) * 100));
    }
  });
  await backend.restartApp();
}

export function startAutoUpdateCheck() {
  if (!usePrefs.getState().autoUpdate) return;
  setTimeout(() => void checkForUpdates(false), 8000);
}
