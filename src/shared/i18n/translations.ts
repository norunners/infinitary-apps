/**
 * The translations this process has loaded (docs/i18n.md, "The catalog"):
 * the compiled shared module asks it for the language the process speaks,
 * and words a message in English when that language is not loaded or lacks
 * the message. Imports nothing, so the compiled module can read it.
 */

/** A message's fills as a translation reads them: the same object the shared message was given. */
export type Fills = { readonly [blank: string]: string | number };

/** One language's words for the shared messages, by message name. */
export type Translation = { readonly [name: string]: ((input: Fills) => string) | undefined };

const loaded = new Map<string, Translation>();

/** The loaded translation of `tag`, or undefined while it is not loaded, as for English. */
export function translated(tag: string): Translation | undefined {
  return loaded.get(tag);
}

export function addTranslation(tag: string, translation: Translation): void {
  loaded.set(tag, translation);
}
