/// <reference types="vitest/config" />
import { createRequire } from "node:module";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const mathjax = createRequire(import.meta.url)("mathjax-full/package.json") as { version: string };
const host = process.env.TAURI_DEV_HOST;

// https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // MathJax lit son numéro de version avec eval, que la politique de sécurité interdit : il lui est
  // donné ici.
  define: { PACKAGE_VERSION: JSON.stringify(mathjax.version) },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  // Bibliothèques de l'éditeur d'équations, chargé à la demande : préparées au démarrage, pour que
  // le serveur de développement ne recharge pas la page à sa première ouverture.
  optimizeDeps: {
    include: [
      "mathlive",
      "mathjax-full/js/mathjax.js",
      "mathjax-full/js/adaptors/liteAdaptor.js",
      "mathjax-full/js/handlers/html.js",
      "mathjax-full/js/input/tex.js",
      ...["ams/Ams", "base/Base", "boldsymbol/Boldsymbol", "cancel/Cancel", "configmacros/ConfigMacros"].map((x) => `mathjax-full/js/input/tex/${x}Configuration.js`),
      "mathjax-full/js/output/svg.js",
    ],
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  worker: { format: "es" },
  build: {
    // WebView2 (Chromium) sur Windows, WKWebView sur macOS.
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome110" : "safari15",
    minify: process.env.TAURI_ENV_DEBUG ? false : "oxc",
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    chunkSizeWarningLimit: 4000,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 30000,
  },
});
