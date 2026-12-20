/**
 * Partage des barèmes et des commentaires entre collègues : un petit fichier JSON qui se transmet
 * par clé USB, messagerie ou ENT, et qui s'importe dans le panneau de correction. Une simple
 * liste de commentaires (un par ligne, fichier texte) s'importe aussi.
 */
import { uid } from "../../lib/id";
import { normalizeRemarks, normalizeTemplates, type GradingTemplate } from "./grading";

export const SHARE_KIND = "goliath-grading";
export const SHARE_VERSION = 1;

export interface Shared {
  templates: Omit<GradingTemplate, "id">[];
  remarks: string[];
}

/** Contenu du fichier : les barèmes sans identifiants, et les commentaires s'il y en a. */
export function shareFile(templates: GradingTemplate[], remarks: string[] | null): string {
  const data = {
    kind: SHARE_KIND,
    version: SHARE_VERSION,
    templates: templates.map(({ name, rows, outOf, step, skills }) => ({ name, rows, outOf, step, ...(skills?.length ? { skills } : {}) })),
    ...(remarks?.length ? { remarks } : {}),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/**
 * Barèmes et commentaires d'un fichier partagé. Un fichier texte qui n'est pas du JSON est lu
 * comme une liste de commentaires, un par ligne. Null : rien de lisible.
 */
export function readShared(text: string): Shared | null {
  const body = text.replace(/^\uFEFF/, "").trim();
  if (!body) return null;
  if (body.startsWith("{")) {
    let raw: unknown;
    try {
      raw = JSON.parse(body);
    } catch {
      return null;
    }
    const data = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    if (!data || data.kind !== SHARE_KIND) return null;
    const list = Array.isArray(data.templates) ? data.templates.map((x) => (x && typeof x === "object" ? { ...x, id: "x" } : x)) : [];
    const templates = normalizeTemplates(list).map(({ name, rows, outOf, step, skills }) => ({ name: name.trim() || "?", rows, outOf, step, ...(skills?.length ? { skills } : {}) }));
    const remarks = normalizeRemarks(data.remarks) ?? [];
    return templates.length || remarks.length ? { templates, remarks } : null;
  }
  const remarks = normalizeRemarks(body.split(/\r\n?|\n/).map((l) => l.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, ""))) ?? [];
  return remarks.length ? { templates: [], remarks } : null;
}

const sameContent = (a: Omit<GradingTemplate, "id">, b: Omit<GradingTemplate, "id">) =>
  a.outOf === b.outOf &&
  a.step === b.step &&
  a.rows.length === b.rows.length &&
  a.rows.every((r, i) => r.label === b.rows[i].label && r.max === b.rows[i].max) &&
  (a.skills ?? []).join("\n") === (b.skills ?? []).join("\n");

/** Ajoute les barèmes reçus : un barème identique n'est pas repris, un nom déjà pris est numéroté. */
export function mergeTemplates(mine: GradingTemplate[], incoming: Omit<GradingTemplate, "id">[]): { list: GradingTemplate[]; added: number } {
  const list = [...mine];
  let added = 0;
  for (const tpl of incoming) {
    if (list.some((x) => x.name === tpl.name && sameContent(x, tpl))) continue;
    const names = new Set(list.map((x) => x.name));
    let name = tpl.name;
    for (let n = 2; names.has(name); n++) name = `${tpl.name} (${n})`;
    list.push({ ...tpl, id: uid("b"), name: name.slice(0, 120) });
    added++;
  }
  return { list: list.slice(0, 200), added: Math.min(added, Math.max(0, 200 - mine.length)) };
}

/** Ajoute les commentaires reçus à la suite des siens, sans doublon. */
export function mergeRemarks(mine: string[], incoming: string[]): { list: string[]; added: number } {
  const known = new Set(mine.map((r) => r.trim()));
  const fresh = incoming.filter((r) => !known.has(r.trim()) && (known.add(r.trim()), true));
  const list = normalizeRemarks([...mine, ...fresh]) ?? [];
  return { list, added: list.length - (normalizeRemarks(mine) ?? []).length };
}
