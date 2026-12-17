import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { openPdf } from "../../test/pdfFixtures";
import { baseToPdfMatrix, invert } from "../export/coords";
import type { Passage } from "./collect";
import { colorName, groupsOf, sheetSections } from "./groups";
import { passageText, sentenceAround, zoneOrder, type FontPiece } from "./passages";
import { revisionSheet, type SheetInput, type SheetItem } from "./sheet";

const toBase = invert(baseToPdfMatrix([0, 0, 600, 800], 0));
/** Chaque caractère a la même largeur : 6 points. */
const even = () => 1;
const line = (str: string, x: number, y: number): FontPiece => ({ str, transform: [12, 0, 0, 12, x, y], width: str.length * 6 });
/** Rectangle (base) qui couvre les caractères [from, to[ d'une ligne posée en (x, y). */
const over = (x: number, y: number, from: number, to: number) => ({ x: x + from * 6, y: 800 - y - 10, w: (to - from) * 6, h: 13 });

const PAGE = [
  line("Les cellules végétales contiennent des chloroplastes. La photo-", 50, 700),
  line("synthèse y transforme la lumière en énergie chimique, selon M. Calvin.", 50, 686),
  line("Elle produit du glucose.", 50, 672),
  line("1789 : prise de la Bastille", 50, 600),
];

describe("passages surlignés", () => {
  it("retrouve les mots couverts et la phrase autour", () => {
    const found = passageText(PAGE, [over(50, 700, 39, 52)], toBase, even)!;
    expect(found.text).toBe("chloroplastes");
    expect(found.sentence!.text).toBe("Les cellules végétales contiennent des chloroplastes.");
    const [[a, b]] = found.sentence!.marks;
    expect(found.sentence!.text.slice(a, b)).toBe("chloroplastes");
  });

  it("recolle un mot coupé en fin de ligne, sans couper la phrase après « M. »", () => {
    const start = PAGE[0].str!.indexOf("photo-");
    const found = passageText(PAGE, [over(50, 700, start, start + 6), over(50, 686, 0, 8)], toBase, even)!;
    expect(found.text).toBe("photosynthèse");
    expect(found.sentence!.text).toBe("La photosynthèse y transforme la lumière en énergie chimique, selon M. Calvin.");
  });

  it("laisse les mots à peine touchés et les lignes voisines", () => {
    // Le surligneur déborde de deux caractères sur « cellules » et de 3 points sur la ligne du dessous.
    const rect = over(50, 700, 10, 22);
    expect(passageText(PAGE, [{ ...rect, h: rect.h + 3 }], toBase, even)!.text).toBe("végétales");
    // Un bout de mot surligné seul : le mot entier est repris.
    expect(passageText(PAGE, [over(50, 686, 12, 15)], toBase, even)!.text).toBe("transforme");
  });

  it("le texte retenu au surlignage corrige une largeur mal estimée", () => {
    // Le surligneur semble déborder sur le mot d'avant.
    const rect = over(50, 686, 22, 32);
    expect(passageText(PAGE, [rect], toBase, even)!.text).toBe("la lumière");
    const found = passageText(PAGE, [rect], toBase, even, undefined, "lumière")!;
    expect(found.text).toBe("lumière");
    expect(found.sentence!.marks).toHaveLength(1);
    // Passage sur deux lignes, coupé dans un mot.
    const start = PAGE[0].str!.indexOf("photo-");
    expect(passageText(PAGE, [over(50, 700, start - 2, start + 6), over(50, 686, 0, 8)], toBase, even, undefined, "photo-\nsynthèse")!.text).toBe("photosynthèse");
    // Surlignage déplacé depuis : c'est la zone qui compte.
    expect(passageText(PAGE, [over(50, 700, 39, 52)], toBase, even, undefined, "glucose")!.text).toBe("chloroplastes");
  });

  it("un passage long se passe de phrase", () => {
    const found = passageText(PAGE, [over(50, 686, 0, 70), over(50, 672, 0, 24)], toBase, even)!;
    // Le début du mot, resté sur la ligne du dessus, est repris avec lui.
    expect(found.text.startsWith("photosynthèse y transforme")).toBe(true);
    expect(found.text.endsWith("du glucose.")).toBe(true);
    expect(found.sentence).toBeNull();
  });

  it("ne trouve rien hors du texte, mais sait où placer la zone", () => {
    const zone = { x: 50, y: 150, w: 100, h: 30 };
    expect(passageText(PAGE, [zone], toBase, even)).toBeNull();
    expect(zoneOrder(PAGE, zone, toBase)).toBe(2.5);
  });

  it("raccourcit une phrase très longue autour du mot", () => {
    const words = Array.from({ length: 120 }, (_, i) => `mot${i}`).join(" ");
    const at = words.indexOf("mot60");
    const { text, marks } = sentenceAround({ text: words, marks: [[at, at + 5]] });
    expect(text.length).toBeLessThan(290);
    expect(text.slice(...marks[0])).toBe("mot60");
    expect(text.startsWith("… ") && text.endsWith(" …")).toBe(true);
  });
});

const fonts = {
  regular: new Uint8Array(readFileSync("node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf")),
  bold: new Uint8Array(readFileSync("node_modules/pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf")),
};
const item = (text: string, patch: Partial<SheetItem> = {}): SheetItem => ({ color: "#fde047", text, marks: [], pages: [1], ...patch });
const sheet = (items: SheetItem[], patch: Partial<SheetInput> = {}): SheetInput => ({
  title: "Biologie",
  subtitle: "Fiche de révision",
  sections: [{ title: "Définitions", color: "#fde047", items }],
  legend: [],
  columns: 1,
  pageLabel: "p.",
  ...patch,
});

