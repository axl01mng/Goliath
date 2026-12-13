import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { loadPrefs, startPrefsPersistence, usePrefs } from "./state/prefs";
import { useApp } from "./state/store";
import * as documents from "./features/system/documents";
import { startIntegration } from "./features/system/integration";

async function boot() {
  await loadPrefs();
  startPrefsPersistence();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary scope="app">
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
  await startIntegration();
}

// Accès à l'état pour les tests de bout en bout (développement uniquement).
if (import.meta.env.DEV) Object.assign(window, { __goliath: { useApp, usePrefs, documents } });

void boot();
