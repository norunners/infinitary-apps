import { escapeHtml } from "@shared/cardBodyMarkup";
import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { said, saidMark } from "@shared/i18n/said";
import { hostCard } from "./hostCards";

/**
 * A provider's refusal the first mate read in a crewmate's report
 * (docs/inbox.md, "A refusal in a crewmate's report"): the account is held
 * as refused where it lives, and one card quotes the provider's words and
 * offers to resume it. The card's Resume rides the `try-again` op under
 * this prefix, which no account id or key carries, so the op tells a crew
 * hold from the seat's own refusal (`crewRefusedOf`).
 */
const CREW_REFUSED_PREFIX = "crew-refused:";

export function crewRefusedArg(accountKey: string): string {
  return `${CREW_REFUSED_PREFIX}${accountKey}`;
}

/** The account key a `try-again` argument resumes for crew work, else undefined. */
export function crewRefusedOf(arg: string): string | undefined {
  return arg.startsWith(CREW_REFUSED_PREFIX) ? arg.slice(CREW_REFUSED_PREFIX.length) : undefined;
}

/** One card per held account, by its key (`accountKeyOn`): a second hold revises it. */
const CREW_REFUSED_CARD_PREFIX = "card-crew-refused-";

export function crewRefusedCardId(accountKey: string): string {
  return `${CREW_REFUSED_CARD_PREFIX}${accountKey}`;
}

/** The account key a crew hold's card names, else undefined. */
export function crewRefusedKeyOfCard(cardId: string): string | undefined {
  return cardId.startsWith(CREW_REFUSED_CARD_PREFIX)
    ? cardId.slice(CREW_REFUSED_CARD_PREFIX.length)
    : undefined;
}

/**
 * The card for an account held for crew work: the provider's words as the
 * first mate quoted them, the task it moved, and Resume, which ends the
 * hold on the captain's word. Keep it held is the default: the provider
 * said no, and a resume that comes too soon costs one more refused turn.
 */
export function crewRefusedCard(input: {
  accountKey: string;
  /** The provider as the captain names it, with where it is for another computer's ("Antigravity on Mac mini"). */
  provider: string;
  /** The account as its row names it. */
  account: string;
  /** The task, by its key. */
  task: string;
  /** Whether the task moved off the provider; a refused move leaves it where it was. */
  moved: boolean;
  /** The provider's words, as the first mate quoted them from the report. */
  words: string;
}): Omit<Card, "createdAt"> {
  return hostCard({
    id: crewRefusedCardId(input.accountKey),
    title: m.cardCrewRefusedTitle({ provider: input.provider, account: input.account }),
    meta: m.cardSpentStartMeta(),
    body: [
      `<p>${saidMark(said(input.moved ? "cardCrewRefusedMoved" : "cardCrewRefusedStayed", { task: input.task, provider: input.provider }))}</p>`,
      `<blockquote>${escapeHtml(input.words)}</blockquote>`,
      `<p>${saidMark(said("cardCrewRefusedHeld"))}</p>`,
    ].join(""),
    actions: [
      {
        id: "keep-held",
        label: m.cardCrewRefusedKeep(),
        variant: "primary",
        default: true,
      },
      {
        id: "resume",
        label: m.cardCrewRefusedResume(),
        variant: "secondary",
        effect: { kind: "host", op: "try-again", arg: crewRefusedArg(input.accountKey) },
      },
    ],
  });
}
