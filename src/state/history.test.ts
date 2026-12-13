import { describe, expect, it } from "vitest";
import { COALESCE_MS, canRedo, canUndo, commit, redo, undo, type HistoryState } from "./history";

const start = (value: number): HistoryState<number> => ({ past: [], present: value, future: [] });

describe("historique", () => {
  it("annule et rétablit dans l'ordre", () => {
    let h = start(0);
    h = commit(h, 1);
    h = commit(h, 2);
    expect(h.past).toEqual([0, 1]);
    h = undo(h);
    expect(h.present).toBe(1);
    expect(canRedo(h)).toBe(true);
    h = undo(h);
    expect(h.present).toBe(0);
    expect(canUndo(h)).toBe(false);
    expect(undo(h)).toBe(h);
    h = redo(redo(h));
    expect(h.present).toBe(2);
    expect(redo(h)).toBe(h);
  });

  it("une nouvelle modification efface ce qui pouvait être rétabli", () => {
    let h = commit(commit(start(0), 1), 2);
    h = undo(h);
    h = commit(h, 5);
    expect(h.future).toEqual([]);
    expect(h.past).toEqual([0, 1]);
  });

  it("regroupe les modifications rapprochées de même nature", () => {
    let h = commit(start(0), 1, { coalesceKey: "move", now: 1000 });
    h = commit(h, 2, { coalesceKey: "move", now: 1100 });
    h = commit(h, 3, { coalesceKey: "move", now: 1200 });
    expect(h.past).toEqual([0]);
    expect(h.present).toBe(3);
    h = commit(h, 4, { coalesceKey: "move", now: 1200 + COALESCE_MS + 1 });
    expect(h.past).toEqual([0, 3]);
    h = commit(h, 5, { coalesceKey: "color", now: 1200 + COALESCE_MS + 2 });
    expect(h.past).toEqual([0, 3, 4]);
  });

  it("ne regroupe pas après une annulation", () => {
    let h = commit(start(0), 1, { coalesceKey: "k", now: 0 });
    h = commit(h, 2, { coalesceKey: "k", now: 10 });
    h = undo(h);
    h = commit(h, 3, { coalesceKey: "k", now: 20 });
    expect(h.past).toEqual([0]);
    expect(undo(h).present).toBe(0);
  });

  it("ignore une valeur identique et limite la taille", () => {
    const h = start(0);
    expect(commit(h, 0)).toBe(h);
    let l = start(0);
    for (let i = 1; i <= 10; i++) l = commit(l, i, { limit: 3 });
    expect(l.past).toEqual([7, 8, 9]);
  });
});
