import type { FontFamily } from "../../state/types";

/**
 * Mise en page du texte libre, partagée entre l'affichage (CSS) et l'export (pdf-lib) pour que
 * le texte enregistré corresponde à ce qui est affiché.
 */
export const TEXT_PADDING = 2;
export const LINE_HEIGHT = 1.2;

/** Polices CSS dont les métriques correspondent aux polices standard du PDF. */
export const CSS_FONT: Record<FontFamily, string> = {
  helvetica: 'Arial, Helvetica, "Liberation Sans", sans-serif',
  times: '"Times New Roman", Times, "Liberation Serif", serif',
  courier: '"Courier New", Courier, "Liberation Mono", monospace',
};

/** Position de la ligne de base sous le haut d'une ligne CSS (line-height 1.2), en tailles de police. */
export const BASELINE_OFFSET: Record<FontFamily, number> = {
  helvetica: 0.9465,
  times: 0.9375,
  courier: 0.8665,
};

export type Measure = (text: string) => number;

/**
 * Coupe un texte en lignes pour une largeur donnée : retours à la ligne explicites, coupure aux
 * espaces, et coupure dans le mot si un mot seul dépasse (comme `overflow-wrap: break-word`).
 */
export function wrapText(text: string, maxWidth: number, measure: Measure): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n")) {
    if (paragraph === "") {
      lines.push("");
      continue;
    }
    const words = paragraph.split(" ");
    let line = "";
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const candidate = i === 0 ? word : `${line} ${word}`;
      if (measure(candidate) <= maxWidth || (i > 0 && line === "" && word === "")) {
        line = candidate;
        continue;
      }
      if (i > 0) lines.push(line);
      // Le mot seul dépasse : coupure caractère par caractère.
      if (measure(word) > maxWidth) {
        let chunk = "";
        for (const ch of Array.from(word)) {
          if (chunk && measure(chunk + ch) > maxWidth) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        line = chunk;
      } else {
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

/**
 * Remplace les caractères absents du jeu de caractères de la police par « ? ».
 * Renvoie le texte et un indicateur de remplacement.
 */
export function sanitizeForCharset(text: string, charset: Set<number>): { text: string; replaced: boolean } {
  let replaced = false;
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (ch === "\n" || charset.has(code)) {
      out += ch;
    } else if (code === 0x00a0 || code === 0x202f || code === 0x2009) {
      out += " ";
    } else {
      out += "?";
      replaced = true;
    }
  }
  return { text: out, replaced };
}
