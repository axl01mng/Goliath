import { describe, expect, it } from "vitest";
import { analyse, fontStyleFromName } from "./editText";

describe("fontStyleFromName", () => {
  it("reconnaît la graisse et le style dans le nom de la police", () => {
    expect(fontStyleFromName({ name: "Helvetica-Bold" })).toEqual({ font: "helvetica", bold: true, italic: false });
    expect(fontStyleFromName({ name: "ABCDEF+Arial-BoldItalicMT" })).toEqual({ font: "helvetica", bold: true, italic: true });
    expect(fontStyleFromName({ name: "Calibri-Light" })).toEqual({ font: "helvetica", bold: false, italic: false });
    expect(fontStyleFromName({ name: "Roboto-SemiBold" }).bold).toBe(true);
  });

  it("choisit la famille standard la plus proche", () => {
    expect(fontStyleFromName({ name: "Times-Roman" }).font).toBe("times");
    expect(fontStyleFromName({ name: "XYZABC+TimesNewRomanPS-ItalicMT" })).toEqual({ font: "times", bold: false, italic: true });
    expect(fontStyleFromName({ name: "Georgia" }).font).toBe("times");
    expect(fontStyleFromName({ name: "MicrosoftSansSerif" }).font).toBe("helvetica");
    expect(fontStyleFromName({ name: "Courier-Oblique" })).toEqual({ font: "courier", bold: false, italic: true });
    expect(fontStyleFromName({ name: "Consolas" }).font).toBe("courier");
  });

  it("utilise les indicateurs de PDF.js quand le nom ne dit rien", () => {
    expect(fontStyleFromName({ name: "F1", bold: true, isSerifFont: true })).toEqual({ font: "times", bold: true, italic: false });
    expect(fontStyleFromName({ name: "F2", black: true, isMonospace: true })).toEqual({ font: "courier", bold: true, italic: false });
    expect(fontStyleFromName({})).toEqual({ font: "helvetica", bold: false, italic: false });
  });
});

describe("analyse", () => {
  it("prend la couleur du pourtour pour le fond et la plus éloignée pour le texte", () => {
    const w = 20;
    const h = 10;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const ink = x >= 6 && x < 14 && y >= 3 && y < 7;
        data.set(ink ? [38, 51, 115, 255] : [255, 250, 240, 255], i);
      }
    }
    expect(analyse(data, w, h, 2)).toEqual({ background: "#fffaf0", text: "#263373" });
  });
});
