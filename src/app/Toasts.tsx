import { CircleCheck, Info, TriangleExclamationPoint, X } from "lucide-react";
import { useT } from "../i18n";
import { useApp } from "../state/store";
import { cx } from "../components/ui";

/** Messages temporaires (enregistrement, erreurs…), annoncés aux lecteurs d'écran. */
export function Toasts() {
  const t = useT();
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
      {toasts.map((toast) => {
        const Icon = toast.kind === "error" ? TriangleExclamationPoint : toast.kind === "success" ? CircleCheck : Info;
        return (
          <div
            key={toast.id}
            role={toast.kind === "error" ? "alert" : "status"}
            className={cx(
              "fade-in pointer-events-auto flex items-start gap-2.5 rounded-lg border px-3 py-2.5 shadow-lg",
              toast.kind === "error"
                ? "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100"
                : "border-[var(--panel-border)] bg-[var(--panel-bg)] text-[var(--text)]",
            )}
          >
            <Icon size={17} className={cx("mt-px shrink-0", toast.kind === "success" ? "text-green-600" : toast.kind === "info" ? "text-accent-600" : "")} aria-hidden="true" />
            <div className="min-w-0 flex-1 leading-snug break-words">{toast.message}</div>
            {toast.action && (
              <button
                type="button"
                className="shrink-0 rounded px-1.5 font-semibold text-accent-700 hover:bg-accent-50 dark:text-accent-300 dark:hover:bg-white/10"
                onClick={() => {
                  toast.action!.run();
                  dismiss(toast.id);
                }}
              >
                {toast.action.label}
              </button>
            )}
            <button type="button" aria-label={t("common.dismiss")} className="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100" onClick={() => dismiss(toast.id)}>
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
