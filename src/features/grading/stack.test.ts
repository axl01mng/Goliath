import { describe, expect, it } from "vitest";
import { copyFiles, cutStack, guessEvery, isBlankPage, missingNames, nameCopies, parseNames, separators, type CutOptions } from "./stack";

const base: CutOptions = { mode: "every", every: 2, sizes: {}, dropBlank: false };
const pages = (text: string) => [...text].map((c) => c === "_");
const shape = (blanks: string, options: Partial<CutOptions>) => cutStack(pages(blanks), { ...base, ...options }).map((c) => c.pages.join());

describe("paquet de copies : découpage", () => {
  it("même nombre de pages pour tous", () => {
    expect(shape("xxxxxx", {})).toEqual(["0,1", "2,3", "4,5"]);
    expect(shape("xxxxx", {})).toEqual(["0,1", "2,3", "4"]);
  });

  it("une copie plus longue décale les suivantes", () => {
    expect(shape("xxxxxxx", { sizes: { 2: 3 } })).toEqual(["0,1", "2,3,4", "5,6"]);
    // Corrections périmées : elles ne visent plus une première page, elles sont sans effet.
    expect(shape("xxxxxx", { sizes: { 3: 1 } })).toEqual(["0,1", "2,3", "4,5"]);
  });

  it("retire les dos blancs et les feuilles vides", () => {
    expect(shape("x_xxx_", { dropBlank: true })).toEqual(["0", "2,3", "4"]);
    expect(shape("xx__xx", { dropBlank: true })).toEqual(["0,1", "4,5"]);
  });

  it("feuille blanche entre les copies, en recto ou en recto verso", () => {
    expect(shape("xx_x_xxx", { mode: "blank" })).toEqual(["0,1", "3", "5,6,7"]);
    // Recto verso : la page blanche seule est un dos de copie.
    expect(shape("xxx_xx__xx__x_", { mode: "blank", dropBlank: true })).toEqual(["0,1,2,4,5", "8,9", "12"]);
    expect(separators(pages("_xx_")).filter(Boolean)).toHaveLength(2);
    expect(shape("xxxx", { mode: "blank" })).toEqual(["0,1,2,3"]);
  });

  it("devine le nombre de pages", () => {
    expect(guessEvery(104, 26)).toBe(4);
    expect(guessEvery(105, 26)).toBe(2);
    expect(guessEvery(30, 0)).toBe(2);
  });
});

describe("paquet de copies : noms", () => {
  it("lit une liste collée d'un tableur", () => {
    expect(parseNames("Nom\tPrénom\tClasse\nDUPONT\tMarie\t4B\nMARTIN\tPaul\t4B\n\nDUPONT\tMarie\t4B")).toEqual(["DUPONT Marie", "MARTIN Paul"]);
    expect(parseNames('1. Dupont Marie\n2) Martin  Paul\n3 Élan Léo\n"Yvon";"Eva"')).toEqual(["Dupont Marie", "Martin Paul", "Élan Léo", "Yvon Eva"]);
    // Une élève nommée « Nomin » n'est pas un en-tête.
    expect(parseNames("Nomin Alice\nPaul")).toEqual(["Nomin Alice", "Paul"]);
  });

  const list = ["Alba", "Bruno", "Chloé", "David", "Emma"];
  const copies = cutStack(pages("xxxx"), { ...base, every: 1 });

  it("suit l'ordre de la liste ; un absent se corrige en une fois", () => {
    expect(nameCopies(copies, list, {}, true)).toEqual(["Alba", "Bruno", "Chloé", "David"]);
    const fixed = nameCopies(copies, list, { 1: "chloe" }, true);
    expect(fixed).toEqual(["Alba", "chloe", "David", "Emma"]);
    expect(missingNames(list, fixed)).toEqual(["Bruno"]);
  });

  it("une copie mal rangée ne fait pas donner deux fois le même nom", () => {
    expect(nameCopies(copies, list, { 0: "Bruno", 1: "Alba" }, true)).toEqual(["Bruno", "Alba", "Chloé", "David"]);
    expect(nameCopies(copies, list, { 3: "Bruno" }, true)).toEqual(["Alba", "Chloé", "David", "Bruno"]);
    expect(nameCopies(copies, list, { 2: "" }, true)).toEqual(["Alba", "Bruno", "", "Chloé"]);
    expect(nameCopies(copies, list, { 2: "Emma" }, false)).toEqual(["", "", "Emma", ""]);
  });

  it("nomme les fichiers", () => {
    expect(copyFiles(" DM 3 ", ["Alba", ""], (n) => `copie ${n}`)).toEqual(["DM 3 - Alba.pdf", "DM 3 - copie 2.pdf"]);
  });
});

describe("paquet de copies : pages blanches", () => {
  const [w, h] = [400, 566];
  const page = (paper: number, noise: number, draw?: (set: (x: number, y: number, v: number) => void) => void) => {
    const data = new Uint8ClampedArray(w * h * 4);
    let seed = 7;
    for (let i = 0; i < w * h; i++) {
      seed = (seed * 16807) % 2147483647;
      data.fill(paper + Math.round(((seed / 2147483647) * 2 - 1) * noise), i * 4, i * 4 + 3);
    }
    draw?.((x, y, v) => data.fill(v, (y * w + x) * 4, (y * w + x) * 4 + 3));
    return isBlankPage(data, w, h);
  };

  it("reconnaît une page vide malgré le bruit, les bords et la transparence", () => {
    expect(page(255, 0)).toBe(true);
    expect(page(228, 14)).toBe(true);
    // Ombre du scanner sur un bord et perforations.
    expect(page(235, 8, (set) => { for (let y = 0; y < h; y++) for (let x = 0; x < 12; x++) set(x, y, 40); })).toBe(true);
    // Écriture du verso, pâle.
    expect(page(235, 8, (set) => { for (let y = 100; y < 400; y += 10) for (let x = 60; x < 340; x++) set(x, y, 205); })).toBe(true);
  });

  it("garde une page où il n'y a que quelques mots", () => {
    expect(page(235, 8, (set) => { for (let k = 0; k < 90; k++) { set(60 + k, 60, 90); set(60 + k, 61, 90); } })).toBe(false);
  });
});
