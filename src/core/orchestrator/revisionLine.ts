import type { Card } from "@shared/cards";
import { formatList, formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { askedChange, asksTheSame } from "@shared/quietRevision";
import { revisionPlaces } from "./cardNavigation";

/** How many sections the line names before it counts the rest. */
const NAMED_AREAS = 3;

/**
 * The thread line a revision writes (INF-11335): what the revision changed -
 * the title, the question, the text under no heading, each section by its
 * heading, the choices - and, when it left what a decision asks alone
 * (`asksTheSame`), that the question and its choices are unchanged. It is
 * worded in the app's language when it is written and kept as words.
 */
export function revisionLineWords(
  previous: Pick<Card, "title" | "body" | "actions" | "pictures">,
  next: Pick<Card, "title" | "body" | "actions" | "pictures">,
): string {
  const asked = askedChange(previous, next);
  const { places } = revisionPlaces(previous, next);
  const items: string[] = [];
  const named: string[] = [];
  let text = false;
  for (const place of places) {
    if (place.kind === "title") items.push(m.cardRevisionLineTitle());
    else if (place.kind === "whole") items.push(m.cardRevisionLineCard());
    else if (place.kind === "buttons") continue;
    else if (place.kind === "preview") items.push(m.cardRevisionLinePreview());
    else if (place.kind === "unnamed" || !place.label) text = true;
    else {
      const name =
        place.number === undefined ? place.label : `${place.label} ${formatNumber(place.number)}`;
      named.push(m.cardRevisionLineNamed({ name }));
    }
  }
  if (asked?.question) items.push(m.cardRevisionLineQuestion());
  if (text) items.push(m.cardRevisionLineText());
  items.push(...named.slice(0, NAMED_AREAS));
  if (named.length > NAMED_AREAS)
    items.push(m.cardRevisionLineMoreSections({ count: named.length - NAMED_AREAS }));
  if (places.some((place) => place.kind === "buttons")) items.push(m.cardRevisionLineChoices());
  const parts = formatList(items.length > 0 ? items : [m.cardRevisionLineCard()]);
  return asksTheSame(previous, next)
    ? m.cardRevisionLineQuiet({ parts })
    : m.cardRevisionLineChanged({ parts });
}
