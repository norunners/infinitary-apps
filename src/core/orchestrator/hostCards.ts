import { escapeHtml } from "@shared/cardBodyMarkup";
import { type Card, type CardAction, FIRSTMATE_CARD_META } from "@shared/cards";
import {
  CLAUDE_ACCESS_PAUSE_TITLE,
  CLAUDE_ACCESS_SIGN_IN_TITLE,
  CLAUDE_ACCESS_TRY_AGAIN_LABEL,
  type ClaudeAccessSource,
} from "@shared/claudeAccess";
import { NEEDS_REAUTH_CONSEQUENCE, restoreAccountEffect } from "@shared/credentialHealth";
import { HERE } from "@shared/deviceNames";
import { deviceForgeSignInBody } from "@shared/deviceSetup";
import {
  forgeCliRefusedText,
  forgeRefusedText,
  forgeSignInTitle,
  LOCAL_PROJECTS_UNAFFECTED,
} from "@shared/forges";
import * as m from "@shared/i18n/messages.generated";
import { cardWordsMark, englishOf, type Said, said, saidMark } from "@shared/i18n/said";
import { INTEGRATIONS_WORDS } from "@shared/integrations";
import { encodeDeclineOffer, normalizeOfferChoices } from "@shared/offerAnswers";
import { SAVED_RESETS_PAGE } from "@shared/quota";
import type { PlaceWords, SignInPlace } from "@shared/signIns";
import { CLAUDE_SEAT_TOOL_SERVER } from "../storage/sessionReader";
import type { SeatPauseClass } from "./seat";

/**
 * The cards the host itself puts up (docs/card-authoring.md): the first
 * mate's pause, move-back, quiet and failure cards, the sign-in cards for a
 * provider, a project's host and a computer that runs work, and an app
 * note. Each is built here from the host's own words; the card stack
 * (`CardService`) decides when one goes up, keeps its place and takes it
 * down.
 */

/** The host's own decisions sit above every agent's card; its notes below every decision. */
export const HOST_CARD_PRIORITY = 40;
const HOST_NOTE_PRIORITY = 25;

/** The paused seat's cards (W1 S9): the move offer, the refusal, and the rest. */
export const FIRSTMATE_MOVE_CARD_ID = "card-fm-flagship-move";
const FIRSTMATE_REFUSED_CARD_ID = "card-fm-refused";
export const FIRSTMATE_BENCH_CARD_ID = "card-fm-no-headroom";
export const FIRSTMATE_MOVE_BACK_CARD_ID = "card-fm-move-back";
export const FIRSTMATE_PAUSE_CARD_IDS = [
  FIRSTMATE_MOVE_CARD_ID,
  FIRSTMATE_REFUSED_CARD_ID,
  FIRSTMATE_BENCH_CARD_ID,
] as const;
export const FIRSTMATE_QUIET_CARD_ID = "card-fm-quiet";
/** The Firstmate failure card (the agent-down set): Retry, until a turn ends clean. */
export const FIRSTMATE_FAILURE_CARD_ID = "card-fm-turn-failure";
/** The first mate's own sign-in card, raised when its turn fails for want of a sign-in. */
export const FIRSTMATE_SIGN_IN_CARD_ID = "card-fm-auth";
/**
 * The cards shown while the first mate is down: a reply under one waits on
 * the paused seat's inbox, so the host keeps the card up until the first
 * mate answers in its thread (`HostCardStack`, docs/card-threads.md "A
 * reply while the first mate is down").
 */
export const FIRSTMATE_DOWN_CARD_IDS: readonly string[] = [
  ...FIRSTMATE_PAUSE_CARD_IDS,
  FIRSTMATE_FAILURE_CARD_ID,
  FIRSTMATE_SIGN_IN_CARD_ID,
];
export const FIRSTMATE_FAILURE_TITLE = "Your first mate hit a problem";
/** A message with pictures waits because the first mate's model reads words only. */
export const FIRSTMATE_PICTURES_CARD_ID = "card-fm-pictures-unread";

export type FirstmatePauseCard = {
  pause: SeatPauseClass;
  /** What stopped the seat and what happens now, in the user's words. */
  body: string;
  /** The paused account, for its way back (sign in again, try again). */
  accountId?: string;
  providerName: string;
  /** Rung 2: where the seat could move, asked on the card. */
  move?: { providerId: string; providerName: string };
  /** A spent allowance held on the seat's model alone: its account serves other models. */
  modelHeld?: boolean;
  /** A spent allowance is being read again: no second recheck is offered. */
  checking?: boolean;
  /**
   * The captain's recheck read the spent allowance unchanged: the card
   * offers one attempt beside another recheck (`spentAttemptArg`), for a
   * login the reading does not see, such as a token the client's launcher
   * passes.
   */
  attempt?: boolean;
  /**
   * The provider says the paused account has credits and its Keep going on
   * credits switch is off (docs/quota.md): the card offers to turn it on.
   */
  credits?: { usedPercent?: number; balance?: string };
  /**
   * The paused account has saved Codex resets that would apply now
   * (docs/codex-client.md): the card offers to use one.
   */
  savedResets?: boolean;
  /**
   * Where the paused account's Claude access comes from when it is not a
   * subscription: a lost sign-in is then renewed where Claude Code's is.
   */
  access?: ClaudeAccessSource;
};

/** A pause card's attempt on the paused account: a refusal's, or a spent allowance's after a recheck. */
function tryAgainLabel(providerName: string): string {
  return `Try ${providerName} again`;
}

/**
 * The spent-allowance card's attempt, on the same `try-again` op as its
 * recheck: its argument names the account under this prefix, which no
 * account id carries, so the seat tells the two apart (`spentAttemptOf`).
 */
const SPENT_ATTEMPT_PREFIX = "attempt:";

export function spentAttemptArg(accountId: string): string {
  return `${SPENT_ATTEMPT_PREFIX}${accountId}`;
}

/** The account a `try-again` argument attempts past its spent allowance, else undefined. */
export function spentAttemptOf(arg: string): string | undefined {
  return arg.startsWith(SPENT_ATTEMPT_PREFIX) ? arg.slice(SPENT_ATTEMPT_PREFIX.length) : undefined;
}

