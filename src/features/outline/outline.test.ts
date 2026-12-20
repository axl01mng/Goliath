import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { makePdf, modelFor, openPdf } from "../../test/pdfFixtures";
import type { Bookmark, DocModel } from "../../state/types";
import { exportPdf } from "../export/exportPdf";
import { deletePages, movePages } from "../pages/pageOps";
import {
  cleanTitle,
  findBookmark,
  flatten,
  fromPdfOutline,
  indentBookmark,
  insertBookmark,
  insertionIndex,
  moveBookmark,
  outdentBookmark,
  removeBookmark,
  renameBookmark,
  targetIndex,
  type PdfOutlineNode,
} from "./outline";

const b = (id: string, items: Bookmark[] = [], pageId: string | null = null): Bookmark => ({ id, title: id.toUpperCase(), pageId, items });
const ids = (tree: Bookmark[]) => flatten(tree).map(({ bookmark, depth }) => `${"  ".repeat(depth)}${bookmark.id}`);

/** a [a1, a2], b, c */
const TREE = [b("a", [b("a1"), b("a2")]), b("b"), b("c")];

describe("arbre des signets", () => {
  it("renomme, et ignore un titre vide", () => {
    const tree = renameBookmark(TREE, "a2", "  Deuxième\npartie ");
    expect(findBookmark(tree, "a2")?.title).toBe("Deuxième partie");
    expect(renameBookmark(TREE, "a2", "   ")).toBe(TREE);
    // L'arbre d'origine n'est pas modifié (historique annuler/rétablir).
    expect(findBookmark(TREE, "a2")?.title).toBe("A2");
  });

  it("supprime un signet avec ses sous-signets", () => {
    expect(ids(removeBookmark(TREE, "a"))).toEqual(["b", "c"]);
    expect(ids(removeBookmark(TREE, "a1"))).toEqual(["a", "  a2", "b", "c"]);
  });

  it("insère après un signet, au même niveau, ou à une place de la racine", () => {
    expect(ids(insertBookmark(TREE, b("x"), { after: "a1" }))).toEqual(["a", "  a1", "  x", "  a2", "b", "c"]);
    expect(ids(insertBookmark(TREE, b("x"), { index: 1 }))).toEqual(["a", "  a1", "  a2", "x", "b", "c"]);
    expect(ids(insertBookmark(TREE, b("x"), { after: "absent" }))).toEqual(["a", "  a1", "  a2", "b", "c", "x"]);
  });

  it("monte et descend parmi les frères, sans sortir du niveau", () => {
    expect(ids(moveBookmark(TREE, "b", -1))).toEqual(["b", "a", "  a1", "  a2", "c"]);
    expect(ids(moveBookmark(TREE, "a2", -1))).toEqual(["a", "  a2", "  a1", "b", "c"]);
    expect(moveBookmark(TREE, "a1", -1)).toEqual(TREE);
    expect(moveBookmark(TREE, "c", 1)).toEqual(TREE);
  });

  it("décale d'un niveau vers la droite, puis vers la gauche", () => {
    const indented = indentBookmark(TREE, "b");
    expect(ids(indented)).toEqual(["a", "  a1", "  a2", "  b", "c"]);
    expect(findBookmark(indented, "a")?.open).toBe(true);
    expect(indentBookmark(TREE, "a")).toBe(TREE);
    expect(ids(outdentBookmark(indented, "b"))).toEqual(["a", "  a1", "  a2", "b", "c"]);
    // Un signet remonté vient juste après son ancien parent.
    expect(ids(outdentBookmark(TREE, "a1"))).toEqual(["a", "  a2", "a1", "b", "c"]);
    expect(outdentBookmark(TREE, "b")).toBe(TREE);
  });

  it("range un nouveau signet dans l'ordre des pages", async () => {
    const model = await modelFor(await makePdf(4));
    const [p1, , p3] = model.pages;
    const tree = [b("un", [], p1.id), b("trois", [], p3.id)];
    expect(insertionIndex(tree, model.pages, 0)).toBe(1);
    expect(insertionIndex(tree, model.pages, 1)).toBe(1);
    expect(insertionIndex(tree, model.pages, 3)).toBe(2);
    expect(targetIndex(tree[1], model.pages)).toBe(2);
    // La page déplacée est suivie par son signet.
    const moved = movePages(model, [p3.id], 0);
    expect(targetIndex(tree[1], moved.pages)).toBe(0);
    expect(targetIndex(tree[1], deletePages(model, [p3.id]).pages)).toBe(-1);
  });

  it("nettoie les titres", () => {
    expect(cleanTitle("  Chapitre\t1\n ")).toBe("Chapitre 1");
    expect(cleanTitle("x".repeat(500))).toHaveLength(300);
  });

  it("reprend le sommaire du fichier en pages du modèle", async () => {
    const nodes: PdfOutlineNode[] = [
      { title: "Intro", dest: "p1", bold: true, count: 1, items: [{ title: "Détail", dest: "p2", items: [] }] },
      { title: "Site", dest: null, url: "https://example.org", items: [] },
      { title: "Perdu", dest: "absent", items: [] },
    ];
    let n = 0;
    const tree = await fromPdfOutline(nodes, async (dest) => (dest === "absent" ? null : { pageId: `id-${dest}`, fraction: dest === "p2" ? 0.5 : 0 }), () => `k${++n}`);
    expect(tree).toEqual([
      { id: "k1", title: "Intro", pageId: "id-p1", bold: true, open: true, items: [{ id: "k2", title: "Détail", pageId: "id-p2", fraction: 0.5, items: [] }] },
      { id: "k3", title: "Site", pageId: null, url: "https://example.org", items: [] },
      { id: "k4", title: "Perdu", pageId: null, items: [] },
    ]);
  });
});

