// Test de fumée de bout en bout, sur la vraie application (Windows, WebView2).
//
// Lance Goliath avec un PDF créé pour l'occasion, puis le pilote comme un utilisateur, au clavier,
// via le protocole de débogage de WebView2 (CDP) : affichage des pages et de leur texte, recherche,
// palette de commandes, rotation d'une page, annulation, modification d'un paragraphe (le texte se
// réorganise dans sa largeur), enregistrement, fermeture de la fenêtre.
// Le fichier enregistré est relu (pdf-lib, PDF.js) pour vérifier ce qui a réellement été écrit.
//
//   node scripts/e2e-smoke.mjs <goliath.exe> [dossier de sortie]
//
// L'exécutable vient de `npx tauri build --debug --no-bundle` (interface embarquée, comme une
// version publiée) ; une version installée convient aussi. Le dossier de sortie reçoit des captures d'écran et le journal de la console ;
// en cas d'échec, une capture de l'état au moment de l'erreur.
//
// En local : fermer Goliath avant (une seule instance à la fois : le fichier serait ouvert dans
// la fenêtre déjà ouverte). Le profil WebView2 est temporaire ; le PDF de test est retiré des
// fichiers récents et sa copie de secours (faite au premier enregistrement) est supprimée.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

const [exeArg, outArg = "e2e-output"] = process.argv.slice(2);
if (!exeArg || process.platform !== "win32") {
  console.error("Utilisation (Windows) : node scripts/e2e-smoke.mjs <goliath.exe> [dossier de sortie]");
  process.exit(2);
}
const exe = path.resolve(exeArg);
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });

const PORT = 9335;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = fs.mkdtempSync(path.join(os.tmpdir(), "goliath-e2e-"));
const STEM = "goliath-e2e-essai";
const pdfPath = path.join(work, `${STEM}.pdf`);
const consoleLines = [];
const exceptions = [];

// --- Le document de test ---------------------------------------------------------------------

async function makePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of ["Bonjour Goliath", "Seconde page"]) {
    const page = doc.addPage([595, 842]);
    page.drawText(text, { x: 72, y: 760, size: 28, font });
  }
  // Un paragraphe de trois lignes (interligne 15 pt) sur la première page.
  PARAGRAPH.forEach((line, i) => doc.getPage(0).drawText(line, { x: 72, y: 700 - i * 15, size: 12, font }));
  fs.writeFileSync(pdfPath, await doc.save());
}

const PARAGRAPH = ["Ce paragraphe de test tient sur trois lignes et il", "sert à vérifier que le texte modifié se réorganise", "dans sa largeur."];
const ADDED = " Une phrase ajoutée allonge le paragraphe d'une ligne.";

/** Lignes de texte de la première page du fichier enregistré, de haut en bas (PDF.js). */
async function savedLines() {
  const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(pdfPath)), disableFontFace: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    const { items } = await (await pdf.getPage(1)).getTextContent();
    const rows = new Map();
    for (const item of items) {
      if (!item.str?.trim()) continue;
      const y = Math.round(item.transform[5]);
      rows.set(y, `${rows.get(y) ?? ""}${item.str}`);
    }
    return [...rows].sort((a, b) => b[0] - a[0]).map(([y, text]) => ({ y, text }));
  } finally {
    await task.destroy();
  }
}

// --- Client CDP minimal (WebSocket de Node) ----------------------------------------------------

class Cdp {
  #ws;
  #next = 1;
  #pending = new Map();
  #listeners = new Map();

  static async connect(url) {
    const cdp = new Cdp();
    cdp.#ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      cdp.#ws.addEventListener("open", resolve, { once: true });
      cdp.#ws.addEventListener("error", reject, { once: true });
    });
    cdp.#ws.addEventListener("message", (e) => cdp.#receive(JSON.parse(e.data)));
    return cdp;
  }

  #receive(msg) {
    if (msg.id && this.#pending.has(msg.id)) {
      const { resolve, reject } = this.#pending.get(msg.id);
      this.#pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else resolve(msg.result);
    } else if (msg.method) {
      for (const fn of this.#listeners.get(msg.method) ?? []) fn(msg.params);
    }
  }

  send(method, params = {}) {
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, fn) {
    this.#listeners.set(method, [...(this.#listeners.get(method) ?? []), fn]);
  }

  close() {
    this.#ws.close();
  }
}

let cdp = null;

async function evaluate(expression) {
  const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

async function waitFor(label, expression, timeout = 15000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeout) {
    try {
      const value = await evaluate(expression);
      if (value) return value;
    } catch (err) {
      last = err;
    }
    await sleep(100);
  }
  throw new Error(`Délai dépassé : ${label}${last ? ` (${last.message})` : ""}`);
}

