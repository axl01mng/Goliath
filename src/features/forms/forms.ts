/** Accès aux champs de formulaire du fichier ouvert dans un onglet, lus avec PDF.js. */
import { getPdfPage, resources, type FileFields } from "../../state/registry";
import type { FieldKind, PageModel } from "../../state/types";
import { AnnotationMode } from "../viewer/pdfjs";
import { toWidget, type FormWidget, type RawWidget } from "./widgets";

/** Champs d'une page (mis en cache), y compris ceux en lecture seule. */
export function pageWidgets(tabId: string, page: PageModel): Promise<FormWidget[]> {
  if (page.kind !== "pdf" || !page.source) return Promise.resolve([]);
  const res = resources(tabId);
  const key = `${page.source}:${page.index}`;
  let cached = res.widgets.get(key) as Promise<RawWidget[]> | undefined;
  if (!cached) {
    cached = getPdfPage(tabId, page.source, page.index)
      .then((p) => p.getAnnotations({ intent: "display" }) as Promise<RawWidget[]>)
      .catch(() => []);
    res.widgets.set(key, cached);
  }
  return cached.then((list) => list.map((raw) => toWidget(raw, page)).filter((w): w is FormWidget => !!w));
}

const FILE_KINDS: Record<string, FieldKind> = { text: "text", checkbox: "checkbox", radiobutton: "radio", combobox: "combo", listbox: "list" };

/** Champs du fichier, par nom complet (chargés une fois). */
export function loadFileFields(tabId: string): Promise<FileFields> {
  const res = resources(tabId);
  if (!res.formFields) {
    const names: FileFields = new Map();
    const pdf = res.baseKey ? res.sources.get(res.baseKey)?.pdf : undefined;
    const ready = (async () => {
      const found = (await pdf?.getFieldObjects().catch(() => null)) as Map<string, { id: string; type: string; page: number }[]> | null | undefined;
      // Un champ à plusieurs widgets est aussi décrit par un objet sans type : il ne compte pas.
      for (const [name, list] of found ?? []) {
        const widgets = list.filter((f) => f.type).map(({ id, type, page }) => ({ id, type, page }));
        if (widgets.length) names.set(name, widgets);
      }
      return names;
    })();
    res.formFields = { names, ready };
  }
  return res.formFields.ready;
}

/** Type du champ du fichier qui porte ce nom (« other » : signature, bouton), s'il n'a pas été repris. */
export function nameInFile(tabId: string, name: string, taken: readonly string[] | undefined): FieldKind | "other" | undefined {
  const list = resources(tabId).formFields?.names.get(name);
  const left = list?.find((f) => !taken?.includes(f.id));
  return left && (FILE_KINDS[left.type] ?? "other");
}

/**
 * Mode de rendu PDF.js d'une page : les champs repris dans le calque y sont masqués, puisque
 * Goliath les affiche lui-même à leur nouvelle place.
 */
export function fieldRenderMode(tabId: string, sourceKey: string, taken: readonly string[] | undefined): number {
  const res = resources(tabId);
  if (sourceKey !== res.baseKey) return AnnotationMode.ENABLE;
  const storage = res.sources.get(sourceKey)?.pdf.annotationStorage;
  if (!storage) return AnnotationMode.ENABLE;
  const hidden = (res.hiddenFields ??= new Set());
  const wanted = new Set(taken);
  for (const id of hidden) {
    if (!wanted.has(id)) {
      storage.remove(id);
      hidden.delete(id);
    }
  }
  for (const id of wanted) {
    if (!hidden.has(id)) {
      storage.setValue(id, { noView: true });
      hidden.add(id);
    }
  }
  return hidden.size ? AnnotationMode.ENABLE_STORAGE : AnnotationMode.ENABLE;
}
