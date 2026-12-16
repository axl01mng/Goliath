/** Règle de lecture : déplacement au clavier. */
const target = new EventTarget();

export function moveRuler(direction: 1 | -1) {
  target.dispatchEvent(new CustomEvent<1 | -1>("move", { detail: direction }));
}

export function onMoveRuler(handler: (direction: 1 | -1) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<1 | -1>).detail);
  target.addEventListener("move", listener);
  return () => target.removeEventListener("move", listener);
}