/** The spent-allowance card's way back: read the allowance again. */
export const RECHECK_ALLOWANCE_LABEL = "Recheck allowance";

/** A run-out card's offer to spend the account's credits (docs/quota.md). */
export const KEEP_GOING_ON_CREDITS_LABEL = "Keep going on credits";

/** What a run-out card says of the credits it offers, as one sentence. */
export function creditsOfferSentence(credits: { usedPercent?: number; balance?: string }): string {
  if (credits.usedPercent !== undefined)
    return `Extra usage is on for this account; ${Math.round(credits.usedPercent)}% of your monthly limit is used.`;
  if (credits.balance !== undefined)
    return `This account has credits past its allowance: ${credits.balance} left.`;
  return "This account has credits past its allowance.";
}

/** The run-out card's action that turns an account's Keep going on credits switch on. */
export function keepGoingAction(accountId: string, primary: boolean): CardAction {
  return {
    id: "keep-going-on-credits",
    label: KEEP_GOING_ON_CREDITS_LABEL,
    variant: primary ? "primary" : "secondary",
    ...(primary ? { default: true } : {}),
    effect: { kind: "host", op: "keep-going-on-credits", arg: accountId },
  };
}

/** A card's offer to use one of the account's saved Codex resets (docs/codex-client.md). */
const USE_SAVED_RESET_SAID = said("cardUseSavedReset");

/**
 * The action that uses one of an account's saved resets, by its key
 * (`accountKey`): at once when Codex keeps a sign-in for it, else on the
 * account's row, where Codex signs in first (`use-saved-reset`).
 */
export function redeemSavedResetAction(accountKey: string, primary: boolean): CardAction {
  return {
    id: "use-saved-reset",
    label: englishOf(USE_SAVED_RESET_SAID),
    variant: primary ? "primary" : "secondary",
    ...(primary ? { default: true } : {}),
    effect: { kind: "host", op: "use-saved-reset", arg: accountKey },
  };
}

/** A run-out card's offer to turn on Use saved resets on their own (docs/quota.md). */
const USE_SAVED_RESETS_SAID = said("cardUseSavedResets");

/**
 * The action that turns on an account's Use saved resets on their own, by
 * its key: at once when Codex keeps a sign-in for it, else on the account's
 * row, where Codex signs in first (`auto-saved-resets`).
 */
export function autoResetsAction(accountKey: string): CardAction {
  return {
    id: "use-saved-resets",
    label: englishOf(USE_SAVED_RESETS_SAID),
    variant: "secondary",
    effect: { kind: "host", op: "use-saved-resets", arg: accountKey },
  };
}

/** A crewmate's sign-in card's title, and the Firstmate's own on a 401. */
export const PROVIDER_SIGN_IN_TITLE = "A provider needs sign in";

export const FIRSTMATE_NO_PROVIDER_SIGN_IN_WORDS =
  "Your first mate needs a signed-in subscription to answer - Codex, Grok, Claude, Kimi Code, Copilot or OpenCode Go, OpenRouter with an API key, or Amazon Bedrock with your AWS sign-in.";

/** A move's button: a paused seat's names a provider, a crewmate's sign-in card the model. */
export function moveLabel(to: string): string {
  return `Move to ${to}`;
}

/** A paused seat's card title: what stopped it, never how. */
export function firstmatePauseTitle(pause: SeatPauseClass, providerName: string): string {
  switch (pause) {
    case "no_headroom":
      return "Your first mate has used up its allowance";
    case "signed_out":
      return "Your first mate needs you to sign in again";
    case "refused":
      return `${providerName} is not answering your first mate right now`;
    case "client":
      return `Your first mate cannot run on ${HERE.this} right now`;
    case "unavailable":
      return "Your first mate needs an account";
  }
}

/** A card the host puts up, before the stack dates it. */
type HostCard = Omit<Card, "createdAt">;
/** What a host card's builder gives: every host card takes a reply, so none turns replies off. */
type HostCardInput = Omit<Card, "author" | "priority" | "status" | "createdAt" | "replies">;

/**
 * The host's own card, the one builder every card here goes through: the
 * host is its author, a note (no choice to make) sits below every decision,
 * and it is ready as it goes up.
 */
export function hostCard(card: HostCardInput, options: { note?: boolean } = {}): HostCard {
  return {
    ...card,
    author: "host",
    priority: options.note ? HOST_NOTE_PRIORITY : HOST_CARD_PRIORITY,
    status: "ready",
  };
}

/**
 * A host card as it goes up and as it is restored (`CardService.put`, its
 * restart): every host card takes a reply, and one that names no answerer
 * is answered by the first mate, which can pass words on to a crewmate. So
 * a builder that forgets to name one still draws the reply field, and a card
 * saved before an update - with no answerer, or turned off as the first
 * mate's down cards once were - takes a reply after it (docs/card-threads.md,
 * "Who answers a card"). Every other card is returned as it is: the welcome,
 * the first mate's own note, keeps the reply it turned off.
 */
export function withHostAnswerer(card: Card): Card {
  if (card.author !== "host") return card;
  if (card.answeredBy !== undefined && card.replies !== false) return card;
  const { replies: _off, ...rest } = card;
  return { ...rest, answeredBy: card.answeredBy ?? "firstmate" };
}

/**
 * Which pause card a pause asks on: with a place to move (rung 2) it asks
 * to move under `card-fm-flagship-move`; without one (rung 3) it says the
 * seat waits, under `card-fm-refused` for a refusal and
 * `card-fm-no-headroom` for the rest.
 */
export function firstmatePauseCardId(input: FirstmatePauseCard): string {
  return input.move
    ? FIRSTMATE_MOVE_CARD_ID
    : input.pause === "refused"
      ? FIRSTMATE_REFUSED_CARD_ID
      : FIRSTMATE_BENCH_CARD_ID;
}

