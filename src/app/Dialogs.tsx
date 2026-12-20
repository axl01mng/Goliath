/**
 * Boîtes de dialogue de l'application : préférences, à propos, raccourcis, récupération après
 * plantage, confirmation de fermeture et mise à jour. `DialogHost` affiche celle qui est ouverte.
 */
import { FileText, FolderOpen, RotateCcw, X } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { formatDate, useT } from "../i18n";
import { isMac, isTauri, isWindows } from "../lib/platform";
import { usePrefs, type PageThemePref, type ScrollModePref, type SpreadModePref, type ThemePref, type ZoomPref } from "../state/prefs";
import { getTab, isDirty, useApp, type DialogState } from "../state/store";
import { Button, Dialog, Logo } from "../components/ui";
import { SignatureDialog } from "../features/annotations/SignatureDialog";
import { ExtractDialog, MergeDialog, NewDocumentDialog, SplitDialog } from "../features/pages/PageDialogs";
import { CompressDialog } from "../features/compress/CompressDialog";
import { ClassDialog } from "../features/grading/ClassDialog";
import { StackDialog } from "../features/grading/StackDialog";
import { CardsDialog } from "../features/cards/CardsDialog";
import { QcmDialog } from "../features/qcm/QcmDialog";
import { QcmGradeDialog } from "../features/qcm/QcmGradeDialog";
import { RevisionDialog } from "../features/revision/RevisionDialog";
import { DecorDialog } from "../features/decor/DecorDialog";
import { OcrDialog } from "../features/ocr/OcrDialog";
import { PhotosDialog } from "../features/photos/PhotosDialog";
import { ProtectDialog, UnlockDialog } from "../features/security/SecurityDialogs";
import { restoreSession } from "../features/system/autosave";
import { backend, type AppPaths } from "../features/system/backend";
import { discardTab } from "../features/system/documents";
import { dirtyTabs, resolveCloseWindow } from "../features/system/integration";
import { saveTab } from "../features/system/save";
import { formatKeys, groupLabel, SHORTCUTS, type ShortcutGroup } from "../features/system/shortcuts";
import { installUpdate } from "../features/system/updater";
import { pdfjsVersion } from "../features/viewer/pdfjs";
import { DocPropertiesDialog, OpenLinkDialog } from "../features/viewer/ViewerDialogs";
import { PrintOptionsDialog } from "../features/export/PrintOptionsDialog";
import { CompareDialog } from "../features/compare/CompareDialog";
import { RedactApplyDialog, RedactResultDialog, RedactSearchDialog } from "../features/redact/RedactDialogs";
import { localVoices } from "../features/viewer/readAloud";
import { CommandPalette } from "../features/palette/CommandPalette";

/** L'éditeur d'équations est lourd : il n'est chargé que si on l'ouvre. */
const MathDialog = lazy(() => import("../features/math/MathDialog"));

const close = () => useApp.getState().closeDialog();

const fieldClass = "h-8 rounded-md border border-[var(--panel-border)] bg-[var(--app-bg)] px-2 text-[13px]";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-5 last:mb-0">
      <h3 className="mb-2.5 text-[12px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">{title}</h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <label htmlFor={htmlFor} className="shrink-0">
        {label}
      </label>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Préférences
// ---------------------------------------------------------------------------------------------

const ZOOM_CHOICES: ZoomPref[] = ["width", "page", 0.5, 0.75, 1, 1.25, 1.5, 2];