async function textOf(bytes: Uint8Array): Promise<string[]> {
  const pdf = await openPdf(bytes);
  const out: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    out.push(content.items.map((x) => ("str" in x ? x.str + (x.hasEOL ? "\n" : "") : "")).join(""));
  }
  await pdf.loadingTask.destroy();
  return out;
}

describe("fiche de révision", () => {
  it("écrit les passages, leurs pages et les caractères hors d'Europe de l'Ouest", async () => {
    const result = await revisionSheet(sheet([item("ΔE = α·x² ≤ 5 → œuvre, Łódź", { pages: [2, 5], note: "À savoir !" })]), fonts);
    const [text] = await textOf(result.bytes);
    expect(text).toContain("Biologie");
    expect(text).toContain("Définitions");
    expect(text).toContain("ΔE = α·x² ≤ 5 → œuvre, Łódź");
    expect(text.replace(/\s+/g, " ")).toContain("p. 2, 5");
    expect(text).toContain("À savoir !");
    expect(result).toMatchObject({ pages: 1, missing: false });
    // Les polices sont réduites aux caractères utilisés.
    expect(result.bytes.length).toBeLessThan(40_000);
  });

  it("signale un caractère absent de la police", async () => {
    const result = await revisionSheet(sheet([item("汉字")]), fonts);
    expect(result.missing).toBe(true);
    expect((await textOf(result.bytes))[0]).toContain("??");
  });

  it("serre le texte pour tenir en deux pages, en une ou deux colonnes", async () => {
    const long = "La photosynthèse transforme l'énergie lumineuse en énergie chimique dans les chloroplastes des cellules végétales.";
    const some = Array.from({ length: 42 }, (_, i) => item(`${i + 1}. ${long}`, { marks: [[4, 18]] }));
    const one = await revisionSheet(sheet(some), fonts);
    const two = await revisionSheet(sheet(some, { columns: 2 }), fonts);
    expect(one.pages).toBe(2);
    expect(two.pages).toBe(2);
    for (const result of [one, two]) {
      const text = (await textOf(result.bytes)).join("\n");
      for (let i = 1; i <= 42; i++) expect(text).toContain(`${i}. La photosynthèse`);
      expect((await PDFDocument.load(result.bytes)).getPageCount()).toBe(2);
    }
  });

  it("coupe un mot plus long que la colonne et garde les paragraphes", async () => {
    const result = await revisionSheet(sheet([item(`${"anticonstitutionnellement".repeat(6)}\nSuite`)], { columns: 2 }), fonts);
    const [text] = await textOf(result.bytes);
    expect(text.replace(/\s+/g, "")).toContain("anticonstitutionnellement".repeat(6));
    expect(text).toContain("Suite");
  });
});

describe("couleurs", () => {
  const passage = (id: string, color: string, text: string, patch: Partial<Passage> = {}): Passage => ({
    id, pageId: "p", pageIndex: 0, order: 0, color, underline: false, rects: [], text, sentence: null, note: "", ...patch,
  });

  it("nomme les couleurs du surligneur", () => {
    const names = ["#fde047", "#86efac", "#7dd3fc", "#f9a8d4", "#fdba74", "#c4b5fd", "#ffff00", "#dc2626", "#111827"].map(colorName);
    expect(names.map((n) => n.replace("colorName.", ""))).toEqual(["yellow", "green", "blue", "pink", "orange", "violet", "yellow", "red", "black"]);
  });

  it("range par couleur, réunit les mots d'une même phrase et les répétitions", () => {
    const text = "Le 14 juillet 1789, les Parisiens prennent la Bastille.";
    const list = [
      passage("a", "#7dd3fc", "14 juillet 1789", { sentence: { text, marks: [[3, 18]] } }),
      passage("b", "#7dd3fc", "Bastille", { sentence: { text, marks: [[46, 54]] }, note: "Prison" }),
      passage("c", "#fde047", "Privilège"),
      passage("d", "#fde047", "privilège", { pageIndex: 3 }),
      passage("e", "#ffff00", "Dîme"),
      passage("f", "#dc2626", "Souligné", { underline: true }),
    ];
    expect(groupsOf(list).map((g) => [g.key, g.count])).toEqual([["#7dd3fc", 2], ["#fde047", 2], ["#ffff00", 1], ["_#dc2626", 1]]);
    const titles = new Map([["#7dd3fc", "Dates"], ["#fde047", "Définitions"], ["#ffff00", "définitions"]]);
    const sections = sheetSections(list, new Map(), { titles, order: "color", context: true });
    expect(sections.map((s) => [s.title, s.items.length])).toEqual([["Dates", 1], ["Définitions", 2]]);
    expect(sections[0].items[0]).toMatchObject({ text, marks: [[3, 18], [46, 54]], note: "Prison", pages: [1] });
    expect(sections[1].items[0].pages).toEqual([1, 4]);
    // Sans la phrase, chaque mot est une entrée ; dans l'ordre du cours, une seule partie.
    const plain = sheetSections(list, new Map(), { titles, order: "page", context: false });
    expect(plain).toHaveLength(1);
    expect(plain[0].items.map((i) => i.text)).toEqual(["14 juillet 1789", "Bastille", "Privilège", "Dîme"]);
  });
});