/**
 * The Firstmate's pause card (W1 S9; docs/architecture.md §16 "A paused
 * seat"): one card for one pause, titled for what stopped the seat. With
 * a place to move it asks to move - a cross-provider move is a model
 * change, so it always asks. Either way it carries the class's own way
 * back: "Sign in" for a lost sign-in (a captain click only; nothing signs
 * in on its own) and "Try again" for a refusal (`try-again`, the only way a
 * refusal clears on the captain's word). Nothing moves or retries until a
 * click. Its one primary is its default, so the footer draws it at the
 * right edge.
 */
export function firstmatePauseCard(id: string, input: FirstmatePauseCard): HostCard {
  return hostCard({
    id,
    title:
      input.pause === "signed_out" && input.access
        ? CLAUDE_ACCESS_PAUSE_TITLE
        : input.modelHeld
          ? m.cardModelCreditsTitle()
          : firstmatePauseTitle(input.pause, input.providerName),
    meta: FIRSTMATE_CARD_META,
    body: input.body,
    actions: firstmatePauseActions(input),
  });
}

function firstmatePauseActions(input: FirstmatePauseCard): CardAction[] {
  // A spent allowance is read again on the captain's word - after a switch
  // to another login elsewhere, say - and that is the card's default; a
  // move or Settings stays beside it.
  if (input.pause === "no_headroom" && input.accountId && !input.checking) {
    // Credits the account already has come first: one click keeps it going.
    // A model held alone leads with the move to another of its models,
    // which the account still serves; a recheck waits on credits coming back.
    const move = input.modelHeld ? input.move : undefined;
    const credits = !move && input.credits !== undefined;
    const recheckLeads = !move && !credits;
    return [
      ...(move
        ? [
            {
              id: "move-flagship",
              label: moveLabel(move.providerName),
              variant: "primary" as const,
              default: true,
              effect: { kind: "host" as const, op: "move-flagship" as const, arg: move.providerId },
            },
          ]
        : []),
      ...(credits ? [keepGoingAction(input.accountId, true)] : []),
      ...(!move && input.savedResets ? [redeemSavedResetAction(input.accountId, false)] : []),
      {
        id: "recheck-allowance",
        label: RECHECK_ALLOWANCE_LABEL,
        variant: recheckLeads ? "primary" : "secondary",
        ...(recheckLeads ? { default: true } : {}),
        effect: { kind: "host", op: "try-again", arg: input.accountId },
      },
      ...(input.attempt
        ? [
            {
              id: "try-again",
              label: tryAgainLabel(input.providerName),
              variant: "secondary" as const,
              effect: {
                kind: "host" as const,
                op: "try-again" as const,
                arg: spentAttemptArg(input.accountId),
              },
            },
          ]
        : []),
      ...(move
        ? []
        : [
            input.move
              ? {
                  id: "move-flagship",
                  label: moveLabel(input.move.providerName),
                  variant: "secondary" as const,
                  effect: {
                    kind: "host" as const,
                    op: "move-flagship" as const,
                    arg: input.move.providerId,
                  },
                }
              : {
                  id: "open-settings",
                  label: "Open settings",
                  variant: "secondary" as const,
                  effect: { kind: "open" as const, target: "settings" as const },
                },
          ]),
    ];
  }
  const wayBack: CardAction[] =
    input.pause === "refused" && input.accountId
      ? [
          {
            id: "try-again",
            label: tryAgainLabel(input.providerName),
            variant: input.move ? "secondary" : "primary",
            ...(input.move ? {} : { default: true }),
            effect: { kind: "host", op: "try-again", arg: input.accountId },
          },
        ]
      : input.pause === "signed_out" && input.accountId
        ? [
            {
              id: "sign-in",
              // The access's way back checks it again and opens nothing,
              // as the account row's own button does.
              label: input.access ? CLAUDE_ACCESS_TRY_AGAIN_LABEL : "Sign in",
              variant: input.move ? "secondary" : "primary",
              ...(input.move ? {} : { default: true }),
              effect: restoreAccountEffect(input.accountId),
            },
          ]
        : [];
  return input.move
    ? [
        {
          id: "move-flagship",
          label: moveLabel(input.move.providerName),
          variant: "primary",
          default: true,
          effect: { kind: "host", op: "move-flagship", arg: input.move.providerId },
        },
        ...wayBack,
      ]
    : [
        ...wayBack,
        ...(wayBack.length === 0 || input.pause === "refused"
          ? [
              {
                id: "open-settings",
                label: "Open settings",
                variant: wayBack.length === 0 ? ("primary" as const) : ("secondary" as const),
                ...(wayBack.length === 0 ? { default: true } : {}),
                effect: { kind: "open" as const, target: "settings" as const },
              },
            ]
          : []),
      ];
}

/**
 * The crew's run-out card for one account (docs/quota.md "Keep going on
 * credits"); `deviceId` names the computer that runs work it is on.
 */
export function creditsOfferCardId(accountId: string, deviceId?: string): string {
  return deviceId
    ? `card-credits-offer-${deviceId}-${accountId}`
    : `card-credits-offer-${accountId}`;
}

/**
 * A spent account's saved resets on its run-out card (docs/quota.md, "Saved
 * resets"): how many would refill its allowance now, and a link to the
 * provider's usage page, where the captain can use one without Infinitary;
 * the card's Use a saved reset uses one through Codex (docs/codex-client.md),
 * and these words carry its label's fact, with any other button's in `labels`
 * (one mark holds a card's labels). Empty for a provider with no such page.
 */
export function savedResetsWords(
  input: { account: string; provider: string; count: number },
  labels: readonly Said[] = [],
) {
  const page = SAVED_RESETS_PAGE[input.provider];
  if (!page || input.count < 1) return "";
  const now = saidMark(said("cardSavedResetsNow", { account: input.account, count: input.count }));
  const link = saidMark(
    said("cardSavedResetsOpenPage", { site: new URL(page).host }),
    "a",
    `href="${page}"`,
  );
  return `${now} ${link}${cardWordsMark([USE_SAVED_RESET_SAID, ...labels])}`;
}

