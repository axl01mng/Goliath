// Copie les ressources de PDF.js (CMaps, polices standard, décodeurs wasm, profils ICC)
// dans public/pdfjs pour qu'elles soient servies localement, sans aucun accès réseau.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "pdfjs-dist");
const dest = join(root, "public", "pdfjs");

if (!existsSync(src)) {
  console.error("pdfjs-dist est introuvable : lancez d'abord « npm install ».");
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  cpSync(join(src, dir), join(dest, dir), { recursive: true });
}
console.log("Ressources PDF.js copiées dans public/pdfjs");
