/**
 * Historique annuler/rétablir, sous forme de fonctions pures.
 *
 * Chaque état est un objet immuable : un pas d'historique ne coûte qu'une référence grâce au
 * partage structurel. Les modifications rapprochées portant la même clé (frappe dans un champ,
 * glissement d'un curseur) sont regroupées en un seul pas.
 */

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  lastEdit?: { key: string; at: number };
}

export const HISTORY_LIMIT = 200;
export const COALESCE_MS = 1200;

export interface CommitOptions {
  /** Regroupe avec la modification précédente si elle porte la même clé et est récente. */
  coalesceKey?: string;
  now?: number;
  limit?: number;
}

export function commit<T>(state: HistoryState<T>, next: T, options: CommitOptions = {}): HistoryState<T> {
  if (next === state.present) return state;
  const now = options.now ?? Date.now();
  const limit = options.limit ?? HISTORY_LIMIT;
  const { coalesceKey } = options;
  const canCoalesce =
    coalesceKey !== undefined &&
    state.lastEdit?.key === coalesceKey &&
    now - state.lastEdit.at < COALESCE_MS &&
    state.past.length > 0;

  if (canCoalesce) {
    return { past: state.past, present: next, future: [], lastEdit: { key: coalesceKey, at: now } };
  }
  const past = [...state.past, state.present];
  if (past.length > limit) past.splice(0, past.length - limit);
  return {
    past,
    present: next,
    future: [],
    lastEdit: coalesceKey !== undefined ? { key: coalesceKey, at: now } : undefined,
  };
}

export function undo<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
    lastEdit: undefined,
  };
}

export function redo<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const [next, ...rest] = state.future;
  return {
    past: [...state.past, state.present],
    present: next,
    future: rest,
    lastEdit: undefined,
  };
}

export const canUndo = <T>(state: HistoryState<T>) => state.past.length > 0;
export const canRedo = <T>(state: HistoryState<T>) => state.future.length > 0;
