import { Camera, Combine, FilePlus, FileText, FolderOpen, Keyboard, Layers, Search, Users, X } from "lucide-react";
import { useT, formatDate } from "../i18n";
import { usePrefs } from "../state/prefs";
import { Button, Logo } from "../components/ui";
import { backend } from "../features/system/backend";
import { openPath, openWithDialog } from "../features/system/documents";
import { useRecent } from "../features/system/integration";
import { runCommand } from "../features/system/commands";
import { shortcutLabel } from "../features/system/shortcuts";

/** Écran d'accueil : logo, slogan, ouverture d'un PDF et fichiers récents. */
export function WelcomeScreen() {
  const t = useT();
  const lang = usePrefs((s) => s.language);
  const recent = useRecent((s) => s.files);

  return (
    <div className="scroll-thin flex h-full flex-col items-center overflow-auto px-6 py-12">
      <div className="flex w-full max-w-xl flex-col items-center text-center">
        <Logo size={96} className="drop-shadow-sm" />
        <h1 className="mt-5 text-[28px] font-bold tracking-tight">Goliath</h1>
        <p className="mt-1 text-[15px] text-[var(--text-muted)]">{t("app.tagline")}</p>
        <div className="mt-8 flex flex-wrap justify-center gap-2">
          <Button variant="primary" className="h-10 px-5 text-[14px]" onClick={() => void openWithDialog()} autoFocus title={shortcutLabel("open")}>
            <FolderOpen size={17} aria-hidden="true" />
            {t("welcome.open")}
          </Button>
          <Button className="h-10 px-4" onClick={() => runCommand("new_document")} title={shortcutLabel("new_document")}>
            <FilePlus size={16} aria-hidden="true" />
            {t("welcome.new")}
          </Button>
          <Button className="h-10 px-4" onClick={() => runCommand("photos")}>
            <Camera size={16} aria-hidden="true" />
            {t("welcome.photos")}
          </Button>
          <Button className="h-10 px-4" onClick={() => runCommand("merge")}>
            <Combine size={16} aria-hidden="true" />
            {t("welcome.merge")}
          </Button>
          <Button className="h-10 px-4" onClick={() => runCommand("open_class")} title={t("class.menuHint")}>
            <Users size={16} aria-hidden="true" />
            {t("welcome.class")}
          </Button>
          <Button className="h-10 px-4" onClick={() => runCommand("cards")}>
            <Layers size={16} aria-hidden="true" />
            {t("cards.heading")}
          </Button>
        </div>
        <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">{t("welcome.drop")}</p>

        <section aria-labelledby="recent-title" className="mt-10 w-full text-left">
          <div className="mb-2 flex items-center justify-between">
            <h2 id="recent-title" className="text-[13px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
              {t("welcome.recent")}
            </h2>
            {recent.length > 0 && (
              <button type="button" className="text-[12px] text-accent-700 hover:underline dark:text-accent-300" onClick={() => void backend.recentClear()}>
                {t("welcome.clearRecent")}
              </button>
            )}
          </div>
          {recent.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[var(--panel-border)] px-4 py-6 text-center text-[var(--text-muted)]">{t("welcome.noRecent")}</p>
          ) : (
            <ul className="overflow-hidden rounded-lg border border-[var(--panel-border)] bg-[var(--panel-bg)]">
              {recent.map((file) => (
                <li key={file.path} className="group flex items-center border-b border-[var(--panel-border)] last:border-b-0">
                  <button
                    type="button"
                    disabled={!file.exists}
                    onClick={() => void openPath(file.path)}
                    title={file.path}
                    className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left hover:bg-black/[0.03] disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-white/5"
                  >
                    <FileText size={18} className="shrink-0 text-accent-600" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{file.name}</span>
                      <span className="block truncate text-[11.5px] text-[var(--text-muted)]">
                        {file.exists ? file.path : t("welcome.missing")}
                      </span>
                    </span>
                    <span className="shrink-0 text-[11.5px] text-[var(--text-muted)]">{formatDate(file.openedMs, lang)}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={t("welcome.removeRecent", { name: file.name })}
                    title={t("welcome.removeRecent", { name: file.name })}
                    onClick={() => void backend.recentRemove(file.path)}
                    className="mr-2 rounded p-1 text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:bg-black/5 focus:opacity-100 dark:hover:bg-white/10"
                  >
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="mt-8 flex flex-col items-center gap-2 text-[12px] text-[var(--text-muted)]">
          <div className="flex flex-wrap justify-center gap-x-5 gap-y-1">
            <button type="button" className="inline-flex items-center gap-1.5 hover:text-[var(--text)]" onClick={() => runCommand("command_palette")}>
              <Search size={14} aria-hidden="true" /> {t("palette.title")} ({shortcutLabel("command_palette")})
            </button>
            <button type="button" className="inline-flex items-center gap-1.5 hover:text-[var(--text)]" onClick={() => runCommand("shortcuts")}>
              <Keyboard size={14} aria-hidden="true" /> {t("welcome.shortcuts")} ({shortcutLabel("shortcuts")})
            </button>
          </div>
          <p>{t("app.offline")}</p>
        </div>
      </div>
    </div>
  );
}
