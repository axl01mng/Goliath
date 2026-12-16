// Copie dans public/ les ressources servies localement, sans aucun accès réseau :
// - public/pdfjs : CMaps, polices standard, décodeurs wasm et profils ICC de PDF.js ;
// - public/ocr : moteur de reconnaissance de texte (Tesseract) et données de langue.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const modules = join(root, "node_modules");

function need(name) {
  const dir = join(modules, name);
  if (!existsSync(dir)) {
    console.error(`${name} est introuvable : lancez d'abord « npm install ».`);
    process.exit(1);
  }
  return dir;
}

function target(...path) {
  const dir = join(root, "public", ...path);
  mkdirSync(dir, { recursive: true });
  return dir;
}

const pdfjs = need("pdfjs-dist");
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  cpSync(join(pdfjs, dir), join(target("pdfjs"), dir), { recursive: true });
}
console.log("Ressources PDF.js copiées dans public/pdfjs");

// Par défaut, le moteur va chercher ses fichiers sur un CDN. Goliath lui fournit toujours des
// copies locales ; les adresses distantes sont en plus retirées du script, par sécurité.
const CDN = "https://cdn.jsdelivr.net/npm/";
const worker = readFileSync(join(need("tesseract.js"), "dist", "worker.min.js"), "utf8")
  .replaceAll(CDN, "./absent/")
  .replace(/\n?\/\/# sourceMappingURL=.*\s*$/, "\n");
if (/https?:\/\//.test(worker)) {
  console.error("Le moteur de reconnaissance contient une adresse distante inattendue.");
  process.exit(1);
}
writeFileSync(join(target("ocr"), "worker.min.js"), worker);
for (const core of ["tesseract-core-lstm", "tesseract-core-simd-lstm"]) {
  cpSync(join(need("tesseract.js-core"), `${core}.wasm.js`), join(target("ocr"), `${core}.wasm.js`));
}
cpSync(join(need("tesseract.js-core"), "LICENSE"), join(target("ocr"), "LICENSE.txt"));
for (const lang of ["fra", "eng", "spa", "deu"]) {
  cpSync(join(need(`@tesseract.js-data/${lang}`), "4.0.0_best_int", `${lang}.traineddata.gz`), join(target("ocr"), `${lang}.traineddata.gz`));
}
console.log("Moteur de reconnaissance de texte copié dans public/ocr");

// Licences des polices de la lecture facile (OFL) et de l'éditeur d'équations, à livrer avec eux.
for (const [module, file, name] of [
  ["@fontsource/lexend", "LICENSE", "lexend"],
  ["@fontsource/opendyslexic", "LICENSE", "opendyslexic"],
  ["mathlive", "LICENSE.txt", "mathlive"],
  ["mathjax-full", "LICENSE", "mathjax"],
]) {
  cpSync(join(need(module), file), join(target("licences"), `${name}.txt`));
}
