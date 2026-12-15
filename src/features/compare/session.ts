/** Préparation et déroulement d'une comparaison : chargement, texte, puis images des pages. */
import { create } from "zustand";
import { t } from "../../i18n";
import { basename } from "../../lib/bytes";
import { normalizeRotation, rotatedSize } from "../../lib/geometry";
import { getTab } from "../../state/store";
import type { Rect } from "../../state/types";
import { compareDocuments, exportDocument } from "../export/client";
import { isEditedText } from "../export/exportPdf";
import { pagesFromSource } from "../pages/pageOps";
import { backend } from "../system/backend";
import { loadWithPassword } from "../security/prompt";
import { errorFor, readPageInfos } from "../system/documents";
import { exportInputFor } from "../system/save";
import { AnnotationMode, loadPdf, type PDFDocumentProxy } from "../viewer/pdfjs";
import type { Change, CompareResult, CompareSide, PagePair } from "./compareText";
import { visualDifferences, type Pixels } from "./visualDiff";

/** Document à comparer : un onglet ouvert (avec ses modifications) ou un fichier. */
export type ComparePick = { kind: "tab"; tabId: string } | { kind: "file"; path: string; name: string };

export interface CompareDoc extends CompareSide {
  name: string;
  pdf: PDFDocumentProxy;
  /** Taille affichée de chaque page, en points. */
  sizes: { w: number; h: number }[];
}

export interface CompareState {
  id: number;
  a: CompareDoc;
  b: CompareDoc;
  changes: Change[];
  pairs: PagePair[];
  scanned: boolean;
  /** Avancement de la comparaison des images (null : terminée). */
  progress: { done: number; total: number } | null;
}

export const useCompare = create<{ session: CompareState | null }>(() => ({ session: null }));

/** Largeur des images comparées, en pixels. */
const COMPARE_WIDTH = 620;

/** PDF tel qu'il se présente : textes modifiés et champs remplis compris, sans les annotations. */
async function prepare(pick: ComparePick): Promise<CompareDoc> {
  let bytes: Uint8Array;
  let name: string;
  const options = { flatten: true, flattenForms: true, embedEdits: false, plain: true };
  if (pick.kind === "tab") {
    const tab = getTab(pick.tabId);
    if (!tab || tab.status !== "ready") throw new Error(t("compare.notReady"));
    name = tab.title;
    const model = { ...tab.model, annotations: tab.model.annotations.filter(isEditedText) };
    bytes = (await exportDocument(exportInputFor(tab, model, options))).bytes;
  } else {
    name = pick.name || basename(pick.path);
    let loaded;
    try {
      loaded = await loadWithPassword(await backend.readPdf(pick.path, false), name, false);
    } catch (err) {
      throw new Error(errorFor(err, name).message);
    }
    await loaded.pdf.loadingTask.destroy();
    const model = { pages: pagesFromSource("base", loaded.pages), annotations: [], formValues: {} };
    bytes = (await exportDocument({ sources: { base: loaded.bytes }, baseKey: "base", model, assets: {}, options })).bytes;
  }
  const pdf = await loadPdf(bytes);
  const infos = await readPageInfos(pdf);
  const pages = infos.map((p) => ({ view: p.view, baseRotation: normalizeRotation(p.rotate) }));
  const sizes = pages.map((p) => rotatedSize(p.view[2] - p.view[0], p.view[3] - p.view[1], p.baseRotation));
  return { name, bytes, pdf, pages, sizes };
}

/** Numéro de la comparaison en cours : une plus récente interrompt la précédente. */
let running = 0;

export async function startCompare(left: ComparePick, right: ComparePick): Promise<void> {
  const a = await prepare(left);
  let b: CompareDoc;
  try {
    b = await prepare(right);
  } catch (err) {
    await a.pdf.loadingTask.destroy();
    throw err;
  }
  let result: CompareResult;
  try {
    result = await compareDocuments({ bytes: a.bytes, pages: a.pages }, { bytes: b.bytes, pages: b.pages });
  } catch (err) {
    await Promise.all([a.pdf.loadingTask.destroy(), b.pdf.loadingTask.destroy()]);
    throw err;
  }
  closeCompare();
  const run = ++running;
  const pairs = result.pairs.filter((p) => comparable(a, b, p));
  useCompare.setState({
    session: {
      id: run,
      a,
      b,
      changes: result.changes,
      pairs: result.pairs,
      scanned: result.scanned,
      progress: pairs.length ? { done: 0, total: pairs.length } : null,
    },
  });
  void compareImages(run, a, b, pairs, result.changes);
}