/** PDF avec un sommaire : « Chapitre 1 » (page 1) › « Partie 1.1 » (page 2), « Chapitre 2 » (page 3). */
async function pdfWithOutline(): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await makePdf(3));
  const ctx = doc.context;
  const [p1, p2, p3] = doc.getPages();
  const root = ctx.nextRef();
  const [c1, s11, c2] = [ctx.nextRef(), ctx.nextRef(), ctx.nextRef()];
  const dest = (ref: typeof p1.ref) => ctx.obj([ref, PDFName.of("Fit")]);
  ctx.assign(c1, ctx.obj({ Title: PDFHexString.fromText("Chapitre 1"), Parent: root, Next: c2, First: s11, Last: s11, Count: 1, Dest: dest(p1.ref) }));
  ctx.assign(s11, ctx.obj({ Title: PDFHexString.fromText("Partie 1.1"), Parent: c1, Dest: dest(p2.ref) }));
  ctx.assign(c2, ctx.obj({ Title: PDFHexString.fromText("Chapitre 2"), Parent: root, Prev: c1, A: { S: "GoTo", D: dest(p3.ref) } }));
  ctx.assign(root, ctx.obj({ Type: "Outlines", First: c1, Last: c2, Count: 3 }));
  doc.catalog.set(PDFName.of("Outlines"), root);
  doc.catalog.set(PDFName.of("OpenAction"), dest(p3.ref));
  return doc.save();
}

interface ReadNode {
  title: string;
  page: number | null;
  bold: boolean;
  open: boolean;
  url: string | null;
  items: ReadNode[];
}

/** Sommaire relu par PDF.js : titre, numéro de page visé (à partir de 1), style. */
async function readOutline(bytes: Uint8Array): Promise<ReadNode[]> {
  const pdf = await openPdf(bytes);
  try {
    type Node = { title: string; dest: unknown; bold: boolean; count?: number; url: string | null; items: Node[] };
    const convert = async (n: Node): Promise<ReadNode> => {
      const explicit = typeof n.dest === "string" ? await pdf.getDestination(n.dest) : (n.dest as unknown[] | null);
      const page = explicit?.length ? (await pdf.getPageIndex(explicit[0] as never)) + 1 : null;
      return { title: n.title, page, bold: n.bold, open: (n.count ?? 0) > 0, url: n.url ?? null, items: await Promise.all(n.items.map(convert)) };
    };
    return await Promise.all((((await pdf.getOutline()) ?? []) as Node[]).map(convert));
  } finally {
    await pdf.loadingTask.destroy();
  }
}

const input = (bytes: Uint8Array, model: DocModel) => ({ sources: { base: bytes }, baseKey: "base", model, assets: {}, options: { flatten: false } });

/** Nombre d'objets « page » dans le fichier, qu'ils soient dans l'arbre des pages ou non. */
async function pageObjects(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes);
  return doc.context.enumerateIndirectObjects().filter(([, obj]) => obj instanceof PDFDict && obj.lookupMaybe(PDFName.of("Type"), PDFName) === PDFName.of("Page")).length;
}

