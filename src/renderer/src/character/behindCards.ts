/**
 * Whether the home character has finished fading behind the card stack
 * (docs/renderer.md). Its loops stop until it is shown again, as they do
 * while the window cannot be seen (./motion.ts).
 */
let behind = false;
const listeners = new Set<() => void>();

export function setCharacterBehindCards(next: boolean): void {
  if (behind === next) return;
  behind = next;
  for (const listener of listeners) listener();
}

export function characterBehindCards(): boolean {
  return behind;
}

/** Hears each change; returns the unsubscribe. */
export function onCharacterBehindCardsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