/** The non-decline choices a credits run-out card offers for one account. */
export function creditsOfferChoices(input: {
  credits?: unknown;
  savedResets?: { provider: string; count: number };
  offerAutoResets?: boolean;
}): string[] {
  const resetsPage = Boolean(input.savedResets && SAVED_RESETS_PAGE[input.savedResets.provider]);
  const choices: string[] = [];
  if (input.credits) choices.push("keep-going");
  if (resetsPage) choices.push("saved-reset");
  if (resetsPage && input.offerAutoResets) choices.push("auto-resets");
  return normalizeOfferChoices(choices);
}

/**
 * The crew's run-out card (INF-4104 piece 2; INF-9313 part 2): crew work
 * would drop to a weaker model or wait because an account's allowance is
 * spent, while its provider says the account has credits or a saved reset
 * and its Keep going on credits switch is off. Keep waiting records a no for
 * that account and computer while the card offers the same choices.
 */
export function creditsOfferCard(input: {
  accountId: string;
  /** The account, as its row names it: provider and label. */
  name: string;
  /** When its allowance resets, in clock time, when known. */
  resetsAt?: string;
  /** Its credits past the allowance, when its provider says it has some and the switch is off. */
  credits?: { usedPercent?: number; balance?: string };
  /** Saved resets that would apply now, by its provider and count (`savedResetsWords`). */
  savedResets?: { provider: string; count: number };
  /**
   * The account's Use saved resets on their own is off and can be turned on
   * where it is (docs/quota.md): the card offers it beside the reset.
   */
  offerAutoResets?: boolean;
  /**
   * The computer that runs work the account is on, by id and as words say
   * where ("on Mac mini"), in English and as the fact its body's line fills
   * (`SignInPlace`): its switch is saved there, so the button sends the
   * account's key there (`accountKey`, src/core/placed/placedAccounts.ts).
   */
  computer?: { deviceId: string } & Pick<SignInPlace, "where" | "said">;
}): Omit<Card, "author" | "priority" | "status" | "createdAt"> {
  const { computer } = input;
  const until = input.resetsAt ? ` until ${input.resetsAt}` : "";
  const resetsPage = input.savedResets && SAVED_RESETS_PAGE[input.savedResets.provider];
  const auto = Boolean(resetsPage && input.offerAutoResets);
  const resets = input.savedResets
    ? ` ${savedResetsWords(
        { account: input.name, ...input.savedResets },
        auto ? [USE_SAVED_RESETS_SAID] : [],
      )}`
    : "";
  const key = computer ? `${input.accountId}@${computer.deviceId}` : input.accountId;
  const { credits } = input;
  const choices = creditsOfferChoices({
    credits,
    savedResets: input.savedResets,
    offerAutoResets: input.offerAutoResets,
  });
  const waits = computer
    ? saidMark(said("cardSavedResetCrewWaitsThere", { where: computer.said.where }))
    : saidMark(said("cardSavedResetCrewWaits"));
  return {
    id: creditsOfferCardId(input.accountId, computer?.deviceId),
    title: computer
      ? `${input.name} ${computer.where} has used up its allowance${until}`
      : `${input.name} has used up its allowance${until}`,
    meta: "Crew work",
    body: !credits
      ? `${waits}${resets}`
      : computer
        ? `${creditsOfferSentence(credits)} Crew work ${computer.where} drops to a weaker model or waits until then unless you keep going on credits. Crew work there would then spend them only after every included allowance.${resets}`
        : `${creditsOfferSentence(credits)} Crew work drops to a weaker model or waits until then unless you keep going on credits. Your first mate and crew would then spend them only after every included allowance.${resets}`,
    actions: [
      ...(credits ? [keepGoingAction(key, true)] : []),
      ...(resetsPage ? [redeemSavedResetAction(key, !credits)] : []),
      ...(auto ? [autoResetsAction(key)] : []),
      {
        id: "keep-waiting",
        label: m.cardCreditsKeepWaiting(),
        variant: "secondary",
        declines: true,
        effect: {
          kind: "host",
          op: "decline-offer",
          arg: encodeDeclineOffer({ kind: "credits", subject: key, choices }),
        },
      },
    ],
  };
}

/**
 * The way back for a seat the captain moved (W1 S9): the account it left
 * serves again, so ask - never move on its own. Move back reuses the move,
 * pointed back at the provider the seat left; Stay clears the pending way
 * back as a Settings pick does (INF-9313).
 */
export function firstmateMoveBackCard(input: {
  providerId: string;
  providerName: string;
  currentProviderName?: string;
  body: string;
}): HostCard {
  return hostCard({
    id: FIRSTMATE_MOVE_BACK_CARD_ID,
    title: m.cardMoveBackTitle({ provider: input.providerName }),
    meta: FIRSTMATE_CARD_META,
    body: input.body,
    actions: [
      {
        id: "move-flagship",
        label: m.cardMoveBackMove({ provider: input.providerName }),
        variant: "primary",
        default: true,
        effect: { kind: "host", op: "move-flagship", arg: input.providerId },
      },
      {
        id: "decline-move-back",
        label: input.currentProviderName
          ? m.cardMoveBackStay({ provider: input.currentProviderName })
          : m.cardMoveBackStayHere(),
        variant: "secondary",
        declines: true,
        effect: { kind: "host", op: "decline-move-back" },
      },
    ],
  });
}

/**
 * An app-raised auth decision card (also used by the Firstmate agent). A
 * crewmate's own sign-in card carries its task, so it holds that task's
 * turn through the gate like any card; an account's files its own row.
 * With `move`, its default moves the task to the model the app picked,
 * by that model's name (INF-849), `arg` being the task, the provider it
 * moves off and the model offered.
 *
 * `restoreAccountId` is the account whose sign-in ended (its sentence is
 * the title); `account` is the account the turn was served by. Either
 * names the row the card's Sign in lands on - or Try again, for access set
 * up for Claude Code, as the row's own button says - by its key
 * (`accountKey` for a computer's own); a turn's Move stays the default
 * beside it, and a lapsed account's card offers no move. A card
 * with neither keeps Open settings, landing on Settings -> Intelligence.
 */
