/**
 * Échange de cartes avec d'autres logiciels. L'export suit le format texte d'Anki (une carte par
 * ligne, recto et verso séparés par une tabulation, en-têtes « #… » lus par Anki 2.1.55 et
 * suivants, ignorés par les versions plus anciennes). L'import lit ce même format, les fichiers
 * exportés par Anki et les tableaux CSV d'un tableur (deux colonnes : question, réponse).
 */

export interface CardText {
  front: string;
  back: string;
}

export interface ParsedCards {
  /** Nom du paquet indiqué par le fichier (en-tête « #deck: »), s'il y en a un. */
  title: string | null;
  cards: CardText[];
}

const MAX_CARDS = 2000;
const MAX_TEXT = 600;

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Un champ Anki : HTML, retours à la ligne en <br>, aucune tabulation. */
const ankiField = (s: string) => escapeHtml(s.replace(/\r\n?/g, "\n").replace(/\t/g, " ").trim()).replace(/\n/g, "<br>");

/** Fichier texte à importer dans Anki (Fichier › Importer). */
export function toAnki(title: string, cards: CardText[]): string {
  const deck = title.replace(/[\r\n\t]+/g, " ").trim();
  const lines = ["#separator:tab", "#html:true", ...(deck ? [`#deck:${deck}`] : []), ...cards.map((c) => `${ankiField(c.front)}\t${ankiField(c.back)}`)];
  return `${lines.join("\n")}\n`;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Texte d'un champ HTML : sauts de ligne gardés, balises et médias retirés. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(div|p|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
      if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? all;
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    })
    .replace(/\[sound:[^\]]*\]/g, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const SEPARATORS: Record<string, string> = { tab: "\t", semicolon: ";", comma: ",", pipe: "|", space: " ", colon: ":" };

/** Lignes d'un tableau délimité ; un champ entre guillemets peut contenir le séparateur, des guillemets doublés et des retours à la ligne. */
export function parseDelimited(text: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let fieldStart = true;
  while (i < text.length) {
    const ch = text[i];
    if (fieldStart && ch === '"') {
      // Champ entre guillemets.
      i++;
      for (;;) {
        const quote = text.indexOf('"', i);
        if (quote < 0) {
          field += text.slice(i);
          i = text.length;
          break;
        }
        field += text.slice(i, quote);
        if (text[quote + 1] === '"') {
          field += '"';
          i = quote + 2;
        } else {
          i = quote + 1;
          break;
        }
      }
      fieldStart = false;
      continue;
    }
    if (ch === separator) {
      row.push(field);
      field = "";
      fieldStart = true;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      fieldStart = true;
      if (ch === "\r" && text[i + 1] === "\n") i++;
    } else {
      field += ch;
      fieldStart = false;
    }
    i++;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Séparateur le plus probable : tabulation, puis point-virgule ou virgule selon les premières lignes. */
function guessSeparator(lines: string[]): string {
  const sample = lines.filter((l) => l.trim()).slice(0, 20);
  if (sample.some((l) => l.includes("\t"))) return "\t";
  const count = (sep: string) => sample.filter((l) => l.includes(sep)).length;
  const semi = count(";");
  const comma = count(",");
  if (semi === 0 && comma === 0) return "\t";
  return semi >= comma ? ";" : ",";
}

const HEADER_FRONT = /^(recto|question|questions|front|terme|term|mot|notion|avant)$/i;
const HEADER_BACK = /^(verso|r[ée]ponse|r[ée]ponses|back|answer|d[ée]finition|definition|arri[èe]re)$/i;
const LOOKS_HTML = /<(br|div|p|b|i|u|span|img|ul|li)\b[^>]*>|&(nbsp|amp|lt|gt|quot|#\d+);/i;

/** Cartes d'un fichier texte (Anki, CSV, tableau à deux colonnes). */
export function parseCards(text: string): ParsedCards {
  const body = text.replace(/^\uFEFF/, "");
  const lines = body.split(/\r\n?|\n/);
  let separator: string | null = null;
  let html: boolean | null = null;
  let title: string | null = null;
  let skip = 0;
  // En-têtes d'Anki, toujours en tête de fichier.
  for (const line of lines) {
    const header = /^#([a-z ]+):(.*)$/i.exec(line);
    if (!header) break;
    skip++;
    const key = header[1].trim().toLowerCase();
    const value = header[2].trim();
    if (key === "separator") separator = SEPARATORS[value.toLowerCase()] ?? (value.length === 1 ? value : null);
    else if (key === "html") html = value.toLowerCase() === "true";
    else if (key === "deck" && value) title = value.split("::").map((s) => s.trim()).filter(Boolean).join(" › ").slice(0, 120) || null;
  }
  const rest = lines.slice(skip).join("\n");
  const sep = separator ?? guessSeparator(lines.slice(skip));
  const rows = parseDelimited(rest, sep);
  const clean = (raw: string) => {
    let s = raw.trim();
    // Neutralisation des formules par les tableurs : « '=2+2 » redevient « =2+2 ».
    if (/^'[=+\-@]/.test(s)) s = s.slice(1);
    const asHtml = html ?? LOOKS_HTML.test(s);
    s = asHtml ? htmlToText(s) : s.replace(/[ \t]+/g, " ").trim();
    return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s;
  };
  const cards: CardText[] = [];
  rows.forEach((row, i) => {
    if (cards.length >= MAX_CARDS) return;
    // Ligne de commentaire laissée sans en-tête reconnu.
    if (row.length === 1 && row[0].startsWith("#")) return;
    const front = clean(row[0] ?? "");
    const back = clean(row[1] ?? "");
    if (!front && !back) return;
    if (i === 0 && HEADER_FRONT.test(front) && HEADER_BACK.test(back)) return;
    cards.push({ front, back });
  });
  return { title, cards };
}
