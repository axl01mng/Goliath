import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { compareTexts, type ComparePageInfo } from "./compareText";
import { visualDifferences, type Pixels } from "./visualDiff";
import { diffWords, matchWords } from "./wordDiff";

const words = (s: string) => s.split(" ").filter(Boolean);
const show = (a: string, b: string) => diffWords(words(a), words(b)).map((d) => [words(a).slice(d.a0, d.a1).join(" "), words(b).slice(d.b0, d.b1).join(" ")]);
const INFO: ComparePageInfo = { view: [0, 0, 400, 400], baseRotation: 0 };

async function pdf(pages: string[][], size = 12) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([400, 400]);
    lines.forEach((line, i) => page.drawText(line, { x: 30, y: 360 - i * 18, size, font }));
  }
  return { bytes: await doc.save(), pages: pages.map(() => INFO) };
}

describe("Différences entre deux suites de mots", () => {
  it("trouve ajouts, suppressions et remplacements", () => {
    expect(show("le prix est de 100 euros", "le prix est de 120 euros")).toEqual([["100", "120"]]);
    expect(show("un deux trois", "un trois")).toEqual([["deux", ""]]);
    expect(show("un trois", "un deux trois")).toEqual([["", "deux"]]);
    expect(show("identique", "identique")).toEqual([]);
    expect(show("", "nouveau texte")).toEqual([["", "nouveau texte"]]);
  });

  it("rattache les petits mots isolés entre deux grandes modifications", () => {
    expect(show("fin la société Alpha anonyme de Lyon paiera demain", "fin une association Beta nouvelle de Paris encaissera demain")).toEqual([
      ["la société Alpha anonyme de Lyon paiera", "une association Beta nouvelle de Paris encaissera"],
    ]);
  });

  it("donne la plus longue sous-suite commune sur des suites aléatoires", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 200; round++) {
      const make = () => Array.from({ length: random(14) }, () => "abc"[random(3)]);
      const [a, b] = [make(), make()];
      const pairs = matchWords(a, b);
      pairs.forEach(([x, y], i) => {
        expect(a[x]).toBe(b[y]);
        if (i) expect(x > pairs[i - 1][0] && y > pairs[i - 1][1]).toBe(true);
      });
    }
  });

  it("reste rapide sur deux longs documents", () => {
    const a = Array.from({ length: 80_000 }, (_, i) => (i % 3 ? `mot${i % 900}` : `unique${i}`));
    const b = a.map((w, i) => (i % 500 === 250 ? "changé" : w));
    const start = performance.now();
    expect(diffWords(a, b)).toHaveLength(160);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe("Comparaison de deux PDF", () => {
  it("situe chaque modification sur les deux documents", async () => {
    const a = await pdf([["Le loyer est de 850 euros par mois.", "Le bail dure trois ans."], ["Fait à Lyon."]]);
    const b = await pdf([["Le loyer est de 920 euros par mois.", "Le bail dure trois ans.", "Un dépôt de garantie est demandé."], ["Fait à Lyon."]]);
    const result = await compareTexts(a, b);
    expect(result.changes.map((c) => [c.kind, c.before, c.after])).toEqual([
      ["replaced", "850", "920"],
      ["added", "", "Un dépôt de garantie est demandé."],
    ]);
    const [price, deposit] = result.changes;
    expect(price.a).toHaveLength(1);
    expect(price.a[0].rects).toHaveLength(1);
    expect(price.a[0].rects[0].w).toBeGreaterThan(15);
    expect(price.a[0].rects[0].w).toBeLessThan(25);
    // Une phrase ajoutée forme une seule zone, malgré les espaces.
    expect(deposit.b[0].rects).toHaveLength(1);
    expect(deposit.a).toEqual([]);
    expect(deposit.at.a.page).toBe(1);
    expect(result.pairs.map((p) => [p.a, p.b, p.aligned])).toEqual([[0, 0, true], [1, 1, true]]);
  });

  it("ignore une mise en page différente et les mots coupés en fin de ligne", async () => {
    const a = await pdf([["Une obligation contrac-", "tuelle lie les parties."]]);
    const b = await pdf([["Une obligation", "contractuelle lie les", "parties."]]);
    expect((await compareTexts(a, b)).changes).toEqual([]);
  });

  it("reconnaît un paragraphe déplacé et une page insérée", async () => {
    const a = await pdf([["Article premier du présent contrat", "Objet de la prestation décrite", "Durée totale de douze mois"]]);
    const b = await pdf([["Page de garde entièrement nouvelle"], ["Objet de la prestation décrite", "Durée totale de douze mois", "Article premier du présent contrat"]]);
    const result = await compareTexts(a, b);
    expect(result.changes.map((c) => c.kind).sort()).toEqual(["added", "moved"]);
    expect(result.changes.find((c) => c.kind === "moved")).toMatchObject({ before: "Article premier du présent contrat", b: [{ page: 1 }] });
    expect(result.pairs.map((p) => [p.a, p.b])).toEqual([[0, 1]]);
  });

  it("signale les documents sans texte", async () => {
    const empty = await pdf([[]]);
    const result = await compareTexts(empty, empty);
    expect(result).toMatchObject({ changes: [], scanned: true, pairs: [{ a: 0, b: 0, aligned: true }] });
  });
});

describe("Différences visibles", () => {
  const image = (paint: (x: number, y: number) => number): Pixels => {
    const [width, height] = [200, 100];
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.fill(paint(x, y), (y * width + x) * 4, (y * width + x) * 4 + 3);
    return { data, width, height };
  };

  it("entoure la zone modifiée et ignore le bruit", () => {
    const a = image((x, y) => 240 + ((x * 7 + y * 13) % 9));
    const b = image((x, y) => (x >= 60 && x < 120 && y >= 30 && y < 54 ? 20 : 240 + ((x * 11 + y * 5) % 9)));
    expect(visualDifferences(a, a, [])).toEqual([]);
    const [zone, ...others] = visualDifferences(a, b, []);
    expect(others).toEqual([]);
    expect(zone.x).toBeCloseTo(0.3, 1);
    expect(zone.w).toBeCloseTo(0.3, 1);
    // La même zone, déjà comparée comme du texte, est ignorée.
    expect(visualDifferences(a, b, [{ x: 0.29, y: 0.29, w: 0.32, h: 0.26 }])).toEqual([]);
  });
});