function PrefsDialog() {
  const t = useT();
  const prefs = usePrefs();
  const [paths, setPaths] = useState<AppPaths | null>(null);

  useEffect(() => {
    void backend.appPaths().then(setPaths).catch(() => setPaths(null));
  }, []);

  const chooseFolder = async () => {
    const dir = await backend.pickFolderDialog(t("prefs.folder"), prefs.saveFolder ?? paths?.defaultDocumentsDir ?? null);
    if (dir) prefs.set({ saveFolder: dir });
  };

  return (
    <Dialog title={t("prefs.title")} onClose={close} width="w-[560px]" footer={<Button variant="primary" onClick={close}>{t("prefs.close")}</Button>}>
      <Section title={t("prefs.appearance")}>
        <Row label={t("prefs.theme")} htmlFor="pref-theme">
          <select id="pref-theme" className={fieldClass} value={prefs.theme} onChange={(e) => prefs.set({ theme: e.target.value as ThemePref })}>
            <option value="system">{t("prefs.theme.system")}</option>
            <option value="light">{t("prefs.theme.light")}</option>
            <option value="dark">{t("prefs.theme.dark")}</option>
          </select>
        </Row>
        <Row label={t("prefs.language")} htmlFor="pref-lang">
          <select id="pref-lang" className={fieldClass} value={prefs.language} onChange={(e) => prefs.set({ language: e.target.value as "fr" | "en" })}>
            <option value="fr">Français</option>
            <option value="en">English</option>
          </select>
        </Row>
        <Row label={t("prefs.zoom")} htmlFor="pref-zoom">
          <select
            id="pref-zoom"
            className={fieldClass}
            value={String(prefs.defaultZoom)}
            onChange={(e) => {
              const v = e.target.value;
              prefs.set({ defaultZoom: v === "width" || v === "page" ? v : Number(v) });
            }}
          >
            {ZOOM_CHOICES.map((z) => (
              <option key={String(z)} value={String(z)}>
                {z === "width" ? t("prefs.zoom.width") : z === "page" ? t("prefs.zoom.page") : `${Math.round(z * 100)} %`}
              </option>
            ))}
          </select>
        </Row>
      </Section>

      <ReadingPrefs />

      <Section title={t("prefs.saving")}>
        <div>
          <div className="mb-1.5">{t("prefs.folder")}</div>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1 truncate rounded-md bg-[var(--app-bg)] px-2 py-1.5 text-[12.5px] text-[var(--text-muted)]" title={prefs.saveFolder ?? undefined}>
              {prefs.saveFolder ?? t("prefs.folderNone")}
            </div>
            <Button onClick={() => void chooseFolder()}>
              <FolderOpen size={14} aria-hidden="true" /> {t("prefs.folderChoose")}
            </Button>
            {prefs.saveFolder && (
              <Button variant="ghost" onClick={() => prefs.set({ saveFolder: null })}>
                <RotateCcw size={14} aria-hidden="true" /> {t("prefs.folderReset")}
              </Button>
            )}
          </div>
        </div>
        <fieldset>
          <legend className="mb-1.5">{t("prefs.flatten")}</legend>
          <label className="mb-1 flex items-center gap-2">
            <input type="radio" name="pref-flatten" className="accent-accent-600" checked={!prefs.flattenOnSave} onChange={() => prefs.set({ flattenOnSave: false })} />
            {t("prefs.flatten.keep")}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="pref-flatten" className="accent-accent-600" checked={prefs.flattenOnSave} onChange={() => prefs.set({ flattenOnSave: true })} />
            {t("prefs.flatten.flatten")}
          </label>
        </fieldset>
        <Row label={t("prefs.author")} htmlFor="pref-author">
          <input id="pref-author" className={`${fieldClass} w-56`} value={prefs.author} maxLength={120} onChange={(e) => prefs.set({ author: e.target.value })} />
        </Row>
        {paths && <p className="text-[12px] text-[var(--text-muted)]">{t("prefs.backupsInfo", { path: paths.backupsDir })}</p>}
      </Section>

      {isTauri() && (
        <Section title={t("prefs.updates")}>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-accent-600" checked={prefs.autoUpdate} onChange={(e) => prefs.set({ autoUpdate: e.target.checked })} />
            {t("prefs.autoUpdate")}
          </label>
        </Section>
      )}

      <Section title={t("prefs.defaultApp")}>
        {isMac ? (
          <p className="text-[12.5px] text-[var(--text-muted)]">{t("prefs.defaultAppMac")}</p>
        ) : (
          <Button disabled={!isTauri() || !isWindows} onClick={() => void backend.openDefaultAppsSettings()}>
            <FileText size={14} aria-hidden="true" /> {t("prefs.defaultAppButton")}
          </Button>
        )}
      </Section>
    </Dialog>
  );
}

