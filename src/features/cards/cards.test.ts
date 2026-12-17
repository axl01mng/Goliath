import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openPdf } from "../../test/pdfFixtures";
import { answered, BLANK, cardFrom, dueCards, INTERVALS, mergeCards, newCard, nextDay, nextQueue, normalizeDecks, shuffled, today, type Deck } from "./cards";
import { cardsPdf, CARDS_PER_PAGE } from "./cardsPdf";

const passage = (text: string, extra: Partial<Parameters<typeof cardFrom>[0]> = {}) => cardFrom({ text, sentence: null, note: "", ...extra });

describe("cartes : questions tirées du cours", () => {
  it("cache les mots surlignés dans leur phrase", () => {
    const text = "Le 14 juillet 1789, les Parisiens prennent la Bastille.";
    expect(passage("14 juillet 1789", { sentence: { text, marks: [[3, 18]] } })).toEqual({ front: `Le ${BLANK}, les Parisiens prennent la Bastille.`, back: "14 juillet 1789" });
  });

  it("sépare un terme de sa définition", () => {
    expect(passage("Absolutisme : régime dans lequel le roi détient tous les pouvoirs.")).toEqual({ front: "Absolutisme", back: "Régime dans lequel le roi détient tous les pouvoirs." });
    expect(passage("Photosynthèse = fabrication de matière organique")!.front).toBe("Photosynthèse");
    expect(passage("Privilège – avantage accordé à un groupe")!.front).toBe("Privilège");
    // Un mot composé ou une heure ne sont pas des définitions.
    expect(passage("Peut-être que le roi viendra demain matin")!.front).toBe("Peut-être que le …");
  });

  it("une note en forme de question devient la question ; une autre accompagne la réponse", () => {
    expect(passage("le Comité de salut public", { note: "Qui dirige la Terreur ?" })).toEqual({ front: "Qui dirige la Terreur ?", back: "le Comité de salut public" });
    expect(passage("Terreur : gouvernement d'exception", { note: "pas terrorisme !" })!.back).toBe("Gouvernement d'exception\n(pas terrorisme !)");
  });

  it("un schéma sans texte ne donne pas de carte ; un mot seul attend sa réponse", () => {
    expect(passage("")).toBeNull();
    expect(passage("Versailles")).toEqual({ front: "Versailles", back: "" });
  });

  it("refaire les cartes garde la progression et les ajouts", () => {
    const old = [{ ...newCard("Absolutisme", "x"), level: 3, due: 50 }, { ...newCard("Ajoutée à la main", "y"), level: 1 }];
    const merged = mergeCards(old, [{ front: "absolutisme ", back: "autre" }, { front: "Privilège", back: "z" }, { front: "Privilège", back: "double" }]);
    expect(merged.map((c) => [c.front, c.level])).toEqual([["Absolutisme", 3], ["Privilège", 0], ["Ajoutée à la main", 1]]);
  });
});

describe("cartes : révisions espacées", () => {
  const day = 20000;

  it("espace les cartes sues et ramène les ratées", () => {
    let card = newCard("q", "r");
    const gaps = INTERVALS.slice(1).map(() => {
      card = answered(card, true, day);
      return card.due - day;
    });
    expect(gaps).toEqual(INTERVALS.slice(1));
    expect(answered(card, true, day).due - day).toBe(60);
    expect(answered(card, false, day)).toMatchObject({ level: 0, due: day });
  });

  it("ne propose que les cartes du jour, complètes", () => {
    const deck: Deck = { id: "d", title: "", cards: [{ ...newCard("a", "b"), due: day }, { ...newCard("c", "d"), due: day + 3 }, newCard("sans réponse")] };
    expect(dueCards(deck, day).map((c) => c.front)).toEqual(["a"]);
    expect(nextDay({ ...deck, cards: deck.cards.slice(1) }, day)).toBe(3);
    expect(nextDay({ ...deck, cards: [] }, day)).toBeNull();
  });

  it("une carte ratée revient un peu plus loin dans la séance", () => {
    expect(nextQueue(["a", "b", "c", "d", "e"], false)).toEqual(["b", "c", "d", "a", "e"]);
    expect(nextQueue(["a", "b"], false)).toEqual(["b", "a"]);
    expect(nextQueue(["a"], false)).toEqual(["a"]);
    expect(nextQueue(["a", "b"], true)).toEqual(["b"]);
    expect([...shuffled([1, 2, 3, 4, 5], 42)].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("le jour change à minuit, heure locale", () => {
    expect(today(new Date(2026, 11, 17, 23, 59)) + 1).toBe(today(new Date(2026, 11, 18, 0, 1)));
  });

  it("vérifie les cartes relues", () => {
    expect(normalizeDecks([{ id: "d", title: 3, cards: [{ id: "c", front: "a", level: 99, due: -4 }, { id: "c" }, null] }, {}, 4])).toEqual([
      { id: "d", title: "", cards: [{ id: "c", front: "a", back: "", level: 6, due: 0 }] },
    ]);
  });
});

describe("cartes : impression", () => {
  const font = (name: string) => new Uint8Array(readFileSync(`node_modules/pdfjs-dist/standard_fonts/${name}.ttf`));
  const fonts = { regular: font("LiberationSans-Regular"), bold: font("LiberationSans-Bold") };

  it("chaque réponse tombe au dos de sa question", async () => {
    const cards = Array.from({ length: 11 }, (_, i) => ({ front: `Question${i}`, back: `Reponse${i}` }));
    const pdf = await openPdf(await cardsPdf("Histoire", cards, fonts));
    expect(pdf.numPages).toBe(2 * Math.ceil(11 / CARDS_PER_PAGE));
    const spots = async (n: number, word: string) => {
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      return new Map(items.flatMap((i) => ("str" in i && i.str.startsWith(word) ? [[Number(i.str.slice(word.length)), { x: i.transform[4] + i.width / 2, y: i.transform[5] }] as const] : [])));
    };
    for (const [front, back] of [[1, 2], [3, 4]]) {
      const [a, b] = [await spots(front, "Question"), await spots(back, "Reponse")];
      expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
      // Feuille retournée sur le bord long : la gauche devient la droite.
      for (const [i, p] of a) {
        expect(b.get(i)!.x).toBeCloseTo(595.28 - p.x, 0);
        expect(b.get(i)!.y).toBeCloseTo(p.y, 0);
      }
    }
    await pdf.loadingTask.destroy();
  });

  it("un long texte rapetisse pour tenir sur sa carte", async () => {
    const pdf = await openPdf(await cardsPdf("x", [{ front: "mot ".repeat(140), back: "Σ α → ∞" }], fonts));
    const { items } = await (await pdf.getPage(1)).getTextContent();
    const ys = items.flatMap((i) => ("str" in i && i.str.trim() ? [i.transform[5]] : []));
    expect(Math.min(...ys)).toBeGreaterThan(841.89 - 841.89 / 4);
    await pdf.loadingTask.destroy();
  });
});
