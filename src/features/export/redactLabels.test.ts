import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { redactLabels } from "./painter";
import { TEXT_PADDING } from "./text";

describe("Libellé d'une zone caviardée", () => {
  it("tient toujours sur une ligne dans la zone", async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    for (const label of ["MASQUÉ", "WWW", "Secret médical", "CONFIDENTIEL", "Œuvre", "12 %"]) {
      for (const w of [24, 38, 60, 200]) {
        for (const box of redactLabels([{ x: 0, y: 0, w, h: 18 }], label, "#000000", 0)) {
          expect(font.widthOfTextAtSize(label, box.size)).toBeLessThanOrEqual(w - 2 * TEXT_PADDING);
        }
      }
    }
    expect(redactLabels([{ x: 0, y: 0, w: 38, h: 18 }], "MASQUÉ", "#000000", 0)).toHaveLength(1);
    expect(redactLabels([{ x: 0, y: 0, w: 8, h: 18 }], "MASQUÉ", "#000000", 0)).toEqual([]);
  });
});
