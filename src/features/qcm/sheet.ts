/**
 * Feuille de réponses d'un QCM : où sont les repères, le code et les cases, en millimètres depuis le
 * haut à gauche d'une page A4. La création et la lecture s'appuient toutes deux sur ce plan.
 */

/** Réglages imprimés sur la feuille, sous forme de code : la lecture n'a rien d'autre à savoir. */
export interface SheetSpec {
  /** Numéro du QCM (0 à 255), pour retrouver son corrigé. */
  id: number;
  questions: number;
  choices: number;
}

export const PAGE = { w: 210, h: 297 };
export const MAX_QUESTIONS = 60;
export const CHOICES = { min: 2, max: 6 };

/** Carrés noirs des quatre coins : centres, dans le sens des aiguilles d'une montre. */
export const MARK = 6;
export const CORNERS = [
  { x: 13, y: 13 },
  { x: 197, y: 13 },
  { x: 197, y: 284 },
  { x: 13, y: 284 },
] as const;

export const CODE = { size: 3.4, pitch: 3.8, y: 13, bits: 24 };
export const codeCell = (i: number) => ({ x: PAGE.w / 2 + (i - (CODE.bits - 1) / 2) * CODE.pitch, y: CODE.y });

/** Bande où l'élève écrit son nom (et, sur les feuilles récentes, noircit son numéro). */
export const NAME_AREA = { x: 20, y: 21, w: 170, h: 24 };

/**
 * Numéro de l'élève dans la liste de la classe : une rangée de dix cases pour les dizaines, une pour
 * les unités, à droite du nom. Les feuilles plus anciennes n'en ont pas ; les cases des questions,
 * elles, n'ont pas bougé.
 */
export const ID_GRID = { x: 131.5, y: 26.2, box: 4.2, pitch: 5.9, row: 7.6 };
export const ID_DIGITS = 10;
/** Coin haut gauche d'une case du numéro : rangée 0 (dizaines) ou 1 (unités), chiffre 0 à 9. */
export const idBoxAt = (row: number, digit: number) => ({ x: ID_GRID.x + digit * ID_GRID.pitch, y: ID_GRID.y + row * ID_GRID.row });
/** Fin des lignes d'écriture du nom et de la classe, avant la grille du numéro. */
export const WRITE_END = 118;

export const BOX = 5.2;
const ROWS = 20;
const TOP = 74;
const ROW = 9.5;
/** Petit espace toutes les cinq questions : on se trompe moins de ligne. */
const BREAK = 2.4;
const COLUMN = 8.4;
export const NUMBER = 9.5;

export const letterOf = (choice: number) => String.fromCharCode(65 + choice);

const columnsOf = (questions: number) => Math.ceil(questions / ROWS);

/** Coin haut gauche d'une case. */
export function boxAt({ questions, choices }: Pick<SheetSpec, "questions" | "choices">, q: number, c: number) {
  const columns = columnsOf(questions);
  const rows = Math.ceil(questions / columns);
  const [column, row] = [Math.floor(q / rows), q % rows];
  const width = NUMBER + choices * COLUMN;
  const pitch = Math.min(62, 182 / columns);
  const left = PAGE.w / 2 + (column - (columns - 1) / 2) * pitch - width / 2;
  return { x: left + NUMBER + c * COLUMN, y: TOP + row * ROW + Math.floor(row / 5) * BREAK };
}

function checksum(value: number): number {
  let rest = value << 5;
  for (let bit = 21; bit >= 5; bit--) if (rest & (1 << bit)) rest ^= 0b100101 << (bit - 5);
  return rest & 31;
}

/** Début, numéro (8), questions (6), choix (3), contrôle (5), fin. */
export function encodeSpec({ id, questions, choices }: SheetSpec): boolean[] {
  const value = (id << 9) | ((questions - 1) << 3) | (choices - CHOICES.min);
  const all = (value << 5) | checksum(value);
  return [true, ...Array.from({ length: 22 }, (_, i) => !!(all & (1 << (21 - i)))), true];
}

export function decodeSpec(bits: boolean[]): SheetSpec | null {
  if (bits.length !== CODE.bits || !bits[0] || !bits[CODE.bits - 1]) return null;
  const all = bits.slice(1, 23).reduce((n, b) => n * 2 + (b ? 1 : 0), 0);
  const value = all >> 5;
  if (checksum(value) !== (all & 31)) return null;
  const spec = { id: value >> 9, questions: ((value >> 3) & 63) + 1, choices: (value & 7) + CHOICES.min };
  return spec.questions <= MAX_QUESTIONS && spec.choices <= CHOICES.max ? spec : null;
}