export function authDecisionCard(
  id: string,
  meta: string,
  body: string,
  options?: {
    restoreAccountId?: string;
    account?: string;
    taskId?: string;
    move?: { arg: string; modelName: string };
    /** Claude access set up for Claude Code was refused: renewed there, not signed in here. */
    access?: ClaudeAccessSource;
  },
): HostCard {
  const restoreAccountId = options?.restoreAccountId;
  const target = restoreAccountId ?? options?.account;
  // A lapsed account's own card names that account and offers no move.
  const move = restoreAccountId ? undefined : options?.move;
  return hostCard({
    id,
    ...(options?.taskId ? { taskId: options.taskId } : {}),
    title: restoreAccountId
      ? body
      : options?.access
        ? CLAUDE_ACCESS_SIGN_IN_TITLE
        : PROVIDER_SIGN_IN_TITLE,
    meta,
    body: restoreAccountId ? NEEDS_REAUTH_CONSEQUENCE : body,
    actions: [
      ...(move
        ? [
            {
              id: "move-task",
              label: moveLabel(move.modelName),
              variant: "primary" as const,
              default: true,
              effect: { kind: "host" as const, op: "move-task" as const, arg: move.arg },
            },
          ]
        : []),
      target
        ? {
            id: "sign-in",
            label: options?.access ? CLAUDE_ACCESS_TRY_AGAIN_LABEL : "Sign in",
            variant: move ? "secondary" : "primary",
            effect: restoreAccountEffect(target),
          }
        : {
            id: "open-settings",
            label: "Open settings",
            variant: move ? "secondary" : "primary",
            // Sign-in lives on the Intelligence tab, so that is where the
            // card lands - never the General tab one click short of it.
            effect: { kind: "open", target: "subscriptions" },
          },
    ],
  });
}

/**
 * The one host card for a sign-in where projects live (git integration PR
 * 1.2): "Sign in to GitHub again" for one the host refused, whose one action
 * lands on Settings -> Integrations with the sign-in already started (its
 * effect names `projects`, which `openedSection` routes there). A body names
 * what waits on it; it never suggests the host is required.
 *
 * With `there`, the same card for a computer that runs a project living on
 * a host it holds no sign-in for (design skill
 * `components/devices/SignInOnAMac`, "GitHub on another device";
 * docs/forge.md, "A computer's own sign-in"): "Sign in to GitHub on Mac
 * mini", whose action starts that computer's sign-in under its row.
 */
export function forgeSignInCard(
  id: string,
  host: string,
  name: string,
  waitingChanges: number,
  options: {
    reauth?: boolean;
    cli?: boolean;
    there?: { deviceId: string; project: string; place: PlaceWords };
  } = {},
): HostCard {
  const there = options.there;
  if (there) {
    const title = forgeSignInTitle(name, false, there.place.where);
    return hostCard({
      id,
      title,
      meta: there.place.label,
      body: deviceForgeSignInBody(there.project, there.place, name),
      actions: [
        {
          id: "sign-in",
          label: title,
          variant: "primary",
          effect: {
            kind: "open",
            target: "projects",
            forgeSignInOn: { deviceId: there.deviceId, host },
          },
        },
      ],
    });
  }
  const reauth = options.reauth ?? true;
  // A sign-in through GitHub CLI is signed in again in GitHub CLI itself, never here.
  const cli = reauth && options.cli === true;
  const waiting =
    waitingChanges === 0
      ? ""
      : waitingChanges === 1
        ? " One pull request is waiting on it."
        : ` ${waitingChanges} pull requests are waiting on it.`;
  return hostCard({
    id,
    title: forgeSignInTitle(name, reauth),
    meta: name,
    body: reauth
      ? `<p>${cli ? forgeCliRefusedText(name) : forgeRefusedText(name)}${waiting}</p><p>${LOCAL_PROJECTS_UNAFFECTED}</p>`
      : `<p>A task for a project on ${name} is waiting for your sign-in.${waiting}</p><p>Once you sign in, your first mate will retry starting the task. ${LOCAL_PROJECTS_UNAFFECTED}</p>`,

    actions: [
      {
        id: "sign-in",
        label: cli ? INTEGRATIONS_WORDS.open : reauth ? "Sign in again" : `Sign in to ${name}`,
        variant: "primary",
        effect: { kind: "open", target: "projects", signIn: host },
      },
    ],
  });
}

/**
 * The Firstmate's own quiet card (P4 extension): informational only - the
 * orchestrator is steer-only, so there is no interrupt to offer.
 */
export function firstmateQuietCard(body: string): HostCard {
  return hostCard(
    {
      id: FIRSTMATE_QUIET_CARD_ID,
      title: "Your first mate has gone quiet",
      meta: FIRSTMATE_CARD_META,
      body,
      actions: [],
    },
    { note: true },
  );
}

/**
 * The Firstmate failure card (the agent-down set, ruling D6): the turn
 * failed, so the host offers the one way out - Retry, a host effect. A
 * reply under it waits as a message on the first mate's inbox and is
 * answered in the thread once a turn runs.
 */
export function firstmateFailureCard(body: string): HostCard {
  return hostCard({
    id: FIRSTMATE_FAILURE_CARD_ID,
    title: FIRSTMATE_FAILURE_TITLE,
    meta: FIRSTMATE_CARD_META,
    body,
    actions: [
      {
        id: "retry-firstmate",
        label: "Retry",
        variant: "primary",
        default: true,
        effect: { kind: "host", op: "retry-firstmate" },
      },
    ],
  });
}

/**
 * The card for a message with pictures the first mate's model reads words
 * only for (docs/inbox.md, "Pictures ride the row by reference"): the
 * message waits on the lane with its pictures, and the card offers the move
 * to `reader`, a model that reads them and can answer the first mate, or
 * Settings when there is none. A move is a model change, so it always asks.
 */
