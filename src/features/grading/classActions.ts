/**
 * Mode classe : ouvrir un dossier de copies, passer d'une copie à l'autre (la copie quittée est
 * enregistrée), garder le même barème partout, sortir les résultats et les copies à rendre.
 */
import { t } from "../../i18n";
import { basename } from "../../lib/bytes";
import { baseToDisplay, displayToBase } from "../../lib/geometry";
import { usePrefs } from "../../state/prefs";
import { getTab, toast, useApp } from "../../state/store";
import type { DocModel, Grading, Tab } from "../../state/types";
import { exportDocument, gradingOf } from "../export/client";
import type { ExportOptions } from "../export/exportPdf";
import type { AssetInput } from "../export/painter";
import { displaySize, pagesFromSource } from "../pages/pageOps";
import { backend } from "../system/backend";
import { BASE_KEY, discardTab, loadSource, openPath, placeEdits, samePath } from "../system/documents";
import { exportInputFor, saveInPlace } from "../system/save";
import { mayBeEncrypted } from "../security/detect";
import { PdfPasswordError } from "../viewer/pdfjs";
import { placeGrade, updateGrading } from "./actions";
import { classCsv, commonScheme, copyStatus, identicalScheme, otherScheme, sameScheme, schemeOf, sortCopies, studentNames, withScheme } from "./classGrades";
import { copyAt, liveGrading, NO_CLASS, patchCopy, studentOf, tabOfCopy, useClass, type ClassCopy, type GradeSpot } from "./classStore";
import { GRADE_TOTAL, MAX_STUDENT, withGrading } from "./grading";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

// ---------------------------------------------------------------------------------------------
// Dossier de la classe
// ---------------------------------------------------------------------------------------------

/** Affiche la classe ouverte, ou demande le dossier des copies. */
export async function openClass() {
  if (useClass.getState().folder) useApp.getState().openDialog({ type: "class" });
  else await chooseClass();
}

export async function chooseClass() {
  const dir = await backend.pickFolderDialog(t("class.choose"), usePrefs.getState().classFolder);
  if (dir) await loadClass(dir);
}

/** Ouvre la classe dont les copies sont dans `dir`, un dossier choisi par l'utilisateur. */
export async function loadClass(dir: string) {
  const files = await backend.listPdfs(dir);
  if (!files.length) {
    toast("error", t("class.empty", { name: basename(dir) }), { timeout: 10000 });
    return;
  }
  usePrefs.getState().set({ classFolder: dir });
  const names = studentNames(files);
  const copies = sortCopies(
    files.map((f, i): ClassCopy => ({ ...f, student: names[i], state: "waiting" })),
    usePrefs.getState().language,
  );
  useClass.setState({ ...NO_CLASS, folder: dir, title: basename(dir), copies, reading: true });
  useApp.getState().openDialog({ type: "class" });
  await readCopies(dir);
}

export function closeClass() {
  useClass.setState(NO_CLASS);
}

/** Lit les points déjà mis dans chaque copie, puis retient le barème commun. */
async function readCopies(dir: string) {
  const current = () => useClass.getState().folder === dir;
  for (const copy of useClass.getState().copies) {
    try {
      const bytes = await backend.readPdf(copy.path, false);
      if (!current()) return;
      if (mayBeEncrypted(bytes)) patchCopy(copy.path, { state: "protected" });
      else patchCopy(copy.path, { state: "ready", grading: (await gradingOf(bytes)) ?? undefined });
    } catch (err) {
      console.warn("Copie illisible", copy.path, err);
      patchCopy(copy.path, { state: "error" });
    }
    if (!current()) return;
  }
  const { tabs } = useApp.getState();
  useClass.setState((s) => ({ reading: false, scheme: s.scheme ?? commonScheme(s.copies.map((c) => liveGrading(c, tabs))) }));
  for (const tab of tabs) prepareCopy(tab.id);
}

// ---------------------------------------------------------------------------------------------
// Passage d'une copie à l'autre
// ---------------------------------------------------------------------------------------------

/** Copie affichée, si l'onglet actif en est une. */
export function currentCopy(): { tab: Tab; copy: ClassCopy } | null {
  const tab = getTab(useApp.getState().activeTabId ?? "");
  const copy = copyAt(tab?.filePath);
  return tab && copy ? { tab, copy } : null;
}

const DEFAULT_SPOT: GradeSpot = { page: 0, x: 0.87, y: 0.06 };

