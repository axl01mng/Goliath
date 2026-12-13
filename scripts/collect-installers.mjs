// Copie les installateurs produits par « tauri build » sous des noms stables :
// Goliath.msi, Goliath.exe (NSIS) et Goliath.dmg, dans le dossier dist-installers/.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist-installers");
// Dossier de compilation : CARGO_TARGET_DIR s'il est défini (absolu, ou relatif à src-tauri),
// sinon src-tauri/target. Argument facultatif : triplet de la cible (ex. universal-apple-darwin).
const envTarget = process.env.CARGO_TARGET_DIR;
const baseTarget = envTarget
  ? isAbsolute(envTarget)
    ? envTarget
    : resolve(root, "src-tauri", envTarget)
  : join(root, "src-tauri", "target");
const targetDirs = [baseTarget];
const extraTarget = process.argv[2];
if (extraTarget) targetDirs.unshift(join(baseTarget, extraTarget));

function findFirst(dir, predicate) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .map((name) => join(dir, name))
    .filter((p) => statSync(p).isFile() && predicate(p))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return files[0] ?? null;
}

function bundleDir(kind) {
  for (const base of targetDirs) {
    for (const profile of ["release", "debug"]) {
      const candidate = join(base, profile, "bundle", kind);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

mkdirSync(out, { recursive: true });
const wanted = [
  ["msi", (p) => p.endsWith(".msi"), "Goliath.msi"],
  ["nsis", (p) => p.endsWith("-setup.exe"), "Goliath.exe"],
  ["dmg", (p) => p.endsWith(".dmg"), "Goliath.dmg"],
];
let count = 0;
for (const [kind, predicate, name] of wanted) {
  const dir = bundleDir(kind);
  const file = dir && findFirst(dir, predicate);
  if (file) {
    copyFileSync(file, join(out, name));
    console.log(`${name}  <-  ${file}`);
    count++;
  }
}
if (count === 0) {
  console.error("Aucun installateur trouvé. Lancez d'abord « npm run tauri build ».");
  process.exit(1);
}
