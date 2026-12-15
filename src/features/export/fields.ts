/** Champs de formulaire (AcroForm) : outils partagés par l'export et le caviardage. */
import {
  PDFDict,
  PDFDropdown,
  PDFName,
  PDFRef,
  defaultDropdownAppearanceProvider,
  defaultOptionListAppearanceProvider,
  type PDFDocument,
  type PDFForm,
  type PDFOptionList,
} from "pdf-lib";

/**
 * Choisit des éléments d'une liste. La valeur enregistrée est la valeur d'export ; le libellé
 * est ce qui s'affiche. pdf-lib confond les deux : il écrit le libellé à la place de la valeur,
 * et affiche la valeur à la place du libellé.
 */
export function selectChoices(form: PDFForm, field: PDFDropdown | PDFOptionList, wanted: string[]) {
  const acro = field.acroField;
  const options = acro.getOptions();
  const chosen: { index: number; value: ReturnType<typeof acro.getValues>[number]; label: string }[] = [];
  for (const text of wanted) {
    let index = options.findIndex((o) => o.value.decodeText() === text);
    if (index < 0) index = options.findIndex((o) => o.display.decodeText() === text);
    if (index >= 0) chosen.push({ index, value: options[index].value, label: options[index].display.decodeText() });
  }
  const ctx = acro.dict.context;
  if (!chosen.length) {
    if (wanted.length && field instanceof PDFDropdown && field.isEditable()) {
      field.select(wanted[0]); // texte libre dans une liste modifiable
      return;
    }
    field.clear();
    return;
  }
  const multiple = chosen.length > 1;
  acro.dict.set(PDFName.of("V"), multiple ? ctx.obj(chosen.map((c) => c.value)) : chosen[0].value);
  acro.dict.set(PDFName.of("I"), ctx.obj(chosen.map((c) => c.index).sort((a, b) => a - b)));
  if (multiple && !field.isMultiselect()) field.enableMultiselect();
  const labels = chosen.map((c) => c.label);
  // Même champ, mais dont la sélection se lit en libellés (pour le dessin).
  const shown = <T extends PDFDropdown | PDFOptionList>(f: T) =>
    new Proxy(f, { get: (target, key) => (key === "getSelected" ? () => labels : Reflect.get(target, key, target)) });
  const font = form.getDefaultFont();
  if (field instanceof PDFDropdown) field.updateAppearances(font, (f, w, ft) => defaultDropdownAppearanceProvider(shown(f), w, ft));
  else field.updateAppearances(font, (f, w, ft) => defaultOptionListAppearanceProvider(shown(f), w, ft));
  form.markFieldAsClean(field.ref);
}

/** Retire de l'AcroForm les champs dont tous les widgets étaient sur des pages supprimées. */
export function pruneOrphanFields(doc: PDFDocument) {
  const catalogForm = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (!catalogForm) return;
  const alive = new Set<string>();
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      if (ref instanceof PDFRef) alive.add(ref.toString());
    }
  }
  const form = doc.getForm();
  for (const field of form.getFields()) {
    const widgets = field.acroField.getWidgets();
    const anyAlive = widgets.some((w) => {
      const ref = doc.context.getObjectRef(w.dict);
      return ref ? alive.has(ref.toString()) : false;
    });
    if (!anyAlive && widgets.length > 0) form.acroForm.removeField(field.acroField);
  }
}
