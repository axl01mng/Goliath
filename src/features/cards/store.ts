/** Cartes gardées sur l'ordinateur, dans un fichier à part des préférences. */
import { create } from "zustand";
import { isTauri } from "../../lib/platform";
import { normalizeDecks, type Deck } from "./cards";

const FILE = "cards.json";
const KEY = "decks";
const LOCAL_KEY = "goliath.cards";

interface DecksState {
  decks: Deck[];
  loaded: boolean;
}

export const useDecks = create<DecksState>(() => ({ decks: [], loaded: false }));

const storeFile = async () => (await import("@tauri-apps/plugin-store")).load(FILE, { autoSave: false, defaults: {} });

/** Relit les cartes : une autre fenêtre de Goliath a pu les changer. */
export async function loadDecks(): Promise<void> {
  let raw: unknown;
  try {
    raw = isTauri() ? await (await storeFile()).get(KEY) : JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]");
  } catch (err) {
    console.warn("Cartes illisibles", err);
  }
  useDecks.setState({ decks: normalizeDecks(raw), loaded: true });
}

let writing = Promise.resolve();

function write(decks: Deck[]) {
  // L'une après l'autre : la dernière version écrite est la bonne.
  writing = writing.then(async () => {
    try {
      if (!isTauri()) {
        localStorage.setItem(LOCAL_KEY, JSON.stringify(decks));
        return;
      }
      const store = await storeFile();
      await store.set(KEY, decks);
      await store.save();
    } catch (err) {
      console.warn("Cartes non enregistrées", err);
    }
  });
}

function change(recipe: (decks: Deck[]) => Deck[]) {
  // Sans avoir relu le fichier, on effacerait ce qu'il contient.
  if (!useDecks.getState().loaded) return;
  const decks = recipe(useDecks.getState().decks);
  useDecks.setState({ decks });
  write(decks);
}

/** Ajoute ou remplace un paquet, en tête de liste. */
export const saveDeck = (deck: Deck) => change((decks) => [deck, ...decks.filter((d) => d.id !== deck.id)]);

/** Change un paquet sans le déplacer. */
export const patchDeck = (id: string, recipe: (deck: Deck) => Deck) => change((decks) => decks.map((d) => (d.id === id ? recipe(d) : d)));

export const removeDeck = (id: string) => change((decks) => decks.filter((d) => d.id !== id));