export function closeCompare() {
  const { session } = useCompare.getState();
  running++;
  if (!session) return;
  useCompare.setState({ session: null });
  void session.a.pdf.loadingTask.destroy();
  void session.b.pdf.loadingTask.destroy();
}

const comparable = (a: CompareDoc, b: CompareDoc, p: PagePair) => {
  const [x, y] = [a.sizes[p.a], b.sizes[p.b]];
  return p.aligned && !!x && !!y && Math.abs(x.w / x.h - y.w / y.h) < 0.01;
};

async function pixels(doc: CompareDoc, index: number, width: number, height: number): Promise<Pixels> {
  const page = await doc.pdf.getPage(index + 1);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  await page.render({ canvas: null, canvasContext: ctx, viewport, annotationMode: AnnotationMode.DISABLE }).promise;
  const { data } = ctx.getImageData(0, 0, width, height);
  canvas.width = 0;
  return { data, width, height };
}

type Size = { w: number; h: number };
const toFractions = (rects: Rect[], s: Size): Rect[] => rects.map((r) => ({ x: r.x / s.w, y: r.y / s.h, w: r.w / s.w, h: r.h / s.h }));
const fromFraction = (r: Rect, s: Size): Rect => ({ x: r.x * s.w, y: r.y * s.h, w: r.w * s.w, h: r.h * s.h });

/** Compare l'image des pages dont le texte n'a pas bougé (dessins, photos, numérisations). */
async function compareImages(run: number, a: CompareDoc, b: CompareDoc, pairs: PagePair[], textChanges: Change[]) {
  const visual: Change[] = [];
  let done = 0;
  for (const pair of pairs) {
    try {
      const [sa, sb] = [a.sizes[pair.a], b.sizes[pair.b]];
      const height = Math.max(1, Math.round((COMPARE_WIDTH * sa.h) / sa.w));
      const before = await pixels(a, pair.a, COMPARE_WIDTH, height);
      const after = await pixels(b, pair.b, COMPARE_WIDTH, height);
      for (const r of visualDifferences(before, after, [...toFractions(pair.textA, sa), ...toFractions(pair.textB, sb)])) {
        const [ra, rb] = [fromFraction(r, sa), fromFraction(r, sb)];
        visual.push({
          kind: "visual",
          before: "",
          after: "",
          a: [{ page: pair.a, rects: [ra] }],
          b: [{ page: pair.b, rects: [rb] }],
          at: { a: { page: pair.a, y: ra.y }, b: { page: pair.b, y: rb.y } },
        });
      }
    } catch (err) {
      if (run !== running) return;
      console.warn("Comparaison de l'image impossible", pair.a + 1, err);
    }
    if (run !== running) return;
    done++;
    // Les différences d'images se placent après celles du texte de la même page.
    const changes = [...textChanges, ...visual].sort((x, y) => x.at.b.page - y.at.b.page);
    const progress = done < pairs.length ? { done, total: pairs.length } : null;
    useCompare.setState((s) => (s.session ? { session: { ...s.session, changes, progress } } : s));
  }
}

/** Liste des différences en texte simple, pour l'enregistrer ou l'envoyer. */
export function changesAsText(session: CompareState): string {
  const line = (c: Change) => {
    const added = c.kind === "added";
    const where = t("compare.pageIn", { page: (added ? c.at.b.page : c.at.a.page) + 1, name: added ? session.b.name : session.a.name });
    const body = c.kind === "replaced" ? `« ${c.before} » → « ${c.after} »` : c.kind === "visual" ? "" : `« ${c.before || c.after} »`;
    return `${t(`compare.kind.${c.kind}`)} — ${where}${body ? `\n  ${body}` : ""}`;
  };
  const title = t("compare.reportTitle", { a: session.a.name, b: session.b.name });
  return [title, t("compare.count", { n: session.changes.length }), "", ...session.changes.map(line)].join("\n");
}
