/**
 * Intégration au système : événements envoyés par Rust (menu, fichiers ouverts ou déposés,
 * demande de fermeture), titre de la fenêtre, thème, langue, récupération après plantage.
 */
import { create } from "zustand";
import { t } from "../../i18n";
import { bootParams, isTauri } from "../../lib/platform";
import { usePrefs } from "../../state/prefs";
import { activeTab, isDirty, useApp } from "../../state/store";
import { startPenTracking } from "../annotations/pen";
import { startClassTracking } from "../grading/classActions";
import { openPhotos } from "../photos/open";
import { ensure } from "../security/access";
import { flushAll, recoverableSessions, restoreSession, startAutosave } from "./autosave";
import { backend, registerDroppedFiles, type RecentFile } from "./backend";
import { runCommand } from "./commands";
import { discardTab, openPaths } from "./documents";
import { saveAll } from "./save";
import { handleKeyDown } from "./shortcuts";
import { startAutoUpdateCheck } from "./updater";

// ---------------------------------------------------------------------------------------------
// Fichiers récents (écran d'accueil)
// ---------------------------------------------------------------------------------------------

interface RecentStore {
  files: RecentFile[];
  refresh: () => Promise<void>;
}

export const useRecent = create<RecentStore>((set) => ({
  files: [],
  refresh: async () => {
    try {
      set({ files: await backend.recentList() });
    } catch {
      /* liste facultative */
    }
  },
}));

// ---------------------------------------------------------------------------------------------
// Thème et langue
// ---------------------------------------------------------------------------------------------

const darkQuery = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null;

function applyTheme() {
  const pref = usePrefs.getState().theme;
  const dark = pref === "dark" || (pref === "system" && !!darkQuery?.matches);
  document.documentElement.classList.toggle("dark", dark);
  if (isTauri()) {
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(pref === "system" ? null : pref))
      .catch(() => undefined);
  }
}

function applyLanguage() {
  const lang = usePrefs.getState().language;
  document.documentElement.lang = lang;
  void backend.setLanguage(lang).catch(() => undefined);
}

// ---------------------------------------------------------------------------------------------
// Titre de la fenêtre
// ---------------------------------------------------------------------------------------------

let lastTitle = "";

function updateTitle() {
  const tab = activeTab();
  const title = tab ? `${isDirty(tab) && tab.status === "ready" ? "● " : ""}${tab.title} — Goliath` : "Goliath";
  if (title === lastTitle) return;
  lastTitle = title;
  document.title = title;
  if (isTauri()) {
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().setTitle(title))
      .catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------------------------
// Fermeture
// ---------------------------------------------------------------------------------------------

export function dirtyTabs() {
  return useApp.getState().tabs.filter((tab) => tab.status === "ready" && isDirty(tab));
}

/** Ferme la fenêtre sans autre question (après confirmation éventuelle). */
export async function closeWindowNow() {
  for (const tab of useApp.getState().tabs) await discardTab(tab.id);
  if (isTauri()) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().destroy();
  } else {
    window.close();
  }
}

/** Demande de fermeture de la fenêtre (bouton, menu, raccourci). */
export async function requestCloseWindow() {
  if (dirtyTabs().length) useApp.getState().openDialog({ type: "closeWindow", quitting: false });
  else await closeWindowNow();
}

/** Choix de l'utilisateur dans la confirmation de fermeture. */
export async function resolveCloseWindow(choice: "save" | "discard" | "cancel", quitting: boolean) {
  useApp.getState().closeDialog();
  if (choice === "cancel") {
    if (quitting) await backend.cancelQuit();
    return;
  }
  if (choice === "save") {
    const ok = await saveAll(dirtyTabs().map((tab) => tab.id));
    if (!ok) {
      if (quitting) await backend.cancelQuit();
      return;
    }
  }
  await closeWindowNow();
}

// ---------------------------------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------------------------------

async function openLaunchFiles() {
  const paths = await backend.takeLaunchFiles().catch(() => [] as string[]);
  if (paths.length) await openPaths(paths);
}

async function offerRecovery() {
  const sessions = await recoverableSessions();
  if (sessions.length) useApp.getState().openDialog({ type: "recovery", sessions });
}