/** Endroit de la note finale sur une copie, si elle y est. */
function spotOf(model: DocModel): GradeSpot | null {
  const stamp = model.annotations.find((a) => a.type === "stamp" && a.grade === GRADE_TOTAL);
  const index = model.pages.findIndex((p) => p.id === stamp?.pageId);
  if (stamp?.type !== "stamp" || index < 0) return null;
  const page = model.pages[index];
  const size = displaySize(page);
  const at = baseToDisplay({ x: stamp.rect.x + stamp.rect.w / 2, y: stamp.rect.y + stamp.rect.h / 2 }, page.width, page.height, page.rotation);
  return { page: index, x: at.x / size.w, y: at.y / size.h };
}

/** Pose la note finale au même endroit que sur la copie précédente (sinon en haut à droite). */
function placeTotal(tab: Tab) {
  const spot = useClass.getState().spot ?? DEFAULT_SPOT;
  const page = tab.model.pages[spot.page] ?? tab.model.pages[0];
  // Copie évaluée seulement par compétences : pas de note à poser.
  if (!page || !tab.model.grading?.rows.length) return;
  const size = displaySize(page);
  placeGrade(tab.id, page, displayToBase({ x: spot.x * size.w, y: spot.y * size.h }, page.width, page.height, page.rotation), GRADE_TOTAL, false);
}

/** Termine une copie : note posée si elle est corrigée, puis enregistrement. Faux : il faut y rester. */
async function leaveCopy(tabId: string): Promise<boolean> {
  // La saisie en cours (champ, texte sur la page) est validée en perdant le focus.
  (document.activeElement as HTMLElement | null)?.blur?.();
  useApp.setState({ editingId: null });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const tab = getTab(tabId);
  if (tab?.status !== "ready") return true;
  const spot = spotOf(tab.model);
  if (spot) useClass.setState({ spot });
  else if (usePrefs.getState().classAutoGrade && !tab.locked && copyStatus(tab.model.grading) === "done") placeTotal(tab);
  const updated = getTab(tabId)!;
  return updated.savedModel === updated.model || saveInPlace(tabId);
}

/** Place la saisie sur la première question pas encore notée. */
function focusPoints() {
  if (useApp.getState().dialog) return;
  const inputs = [...document.querySelectorAll<HTMLInputElement>("[data-points] input:not(:disabled)")];
  inputs.find((x) => !x.value)?.focus();
}

/** Ouvre une copie ; celle qu'on quitte est enregistrée puis fermée. */
export async function openCopy(path: string): Promise<void> {
  const target = copyAt(path);
  if (!target || useClass.getState().moving) return;
  useClass.setState({ moving: true });
  try {
    const from = currentCopy();
    if (from?.copy.path !== target.path) {
      if (from && !(await leaveCopy(from.tab.id))) return;
      const { zoom, fit } = from?.tab.view ?? {};
      const view = zoom === undefined ? undefined : { zoom, fit: fit ?? null, page: 0, scrollTop: 0, scrollLeft: 0 };
      await openPath(target.path, undefined, { remember: false, view });
      // L'ancienne copie ne se ferme qu'une fois la nouvelle affichée, et si tout est enregistré.
      const left = from && getTab(from.tab.id);
      if (left && (left.status !== "ready" || left.savedModel === left.model)) await discardTab(left.id);
    }
    useApp.getState().setTool("select");
    usePrefs.getState().set({ propertiesOpen: true, rightPanel: "grading" });
    setTimeout(focusPoints, 80);
  } finally {
    useClass.setState({ moving: false });
  }
}

/** Copie suivante (1) ou précédente (-1). Après la dernière, la liste de la classe s'affiche. */
export async function stepCopy(direction: 1 | -1): Promise<void> {
  const here = currentCopy();
  if (!here) return;
  const { copies, moving } = useClass.getState();
  if (moving) return;
  const next = copies[copies.findIndex((c) => c.path === here.copy.path) + direction];
  if (next) await openCopy(next.path);
  else if (direction === 1 && (await leaveCopy(here.tab.id))) useApp.getState().openDialog({ type: "class" });
}

/** Première copie pas encore corrigée, en partant du début. */
export function nextToGrade(tabs: Tab[] = useApp.getState().tabs): ClassCopy | undefined {
  return useClass.getState().copies.find((c) => c.state !== "error" && copyStatus(liveGrading(c, tabs)) !== "done");
}

// ---------------------------------------------------------------------------------------------
// Barème commun
// ---------------------------------------------------------------------------------------------