export function firstmatePicturesCard(input: {
  /** The first mate's model, by the name a person reads. */
  model: string;
  reader?: { provider: string; id: string; name: string };
}): HostCard {
  const { reader } = input;
  const title = said("cardPicturesUnreadTitle");
  const move = reader ? said("cardPicturesUnreadMove", { model: reader.name }) : undefined;
  const settings = said("cardPicturesUnreadSettings");
  const way = reader
    ? said("cardPicturesUnreadReader", { model: reader.name })
    : said("cardPicturesUnreadNoReader");
  return hostCard({
    id: FIRSTMATE_PICTURES_CARD_ID,
    title: englishOf(title),
    meta: FIRSTMATE_CARD_META,
    body: [
      `<p>${saidMark(said("cardPicturesUnreadWaits", { model: input.model }))}</p>`,
      `<p>${saidMark(way)}</p>`,
      cardWordsMark([title, ...(move ? [move] : []), settings]),
    ].join(""),
    // The first mate still reads words, so it answers a reply here.
    answeredBy: "firstmate",
    actions: [
      ...(reader && move
        ? [
            {
              id: "move-flagship",
              label: englishOf(move),
              variant: "primary" as const,
              default: true,
              // The model rides the provider so the move lands on this
              // reader, not the provider's own automatic pick.
              effect: {
                kind: "host" as const,
                op: "move-flagship" as const,
                arg: `${reader.provider}/${reader.id}`,
              },
            },
          ]
        : []),
      {
        id: "open-settings",
        label: englishOf(settings),
        variant: reader ? "secondary" : "primary",
        ...(reader ? {} : { default: true }),
        effect: { kind: "open", target: "settings" },
      },
    ],
  });
}

/**
 * The card a moved first mate raises for one sign-in the old home had
 * (docs/devices.md, "What stays"): the move copied none, so it asks for each
 * here, landing on Subscriptions with that provider's new account's sign-in
 * started under its Add account chips, or on Projects with that host's
 * sign-in started.
 */
export function signInAgainCard(
  id: string,
  signIn: { kind: "provider" | "forge"; id: string; name: string },
  from: string,
): HostCard {
  const name = escapeHtml(signIn.name);
  return hostCard({
    id,
    title: `Sign in to ${signIn.name} on ${HERE.this}`,
    meta: signIn.name,
    body: `<p>Your first mate moved here from ${escapeHtml(from)}, which keeps its own sign-ins. Sign in to ${name} here so your first mate and crew can use it.</p>`,
    actions: [
      {
        id: "sign-in",
        label: `Sign in to ${signIn.name}`,
        variant: "primary",
        effect:
          signIn.kind === "forge"
            ? { kind: "open", target: "projects", signIn: signIn.id }
            : { kind: "open", target: "subscriptions", addAccount: signIn.id },
      },
    ],
  });
}

export const CLAUDE_BYPASS_CARD_ID = "card-claude-bypass-withheld";

/** The app's own allow rule, as the notice names it for an administrator (`CLAUDE_TOOL_SERVER_RULE`). */
const CLAUDE_BYPASS_RULE = `mcp__${CLAUDE_SEAT_TOOL_SERVER}`;

/**
 * The notice that a Claude Code policy left the client in neither permission
 * bypass nor auto mode (docs/claude-client.md, "A policy that turns bypass off"): what still
 * works, what stops, and the two ways out. A note: nothing in the app can
 * answer for the policy, so it asks for no choice.
 */
export function claudeBypassWithheldCard(): HostCard {
  const marker = "\u0000rule\u0000";
  const ways = escapeHtml(m.cardClaudeBypassWays({ rule: marker })).replace(
    marker,
    `<span class="inf-mono">${CLAUDE_BYPASS_RULE}</span>`,
  );
  return hostCard(
    {
      id: CLAUDE_BYPASS_CARD_ID,
      title: m.cardClaudeBypassTitle(),
      meta: FIRSTMATE_CARD_META,
      body: [
        `<p>${escapeHtml(m.cardClaudeBypassBody())}</p>`,
        `<p>${escapeHtml(m.cardClaudeBypassCrew())}</p>`,
        `<p>${ways}</p>`,
      ].join(""),
      actions: [],
    },
    { note: true },
  );
}

/** The notice for a computer that runs work, one per computer (`claudeBypassThereCard`). */
export function claudeBypassThereCardId(computerId: string): string {
  return `${CLAUDE_BYPASS_CARD_ID}-${computerId}`;
}

/**
 * The same notice when a crewmate's turn on a computer that runs work met
 * the policy: it names that computer, since the policy is there and the
 * first mate, at the home, is not under it.
 */
export function claudeBypassThereCard(computerId: string, name: string | undefined): HostCard {
  const computer = name ?? m.cardClaudeBypassSomeComputer();
  return hostCard(
    {
      id: claudeBypassThereCardId(computerId),
      title: m.cardClaudeBypassTitle(),
      meta: FIRSTMATE_CARD_META,
      body: [
        `<p>${escapeHtml(m.cardClaudeBypassBodyThere({ computer }))}</p>`,
        `<p>${escapeHtml(m.cardClaudeBypassCrew())}</p>`,
        `<p>${escapeHtml(m.cardClaudeBypassWaysThere({ computer }))}</p>`,
      ].join(""),
      actions: [],
    },
    { note: true },
  );
}

export function systemNoteCard(id: string, title: string, body: string): HostCard {
  return hostCard({ id, title, meta: FIRSTMATE_CARD_META, body, actions: [] }, { note: true });
}

/** The card asking an account connected before per-account folders to sign in once (`claudeOwnFolderCard`). */
export function claudeOwnFolderCardId(accountId: string): string {
  return `card-claude-own-folder-${accountId}`;
}

/**
 * The one sign-in a Claude account connected before each account kept its
 * own Claude Code folder is asked for (docs/claude-client.md, "Accounts
 * connected before the update"): until then it keeps the Terminal's login,
 * and its Sign in moves it into a folder of its own.
 */
