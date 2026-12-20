import { describe, expect, it } from "vitest";
import { mathPlainText } from "./plainText";

describe("équation → texte lisible", () => {
  it.each([
    ["(a+b)^2=a^2+2ab+b^2", "(a+b)² = a²+2ab+b²"],
    ["\\frac{1}{2}", "1/2"],
    ["\\dfrac{x+1}{x-1}", "(x+1)/(x-1)"],
    ["\\sqrt{x+1}", "√(x+1)"],
    ["\\sqrt[3]{8}=2", "∛8 = 2"],
    ["x^{n+1}", "x^(n+1)"],
    ["u_{n+1}=2u_n", "u_(n+1) = 2u_n"],
    ["\\pi r^2", "πr²"],
    ["\\alpha\\leq\\beta", "α ≤ β"],
    ["f(x)=\\sin x+\\cos(2x)", "f(x) = sin x+cos(2x)"],
    ["\\lim_{x\\to+\\infty}e^{-x}=0", "lim_(x → +∞) e^(-x) = 0"],
    ["\\sum_{k=1}^{n}k=\\frac{n(n+1)}{2}", "∑_(k = 1)^n k = (n(n+1))/2"],
    ["x\\in\\mathbb{R}", "x ∈ ℝ"],
    ["\\R", "ℝ"],
    ["\\left(\\frac{a}{b}\\right)", "(a/b)"],
    ["\\text{si } x>0", "si x > 0"],
    ["\\vec{u}\\cdot\\vec{v}", "u·v"],
    ["\\widehat{ABC}=60^\\circ", "ABC = 60°"],
    ["\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}", "(1 2 ; 3 4)"],
    ["f'(x)", "f′(x)"],
    ["\\placeholder{}+1", "□+1"],
    ["10\\,\\%", "10 %"],
    ["\\euro", "€"],
  ])("%s → %s", (latex, text) => {
    expect(mathPlainText(latex)).toBe(text);
  });

  it("ne bloque pas sur une formule mal formée", () => {
    expect(mathPlainText("a}+{b")).toBe("a+b");
    expect(mathPlainText("\\frac{1")).toBe("1/()");
    expect(mathPlainText("x^")).toBe("x");
    expect(mathPlainText("")).toBe("");
    expect(mathPlainText("\\unknowncommand x")).toBe("unknowncommandx");
  });
});
