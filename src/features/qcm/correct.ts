/** Correction dessinée sur la feuille d'un élève : juste ou faux, bonnes réponses, note. */
import type { Annotation, Grading, MarkAnnotation, PageModel, Point } from "../../state/types";
import { uid } from "../../lib/id";
import { gradeStamp } from "../grading/actions";
import { GRADE_TOTAL } from "../grading/grading";
import { pointsFor, type Mcq } from "./score";
import { BOX, boxAt } from "./sheet";
import { numberAt } from "./sheetPdf";

const GREEN = "#15803d";
const RED = "#dc2626";

/** `at` : millimètres de la feuille → points de la page. */
export function correctionMarks(mcq: Mcq, answers: number[][], page: PageModel, at: (p: Point) => Point, grading: Grading, lang: "fr" | "en"): Annotation[] {
  const out: Annotation[] = [];
  const now = Date.now();
  const mark = (shape: MarkAnnotation["shape"], center: Point, size: number, color: string) => {
    const [c, e] = [at(center), at({ x: center.x + size, y: center.y })];
    const s = Math.hypot(e.x - c.x, e.y - c.y);
    out.push({ id: uid("a"), pageId: page.id, createdAt: now, type: "mark", shape, rect: { x: c.x - s / 2, y: c.y - s / 2, w: s, h: s }, color, width: 1.4 });
  };
  mcq.key.forEach((key, q) => {
    if (!key.length) return;
    const marks = answers[q] ?? [];
    const right = pointsFor(marks, key, mcq) >= mcq.good;
    const n = numberAt(mcq, q);
    mark(right ? "check" : "cross", { x: n.x - 1.5, y: n.y }, 4.4, right ? GREEN : RED);
    if (right) return;
    for (const c of key) {
      const { x, y } = boxAt(mcq, q, c);
      const corners = [at({ x: x - 0.9, y: y - 0.9 }), at({ x: x + BOX + 0.9, y: y - 0.9 }), at({ x: x + BOX + 0.9, y: y + BOX + 0.9 }), at({ x: x - 0.9, y: y + BOX + 0.9 })];
      const [x0, y0] = [Math.min(...corners.map((p) => p.x)), Math.min(...corners.map((p) => p.y))];
      const rect = { x: x0, y: y0, w: Math.max(...corners.map((p) => p.x)) - x0, h: Math.max(...corners.map((p) => p.y)) - y0 };
      out.push({ id: uid("a"), pageId: page.id, createdAt: now, type: "ellipse", rect, color: GREEN, fill: null, width: 1.4, opacity: 1 });
    }
  });
  const stamp = gradeStamp(grading, page, at({ x: 172, y: 56 }), GRADE_TOTAL, lang);
  return stamp ? [...out, stamp] : out;
}
