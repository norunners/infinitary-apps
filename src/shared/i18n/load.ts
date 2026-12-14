import { setCurrentLanguage } from "./current.ts";
import { SOURCE_LANGUAGE } from "./languages.ts";
import { TRANSLATIONS } from "./messages.generated.ts";
import { addTranslation, translated } from "./translations.ts";

/**
 * Loading a language's words before speaking it (docs/i18n.md, "The
 * catalog"). English is the shared module itself; every other language is a
 * module of its own that a process loads the first time it speaks it, so a
 * process speaking English holds no translation.
 */

const loading = new Map<string, Promise<void>>();

/** Whether `tag`'s words are already here, so speaking it needs no wait. */
export function languageLoaded(tag: string): boolean {
  return tag === SOURCE_LANGUAGE || !TRANSLATIONS[tag] || translated(tag) !== undefined;
}

/**
 * Loads `tag`'s words, once. A language the catalog lacks, or a module that
 * fails to load, leaves the process wording English, as a message the
 * language lacks does; a later call tries the failed module again.
 */
export function loadLanguage(tag: string): Promise<void> {
  const load = TRANSLATIONS[tag];
  if (!load || languageLoaded(tag)) return Promise.resolve();
  let pending = loading.get(tag);
  if (!pending) {
    pending = load().then(
      (module) => addTranslation(tag, module.default),
      (error: unknown) => {
        loading.delete(tag);
        console.warn(`[i18n] could not load the ${tag} words: ${(error as Error).message}`);
      },
    );
    loading.set(tag, pending);
  }
  return pending;
}

/** Loads every language the catalog has, for a reader that words in any of them at once. */
export async function loadEveryLanguage(): Promise<void> {
  await Promise.all(Object.keys(TRANSLATIONS).map(loadLanguage));
}

let asked: string | undefined;

/**
 * Speaks `tag` once its words have loaded: at once when they already have,
 * as English's always have. A later ask that arrives while this one loads
 * wins, so the process ends on the newest choice whatever order the loads
 * finish in.
 */
export function speakLanguage(tag: string): Promise<void> {
  asked = tag;
  if (languageLoaded(tag)) {
    setCurrentLanguage(tag);
    return Promise.resolve();
  }
  return loadLanguage(tag).then(() => {
    if (asked === tag) setCurrentLanguage(tag);
  });
}
