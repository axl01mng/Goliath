/** Correction de copies : modification du barème et pose des notes et commentaires sur la page. */
import { t } from "../../i18n";
import { basename } from "../../lib/bytes";
import { rotatedSize } from "../../lib/geometry";
import { usePrefs } from "../../state/prefs";
import { getTab, toast, toolStyle, useApp, type Placing } from "../../state/store";
import type { Grading, PageModel, Point, StampAnnotation, TextAnnotation } from "../../state/types";
import { addAnnotation, boxFromDisplayCorner, createTextBox, keepInPage, newAnnotationBase, uprightRotation } from "../annotations/actions";
import { approxTextWidth, defaultStampSize } from "../annotations/stamps";
import { CSS_FONT, LINE_HEIGHT, TEXT_PADDING, wrapText, type Measure } from "../export/text";
import { backend } from "../system/backend";
import { emptyGrading, gradeColor, GRADE_STAMP, GRADE_TOTAL, gradeLabel, keptGrading, normalizeRemarks, widestGradeLabel, withGrading } from "./grading";
import { mergeRemarks, mergeTemplates, readShared, shareFile } from "./share";

/** Modifie le barème (annulable) et les notes posées qui en dépendent. */
export function updateGrading(tabId: string, recipe: (g: Grading) => Grading | undefined, coalesceKey?: string) {
  const lang = usePrefs.getState().language;
  useApp.getState().edit(
    tabId,
    (m) => {
      const current = m.grading ?? emptyGrading();
      const next = recipe(current);
      return next === current ? m : withGrading(m, keptGrading(next), lang);
    },
    { coalesceKey },
  );
}

/** Arme la pose : le prochain clic sur une page y place la note ou le commentaire. */
export function startPlacing(placing: Placing | null) {
  const app = useApp.getState();
  app.setTool(placing ? "place" : "select");
  useApp.setState({ placing });
}

export const samePlacing = (a: Placing | null, b: Placing): boolean => a?.kind === b.kind && (a.kind === "grade" ? a.target === (b as typeof a).target : a.text === (b as typeof a).text);

/** Largeur maximale d'un commentaire posé, en points. */
const REMARK_WIDTH = 240;

let context: CanvasRenderingContext2D | null | undefined;

/** Mesure un texte avec la police d'affichage (approximation sans canevas). */
function measureWith(a: Pick<TextAnnotation, "font" | "size" | "bold" | "italic">): Measure {
  context ??= typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!context) return (text) => approxTextWidth(text, a.size, a.bold);
  context.font = `${a.italic ? "italic " : ""}${a.bold ? "700 " : "400 "}${a.size}px ${CSS_FONT[a.font]}`;
  return (text) => context!.measureText(text).width;
}

/** Boîte juste assez grande pour le texte. */
export function fitRemark(text: string, style: Pick<TextAnnotation, "font" | "size" | "bold" | "italic">, maxWidth = REMARK_WIDTH): { w: number; h: number } {
  const measure = measureWith(style);
  // Un peu d'air : l'écran et le PDF n'ont pas tout à fait les mêmes largeurs de lettres.
  const limit = maxWidth - 2 * TEXT_PADDING - 4;
  const lines = wrapText(text, limit, measure);
  const w = Math.min(maxWidth, Math.ceil(Math.max(...lines.map(measure)) + 2 * TEXT_PADDING + 5));
  return { w, h: lines.length * style.size * LINE_HEIGHT + 2 * TEXT_PADDING };
}

/** Note à poser, centrée sur `at` (espace de base de la page) ; null si la question n'existe pas. */
export function gradeStamp(grading: Grading, page: PageModel, at: Point, target: string, lang: "fr" | "en"): StampAnnotation | null {
  const label = gradeLabel(grading, target, lang);
  if (!label) return null;
  const size = defaultStampSize(widestGradeLabel(grading, target, lang));
  const scale = target === GRADE_TOTAL ? 1.15 : 0.62;
  const [w, h] = [size.w * scale, size.h * scale];
  const rotation = uprightRotation(page);
  return {
    ...newAnnotationBase(page.id),
    type: "stamp",
    rect: keepInPage({ x: at.x - w / 2, y: at.y - h / 2, w, h }, rotation, page),
    rotation,
    preset: GRADE_STAMP,
    grade: target,
    label,
    color: gradeColor(grading, target),
    opacity: 1,
  };
}

/** Pose une note, centrée sur `at` (espace de base de la page). */
export function placeGrade(tabId: string, page: PageModel, at: Point, target: string, select = true) {
  const grading = getTab(tabId)?.model.grading;
  const stamp = grading && gradeStamp(grading, page, at, target, usePrefs.getState().language);
  if (stamp) addAnnotation(tabId, stamp, select);
}

/** Pose sur la page ce qui est armé. Un commentaire reste armé, une note se pose une fois. */
export function placeAt(tabId: string, page: PageModel, at: Point) {
  const placing = useApp.getState().placing;
  if (!placing) return;
  if (placing.kind === "grade") {
    placeGrade(tabId, page, at, placing.target);
    startPlacing(null);
    return;
  }
  const style = toolStyle("place");
  const { w, h } = fitRemark(placing.text, style, Math.min(REMARK_WIDTH, rotatedSize(page.width, page.height, page.rotation).w - 8));
  const rotation = uprightRotation(page);
  const rect = keepInPage(boxFromDisplayCorner(at, w, h, rotation), rotation, page);
  addAnnotation(tabId, createTextBox(page, at, "place", { text: placing.text, rect }));
}

/** Commentaires réutilisables : ceux de l'utilisateur, ou la liste proposée au départ. */
export function remarksOf(saved: string[] | null): string[] {
  return saved ?? t("grading.defaultRemarks").split("\n");
}

export function saveRemarks(list: string[]) {
  usePrefs.getState().set({ remarks: normalizeRemarks(list) ?? [] });
}

/** Barèmes gardés et commentaires, dans un fichier à transmettre à un collègue. */
export async function exportShared() {
  const { gradingTemplates, remarks } = usePrefs.getState();
  try {
    const path = await backend.exportFile(`${t("grading.shareFileName")}.json`, new TextEncoder().encode(shareFile(gradingTemplates, remarks)), "application/json");
    if (path) toast("success", t("grading.shareDone", { name: basename(path) }), { timeout: 12000 });
  } catch (err) {
    toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
  }
}

/** Barèmes et commentaires reçus d'un collègue : ajoutés aux siens, sans rien remplacer. */
export async function importShared() {
  try {
    const file = await backend.importTextFile(["json", "txt"], t("grading.shareFilter"), t("grading.shareImport"));
    if (!file) return;
    const shared = readShared(file.text);
    if (!shared) {
      toast("error", t("grading.shareUnreadable", { name: file.name }), { timeout: 12000 });
      return;
    }
    const prefs = usePrefs.getState();
    const templates = mergeTemplates(prefs.gradingTemplates, shared.templates);
    const remarks = mergeRemarks(remarksOf(prefs.remarks), shared.remarks);
    if (templates.added) prefs.set({ gradingTemplates: templates.list });
    if (remarks.added) saveRemarks(remarks.list);
    if (!templates.added && !remarks.added) toast("info", t("grading.shareNothing", { name: file.name }));
    else toast("success", t("grading.shareImported", { templates: templates.added, remarks: remarks.added }), { timeout: 9000 });
  } catch (err) {
    toast("error", t("error.generic", { message: err instanceof Error ? err.message : String(err) }));
  }
}
