/** Fenêtre principale : onglets, barre d'outils, miniatures, document, propriétés. */
import { FileDown } from "lucide-react";
import { useEffect } from "react";
import { useT } from "./i18n";
import { usePrefs } from "./state/prefs";
import { useActiveTab, useApp } from "./state/store";
import { Button } from "./components/ui";
import { DialogHost } from "./app/Dialogs";
import { PasswordRequestHost } from "./features/security/SecurityDialogs";
import { DocumentArea } from "./app/DocumentArea";
import { TabBar } from "./app/TabBar";
import { Toasts } from "./app/Toasts";
import { ReadAloudBar, ReadModeBar } from "./app/ReadingBars";
import { QuizBar } from "./features/revision/QuizLayer";
import { RightPanel } from "./app/RightPanel";
import { Toolbar } from "./app/Toolbar";
import { WelcomeScreen } from "./app/WelcomeScreen";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { cancelPrint } from "./features/export/print";
import { PageSidebar } from "./features/pages/PageSidebar";
import { CompareView } from "./features/compare/CompareView";
import { Presentation } from "./features/viewer/Presentation";

function PrintProgress() {
  const t = useT();
  const print = useApp((s) => s.print);
  if (!print) return null;
  const percent = print.total ? Math.round((print.done / print.total) * 100) : 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
      <div role="status" className="w-80 rounded-xl border border-[var(--panel-border)] bg-[var(--panel-bg)] p-5 shadow-2xl">
        <div className="mb-2">{t("print.preparing", { i: print.done, n: print.total })}</div>
        <div className="mb-4 h-1.5 overflow-hidden rounded bg-[var(--app-bg)]">
          <div className="h-full bg-accent-600 transition-[width]" style={{ width: `${percent}%` }} />
        </div>
        <div className="flex justify-end">
          <Button onClick={cancelPrint}>{t("print.cancel")}</Button>
        </div>
      </div>
    </div>
  );
}

function DropOverlay() {
  const t = useT();
  const dragOver = useApp((s) => s.dragOver);
  if (!dragOver) return null;
  return (
    <div className="pointer-events-none fixed inset-2 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent-500 bg-accent-50/80 dark:bg-accent-950/70">
      <div className="flex flex-col items-center gap-2 text-[16px] font-semibold text-accent-800 dark:text-accent-200">
        <FileDown size={40} aria-hidden="true" />
        {t("dnd.drop")}
      </div>
    </div>
  );
}

export function App() {
  const tab = useActiveTab();
  const presentation = useApp((s) => s.presentation);
  const sidebarOpen = usePrefs((s) => s.sidebarOpen);
  const propertiesOpen = usePrefs((s) => s.propertiesOpen);
  const readMode = useApp((s) => s.readMode);
  const ready = tab?.status === "ready";
  // Mode lecture : seul le document reste affiché.
  const reading = readMode && ready;

  useEffect(() => {
    if (readMode && !ready) useApp.setState({ readMode: false });
  }, [readMode, ready]);

  return (
    <div className="flex h-full flex-col bg-[var(--app-bg)] text-[var(--text)]">
      {!reading && <TabBar />}
      {tab && !reading && <Toolbar />}
      <main className="flex min-h-0 flex-1">
        {tab ? (
          <>
            {ready && sidebarOpen && !reading && (
              <ErrorBoundary className="w-[204px] shrink-0 border-r border-[var(--panel-border)] bg-[var(--panel-bg)]">
                <PageSidebar tab={tab} />
              </ErrorBoundary>
            )}
            <div className="min-w-0 flex-1">
              <DocumentArea tab={tab} />
            </div>
            {ready && propertiesOpen && !reading && (
              <ErrorBoundary className="w-[260px] shrink-0 border-l border-[var(--panel-border)] bg-[var(--panel-bg)]">
                <RightPanel tab={tab} />
              </ErrorBoundary>
            )}
          </>
        ) : (
          <div className="min-w-0 flex-1">
            <WelcomeScreen />
          </div>
        )}
      </main>
      {reading && tab && <ReadModeBar tab={tab} />}
      <ReadAloudBar />
      {tab && ready && <QuizBar tabId={tab.id} raised={reading} />}
      {presentation && tab && ready && <Presentation tab={tab} />}
      <CompareView />
      <DialogHost />
      <PasswordRequestHost />
      <PrintProgress />
      <DropOverlay />
      <Toasts />
    </div>
  );
}
