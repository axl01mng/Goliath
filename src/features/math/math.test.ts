import { describe, expect, it } from "vitest";
import { mathOutline, type MathOutline } from "./outline";
import { compose, formatPath, isSafePath, parsePath, pathExtent, pathSegments, transformPath } from "./path";

const draw = (latex: string): MathOutline => {
  const result = mathOutline(latex);
  if ("error" in result) throw new Error(`${latex} : ${JSON.stringify(result)}`);
  return result;
};
/** Nombre de contours fermés. */
const contours = (latex: string) => draw(latex).d.split("Z").length - 1;

describe("tracés", () => {
  it("développe les raccourcis et les coordonnées relatives", () => {
    expect(formatPath(parsePath("M10 20H30V40Q50 60 70 40T110 40Z"))).toBe("M10 20L30 20L30 40Q50 60 70 40Q90 20 110 40Z");
    expect(formatPath(parsePath("m10 10l5 0 0 5zm1 1h2"))).toBe("M10 10L15 10L15 15ZM11 11L13 11");
    expect(formatPath(parsePath("M0 0C1 2 3 4 5 6S9 10 11 12"))).toBe("M0 0C1 2 3 4 5 6C7 8 9 10 11 12");
    expect(formatPath(parsePath("M0 0A5 5 0 0 1 9 9"))).toBe("M0 0");
  });

  it("applique et compose les transformations", () => {
    const m = compose([1, 0, 0, 1, 10, 0], [2, 0, 0, -2, 0, 0]);
    expect(formatPath(transformPath(parsePath("M1 1L2 3"), m))).toBe("M12 -2L14 -6");
    expect(pathExtent(parsePath("M1 1L5 -3"))).toEqual({ x0: 1, y0: -3, x1: 5, y1: 1 });
  });

  it("convertit les courbes pour le PDF", () => {
    const segs = pathSegments("M0 0Q30 30 60 0Z", 0.5, 0.5, 1, 2);
    expect(segs[0]).toEqual({ op: "M", p: { x: 1, y: 2 } });
    expect(segs[1]).toEqual({ op: "C", c1: { x: 11, y: 12 }, c2: { x: 21, y: 12 }, p: { x: 31, y: 2 } });
    expect(segs[2]).toEqual({ op: "Z" });
  });

  it("refuse un tracé inattendu dans un fichier", () => {
    expect(isSafePath("M0 0L10 -5Z")).toBe(true);
    for (const bad of ["", "L0 0", "M0 0<script>", "M0 0A1 1 0 0 0 5 5", 12, null]) expect(isSafePath(bad)).toBe(false);
  });
});

describe("équations", () => {
  it("dessine les formules du collège et du lycée", () => {
    for (const latex of [
      "\\frac{1}{2}+\\frac{3}{4}=\\frac{5}{4}",
      "x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}",
      "\\left(a+b\\right)^2=a^2+2ab+b^2",
      "\\overrightarrow{AB}\\cdot\\overrightarrow{AC}",
      "\\int_0^{+\\infty}\\exponentialE^{-x}\\,\\differentialD x",
      "\\sum_{k=1}^{n}k=\\frac{n(n+1)}{2}",
      "\\lim_{x\\to0}\\frac{\\sin x}{x}=1",
      "\\begin{cases}x+y=3\\\\x-y=1\\end{cases}",
      "\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}",
      "x\\in\\R\\setminus\\left\\{0\\right\\}",
      "\\widehat{ABC}=90\\degree",
      "\\mleft(\\frac{1}{x}\\mright)^\\prime",
    ]) {
      const { d, w, h } = draw(latex);
      expect(isSafePath(d), latex).toBe(true);
      const extent = pathExtent(parsePath(d))!;
      expect(extent.x0).toBeGreaterThanOrEqual(39);
      expect(extent.x1).toBeLessThanOrEqual(w - 39);
      expect(extent.y1).toBeLessThanOrEqual(h - 39);
    }
  });

  it("trace la barre de fraction, la simplification et le cadre", () => {
    expect(contours("\\frac{1}{1}")).toBe(3);
    expect(contours("\\cancel{1}")).toBe(contours("1") + 1);
    expect(contours("\\boxed{1}")).toBe(contours("1") + 2);
    expect(contours("\\begin{array}{|c|}\\hline 1\\\\\\hline\\end{array}")).toBe(contours("1") + 2);
  });

  it("ramène les accolades extensibles à leur hauteur", () => {
    const rows = (n: number) => draw(`\\left\\{\\begin{array}{l}${Array(n).fill("x").join("\\\\")}\\end{array}\\right.`);
    // L'accolade dépasse à peine des lignes qu'elle réunit.
    const row = draw("\\begin{array}{l}x\\\\x\\\\x\\\\x\\\\x\\\\x\\\\x\\\\x\\end{array}").h;
    expect(rows(8).h).toBeGreaterThan(row);
    expect(rows(8).h).toBeLessThan(row + 1500);
  });

  it("compose les lettres accentuées et les signes français", () => {
    expect(contours("\\text{é}")).toBe(contours("\\text{e}") + 1);
    expect(contours("\\text{î}")).toBe(contours("\\text{i}"));
    expect(contours("\\text{ç}")).toBe(contours("\\text{c}") + 1);
    for (const text of ["où x est positif", "prix : 12 €", "« œuvre »", "À Noël, ça gèle"]) expect(isSafePath(draw(`\\text{${text}}`).d)).toBe(true);
  });

  it("garde des cases vides pour les équations à trous", () => {
    expect(contours("2+\\placeholder{}=5")).toBeGreaterThan(contours("2+=5"));
  });

  it("explique ce qui ne peut pas être dessiné", () => {
    expect(mathOutline("  ")).toEqual({ error: "empty" });
    expect(mathOutline("\\frac{1}{")).toEqual({ error: "syntax" });
    expect(mathOutline("\\inconnu")).toEqual({ error: "syntax" });
    expect(mathOutline("\\text{漢}")).toEqual({ error: "char", char: "漢" });
  });
});
