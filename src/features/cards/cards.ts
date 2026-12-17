/**
 * Cartes de révision : une question, une réponse, et la date où la revoir. Les cartes sont tirées des
 * passages surlignés, puis révisées selon la méthode de Leitner : plus on sait, plus c'est espacé.
 */
import { uid } from "../../lib/id";
import type { Passage } from "../revision/collect";

export interface Card {
  id: string;
  front: string;
  back: string;
  /** Réussites de suite : 0 pour une carte nouvelle ou ratée. */
  level: number;
  /** Jour où la revoir (nombre de jours depuis 1970, heure locale). */
  due: number;
}

export interface Deck {
  id: string;
  title: string;
  cards: Card[];
}

/** Jours d'attente après chaque réussite de suite. */
export const INTERVALS = [0, 1, 3, 7, 14, 30, 60];
export const LAST_LEVEL = INTERVALS.length - 1;
const MAX_TEXT = 600;
export const BLANK = "_____";

export const today = (now = new Date()) => Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const limit = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s);

export const newCard = (front = "", back = ""): Card => ({ id: uid("c"), front: limit(front), back: limit(back), level: 0, due: 0 });

/** « Absolutisme : régime où… », « Photosynthèse = … », « Privilège – avantage… ». */
const DEFINITION = /^(.{2,70}?)\s*(?:[:=]|\s[–—-]\s)\s*(\S[\s\S]{3,})$/;

type Source = Pick<Passage, "text" | "sentence" | "note">;

/** Question et réponse tirées d'un passage ; null s'il n'y a rien à demander (schéma sans note). */
export function cardFrom({ text, sentence, note }: Source): Pick<Card, "front" | "back"> | null {
  const said = text.replace(/[ \t]+/g, " ").trim();
  const remark = clean(note);
  if (!said) return null;
  // Une note en forme de question l'emporte : c'est la question que l'élève s'est posée.
  if (remark.endsWith("?")) return { front: remark, back: said };
  const withNote = (back: string) => (remark ? `${back}\n(${remark})` : back);
  if (sentence?.marks.length) {
    let front = "";
    let at = 0;
    for (const [a, b] of sentence.marks) {
      front += sentence.text.slice(at, a) + BLANK;
      at = b;
    }
    front += sentence.text.slice(at);
    if (clean(front) !== BLANK) return { front: clean(front), back: withNote(said) };
  }
  const definition = DEFINITION.exec(clean(said));
  if (definition && definition[1].split(" ").length <= 8) return { front: definition[1], back: withNote(definition[2].charAt(0).toUpperCase() + definition[2].slice(1)) };
  const words = clean(said).split(" ");
  // Phrase entière : le début sert de question.
  if (words.length >= 6) return { front: `${words.slice(0, Math.max(3, Math.floor(words.length * 0.4))).join(" ")} …`, back: withNote(said) };
  return remark ? { front: said, back: remark } : { front: said, back: "" };
}

/** Cartes d'un cours. Une carte déjà connue garde sa progression ; les cartes ajoutées à la main restent. */
export function mergeCards(old: Card[], made: Pick<Card, "front" | "back">[]): Card[] {
  const key = (s: string) => clean(s).toLowerCase();
  const known = new Map(old.map((c) => [key(c.front), c]));
  const seen = new Set<string>();
  const fresh = made.flatMap((m): Card[] => {
    const k = key(m.front);
    if (seen.has(k)) return [];
    seen.add(k);
    return [known.get(k) ?? newCard(m.front, m.back)];
  });
  return [...fresh, ...old.filter((c) => !seen.has(key(c.front)))];
}

/** Carte complète : il lui faut une question et une réponse. */
export const isReady = (c: Card) => !!c.front.trim() && !!c.back.trim();

export const dueCards = (deck: Deck, day = today()) => deck.cards.filter((c) => isReady(c) && c.due <= day);

/** Prochain jour où une carte sera à revoir (null : aucune carte). */
export function nextDay(deck: Deck, day = today()): number | null {
  const days = deck.cards.filter(isReady).map((c) => Math.max(0, c.due - day));
  return days.length ? Math.min(...days) : null;
}

/** Après une réponse. Une carte ratée revient dès la séance suivante. */
export function answered(card: Card, known: boolean, day = today()): Card {
  const level = known ? Math.min(LAST_LEVEL, card.level + 1) : 0;
  return { ...card, level, due: day + INTERVALS[level] };
}

/** File d'une séance : une carte ratée repasse quelques cartes plus loin, jusqu'à ce qu'elle soit sue. */
export function nextQueue(queue: string[], known: boolean): string[] {
  const [first, ...rest] = queue;
  if (known || first === undefined) return rest;
  const at = Math.min(3, rest.length);
  return [...rest.slice(0, at), first, ...rest.slice(at)];
}

/** Mélange stable pour une graine donnée. */
export function shuffled<T>(list: T[], seed: number): T[] {
  const out = [...list];
  let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 16807) % 2147483647;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Cartes relues depuis le disque, vérifiées une à une. */
export function normalizeDecks(value: unknown): Deck[] {
  if (!Array.isArray(value)) return [];
  const text = (v: unknown) => (typeof v === "string" ? v.slice(0, MAX_TEXT) : "");
  const whole = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0);
  return value.slice(0, 200).flatMap((d): Deck[] => {
    const raw = d as Partial<Deck> | null;
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !Array.isArray(raw.cards)) return [];
    const ids = new Set<string>();
    const cards = raw.cards.slice(0, 2000).flatMap((c): Card[] => {
      const card = c as Partial<Card> | null;
      if (!card || typeof card !== "object" || typeof card.id !== "string" || ids.has(card.id)) return [];
      ids.add(card.id);
      return [{ id: card.id, front: text(card.front), back: text(card.back), level: whole(card.level, LAST_LEVEL), due: whole(card.due, 1e6) }];
    });
    return [{ id: raw.id, title: text(raw.title).slice(0, 120), cards }];
  });
}