describe("sommaire à l'enregistrement", () => {
  it("garde le sommaire du fichier tant qu'on ne le modifie pas", async () => {
    const bytes = await pdfWithOutline();
    const { bytes: out } = await exportPdf(input(bytes, await modelFor(bytes)));
    const outline = await readOutline(out);
    expect(outline.map((n) => [n.title, n.page])).toEqual([["Chapitre 1", 1], ["Chapitre 2", 3]]);
    expect(outline[0].items[0]).toMatchObject({ title: "Partie 1.1", page: 2 });
  });

  it("ne garde pas dans le fichier une page supprimée que visait un signet", async () => {
    const bytes = await pdfWithOutline();
    const model = await modelFor(bytes);
    const { bytes: out } = await exportPdf(input(bytes, deletePages(model, [model.pages[2].id])));
    expect(await pageObjects(out)).toBe(2);
    const outline = await readOutline(out);
    expect(outline.map((n) => [n.title, n.page])).toEqual([["Chapitre 1", 1], ["Chapitre 2", null]]);
    // La page d'ouverture visait aussi la page supprimée.
    const doc = await PDFDocument.load(out);
    expect(doc.catalog.get(PDFName.of("OpenAction"))).toBeUndefined();
  });

  it("écrit le sommaire modifié, avec ses niveaux, ses pages et son style", async () => {
    const bytes = await makePdf(3);
    const model = await modelFor(bytes);
    const [p1, p2, p3] = model.pages;
    const outline: Bookmark[] = [
      { id: "a", title: "Introduction", pageId: p1.id, bold: true, open: true, items: [{ id: "a1", title: "But du cours", pageId: p2.id, fraction: 0.5, items: [] }] },
      { id: "b", title: "Exercices", pageId: p3.id, items: [{ id: "b1", title: "Corrigé", pageId: p3.id, items: [] }] },
      { id: "c", title: "Ressources en ligne", pageId: null, url: "https://example.org/cours", items: [] },
    ];
    const { bytes: out } = await exportPdf(input(bytes, { ...model, outline }));
    const read = await readOutline(out);
    expect(read).toEqual([
      { title: "Introduction", page: 1, bold: true, open: true, url: null, items: [{ title: "But du cours", page: 2, bold: false, open: false, url: null, items: [] }] },
      { title: "Exercices", page: 3, bold: false, open: false, url: null, items: [{ title: "Corrigé", page: 3, bold: false, open: false, url: null, items: [] }] },
      { title: "Ressources en ligne", page: null, bold: false, open: false, url: "https://example.org/cours", items: [] },
    ]);
    // Compteurs : 4 signets visibles (« Corrigé » est replié sous « Exercices »).
    const doc = await PDFDocument.load(out);
    const root = doc.catalog.lookup(PDFName.of("Outlines"), PDFDict);
    expect(root.get(PDFName.of("Count"))?.toString()).toBe("4");
  });

  it("suit les pages déplacées, et vise la bonne hauteur", async () => {
    const bytes = await makePdf([{ width: 300, height: 400 }, { width: 300, height: 400 }]);
    const model = await modelFor(bytes);
    const [p1, p2] = model.pages;
    const outline: Bookmark[] = [{ id: "x", title: "Milieu de la 2", pageId: p2.id, fraction: 0.25, items: [] }];
    const moved = movePages({ ...model, outline }, [p2.id], 0);
    const { bytes: out } = await exportPdf(input(bytes, moved));
    expect((await readOutline(out))[0].page).toBe(1);
    const pdf = await openPdf(out);
    const [item] = (await pdf.getOutline()) as { dest: unknown[] }[];
    // Un quart de la hauteur depuis le haut : y = 400 − 100 dans le repère du PDF.
    expect(item.dest[3]).toBe(300);
    await pdf.loadingTask.destroy();
    expect(p1).toBeDefined();
  });

  it("retire le sommaire du fichier quand on supprime tous les signets", async () => {
    const bytes = await pdfWithOutline();
    const model = await modelFor(bytes);
    const { bytes: out } = await exportPdf(input(bytes, { ...model, outline: [] }));
    expect(await readOutline(out)).toEqual([]);
    expect(await pageObjects(out)).toBe(3);
  });

  it("retire les liens vers une page supprimée", async () => {
    const doc = await PDFDocument.load(await makePdf(2));
    const [p1, p2] = doc.getPages();
    const link = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 50, 50], Dest: [p2.ref, PDFName.of("Fit")] }));
    p1.node.set(PDFName.of("Annots"), doc.context.obj([link]));
    doc.catalog.set(PDFName.of("Names"), doc.context.obj({ Dests: { Names: [PDFString.of("fin"), [p2.ref, PDFName.of("Fit")]] } }));
    const bytes = await doc.save();
    const model = await modelFor(bytes);
    const { bytes: out } = await exportPdf(input(bytes, deletePages(model, [model.pages[1].id])));
    expect(await pageObjects(out)).toBe(1);
  });
});