/** Préférences de lecture : affichage des pages, couleurs, voix, liens approuvés. */
function ReadingPrefs() {
  const t = useT();
  const prefs = usePrefs();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    void localVoices().then(setVoices);
  }, []);
  return (
    <Section title={t("prefs.reading")}>
      <Row label={t("prefs.scrollMode")} htmlFor="pref-scroll">
        <select id="pref-scroll" className={fieldClass} value={prefs.scrollMode} onChange={(e) => prefs.set({ scrollMode: e.target.value as ScrollModePref })}>
          <option value="continuous">{t("view.scrollContinuous")}</option>
          <option value="page">{t("view.scrollPage")}</option>
        </select>
      </Row>
      <Row label={t("prefs.spreadMode")} htmlFor="pref-spread">
        <select id="pref-spread" className={fieldClass} value={prefs.spreadMode} onChange={(e) => prefs.set({ spreadMode: e.target.value as SpreadModePref })}>
          <option value="none">{t("view.spreadNone")}</option>
          <option value="pairs">{t("view.spreadPairs")}</option>
          <option value="cover">{t("view.spreadCover")}</option>
        </select>
      </Row>
      <Row label={t("prefs.pageTheme")} htmlFor="pref-page-theme">
        <select id="pref-page-theme" className={fieldClass} value={prefs.pageTheme} onChange={(e) => prefs.set({ pageTheme: e.target.value as PageThemePref })}>
          <option value="normal">{t("view.pageTheme.normal")}</option>
          <option value="sepia">{t("view.pageTheme.sepia")}</option>
          <option value="night">{t("view.pageTheme.night")}</option>
        </select>
      </Row>
      <label className="flex items-center gap-2">
        <input type="checkbox" className="accent-accent-600" checked={prefs.showGrid} onChange={(e) => prefs.set({ showGrid: e.target.checked })} />
        {t("view.grid")}
      </label>
      <Row label={t("prefs.voice")} htmlFor="pref-voice">
        <select id="pref-voice" className={`${fieldClass} max-w-[260px]`} value={prefs.speechVoice ?? ""} onChange={(e) => prefs.set({ speechVoice: e.target.value || null })} disabled={voices.length === 0}>
          <option value="">{voices.length ? t("prefs.voice.auto") : t("prefs.voice.none")}</option>
          {voices.map((v) => (
            <option key={v.name} value={v.name}>
              {v.name} ({v.lang})
            </option>
          ))}
        </select>
      </Row>
      <Row label={`${t("prefs.speechRate")} — ${Math.round(prefs.speechRate * 100)} %`} htmlFor="pref-rate">
        <input id="pref-rate" type="range" min={0.5} max={2} step={0.1} value={prefs.speechRate} onChange={(e) => prefs.set({ speechRate: Number(e.target.value) })} className="w-40 accent-accent-600" />
      </Row>
      <p className="text-[12px] text-[var(--text-muted)]">{t("prefs.voiceNote")}</p>
      {prefs.trustedLinkHosts.length > 0 && (
        <div>
          <div className="mb-1.5">{t("prefs.trustedLinks")}</div>
          <ul className="flex flex-wrap gap-1.5">
            {prefs.trustedLinkHosts.map((host) => (
              <li key={host} className="flex items-center gap-1 rounded-md bg-[var(--app-bg)] py-0.5 pr-0.5 pl-2 text-[12px]">
                {host === "mailto:" ? t("prefs.trustedMail") : host}
                <button
                  type="button"
                  aria-label={t("prefs.trustedRemove", { host })}
                  className="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                  onClick={() => prefs.set({ trustedLinkHosts: prefs.trustedLinkHosts.filter((h) => h !== host) })}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
// À propos
// ---------------------------------------------------------------------------------------------

function AboutDialog() {
  const t = useT();
  const [version, setVersion] = useState<string>("");

  useEffect(() => {
    if (!isTauri()) {
      setVersion("dev");
      return;
    }
    void import("@tauri-apps/api/app").then(({ getVersion }) => getVersion()).then(setVersion, () => setVersion("?"));
  }, []);

  return (
    <Dialog title={t("about.title")} onClose={close} width="w-[420px]" footer={<Button variant="primary" onClick={close} autoFocus>{t("about.close")}</Button>}>
      <div className="flex flex-col items-center text-center">
        <Logo size={88} />
        <div className="mt-3 text-[22px] font-bold tracking-tight">{t("app.name")}</div>
        <div className="mt-0.5 text-[var(--text-muted)]">{version && t("about.version", { version })}</div>
        <p className="mt-3 font-medium">{t("app.tagline")}</p>
        <p className="mt-2 text-[var(--text-muted)]">{t("about.description")}</p>
        <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">{t("app.offline")}</p>
        <p className="mt-3 text-[12px] text-[var(--text-muted)]">
          {t("about.credits")} PDF.js {pdfjsVersion()}.
        </p>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Raccourcis clavier
// ---------------------------------------------------------------------------------------------

const GROUPS: ShortcutGroup[] = ["files", "edit", "view", "tools", "pages", "window"];

function Keys({ spec }: { spec: string }) {
  return <kbd className="rounded border border-[var(--panel-border)] bg-[var(--app-bg)] px-1.5 py-0.5 font-mono text-[11.5px] whitespace-nowrap">{spec}</kbd>;
}

function ShortcutsDialog() {
  const t = useT();
  return (
    <Dialog title={t("shortcuts.title")} onClose={close} width="w-[720px]" footer={<Button variant="primary" onClick={close} autoFocus>{t("shortcuts.close")}</Button>}>
      <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
        {GROUPS.map((group) => (
          <section key={group}>
            <h3 className="mb-2 font-semibold">{groupLabel(group)}</h3>
            <table className="w-full text-[12.5px]">
              <tbody>
                {SHORTCUTS.filter((s) => s.group === group).map((s) => (
                  <tr key={s.id} className="border-b border-[var(--panel-border)] last:border-b-0">
                    <td className="py-1 pr-3">{t(s.label)}</td>
                    <td className="py-1 text-right">
                      <span className="inline-flex flex-wrap justify-end gap-1">
                        {s.keys.map((k) => (
                          <Keys key={k} spec={formatKeys(k)} />
                        ))}
                      </span>
                    </td>
                  </tr>
                ))}
                {group === "view" && (
                  <tr>
                    <td className="py-1 pr-3">{t("shortcuts.zoomWheel")}</td>
                    <td className="py-1 text-right">
                      <Keys spec={formatKeys("Mod+Wheel")} />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Récupération après plantage
// ---------------------------------------------------------------------------------------------

function RecoveryDialog({ dialog }: { dialog: Extract<DialogState, { type: "recovery" }> }) {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  // La liste vit dans le store : elle reste juste si une autre boîte s'ouvre par-dessus.
  const sessions = dialog.sessions;
  const [busy, setBusy] = useState<string | null>(null);
  const setSessions = (update: (list: typeof sessions) => typeof sessions) =>
    useApp.setState((s) => (s.dialog?.type === "recovery" ? { dialog: { ...s.dialog, sessions: update(s.dialog.sessions) } } : {}));

  useEffect(() => {
    if (sessions.length === 0) close();
  }, [sessions.length]);

  const restore = async (id: string) => {
    setBusy(id);
    const ok = await restoreSession(id, { activate: true });
    // Le même fichier, ouvert sans modification (double-clic au lancement) : l'onglet récupéré le remplace.
    const path = ok ? getTab(id)?.filePath : null;
    if (path) {
      for (const other of useApp.getState().tabs) {
        if (other.id !== id && other.filePath === path && other.status === "ready" && !isDirty(other)) await discardTab(other.id);
      }
    }
    setBusy(null);
    setSessions((list) => list.filter((s) => s.id !== id));
  };

  const remove = async (id: string) => {
    setBusy(id);
    await backend.autosave.remove(id).catch(() => undefined);
    setBusy(null);
    setSessions((list) => list.filter((s) => s.id !== id));
  };

  const restoreAll = async () => {
    for (const s of sessions) await restore(s.id);
  };

  return (
    <Dialog
      title={t("recovery.title")}
      onClose={close}
      width="w-[520px]"
      footer={
        <>
          <Button onClick={close}>{t("recovery.later")}</Button>
          {sessions.length > 1 && (
            <Button variant="primary" disabled={busy !== null} onClick={() => void restoreAll()}>
              {t("recovery.restore")} ({sessions.length})
            </Button>
          )}
        </>
      }
    >
      <p className="mb-3">{t("recovery.message")}</p>
      <ul className="overflow-hidden rounded-lg border border-[var(--panel-border)]">
        {sessions.map((s) => {
          const title = typeof s.meta.title === "string" ? s.meta.title : s.id;
          const path = typeof s.meta.filePath === "string" ? s.meta.filePath : null;
          return (
            <li key={s.id} className="flex items-center gap-3 border-b border-[var(--panel-border)] px-3 py-2.5 last:border-b-0">
              <FileText size={18} className="shrink-0 text-accent-600" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium" title={path ?? undefined}>
                  {title}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">{t("recovery.savedAt", { date: formatDate(s.modifiedMs, lang) })}</div>
              </div>
              <Button variant="ghost" disabled={busy !== null} onClick={() => void remove(s.id)}>
                {t("recovery.discard")}
              </Button>
              <Button variant="primary" disabled={busy !== null} onClick={() => void restore(s.id)}>
                {t("recovery.restore")}
              </Button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Fermeture avec modifications non enregistrées
// ---------------------------------------------------------------------------------------------

function CloseTabDialog({ tabId }: { tabId: string }) {
  const t = useT();
  const tab = useApp((s) => s.tabs.find((x) => x.id === tabId));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!tab) close();
  }, [tab]);
  if (!tab) return null;

  const save = async () => {
    setBusy(true);
    const ok = await saveTab(tabId);
    setBusy(false);
    if (!ok) return;
    close();
    if (getTab(tabId)) await discardTab(tabId);
  };

  const discard = async () => {
    close();
    await discardTab(tabId);
  };

  return (
    <Dialog
      title={t("close.title")}
      onClose={close}
      describedBy="close-tab-message"
      footer={
        <>
          <Button variant="ghost" className="mr-auto" disabled={busy} onClick={() => void discard()}>
            {t("close.discard")}
          </Button>
          <Button onClick={close} disabled={busy}>
            {t("close.cancel")}
          </Button>
          <Button variant="primary" autoFocus disabled={busy} onClick={() => void save()}>
            {t("close.save")}
          </Button>
        </>
      }
    >
      <p id="close-tab-message">{t("close.message", { name: tab.title })}</p>
    </Dialog>
  );
}

function CloseWindowDialog({ quitting }: { quitting: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const dirty = dirtyTabs();
  const single = dirty.length === 1 ? dirty[0] : null;

  const choose = async (choice: "save" | "discard" | "cancel") => {
    setBusy(true);
    try {
      await resolveCloseWindow(choice, quitting);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t("close.title")}
      onClose={() => void choose("cancel")}
      describedBy="close-window-message"
      footer={
        <>
          <Button variant="ghost" className="mr-auto" disabled={busy} onClick={() => void choose("discard")}>
            {single ? t("close.discard") : t("close.discardAll")}
          </Button>
          <Button disabled={busy} onClick={() => void choose("cancel")}>
            {t("close.cancel")}
          </Button>
          <Button variant="primary" autoFocus disabled={busy} onClick={() => void choose("save")}>
            {single ? t("close.save") : t("close.saveAll")}
          </Button>
        </>
      }
    >
      <p id="close-window-message">{single ? t("close.message", { name: single.title }) : t("close.windowMessage", { n: dirty.length })}</p>
      {!single && (
        <ul className="mt-2 list-disc pl-5 text-[var(--text-muted)]">
          {dirty.map((tab) => (
            <li key={tab.id}>{tab.title}</li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Mise à jour
// ---------------------------------------------------------------------------------------------

function UpdateDialog({ version, notes }: { version: string; notes?: string }) {
  const t = useT();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const install = async () => {
    setError(null);
    setProgress(0);
    try {
      await installUpdate(setProgress);
    } catch (err) {
      setProgress(null);
      setError(t("update.failed", { message: err instanceof Error ? err.message : String(err) }));
    }
  };

  const downloading = progress !== null;
  return (
    <Dialog
      title={t("update.available", { version })}
      onClose={close}
      dismissable={!downloading}
      footer={
        <>
          <Button disabled={downloading} onClick={close}>
            {t("update.later")}
          </Button>
          <Button variant="primary" autoFocus disabled={downloading} onClick={() => void install()}>
            {t("update.install")}
          </Button>
        </>
      }
    >
      {notes && <p className="mb-3 whitespace-pre-line text-[var(--text-muted)]">{notes}</p>}
      {downloading && (
        <div role="status">
          <div className="mb-1">{t("update.downloading", { percent: progress })}</div>
          <div className="h-1.5 overflow-hidden rounded bg-[var(--app-bg)]">
            <div className="h-full bg-accent-600 transition-[width]" style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}
      {error && <p className="text-red-600">{error}</p>}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------

export function DialogHost() {
  const dialog = useApp((s) => s.dialog);
  if (!dialog) return null;
  switch (dialog.type) {
    case "prefs":
      return <PrefsDialog />;
    case "about":
      return <AboutDialog />;
    case "shortcuts":
      return <ShortcutsDialog />;
    case "newDocument":
      return <NewDocumentDialog />;
    case "merge":
      return <MergeDialog />;
    case "split":
      return <SplitDialog />;
    case "extract":
      return <ExtractDialog />;
    case "signature":
      return <SignatureDialog />;
    case "recovery":
      return <RecoveryDialog dialog={dialog} />;
    case "closeTab":
      return <CloseTabDialog key={dialog.tabId} tabId={dialog.tabId} />;
    case "closeWindow":
      return <CloseWindowDialog quitting={dialog.quitting} />;
    case "update":
      return <UpdateDialog version={dialog.version} notes={dialog.notes} />;
    case "openLink":
      return <OpenLinkDialog key={dialog.url} url={dialog.url} />;
    case "docProperties":
      return <DocPropertiesDialog />;
    case "printOptions":
      return <PrintOptionsDialog />;
    case "compare":
      return <CompareDialog />;
    case "redactSearch":
      return <RedactSearchDialog />;
    case "redactApply":
      return <RedactApplyDialog />;
    case "redactResult":
      return <RedactResultDialog report={dialog.report} />;
    case "ocr":
      return <OcrDialog />;
    case "photos":
      return <PhotosDialog paths={dialog.paths} />;
    case "math":
      return (
        <Suspense fallback={null}>
          <MathDialog key={dialog.annotationId ?? "new"} tabId={dialog.tabId} annotationId={dialog.annotationId} />
        </Suspense>
      );
    case "compress":
      return <CompressDialog />;
    case "decor":
      return <DecorDialog />;
    case "cards":
      return <CardsDialog passages={dialog.passages} />;
    case "revision":
      return <RevisionDialog />;
    case "class":
      return <ClassDialog />;
    case "stack":
      return <StackDialog />;
    case "qcm":
      return <QcmDialog />;
    case "qcmGrade":
      return <QcmGradeDialog />;
    case "protect":
      return <ProtectDialog />;
    case "unlock":
      return <UnlockDialog tabId={dialog.tabId} />;
    case "palette":
      return <CommandPalette />;
  }
}