export async function startIntegration(): Promise<() => void> {
  const cleanups: (() => void)[] = [];
  // Copie du texte d'une page (clavier, menu, clic droit) : refusée si l'auteur ne la permet pas.
  const onCopy = (e: ClipboardEvent) => {
    const node = document.getSelection()?.anchorNode;
    const el = node instanceof Element ? node : node?.parentElement;
    const tab = activeTab();
    if (tab && el?.closest(".textLayer") && !ensure(tab, "copy")) e.preventDefault();
  };
  document.addEventListener("copy", onCopy);
  document.addEventListener("cut", onCopy);
  cleanups.push(() => {
    document.removeEventListener("copy", onCopy);
    document.removeEventListener("cut", onCopy);
  });
  // Interface (re)démarrée sans onglet : les sessions que cette fenêtre réservait sont orphelines.
  await backend.autosave.releaseWindow().catch(() => undefined);

  applyTheme();
  applyLanguage();
  const onScheme = () => applyTheme();
  darkQuery?.addEventListener("change", onScheme);
  cleanups.push(() => darkQuery?.removeEventListener("change", onScheme));
  cleanups.push(
    usePrefs.subscribe((state, prev) => {
      if (state.theme !== prev.theme) applyTheme();
      if (state.language !== prev.language) {
        applyLanguage();
        lastTitle = "";
        updateTitle();
      }
    }),
  );

  updateTitle();
  cleanups.push(useApp.subscribe(updateTitle));
  cleanups.push(startAutosave());
  cleanups.push(startPenTracking());
  cleanups.push(startClassTracking());

  window.addEventListener("keydown", handleKeyDown, { capture: true });
  cleanups.push(() => window.removeEventListener("keydown", handleKeyDown, { capture: true }));

  // Menu contextuel du navigateur (Recharger, Inspecter…) : désactivé hors champs de saisie.
  const onContextMenu = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    if (!target.closest("input, textarea, [contenteditable='true'], .textLayer")) e.preventDefault();
  };
  window.addEventListener("contextmenu", onContextMenu);
  cleanups.push(() => window.removeEventListener("contextmenu", onContextMenu));

  void useRecent.getState().refresh();

  if (isTauri()) {
    const { listen } = await import("@tauri-apps/api/event");
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    const win = getCurrentWindow();
    const unlisteners = await Promise.all([
      win.listen<string>("menu", (e) => runCommand(e.payload, "menu")),
      win.listen<string[]>("files-dropped", (e) => void openPaths(e.payload)),
      win.listen<string[]>("images-dropped", (e) => openPhotos(e.payload)),
      win.listen<string[]>("open-paths", (e) => void openPaths(e.payload)),
      win.listen("launch-files", () => void openLaunchFiles()),
      win.listen("quit-requested", () => {
        if (dirtyTabs().length) useApp.getState().openDialog({ type: "closeWindow", quitting: true });
        else void closeWindowNow();
      }),
      listen("recent-changed", () => void useRecent.getState().refresh()),
      win.onCloseRequested(async (event) => {
        await flushAll();
        if (dirtyTabs().length) {
          event.preventDefault();
          useApp.getState().openDialog({ type: "closeWindow", quitting: false });
          return;
        }
        for (const tab of useApp.getState().tabs) await discardTab(tab.id);
      }),
      getCurrentWebview().onDragDropEvent((e) => {
        const type = e.payload.type;
        if (type === "enter" || type === "over") {
          if (!useApp.getState().dragOver) useApp.setState({ dragOver: true });
        } else {
          useApp.setState({ dragOver: false });
        }
      }),
    ]);
    cleanups.push(() => unlisteners.forEach((u) => u()));
  } else {
    // Navigateur : glisser-déposer HTML5.
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      if (!useApp.getState().dragOver) useApp.setState({ dragOver: true });
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.relatedTarget) useApp.setState({ dragOver: false });
    };
    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      useApp.setState({ dragOver: false });
      const { pdfs, images } = await registerDroppedFiles([...(e.dataTransfer?.files ?? [])]);
      await openPaths(pdfs);
      if (images.length) openPhotos(images);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    cleanups.push(() => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    });
  }

  // Fenêtre détachée : reprend la session transmise ; fenêtre principale : récupération.
  const boot = bootParams();
  if (boot.session) {
    const ok = await restoreSession(boot.session);
    if (!ok) useApp.getState().pushToast({ kind: "error", message: t("error.generic", { message: boot.session }) });
  } else if (isTauri()) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    if (getCurrentWindow().label === "main") await offerRecovery();
  }
  await openLaunchFiles();
  startAutoUpdateCheck();

  return () => cleanups.forEach((fn) => fn());
}
