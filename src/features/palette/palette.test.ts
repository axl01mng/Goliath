import { describe, expect, it } from "vitest";
import { availableWithoutDocument, commandItems, fromAccelerator, normalize, remember, scoreItem, searchItems, type CatalogEntry, type PaletteItem } from "./palette";

const CATALOG: CatalogEntry[] = [
  { id: "new_document", label: "Nouveau document…", path: ["Fichier"], accelerator: "CmdOrCtrl+N" },
  { id: "save", label: "Enregistrer", path: ["Fichier"], accelerator: "CmdOrCtrl+S" },
  { id: "save_as", label: "Enregistrer sous…", path: ["Fichier"], accelerator: "CmdOrCtrl+Shift+S" },
  { id: "compress", label: "Réduire la taille…", path: ["Fichier"], accelerator: null },
  { id: "protect", label: "Protéger par mot de passe…", path: ["Fichier"], accelerator: null },
  { id: "qcm_create", label: "Créer un QCM…", path: ["Outils", "QCM"], accelerator: null },
  { id: "qcm_grade", label: "Corriger des QCM…", path: ["Outils", "QCM"], accelerator: null },
  { id: "merge", label: "Fusionner des PDF…", path: ["Outils"], accelerator: null },
  { id: "tool_highlight", label: "Surligner", path: ["Outils", "Annoter"], accelerator: null },
  { id: "geo_compass", label: "Compas", path: ["Outils", "Géométrie"], accelerator: null },
  { id: "command_palette", label: "Rechercher une commande…", path: ["Aide"], accelerator: "CmdOrCtrl+K" },
];

const items = (hasDocument = true) => commandItems(CATALOG, { hasDocument, keysFor: (e) => e.accelerator ?? undefined });
const labels = (list: PaletteItem[]) => list.map((i) => i.label);

describe("palette de commandes", () => {
  it("ignore les accents, la casse et la ponctuation", () => {
    expect(normalize("Créer un QCM…")).toBe("creer un qcm");
    expect(normalize("  Géométrie › Compas ")).toBe("geometrie compas");
  });

  it("reprend le menu, sans les points de suspension ni la palette elle-même", () => {
    const list = items();
    expect(list.find((i) => i.key === "qcm_create")).toMatchObject({ label: "Créer un QCM", detail: "Outils › QCM", kind: "command" });
    expect(list.some((i) => i.key === "command_palette")).toBe(false);
  });

  it("ne propose sans document que les commandes qui n'en ont pas besoin", () => {
    const keys = items(false).map((i) => i.key);
    expect(keys).toEqual(["new_document", "qcm_create", "qcm_grade", "merge"]);
    expect(availableWithoutDocument("save")).toBe(false);
  });

  it("trouve une commande par un début de mot, sans accents", () => {
    expect(labels(searchItems(items(), "creer", []))[0]).toBe("Créer un QCM");
    expect(labels(searchItems(items(), "fusion", []))).toEqual(["Fusionner des PDF"]);
    expect(labels(searchItems(items(), "mot passe", []))).toEqual(["Protéger par mot de passe"]);
  });

  it("cherche aussi dans le chemin du menu et les mots-clés", () => {
    expect(labels(searchItems(items(), "geometrie", []))).toEqual(["Compas"]);
    // « compresser » n'est pas dans « Réduire la taille », mais dans ses mots-clés.
    expect(labels(searchItems(items(), "compresser", []))).toEqual(["Réduire la taille"]);
    expect(labels(searchItems(items(), "chiffrer", []))).toEqual(["Protéger par mot de passe"]);
  });

  it("exige que chaque mot tapé corresponde", () => {
    expect(searchItems(items(), "qcm zzz", [])).toEqual([]);
    expect(labels(searchItems(items(), "qcm corr", []))).toEqual(["Corriger des QCM"]);
  });

  it("place le libellé qui commence par la recherche avant celui qui la contient", () => {
    const a = items().find((i) => i.key === "save")!;
    const b = items().find((i) => i.key === "save_as")!;
    expect(scoreItem(a, "enreg")!).toBeGreaterThan(scoreItem(b, "enreg")!);
    expect(labels(searchItems(items(), "enregistrer", []))).toEqual(["Enregistrer", "Enregistrer sous"]);
  });

  it("met en tête les commandes utilisées récemment", () => {
    expect(labels(searchItems(items(), "enregistrer", ["save_as"]))).toEqual(["Enregistrer sous", "Enregistrer"]);
    const empty = searchItems(items(), "", ["geo_compass", "merge"]);
    expect(labels(empty).slice(0, 2)).toEqual(["Compas", "Fusionner des PDF"]);
    expect(empty).toHaveLength(items().length);
  });

  it("garde une liste courte des commandes récentes, sans doublon", () => {
    let recent: string[] = [];
    for (const id of ["a", "b", "a", "c"]) recent = remember(recent, id, 2);
    expect(recent).toEqual(["c", "a"]);
  });

  it("présente les onglets avant les commandes quand rien n'est tapé", () => {
    const tab: PaletteItem = { key: "tab:1", kind: "tab", label: "Durand.pdf", detail: "Onglet ouvert" };
    const file: PaletteItem = { key: "file:C:/x.pdf", kind: "recent", label: "x.pdf", detail: "Fichier récent" };
    const list = searchItems([...items(), file, tab], "", []);
    expect(list[0]).toBe(tab);
    expect(list.at(-1)).toBe(file);
    expect(searchItems([...items(), tab], "durand", [])).toEqual([tab]);
  });

  it("convertit les raccourcis du menu natif", () => {
    expect(fromAccelerator("CmdOrCtrl+Shift+S", false)).toBe("Mod+Shift+S");
    expect(fromAccelerator("Cmd+[", true)).toBe("Mod+[");
    expect(fromAccelerator("Ctrl+Tab", true)).toBe("Ctrl+Tab");
    expect(fromAccelerator("F5", false)).toBe("F5");
  });
});