const KEYS = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Escape: { code: "Escape", keyCode: 27 },
};

/** Appuie sur une touche, avec Ctrl si demandé : "Ctrl+K", "Escape"… */
async function press(combo) {
  const parts = combo.split("+");
  const key = parts.pop();
  const ctrl = parts.includes("Ctrl");
  const named = KEYS[key];
  const letter = key.length === 1 ? key.toLowerCase() : null;
  const base = {
    key: letter ?? key,
    code: named?.code ?? `Key${key.toUpperCase()}`,
    windowsVirtualKeyCode: named?.keyCode ?? key.toUpperCase().charCodeAt(0),
    modifiers: ctrl ? 2 : 0,
  };
  const text = ctrl ? undefined : (named?.text ?? letter ?? undefined);
  await cdp.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text, unmodifiedText: text } : {}) });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

const typeText = (text) => cdp.send("Input.insertText", { text });

async function click({ x, y }) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
}

async function screenshot(name) {
  try {
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, "base64"));
  } catch {
    // La page a pu disparaître (fermeture) : pas de capture.
  }
}

// --- Le scénario ---------------------------------------------------------------------------------

const IS_DIRTY = `!!document.querySelector('[role="tab"][aria-selected="true"] [role="img"]')`;

const steps = [
  [
    "le document s'ouvre et ses deux pages s'affichent",
    async () => {
      await waitFor("pages du document", `document.querySelectorAll('[data-page-index]').length === 2`, 30000);
      await waitFor("texte de la première page", `[...document.querySelectorAll('.textLayer')].some((l) => l.textContent.includes('Bonjour Goliath'))`, 20000);
      await screenshot("1-document");
    },
  ],
  [
    "la recherche trouve le texte de la seconde page",
    async () => {
      await press("Ctrl+F");
      await waitFor("champ de recherche", `document.activeElement?.type === 'search'`);
      await typeText("Seconde");
      await waitFor("un résultat", `/\\b1\\b/.test(document.querySelector('[role="search"] [aria-live]')?.textContent ?? '')`);
      await press("Enter");
      await waitFor("résultat sélectionné", `/1\\D+1/.test(document.querySelector('[role="search"] [aria-live]')?.textContent ?? '')`);
      await screenshot("2-recherche");
      await press("Escape");
      await waitFor("recherche fermée", `!document.querySelector('[role="search"]')`);
    },
  ],
  [
    "la palette de commandes s'ouvre, filtre et se ferme",
    async () => {
      await press("Ctrl+K");
      await waitFor("palette", `document.activeElement?.getAttribute('role') === 'combobox'`);
      await typeText("zoom");
      await waitFor("commandes de zoom", `document.querySelectorAll('[role="dialog"] [role="option"]').length > 0`);
      await screenshot("3-palette");
      await press("Escape");
      await waitFor("palette fermée", `!document.querySelector('[role="dialog"] [role="combobox"]')`);
    },
  ],
  [
    "une rotation marque le document modifié, l'annulation le rétablit",
    async () => {
      if (await evaluate(IS_DIRTY)) throw new Error("Document déjà marqué modifié");
      await press("Ctrl+R");
      await waitFor("document modifié", IS_DIRTY);
      await press("Ctrl+Z");
      await waitFor("modification annulée", `!${IS_DIRTY}`);
      await press("Ctrl+Y");
      await waitFor("modification rétablie", IS_DIRTY);
    },
  ],
  [
    "un paragraphe modifié est repris en entier et se réorganise dans sa largeur",
    async () => {
      await press("E");
      const line = `[...document.querySelectorAll('[data-page-index="0"] .textLayer span')].find((s) => s.textContent.startsWith('sert à vérifier'))`;
      await evaluate(`document.querySelector('[data-page-index="0"]').scrollIntoView({ block: 'start' })`);
      await waitFor("ligne du paragraphe", `!!${line}`);
      await evaluate(`${line}.scrollIntoView({ block: 'center' })`);
      await sleep(400);
      await click(await evaluate(`(() => { const r = ${line}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`));
      const editor = `document.querySelector('.annotation-text[contenteditable="true"]')`;
      await waitFor("les trois lignes dans la boîte", `${editor}?.innerText.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(PARAGRAPH.join(" "))}`);
      const before = await evaluate(`${editor}.getBoundingClientRect().height`);
      await evaluate(`(() => { const box = ${editor}; box.focus(); const r = document.createRange(); r.selectNodeContents(box); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
      await typeText(ADDED);
      // Le texte passe à la ligne dans la largeur du paragraphe : la boîte grandit vers le bas.
      await waitFor("une ligne de plus", `${editor}.getBoundingClientRect().height > ${before} + 5`);
      await screenshot("5-paragraphe");
      await press("Escape");
      await waitFor("modification validée", `!${editor} && [...document.querySelectorAll('.annotation-text')].some((b) => b.textContent.includes('Une phrase ajoutée'))`);
    },
  ],
  [
    "l'enregistrement écrit la rotation et le paragraphe dans le fichier",
    async () => {
      const before = fs.statSync(pdfPath).mtimeMs;
      await press("Ctrl+S");
      await waitFor("document enregistré", `!${IS_DIRTY}`, 30000);
      await screenshot("4-enregistre");
      if (fs.statSync(pdfPath).mtimeMs === before) throw new Error("Le fichier n'a pas été réécrit");
      const saved = await PDFDocument.load(fs.readFileSync(pdfPath));
      const angles = saved.getPages().map((p) => p.getRotation().angle);
      if (angles.length !== 2) throw new Error(`${angles.length} pages enregistrées au lieu de 2`);
      if (!angles.includes(90)) throw new Error(`Rotation absente du fichier (angles : ${angles.join(", ")})`);
      // Le paragraphe : ancien texte retiré, nouveau texte aux mêmes lignes de base, une de plus.
      const lines = (await savedLines()).filter((l) => l.y <= 700 && l.y > 560);
      const squeeze = (s) => s.replace(/\s+/g, "");
      if (squeeze(lines.map((l) => l.text).join("")) !== squeeze(PARAGRAPH.join(" ") + ADDED)) throw new Error(`Paragraphe enregistré inattendu : ${JSON.stringify(lines)}`);
      if (lines.length !== 4 || lines.some((l, i) => l.y !== 700 - 15 * i)) throw new Error(`Lignes du paragraphe mal placées : ${lines.map((l) => l.y).join(", ")}`);
    },
  ],
];

// --- Lancement, déroulé, fermeture -------------------------------------------------------------

function goliathRunning() {
  try {
    return /goliath\.exe/i.test(execFileSync("tasklist", ["/FI", "IMAGENAME eq goliath.exe", "/NH"], { encoding: "utf8" }));
  } catch {
    return false;
  }
}

async function connect(proc, timeout = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (proc.exitCode !== null) throw new Error(`Goliath s'est arrêté au démarrage (code ${proc.exitCode}) : une autre instance est-elle ouverte ?`);
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return Cdp.connect(page.webSocketDebuggerUrl);
    } catch {
      // WebView2 pas encore prêt.
    }
    await sleep(200);
  }
  console.log(diagnose(proc));
  throw new Error("WebView2 ne répond pas sur le port de débogage");
}

/** État de la machine quand la fenêtre ne répond pas : processus WebView2, fenêtres, écran. */
function diagnose(proc) {
  const run = (cmd, args) => {
    try {
      return execFileSync(cmd, args, { encoding: "utf8" }).trim();
    } catch (err) {
      return `(${cmd} : ${err.message.split("\n")[0]})`;
    }
  };
  const webview = "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
  const shot = path.join(out, "bureau.png").replace(/'/g, "''");
  run("powershell", [
    "-NoProfile",
    "-Command",
    `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size); $bmp.Save('${shot}')`,
  ]);
  return [
    "--- diagnostic ---",
    `WebView2 installé : ${run("reg", ["query", webview, "/v", "pv"])}`,
    `Goliath : ${run("tasklist", ["/V", "/FO", "LIST", "/FI", `PID eq ${proc.pid}`])}`,
    `Processus WebView2 : ${run("tasklist", ["/FI", "IMAGENAME eq msedgewebview2.exe"])}`,
    // Arguments réellement reçus par le navigateur de WebView2 (le port de débogage y est-il ?).
    `Ligne de commande WebView2 : ${run("powershell", ["-NoProfile", "-Command", "(Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Where-Object { $_.CommandLine -match 'webview-exe-name=Goliath' -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1).CommandLine"])}`,
    `Ports en écoute : ${run("powershell", ["-NoProfile", "-Command", "Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -gt 9000 -and $_.LocalPort -lt 10000 } | ForEach-Object { '{0}:{1} ({2})' -f $_.LocalAddress, $_.LocalPort, $_.OwningProcess }"])}`,
    `Stratégies Edge : ${run("reg", ["query", "HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge", "/s"])}`,
    `Variable : WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=${process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS ?? "(absente du test, transmise à Goliath)"}`,
    `Capture de l'écran : ${shot}`,
  ].join("\n");
}

async function closeWindow(proc) {
  // Comme un clic sur la croix : WM_CLOSE aux fenêtres du processus. Rien n'est à enregistrer,
  // la fenêtre doit se fermer sans question et l'application s'arrêter d'elle-même.
  const exited = new Promise((resolve) => proc.once("exit", (code) => resolve(code)));
  try {
    execFileSync("taskkill", ["/PID", String(proc.pid)], { stdio: "ignore" });
  } catch {
    // Déjà arrêté.
  }
  const code = await Promise.race([exited, sleep(20000).then(() => "timeout")]);
  if (code === "timeout") throw new Error("La fenêtre ne s'est pas fermée (question restée ouverte ?)");
  if (code !== 0) throw new Error(`Goliath s'est arrêté avec le code ${code}`);
}

async function cleanUp(since) {
  // Le PDF de test ne doit laisser de trace ni dans les fichiers récents ni dans les copies de
  // secours de la machine.
  const backups = await evaluate(`(async () => {
    const invoke = window.__TAURI_INTERNALS__?.invoke;
    if (!invoke) return null;
    for (const f of await invoke("recent_list")) {
      if (f.path.toLowerCase().startsWith(${JSON.stringify(work.toLowerCase())})) await invoke("recent_remove", { path: f.path });
    }
    return (await invoke("app_paths")).backupsDir;
  })()`);
  if (!backups || !fs.existsSync(backups)) return;
  for (const name of fs.readdirSync(backups)) {
    const file = path.join(backups, name);
    if (name.startsWith(`${STEM} (`) && fs.statSync(file).mtimeMs >= since - 1000) fs.rmSync(file, { force: true });
  }
}

async function main() {
  if (!fs.existsSync(exe)) throw new Error(`Exécutable introuvable : ${exe}`);
  if (goliathRunning()) throw new Error("Goliath est déjà ouvert : fermez-le avant le test (une seule instance à la fois).");
  await makePdf();

  const started = Date.now();
  const proc = spawn(exe, [pdfPath], {
    env: {
      ...process.env,
      // Version de développement : Goliath ouvre lui-même le port (voir with_debug_port, windows.rs).
      // Version installée : la variable de WebView2, prise en compte sur la plupart des machines.
      GOLIATH_DEBUG_PORT: String(PORT),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: path.join(work, "webview"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const native = [];
  proc.stdout.on("data", (d) => native.push(String(d)));
  proc.stderr.on("data", (d) => native.push(String(d)));

  let failed = false;
  try {
    cdp = await connect(proc);
    cdp.on("Runtime.exceptionThrown", ({ exceptionDetails: d }) => exceptions.push(d.exception?.description ?? d.text));
    cdp.on("Runtime.consoleAPICalled", ({ type, args }) => consoleLines.push(`[${type}] ${args.map((a) => a.value ?? a.description ?? "").join(" ")}`));
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    console.log(`✓ fenêtre prête en ${((Date.now() - started) / 1000).toFixed(1)} s`);

    for (const [name, run] of steps) {
      const t0 = Date.now();
      try {
        await run();
      } catch (err) {
        await screenshot("echec");
        throw new Error(`${name} : ${err.message}`);
      }
      console.log(`✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    }
    if (exceptions.length) throw new Error(`Exceptions JavaScript non rattrapées :\n  ${exceptions.join("\n  ")}`);

    await cleanUp(started);
    cdp.close();
    cdp = null;
    await closeWindow(proc);
    console.log("✓ la fenêtre se ferme sans question et l'application s'arrête");
  } catch (err) {
    failed = true;
    console.error(`✗ ${err.message}`);
    try {
      if (cdp) await cleanUp(started);
    } catch {
      // Tant pis : test local seulement.
    }
  } finally {
    cdp?.close();
    if (proc.exitCode === null) {
      try {
        execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
      } catch {
        // Déjà arrêté.
      }
    }
    fs.writeFileSync(path.join(out, "console.log"), [...consoleLines, "", "--- sortie native ---", ...native].join("\n"));
    const errors = consoleLines.filter((l) => l.startsWith("[error]"));
    if (errors.length) console.log(`(console : ${errors.length} erreur(s), voir ${path.join(out, "console.log")})`);
    await sleep(500);
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  return !failed;
}

main().then(
  (ok) => process.exit(ok ? 0 : 1),
  (err) => {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  },
);
