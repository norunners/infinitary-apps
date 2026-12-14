import { hereAs, placesAs } from "@shared/deviceNames";
import { englishOf, type Said, wordSaid } from "@shared/i18n/said";
import { useShellStore } from "../app/store";
import { firstMatePlace, isView } from "./viewWords";

/**
 * Where the first mate lives, as a sentence in its Settings names it
 * (`firstMatePlace`): this computer, or that computer by its name from one
 * that controls all of it.
 */
export function useFirstMatePlace(): { this: string; This: string } {
  return firstMatePlace(useShellStore((s) => s.thisMac));
}

/** The first mate's computer's name on a computer that controls it; null on that computer itself. */
export function useFirstMateName(): string | null {
  return useShellStore((s) => (isView(s.thisMac) ? s.thisMac.name : null));
}

/**
 * Says a sentence the first mate's computer wrote of itself as this
 * computer where this app shows it: as written there, and naming that
 * computer on one that controls it (`hereAs`).
 */
export function useHereAs(): (text: string) => string {
  const name = useShellStore((s) => (isView(s.thisMac) ? s.thisMac.name : null));
  return (text) => hereAs(text, name);
}

/**
 * Words a fact the first mate's computer saved of itself where this app shows
 * it: as said there, and on a computer that controls it with each place it
 * named as this computer naming that computer instead (`placesAs`).
 */
export function useSaidAs(): (fact: Said) => string {
  const name = useShellStore((s) => (isView(s.thisMac) ? s.thisMac.name : null));
  return (fact) => {
    const placed = name ? placesAs(fact, name) : fact;
    return wordSaid(placed) ?? englishOf(placed);
  };
}
