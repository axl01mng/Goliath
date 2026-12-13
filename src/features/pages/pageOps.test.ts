import { describe, expect, it } from "vitest";
import type { Annotation, DocModel } from "../../state/types";
import {
  blankPage,
  deletePages,
  duplicatePages,
  insertBlankPage,
  insertPages,
  movePages,
  pagesFromSource,
  rotatePages,
  subsetModel,
  usedSources,
} from "./pageOps";

function model(n: number): DocModel {
  const pages = pagesFromSource(
    "src",
    Array.from({ length: n }, (_, i) => ({ view: [0, 0, 100 + i, 200] as [number, number, number, number], rotate: 0 })),
  );
  const annotations: Annotation[] = pages.map((p, i) => ({
    id: `a${i}`,
    pageId: p.id,
    type: "note",
    at: { x: 1, y: 1 },
    text: `n${i}`,
    color: "#facc15",
  }));
  return { pages, annotations, formValues: {} };
}

const order = (m: DocModel, ref: DocModel) => m.pages.map((p) => ref.pages.findIndex((q) => q.id === p.id));

describe("pagesFromSource", () => {
  it("applique la rotation intrinsèque et normalise la zone visible", () => {
    const [p] = pagesFromSource("k", [{ view: [10, 20, 310, 520], rotate: 90 }]);
    expect(p).toMatchObject({ width: 500, height: 300, baseRotation: 90, view: [10, 20, 310, 520], source: "k", index: 0 });
    const [q] = pagesFromSource("k", [{ view: [0, 0, 100, 50], rotate: -90 }]);
    expect(q.baseRotation).toBe(270);
  });
});

describe("rotatePages", () => {
  it("fait pivoter uniquement les pages choisies, modulo 360", () => {
    const m = model(3);
    const r = rotatePages(rotatePages(m, [m.pages[1].id], 90), [m.pages[1].id], -180);
    expect(r.pages.map((p) => p.rotation)).toEqual([0, 270, 0]);
    expect(rotatePages(m, [], 90)).toBe(m);
  });
});

describe("deletePages", () => {
  it("supprime les pages et leurs annotations", () => {
    const m = model(4);
    const r = deletePages(m, [m.pages[1].id, m.pages[2].id]);
    expect(order(r, m)).toEqual([0, 3]);
    expect(r.annotations.map((a) => a.id)).toEqual(["a0", "a3"]);
  });

  it("garde toujours au moins une page", () => {
    const m = model(2);
    expect(deletePages(m, m.pages.map((p) => p.id))).toBe(m);
  });
});

describe("duplicatePages", () => {
  it("insère chaque copie après son original avec ses annotations", () => {
    const m = model(3);
    const { model: r, created } = duplicatePages(m, [m.pages[0].id, m.pages[2].id]);
    expect(created).toHaveLength(2);
    expect(r.pages).toHaveLength(5);
    expect(r.pages[1].id).toBe(created[0]);
    expect(r.pages[4].id).toBe(created[1]);
    expect(r.pages[1]).toMatchObject({ source: "src", index: 0 });
    const copied = r.annotations.filter((a) => a.pageId === created[0]);
    expect(copied).toHaveLength(1);
    expect(copied[0].id).not.toBe("a0");
    expect((copied[0] as { text: string }).text).toBe("n0");
  });
});

describe("insertBlankPage", () => {
  it("reprend la taille affichée de la page voisine", () => {
    let m = model(2);
    m = rotatePages(m, [m.pages[0].id], 90);
    const { model: r, created } = insertBlankPage(m, 1);
    expect(r.pages[1].id).toBe(created);
    expect(r.pages[1]).toMatchObject({ kind: "blank", width: 200, height: 100, rotation: 0 });
  });

  it("utilise le format A4 dans un document vide", () => {
    const empty: DocModel = { pages: [], annotations: [], formValues: {} };
    const { model: r } = insertBlankPage(empty, 0);
    expect(Math.round(r.pages[0].width)).toBe(595);
  });
});

describe("movePages", () => {
  it("déplace une page vers le début ou la fin", () => {
    const m = model(4);
    expect(order(movePages(m, [m.pages[3].id], 0), m)).toEqual([3, 0, 1, 2]);
    expect(order(movePages(m, [m.pages[0].id], 4), m)).toEqual([1, 2, 3, 0]);
  });

  it("déplace un groupe de pages en gardant leur ordre", () => {
    const m = model(6);
    const ids = [m.pages[4].id, m.pages[1].id];
    expect(order(movePages(m, ids, 3), m)).toEqual([0, 2, 1, 4, 3, 5]);
    expect(order(movePages(m, ids, 0), m)).toEqual([1, 4, 0, 2, 3, 5]);
  });

  it("renvoie le même modèle si rien ne bouge", () => {
    const m = model(3);
    expect(movePages(m, [m.pages[1].id], 1)).toBe(m);
    expect(movePages(m, [m.pages[1].id], 2)).toBe(m);
  });
});

describe("insertPages / subsetModel / usedSources", () => {
  it("insère des pages d'une autre source", () => {
    const m = model(2);
    const extra = pagesFromSource("other", [{ view: [0, 0, 10, 10], rotate: 0 }]);
    const r = insertPages(m, extra, 1);
    expect(r.pages.map((p) => p.source)).toEqual(["src", "other", "src"]);
    expect(usedSources(r)).toEqual(["src", "other"]);
    expect(usedSources(insertPages(m, [blankPage()]))).toEqual(["src"]);
  });

  it("extrait des pages, y compris en double", () => {
    const m = model(4);
    const r = subsetModel(m, [2, 0, 2]);
    expect(r.pages.map((p) => p.index)).toEqual([2, 0, 2]);
    expect(new Set(r.pages.map((p) => p.id)).size).toBe(3);
    expect(r.annotations.map((a) => (a as { text: string }).text).sort()).toEqual(["n0", "n2", "n2"]);
  });
});
