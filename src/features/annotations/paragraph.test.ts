import { describe, expect, it } from "vitest";
import { joinLines, paragraphAt, type TextPiece } from "./paragraph";

/** Une ligne de texte de 10 pt (12 pt d'une ligne de base à l'autre), en un ou plusieurs morceaux. */
const line = (row: number, text: string, x = 72, w = 450, size = 10, top = 100): TextPiece => ({ text, rect: { x, y: top + row * 12, w, h: size } });

describe("paragraphe autour d'un clic", () => {
  const page: TextPiece[] = [
    { text: "Exercice 1", rect: { x: 72, y: 70, w: 80, h: 14 } },
    line(0, "Un premier paragraphe qui commence ici et qui"),
    line(1, "continue sur une deuxième ligne pleine jusqu'à la"),
    line(2, "marge, puis se termine.", 72, 150),
    line(4, "Second paragraphe, après une ligne vide, qui"),
    line(5, "tient sur deux lignes.", 72, 140),
  ];

  it("reprend toutes les lignes du paragraphe, d'où que l'on clique", () => {
    for (const hit of [1, 2, 3]) {
      const p = paragraphAt(page, hit)!;
      expect(p.text).toBe("Un premier paragraphe qui commence ici et qui continue sur une deuxième ligne pleine jusqu'à la marge, puis se termine.");
      expect(p.lines).toBe(3);
      expect(p.rect).toEqual({ x: 72, y: 100, w: 450, h: 34 });
      expect(p.leading).toBe(12);
      expect(p.size).toBe(10);
    }
  });

  it("s'arrête au titre, à la ligne vide et à la dernière ligne courte", () => {
    expect(paragraphAt(page, 0)!.lines).toBe(1);
    expect(paragraphAt(page, 4)!.text).toBe("Second paragraphe, après une ligne vide, qui tient sur deux lignes.");
    expect(paragraphAt(page, 5)!.lines).toBe(2);
  });

  it("une ligne courte suivie d'une autre : deux paragraphes", () => {
    const pieces = [line(0, "Fin du premier.", 72, 100), line(1, "Début du second, qui va jusqu'à la marge droite"), line(2, "et finit ici.", 72, 90)];
    expect(paragraphAt(pieces, 0)!.lines).toBe(1);
    expect(paragraphAt(pieces, 2)!.text).toBe("Début du second, qui va jusqu'à la marge droite et finit ici.");
  });

  it("garde le retrait de première ligne dans le paragraphe, mais pas celui du suivant", () => {
    const pieces = [
      line(0, "Retrait de première ligne, puis le texte", 96, 426),
      line(1, "revient à la marge et continue jusqu'au bout"),
      line(2, "de la ligne.", 72, 80),
      line(3, "Nouveau paragraphe en retrait lui aussi", 96, 426),
      line(4, "sur deux lignes.", 72, 110),
    ];
    expect(paragraphAt(pieces, 1)!.lines).toBe(3);
    expect(paragraphAt(pieces, 0)!.rect.x).toBe(72);
    expect(paragraphAt(pieces, 4)!.text).toBe("Nouveau paragraphe en retrait lui aussi sur deux lignes.");
  });

  it("chaque élément d'une liste reste à part", () => {
    const pieces = [line(0, "• premier point qui est assez long pour aller au bout"), line(1, "  de la ligne", 84, 80), line(2, "• second point")];
    expect(paragraphAt(pieces, 0)!.text).toBe("• premier point qui est assez long pour aller au bout de la ligne");
    expect(paragraphAt(pieces, 2)!.lines).toBe(1);
    const numbered = [line(0, "1. Calculer la somme de tous les termes de la suite jusqu'au"), line(1, "2. Conclure.", 72, 80)];
    expect(paragraphAt(numbered, 0)!.lines).toBe(1);
  });

  it("deux colonnes : le paragraphe reste dans la sienne", () => {
    const col = (row: number, text: string, x: number, w = 200) => line(row, text, x, w);
    const pieces = [col(0, "Colonne gauche, première ligne", 72), col(0, "Colonne droite, première ligne", 300), col(1, "Colonne gauche, suite", 72, 120), col(1, "Colonne droite, deuxième", 300), col(2, "et fin.", 300, 50)];
    expect(paragraphAt(pieces, 1)!.text).toBe("Colonne droite, première ligne Colonne droite, deuxième et fin.");
    expect(paragraphAt(pieces, 0)!.text).toBe("Colonne gauche, première ligne Colonne gauche, suite");
  });

  it("une ligne en plusieurs morceaux, avec un exposant", () => {
    const pieces: TextPiece[] = [
      { text: "L'aire vaut 12 cm", rect: { x: 72, y: 100, w: 90, h: 10 } },
      { text: "2", rect: { x: 162, y: 97, w: 4, h: 6 } },
      { text: "environ, ce qui est", rect: { x: 170, y: 100, w: 352, h: 10 } },
      line(1, "bien plus que prévu.", 72, 120),
    ];
    const p = paragraphAt(pieces, 1)!;
    expect(p.lines).toBe(2);
    expect(p.text).toBe("L'aire vaut 12 cm2 environ, ce qui est bien plus que prévu.");
  });

  it("les lignes d'un tableau trop espacées ne forment pas un paragraphe", () => {
    const pieces = [line(0, "Nom de la case, assez long pour la largeur"), line(2, "Autre case, assez longue elle aussi pour")];
    expect(paragraphAt(pieces, 0)!.lines).toBe(1);
  });

  it("reconnaît un texte justifié", () => {
    const justified = [line(0, "a"), line(1, "b"), line(2, "c", 72, 100)];
    expect(paragraphAt(justified, 0)!.justified).toBe(true);
    const ragged = [line(0, "a", 72, 450), line(1, "b", 72, 400), line(2, "c", 72, 100)];
    expect(paragraphAt(ragged, 0)!.justified).toBe(false);
    // Deux lignes qui finissent par hasard à 5 points l'une de l'autre : pas justifié.
    const close = [line(0, "a", 72, 445), line(1, "b", 72, 450), line(2, "c", 72, 100)];
    expect(paragraphAt(close, 0)!.justified).toBe(false);
  });

  it("rien à cet endroit", () => {
    expect(paragraphAt([{ text: "  ", rect: { x: 0, y: 0, w: 5, h: 10 } }], 0)).toBeNull();
  });
});

describe("lignes mises bout à bout", () => {
  it("garde les traits d'union, retire les coupures conditionnelles", () => {
    expect(joinLines(["Il est peut-", "être là"])).toBe("Il est peut-être là");
    expect(joinLines(["une exem\u00ad", "ple"])).toBe("une exemple");
    expect(joinLines(["deux", "mots"])).toBe("deux mots");
  });
});
