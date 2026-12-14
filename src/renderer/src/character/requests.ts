const listeners = new Set<() => void>();

/**
 * Hears each request on the character's channels (./emoteSignal.ts,
 * ./flicker.ts), so a character whose loop is stopped takes it at once and
 * keeps its state current (./motion.ts). Returns the unsubscribe.
 */
export function onCharacterRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function characterRequested(): void {
  for (const listener of listeners) listener();
}