export function claudeOwnFolderCard(input: {
  accountId: string;
  label: string;
  /** The organization the login signs in under, when its client named one. */
  organization?: string;
  /**
   * Where a computer that runs work holds the account ("on Mac mini"), whose
   * Terminal login it still uses; absent for this Mac's own.
   */
  where?: string;
}): HostCard {
  const account = input.label;
  const organization = input.organization;
  const where = input.where;
  return hostCard({
    id: claudeOwnFolderCardId(input.accountId),
    title:
      where !== undefined
        ? m.cardClaudeOwnFolderTitleThere({ account, where })
        : m.cardClaudeOwnFolderTitle({ account }),
    meta: FIRSTMATE_CARD_META,
    body: [
      `<p>${escapeHtml(where !== undefined ? m.cardClaudeOwnFolderBodyThere({ account, where }) : m.cardClaudeOwnFolderBody({ account }))}</p>`,
      `<p>${escapeHtml(where !== undefined ? m.cardClaudeOwnFolderKeepsThere({ account }) : m.cardClaudeOwnFolderKeeps({ account }))}</p>`,
      ...(organization
        ? [`<p>${escapeHtml(m.cardClaudeOwnFolderWho({ account, organization }))}</p>`]
        : []),
    ].join(""),
    actions: [
      {
        id: "sign-in",
        label: m.cardClaudeOwnFolderSignIn(),
        variant: "primary",
        default: true,
        effect: restoreAccountEffect(input.accountId),
      },
    ],
  });
}

/** The card asking an Antigravity account connected before per-account folders to sign in once. */
export function antigravityOwnFolderCardId(accountId: string): string {
  return `card-antigravity-own-folder-${accountId}`;
}

/**
 * The one sign-in an Antigravity account connected before each account kept its
 * own folder is asked for (docs/antigravity-client.md): until then it keeps the
 * Terminal's Keychain sign-in, and its Sign in moves it into a folder of its own.
 */
export function antigravityOwnFolderCard(input: {
  accountId: string;
  label: string;
  where?: string;
}): HostCard {
  const account = input.label;
  const where = input.where;
  return hostCard({
    id: antigravityOwnFolderCardId(input.accountId),
    title:
      where !== undefined
        ? m.cardClaudeOwnFolderTitleThere({ account, where })
        : m.cardClaudeOwnFolderTitle({ account }),
    meta: FIRSTMATE_CARD_META,
    body: [
      `<p>${escapeHtml(where !== undefined ? m.cardAntigravityOwnFolderBodyThere({ account, where }) : m.cardAntigravityOwnFolderBody({ account }))}</p>`,
      `<p>${escapeHtml(where !== undefined ? m.cardAntigravityOwnFolderKeepsThere({ account }) : m.cardAntigravityOwnFolderKeeps({ account }))}</p>`,
    ].join(""),
    actions: [
      {
        id: "sign-in",
        label: m.cardClaudeOwnFolderSignIn(),
        variant: "primary",
        default: true,
        effect: restoreAccountEffect(input.accountId),
      },
    ],
  });
}

/** The card naming that Antigravity moved onto agy's own sign-in (`antigravityAgySignInCard`), one per computer. */
export function antigravityAgySignInCardId(computer: string | null): string {
  return computer === null
    ? "card-antigravity-agy-sign-in"
    : `card-antigravity-agy-sign-in-${computer}`;
}

/**
 * The one card a computer whose saved Antigravity setup moved onto one
 * account on agy's own sign-in gets (docs/antigravity-client.md, "One
 * account on agy's own sign-in"): which account it kept, that the sign-ins
 * Infinitary saved are deleted, that the others are removed when there were
 * any, and where to sign agy in again.
 */
export function antigravityAgySignInCard(input: {
  label: string;
  removedAny: boolean;
  /** The computer that runs work it moved on, by id and in words ("on Mac mini"); absent for the home. */
  there?: { computer: string; where: string };
}): HostCard {
  const account = input.label;
  const there = input.there;
  return hostCard({
    id: antigravityAgySignInCardId(there?.computer ?? null),
    title: m.cardAntigravityAgySignInTitle(),
    meta: FIRSTMATE_CARD_META,
    body: [
      `<p>${escapeHtml(there ? m.cardAntigravityAgySignInBodyThere({ account, where: there.where }) : m.cardAntigravityAgySignInBody({ account }))}</p>`,
      ...(input.removedAny
        ? [
            `<p>${escapeHtml(there ? m.cardAntigravityAgySignInRemovedThere() : m.cardAntigravityAgySignInRemoved())}</p>`,
          ]
        : []),
      `<p>${escapeHtml(m.cardAntigravityAgySignInCheck())}</p>`,
    ].join(""),
    actions: [
      {
        id: "open-settings",
        label: m.cardAntigravityAgySignInOpen(),
        variant: "primary",
        default: true,
        effect: { kind: "open", target: "settings" },
      },
    ],
  });
}

/** The card naming where a first mate moved from a provider that runs crewmates only (`firstmateCrewOnlyCard`). */
export const FIRSTMATE_CREW_ONLY_CARD_ID = "card-fm-crew-only";

/**
 * The one card a first mate saved on a provider that now runs crewmates
 * only gets when it moves (docs/architecture.md, "A first mate saved on a
 * crew-only provider"): it names the model it moved to, the Auto pick, and
 * where to choose another.
 */
export function firstmateCrewOnlyCard(input: { provider: string; model: string }): HostCard {
  return hostCard({
    id: FIRSTMATE_CREW_ONLY_CARD_ID,
    title: m.cardFirstmateCrewOnlyTitle({ model: input.model }),
    meta: FIRSTMATE_CARD_META,
    body: [
      `<p>${escapeHtml(m.cardFirstmateCrewOnlyBody({ provider: input.provider, model: input.model }))}</p>`,
      `<p>${escapeHtml(m.cardFirstmateCrewOnlyChoose())}</p>`,
    ].join(""),
    actions: [
      {
        id: "open-settings",
        label: m.cardFirstmateCrewOnlyOpen(),
        variant: "primary",
        default: true,
        effect: { kind: "open", target: "settings" },
      },
    ],
  });
}

/** The card asking whoever holds a sign-in of a provider turned off for now to move (`comingSoonCard`). */
export function comingSoonCardId(providerId: string): string {
  return `card-coming-soon-${providerId}`;
}

