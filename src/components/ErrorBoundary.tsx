import { Component, type ErrorInfo, type ReactNode } from "react";
import { t } from "../i18n";

interface Props {
  children: ReactNode;
  /** `app` : remplace toute la fenêtre ; `panel` (défaut) : un encart à la place du panneau. */
  scope?: "app" | "panel";
  /** Classes du bloc de remplacement (pour garder la largeur du panneau). */
  className?: string;
}

/**
 * Filet de sécurité : une erreur d'affichage dans un panneau ne doit pas vider toute la fenêtre.
 * Les documents restent dans l'état de l'application ; « Réessayer » réaffiche simplement le panneau.
 */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Goliath : erreur d'affichage", error, info.componentStack);
  }

  override render() {
    if (!this.state.error) return this.props.children;
    const app = this.props.scope === "app";
    return (
      <div
        role="alert"
        className={
          app
            ? "flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-[13px] text-[var(--text)]"
            : `flex flex-col items-start gap-2 p-4 text-[12.5px] text-[var(--text-muted)] ${this.props.className ?? ""}`
        }
      >
        <p className="max-w-md">{t(app ? "error.app" : "error.panel")}</p>
        <button
          type="button"
          className="h-8 rounded-md border border-[var(--panel-border)] px-3 text-[13px] font-medium text-[var(--text)] hover:bg-black/5 dark:hover:bg-white/10"
          onClick={() => (app ? window.location.reload() : this.setState({ error: null }))}
        >
          {t(app ? "error.reload" : "error.retry")}
        </button>
      </div>
    );
  }
}
