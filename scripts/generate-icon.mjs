// Génère l'icône source de Goliath en PNG 1024×1024 (app-icon.png) à partir de app-icon.svg,
// ainsi que l'icône utilisée par l'interface (public/goliath-icon.png).
// Ensuite : « npx tauri icon app-icon.png » produit .ico, .icns et les PNG de chaque plateforme.
import { Resvg } from "@resvg/resvg-js";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(join(root, "app-icon.svg"), "utf8");

function render(size) {
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: size }, background: "rgba(0,0,0,0)" });
  return resvg.render().asPng();
}

writeFileSync(join(root, "app-icon.png"), render(1024));
mkdirSync(join(root, "public"), { recursive: true });
writeFileSync(join(root, "public", "goliath-icon.png"), render(256));
console.log("app-icon.png (1024×1024) et public/goliath-icon.png générés.");