/**
 * The one card a saved sign-in of a provider turned off for now gets
 * (docs/architecture.md, "Provider set"): the provider no longer runs
 * the first mate or crew, so it asks for another subscription and lands on
 * the Intelligence tab, where the provider's chip reads coming soon.
 */
export function comingSoonCard(input: { providerId: string; provider: string }): HostCard {
  const provider = input.provider;
  return hostCard({
    id: comingSoonCardId(input.providerId),
    title: m.cardComingSoonTitle({ provider }),
    meta: FIRSTMATE_CARD_META,
    body: [
      `<p>${escapeHtml(m.cardComingSoonBody({ provider }))}</p>`,
      `<p>${escapeHtml(m.cardComingSoonMove({ provider }))}</p>`,
    ].join(""),
    actions: [
      {
        id: "open-settings",
        label: m.cardComingSoonOpen(),
        variant: "primary",
        default: true,
        effect: { kind: "open", target: "subscriptions" },
      },
    ],
  });
}

/**
 * The switch card's work in two counted groups: what the spent account
 * stopped, then idle work that moves along with the click. A group with
 * nothing in it is left out.
 */
function switchGroups(tasks: readonly { title: string; stopped?: boolean }[]): string[] {
  const list = (group: readonly { title: string }[]) =>
    `<ul>${group.map((task) => `<li>${escapeHtml(task.title)}</li>`).join("")}</ul>`;
  const stopped = tasks.filter((task) => task.stopped === true);
  const idle = tasks.filter((task) => task.stopped !== true);
  return [
    ...(stopped.length > 0
      ? [
          `<p><strong>${escapeHtml(m.cardClaudeSwitchStopped({ count: stopped.length }))}</strong></p>`,
          list(stopped),
        ]
      : []),
    ...(idle.length > 0
      ? [
          `<p><strong>${escapeHtml(m.cardClaudeSwitchIdle({ count: idle.length }))}</strong></p>`,
          list(idle),
        ]
      : []),
  ];
}

/** The switch card for work waiting on one Claude account (`claudeSwitchCard`). */
export function claudeSwitchCardId(fromAccountId: string): string {
  return `card-claude-switch-${fromAccountId}`;
}

/** The switch op's argument: the account work leaves and the one it moves to. */
export function claudeSwitchArg(from: string, to: string, tasks: readonly string[]): string {
  return `${from}:${to}:${tasks.join(",")}`;
}

/** The choice signature a Claude switch card offers, used to match a recorded Keep waiting. */
export function claudeSwitchChoices(to: string, tasks: readonly string[]): string[] {
  return normalizeOfferChoices([`to:${to}`, ...tasks.map((id) => `task:${id}`)]);
}

/**
 * The offer to move work waiting on a spent Claude account to another one
 * with allowance (docs/claude-client.md, "Moving work between Claude
 * accounts"): `tasks` names only work whose project `to`'s Use on allows,
 * and the captain's click is the move.
 */
export function claudeSwitchCard(input: {
  from: { id: string; label: string };
  to: { id: string; label: string };
  /**
   * The work the card names, and the only work its click moves; `stopped`
   * marks work the spent account stopped, which the card counts apart from
   * idle work that moves along with the click.
   */
  tasks: readonly { id: string; title: string; stopped?: boolean }[];
  /** Where a computer that runs work holds both accounts ("on Mac mini"); absent for this Mac's own. */
  where?: string;
  /** Optional explicit card id (used for one per-provider card when no account is active). */
  cardId?: string;
  /**
   * Set for a one-active provider (e.g. Antigravity): the card asks to make
   * `to` the provider's active account rather than moving Claude work alone.
   */
  oneActive?: {
    providerName: string;
    reason?: "spent" | "paused" | "removed" | "none_active";
    /** True when every listed task is already bound to `to` (none moves to another account). */
    selfOffer?: boolean;
  };
}): HostCard {
  const from = input.from.label;
  const to = input.to.label;
  const oneActive = input.oneActive;
  const intro =
    oneActive?.reason === "paused"
      ? m.cardAccountSwitchPausedBody({ from })
      : oneActive?.reason === "removed"
        ? m.cardAccountSwitchRemovedBody({ provider: oneActive.providerName })
        : oneActive?.reason === "none_active"
          ? m.cardAccountSwitchNoneActiveBody({ provider: oneActive.providerName })
          : m.cardClaudeSwitchBody({ from });
  const roomLine = oneActive
    ? oneActive.selfOffer
      ? m.cardAccountSwitchActiveResumeRoom({ to })
      : m.cardAccountSwitchActiveRoom({ to })
    : m.cardClaudeSwitchRoom({ to });
  return hostCard({
    id: input.cardId ?? claudeSwitchCardId(input.from.id),
    title: oneActive
      ? m.cardAccountSwitchActiveTitle({ to, provider: oneActive.providerName })
      : m.cardClaudeSwitchTitle({ to }),
    meta: FIRSTMATE_CARD_META,
    body: [
      `<p>${escapeHtml(intro)}</p>`,
      ...switchGroups(input.tasks),
      ...(input.where !== undefined
        ? [`<p>${escapeHtml(m.cardClaudeSwitchThere({ where: input.where, to }))}</p>`]
        : []),
      `<p>${escapeHtml(roomLine)}</p>`,
    ].join(""),
    actions: [
      {
        id: "move",
        label: oneActive ? m.cardAccountSwitchActiveMake({ to }) : m.cardClaudeSwitchMove({ to }),
        variant: "primary",
        default: true,
        effect: {
          kind: "host",
          op: "switch-claude-account",
          arg: claudeSwitchArg(
            input.from.id,
            input.to.id,
            input.tasks.map((task) => task.id),
          ),
        },
      },
      {
        id: "keep-waiting",
        label: m.cardClaudeSwitchKeepWaiting(),
        variant: "secondary",
        declines: true,
        effect: {
          kind: "host",
          op: "decline-offer",
          arg: encodeDeclineOffer({
            kind: "claude-switch",
            subject: input.from.id,
            choices: claudeSwitchChoices(
              input.to.id,
              input.tasks.map((task) => task.id),
            ),
          }),
        },
      },
    ],
  });
}
