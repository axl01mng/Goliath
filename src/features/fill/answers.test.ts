import { describe, expect, it } from "vitest";
import { baseToDisplay } from "../../lib/geometry";
import type { PageModel, Rotation, TextAnnotation } from "../../state/types";
import { markPath } from "../annotations/shapes";
import { BASELINE_OFFSET, LINE_HEIGHT, TEXT_PADDING } from "../export/text";
import { answerAt, answerLayout, placeAnswer, withAnswerSize } from "./answers";
import type { Blank } from "./blanks";

const style = { font: "helvetica" as const, size: 13 };
const page = (rotation: Rotation) => ({ id: "p", width: 600, height: 800, rotation }) as PageModel;
const answer = (p: PageModel, b: Parameters<typeof answerLayout>[0]) =>
  ({ id: "a", pageId: "p", type: "text", text: "x", font: "helvetica", cover: false, ...placeAnswer(p, answerLayout(b, style)) }) as unknown as TextAnnotation;

/** Ligne de base de la première ligne, telle qu'elle est affichée. */
function baseline(a: TextAnnotation, p: PageModel) {
  const line = a.leading ?? a.size * LINE_HEIGHT;
  const down = TEXT_PADDING + BASELINE_OFFSET.helvetica * a.size + (line - a.size * LINE_HEIGHT) / 2 - a.rect.h / 2;
  const t = (a.rotation * Math.PI) / 180;
  const center = { x: a.rect.x + a.rect.w / 2, y: a.rect.y + a.rect.h / 2 };
  return baseToDisplay({ x: center.x - Math.sin(t) * down, y: center.y + Math.cos(t) * down }, p.width, p.height, p.rotation).y;
}

describe("réponses sur une fiche", () => {
  const line: Blank = { kind: "line", x: 100, y: 300, w: 200, above: 14, lines: 1, leading: 0 };
  const block: Blank = { ...line, lines: 4, leading: 24 };

  it("le texte se pose sur la ligne, même s'il rapetisse et si la page est pivotée", () => {
    for (const rotation of [0, 90, 180, 270] as Rotation[]) {
      const p = page(rotation);
      for (const b of [line, block]) {
        const a = answer(p, b);
        expect(baseline(a, p)).toBeCloseTo(298.2, 6);
        expect(baseline(withAnswerSize(a, 8), p)).toBeCloseTo(298.2, 6);
        expect(answerAt([a], p, b)).toBe(a);
        expect(answerAt([a], p, { ...b, y: 500 })).toBeUndefined();
      }
    }
  });

  it("la taille suit la place disponible", () => {
    expect(answerLayout(line, style).size).toBe(13);
    expect(answerLayout({ ...line, above: 9 }, style).size).toBe(9.5);
    expect(answerLayout({ ...block, leading: 12 }, style).size).toBe(10.5);
    expect(answerLayout({ ...line, above: 3 }, style).size).toBe(6);
  });

  it("dans une case, le texte reste centré ; dans un grand cadre, il commence en haut", () => {
    const cell: Blank = { kind: "box", x: 50, y: 400, w: 160, h: 25 };
    const a = answer(page(0), cell);
    const smaller = withAnswerSize(a, 8, 23);
    for (const x of [a, smaller]) expect(x.rect.y + x.rect.h / 2).toBeCloseTo(412.5, 6);
    expect(answerLayout({ ...cell, h: 160 }, style).rect.y).toBe(401);
    expect(answerLayout({ ...cell, w: 24, h: 24 }, style).align).toBe("center");
  });

  it("la coche reste droite sur une page pivotée", () => {
    const rect = { x: 10, y: 10, w: 8, h: 8 };
    const upright = markPath("check", rect);
    const turned = markPath("check", rect, 90);
    const first = (segs: typeof upright) => (segs[0] as { p: { x: number; y: number } }).p;
    const [p, q] = [first(upright), first(turned)];
    expect(q.x).toBeCloseTo(14 - (p.y - 14), 6);
    expect(q.y).toBeCloseTo(14 + (p.x - 14), 6);
  });
});
