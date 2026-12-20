import { describe, expect, it } from "vitest";
import { htmlToText, parseCards, parseDelimited, toAnki } from "./exchange";

describe("cartes : export pour Anki", () => {
  it("écrit une carte par ligne avec les en-têtes d'Anki", () => {
    const text = toAnki("Histoire – 4e", [
      { front: "Date de la prise de la Bastille ?", back: "14 juillet 1789" },
      { front: "Le _____ est un régime", back: "absolutisme\n(roi)" },
    ]);
    expect(text.split("\n")).toEqual(["#separator:tab", "#html:true", "#deck:Histoire – 4e", "Date de la prise de la Bastille ?\t14 juillet 1789", "Le _____ est un régime\tabsolutisme<br>(roi)", ""]);
  });

  it("protège le HTML, les tabulations et les guillemets", () => {
    const [, , , line] = toAnki("x", [{ front: 'a < b & "c"', back: "un\tdeux" }]).split("\n");
    expect(line).toBe("a &lt; b &amp; &quot;c&quot;\tun deux");
  });

  it("se relit à l'identique", () => {
    const cards = [
      { front: "2 < 3 ?", back: "oui\net 3 > 2" },
      { front: "« Guillemets » et \"anglais\"", back: "x ; y, z" },
    ];
    expect(parseCards(toAnki("Maths", cards))).toEqual({ title: "Maths", cards });
  });
});

describe("cartes : import", () => {
  it("lit un fichier exporté par Anki (HTML, paquet imbriqué)", () => {
    const text = "#separator:tab\n#html:true\n#deck:Langues::Anglais\n#tags column:3\nto run<br>(irregular)\tcourir&nbsp;: <b>ran</b>, run\tverbes\n";
    expect(parseCards(text)).toEqual({ title: "Langues › Anglais", cards: [{ front: "to run\n(irregular)", back: "courir : ran, run" }] });
  });

  it("lit un CSV de tableur français (point-virgule, guillemets, ligne d'en-tête)", () => {
    const text = '\uFEFFQuestion;Réponse\r\nCapitale de la France ?;Paris\r\n"Deux ; points";"sur\r\ndeux lignes"\r\n\'=2+2;quatre\r\n';
    expect(parseCards(text)).toEqual({
      title: null,
      cards: [
        { front: "Capitale de la France ?", back: "Paris" },
        { front: "Deux ; points", back: "sur\ndeux lignes" },
        { front: "=2+2", back: "quatre" },
      ],
    });
  });

  it("devine la virgule et ignore les lignes vides", () => {
    expect(parseCards("chat,cat\n\nchien,dog\n").cards).toEqual([
      { front: "chat", back: "cat" },
      { front: "chien", back: "dog" },
    ]);
  });

  it("garde une carte sans réponse, à compléter", () => {
    expect(parseCards("une question seule\n").cards).toEqual([{ front: "une question seule", back: "" }]);
  });

  it("n'interprète pas comme HTML un texte ordinaire avec < et >", () => {
    expect(parseCards("#html:false\na <b> c\td").cards).toEqual([{ front: "a <b> c", back: "d" }]);
    expect(parseCards("3 < 5\tvrai").cards).toEqual([{ front: "3 < 5", back: "vrai" }]);
  });
});

describe("tableaux délimités", () => {
  it("gère guillemets doublés, séparateur et retours à la ligne dans un champ", () => {
    expect(parseDelimited('a;"b ""c"";d"\n"e\nf";g', ";")).toEqual([
      ["a", 'b "c";d'],
      ["e\nf", "g"],
    ]);
  });

  it("retire balises, sons et entités d'un champ HTML", () => {
    expect(htmlToText("<div>Un</div><div>deux&#39;s [sound:a.mp3]</div><img src=x>&#x1F600;")).toBe("Un\ndeux's\n😀");
  });
});
