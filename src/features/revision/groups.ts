/** Passages rangés par couleur, et contenu de la fiche de révision. */
import type { MessageKey } from "../../i18n";
import { hexToRgb01 } from "../../lib/color";
import type { Passage } from "./collect";
import type { Span } from "./passages";
import type { SheetItem, SheetSection } from "./sheet";

/** Couleur de surligneur (« #fde047 »), ou de soulignement (« _#dc2626 »). */
export type GroupKey = string;

export interface Group {
  key: GroupKey;
  color: string;
  underline: boolean;
  count: number;
}

export const groupKey = (p: Pick<Passage, "color" | "underline">): GroupKey => (p.underline ? `_${p.color}` : p.color);

/** Couleurs du document, dans l'ordre où elles apparaissent ; les soulignements à la fin. */
export function groupsOf(passages: Passage[]): Group[] {
  const groups = new Map<GroupKey, Group>();
  for (const p of passages) {
    const key = groupKey(p);
    const group = groups.get(key) ?? { key, color: p.color, underline: p.underline, count: 0 };
    group.count++;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(a.underline) - Number(b.underline));
}

/** Nom courant d'une couleur. */
export function colorName(hex: string): MessageKey {
  const { r, g, b } = hexToRgb01(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.1) return max < 0.25 ? "colorName.black" : "colorName.gray";
  const sector = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const hue = sector * 60;
  if (hue < 16 || hue >= 346) return "colorName.red";
  if (hue < 42) return "colorName.orange";
  if (hue < 70) return "colorName.yellow";
  if (hue < 168) return "colorName.green";
  if (hue < 248) return "colorName.blue";
  return hue < 290 ? "colorName.violet" : "colorName.pink";
}

/** Intervalles réunis, dans l'ordre. */
function union(a: Span[], b: Span[]): Span[] {
  const out: Span[] = [];
  for (const [start, end] of [...a, ...b].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

export interface SheetOptions {
  /** Couleurs retenues, avec leur titre. */
  titles: Map<GroupKey, string>;
  order: "color" | "page";
  /** Montrer la phrase autour des mots isolés. */
  context: boolean;
}

/** Contenu de la fiche : un même passage surligné deux fois n'y figure qu'une fois. */
export function sheetSections(passages: Passage[], images: Map<string, SheetItem["image"]>, options: SheetOptions): SheetSection[] {
  const items = new Map<string, { key: GroupKey; item: SheetItem }>();
  for (const p of passages) {
    const key = groupKey(p);
    const image = images.get(p.id);
    if (!options.titles.has(key) || (!p.text && !image)) continue;
    const sentence = options.context ? p.sentence : null;
    const text = sentence?.text ?? p.text;
    const id = text ? `${key}|${text.toLocaleLowerCase()}` : p.id;
    const page = p.pageIndex + 1;
    const known = items.get(id)?.item;
    if (known) {
      known.marks = union(known.marks, sentence?.marks ?? []);
      if (!known.pages.includes(page)) known.pages.push(page);
      if (p.note && !known.note?.includes(p.note)) known.note = known.note ? `${known.note}\n${p.note}` : p.note;
    } else {
      items.set(id, { key, item: { color: p.color, text, marks: sentence ? union([], sentence.marks) : [], pages: [page], ...(p.note ? { note: p.note } : {}), ...(image ? { image } : {}) } });
    }
  }
  const all = [...items.values()];
  if (options.order === "page") return all.length ? [{ items: all.map((x) => x.item) }] : [];
  // Deux teintes au même titre (« Définitions » en jaune et en jaune pâle) font une seule partie.
  const sections = new Map<string, SheetSection>();
  for (const [key, title] of options.titles) {
    const found = all.filter((x) => x.key === key).map((x) => x.item);
    const known = sections.get(title.toLocaleLowerCase());
    if (known) known.items.push(...found);
    else if (found.length) sections.set(title.toLocaleLowerCase(), { title, color: key.replace("_", ""), items: found });
  }
  return [...sections.values()];
}