/** Donne le barème de la classe à une copie qui n'en a pas encore, sans la marquer comme modifiée. */
function prepareCopy(tabId: string) {
  const { scheme } = useClass.getState();
  const tab = getTab(tabId);
  if (!scheme || tab?.status !== "ready" || tab.locked || tab.past.length || !copyAt(tab.filePath)) return;
  const grading = tab.model.grading;
  if (grading && (identicalScheme(grading, scheme) || otherScheme(grading, scheme))) return;
  useApp.getState().updateTab(tabId, (x) => {
    const model = withGrading(x.model, withScheme(x.model.grading, scheme), usePrefs.getState().language);
    return { model, savedModel: x.savedModel === x.model ? model : x.savedModel };
  });
}

/** La copie reprend le barème de la classe ; les points des questions communes sont gardés. */
export function followClass(tabId: string) {
  const { scheme } = useClass.getState();
  if (scheme) updateGrading(tabId, (g) => withScheme(g, scheme));
}

/** Le barème de cette copie devient celui de la classe. */
export function leadClass(tabId: string) {
  const grading = getTab(tabId)?.model.grading;
  if (grading?.rows.length) useClass.setState({ scheme: schemeOf(grading) });
}

export function nameStudent(tabId: string, student: string) {
  const name = student.slice(0, MAX_STUDENT);
  updateGrading(tabId, ({ student: _old, ...g }) => ({ ...g, ...(name.trim() ? { student: name } : {}) }), "grading:student");
}

/**
 * Suit les copies ouvertes : résultats enregistrés, et barème. Tant qu'une copie suit le barème de
 * la classe, ce qu'on y change (question ajoutée, points) vaut pour toute la classe.
 */
