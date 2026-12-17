/** Copies corrigées d'un QCM : un PDF par élève, avec ses points, puis ouverture de la classe. */
import { t } from "../../i18n";
import { usePrefs } from "../../state/prefs";
import { toast, useApp } from "../../state/store";
import type { DocModel, Grading, PageModel, Point, Tab } from "../../state/types";
import { exportDocument, splitDocument } from "../export/client";
import { loadClass } from "../grading/classActions";
import { copyFiles } from "../grading/stack";
import { pagesFromSource } from "../pages/pageOps";
import { backend } from "../system/backend";
import { BASE_KEY, loadSource } from "../system/documents";
import { defaultDir, exportInputFor } from "../system/save";
import { correctionMarks } from "./correct";
import type { Mcq } from "./score";

export interface CorrectedSheet {
  index: number;
  page: PageModel;
  /** Millimètres de la feuille → points de la page. */
  at: (p: Point) => Point;
  marks: number[][];
  name: string;
  grading: Grading;
}

/** Renvoie faux si l'utilisateur renonce à choisir un dossier. */
export async function createCorrected(tab: Tab, mcq: Mcq, sheets: CorrectedSheet[], progress: (done: number) => void): Promise<boolean> {
  const parent = await backend.pickFolderDialog(t("stack.choose"), defaultDir(tab));
  if (!parent) return false;
  const { language, author } = usePrefs.getState();
  // Les feuilles passées à l'envers dans le scanner ont été remises à l'endroit.
  const upright = new Map(sheets.map((s) => [s.index, s.page]));
  const model: DocModel = { ...tab.model, pages: tab.model.pages.map((p, i) => upright.get(i) ?? p) };
  const { files } = await splitDocument(exportInputFor(tab, model, { plain: true }), sheets.map((s) => [s.index]));
  const title = mcq.title.trim() || t("qcm.untitled");
  const folder = await backend.createFolder(parent, title);
  const names = copyFiles(title, sheets.map((s) => s.name), (n) => t("stack.unnamed", { n }).toLowerCase());
  for (const [i, sheet] of sheets.entries()) {
    const loaded = await loadSource(files[i]);
    try {
      const pages = pagesFromSource(BASE_KEY, loaded.pages);
      const { bytes } = await exportDocument({
        sources: { [BASE_KEY]: loaded.bytes },
        baseKey: BASE_KEY,
        model: { pages, annotations: correctionMarks(mcq, sheet.marks, pages[0], sheet.at, sheet.grading, language), formValues: {}, grading: sheet.grading },
        assets: {},
        options: { flatten: false, author: author || undefined, lang: language },
      });
      await backend.writePdfInFolder(folder, names[i], bytes);
    } finally {
      await loaded.pdf.loadingTask.destroy().catch(() => undefined);
    }
    progress(i + 1);
  }
  useApp.getState().closeDialog();
  toast("success", t("stack.done", { n: sheets.length }));
  await loadClass(folder);
  return true;
}