export function startClassTracking(): () => void {
  return useApp.subscribe((state, prev) => {
    if (state.tabs === prev.tabs || !useClass.getState().folder) return;
    for (const tab of state.tabs) {
      const before = prev.tabs.find((x) => x.id === tab.id);
      if (tab === before || tab.status !== "ready") continue;
      const copy = copyAt(tab.filePath);
      if (!copy) continue;
      if (before?.status !== "ready") {
        // Hors de la notification en cours : les autres abonnés voient d'abord la copie ouverte.
        queueMicrotask(() => prepareCopy(tab.id));
        continue;
      }
      if (tab.savedModel && tab.savedModel !== before.savedModel) patchCopy(copy.path, { state: "ready", grading: tab.savedModel.grading });
      const [was, now] = [before.model.grading, tab.model.grading];
      if (was === now || !now?.rows.length) continue;
      const { scheme, reading } = useClass.getState();
      const follows = scheme ? !!was && sameScheme(was, scheme) : !reading;
      if (follows && !(scheme && identicalScheme(now, scheme))) useClass.setState({ scheme: schemeOf(now) });
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Travaux sur toutes les copies
// ---------------------------------------------------------------------------------------------

/** Recrée le PDF d'une copie fermée, avec un autre barème ou d'autres options d'enregistrement. */
async function rebuild(copy: ClassCopy, change: (g: Grading | undefined) => Grading | undefined, options: Partial<ExportOptions>): Promise<Uint8Array> {
  const loaded = await loadSource(await backend.readPdf(copy.path, false));
  try {
    if (loaded.unsupported || !loaded.owner) throw new PdfPasswordError(false);
    const prefs = usePrefs.getState();
    const pages = pagesFromSource(BASE_KEY, loaded.pages);
    const base: DocModel = {
      pages,
      annotations: loaded.edits ? placeEdits(loaded.edits, pages) : [],
      formValues: {},
      ...(loaded.security ? { security: loaded.security } : {}),
      ...(loaded.edits?.grading ? { grading: loaded.edits.grading } : {}),
      ...(loaded.edits?.decor ? { decor: loaded.edits.decor } : {}),
    };
    const assets: Record<string, AssetInput> = Object.fromEntries((loaded.edits?.assets ?? []).map((a) => [a.id, { mime: a.mime, bytes: a.bytes }]));
    const { bytes } = await exportDocument({
      sources: { [BASE_KEY]: loaded.bytes },
      baseKey: BASE_KEY,
      model: withGrading(base, change(base.grading), prefs.language),
      assets,
      options: { flatten: false, author: prefs.author || undefined, lang: prefs.language, ...options },
    });
    return bytes;
  } finally {
    await loaded.pdf.loadingTask.destroy().catch(() => undefined);
  }
}

/** Traite les copies une à une. Renvoie celles qui ont échoué. */
async function forEachCopy(copies: ClassCopy[], work: (copy: ClassCopy) => Promise<void>): Promise<ClassCopy[]> {
  const failed: ClassCopy[] = [];
  useClass.setState({ busy: { done: 0, total: copies.length } });
  try {
    for (const copy of copies) {
      try {
        await work(copy);
      } catch (err) {
        console.warn("Copie non traitée", copy.path, err);
        failed.push(copy);
      }
      useClass.setState((s) => ({ busy: s.busy && { ...s.busy, done: s.busy.done + 1 } }));
    }
  } finally {
    useClass.setState({ busy: null });
  }
  return failed;
}

function reportFailures(failed: ClassCopy[]) {
  if (failed.length) toast("error", t("class.failed", { n: failed.length, names: failed.slice(0, 3).map((c) => studentOf(c)).join(", ") }), { timeout: 12000 });
}

/** Met le barème de la classe dans les copies notées avec un autre. */
export async function updateOtherCopies() {
  const { scheme, copies } = useClass.getState();
  if (!scheme) return;
  const targets = copies.filter((c) => otherScheme(liveGrading(c, useApp.getState().tabs), scheme));
  const failed = await forEachCopy(targets, async (copy) => {
    const tab = tabOfCopy(copy);
    if (tab?.status === "ready") {
      followClass(tab.id);
      if (!(await saveInPlace(tab.id))) throw new Error(copy.name);
      return;
    }
    await backend.backupFile(copy.path).catch((err) => console.warn("Copie de secours impossible", err));
    let grading: Grading | undefined;
    const bytes = await rebuild(copy, (g) => (grading = withScheme(g, scheme)), {});
    await backend.savePdf(copy.path, bytes, false);
    patchCopy(copy.path, { grading });
  });
  if (targets.length > failed.length) toast("success", t("class.updated", { n: targets.length - failed.length }));
  reportFailures(failed);
}

/** Copies prêtes à être rendues : entièrement corrigées. */
export const readyCopies = (tabs: Tab[]) => useClass.getState().copies.filter((c) => copyStatus(liveGrading(c, tabs)) === "done");

/**
 * Écrit dans un autre dossier une version des copies corrigées où les annotations font partie de la
 * page : l'élève les voit dans tout lecteur et ne peut pas les déplacer. Les originaux ne changent pas.
 */
export async function returnCopies() {
  const { folder } = useClass.getState();
  const copies = readyCopies(useApp.getState().tabs);
  if (!folder || !copies.length) return;
  const dir = await backend.pickFolderDialog(t("class.returnChoose"), folder);
  if (!dir) return;
  if (samePath(dir, folder)) {
    toast("error", t("class.returnSame"), { timeout: 8000 });
    return;
  }
  const options = { flatten: true, embedEdits: false };
  const failed = await forEachCopy(copies, async (copy) => {
    const tab = tabOfCopy(copy);
    const bytes = tab?.status === "ready" ? (await exportDocument(exportInputFor(tab, tab.model, options))).bytes : await rebuild(copy, (g) => g, options);
    await backend.writePdfInFolder(dir, copy.folder ? `${copy.student}.pdf` : copy.name, bytes);
  });
  if (copies.length > failed.length) toast("success", t("class.returned", { n: copies.length - failed.length, folder: basename(dir) }), { timeout: 8000 });
  reportFailures(failed);
}

/** Tableau des notes, à ouvrir dans un tableur. */
export async function exportGrades() {
  const { scheme, copies, title, folder } = useClass.getState();
  if (!scheme) return;
  const { tabs } = useApp.getState();
  const rows = copies.map((c) => {
    const grading = liveGrading(c, tabs);
    return { student: studentOf(c, grading), ...(grading ? { grading } : {}) };
  });
  const labels = {
    student: t("class.student"),
    total: t("class.csvTotal"),
    grade: t("grading.grade"),
    remark: t("class.csvRemark"),
    todo: t("class.todo"),
    partial: t("class.partial"),
    other: t("class.otherScheme"),
    mean: t("class.mean"),
    rate: t("class.rate"),
  };
  try {
    const path = await backend.exportFile(`${t("class.csvName", { name: title })}.csv`, new TextEncoder().encode(classCsv(rows, scheme, labels, usePrefs.getState().language)), "text/csv", folder);
    if (path) toast("success", t("class.csvDone", { name: basename(path) }));
  } catch (err) {
    toast("error", t("save.failed", { message: message(err) }));
  }
}
