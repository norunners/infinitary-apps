import { formatRefusalList } from "@shared/refusalList";
import { classifyWake, type KnowledgeOrigin } from "../knowledge/origin";
import type { InboxRow } from "../storage/inboxStore";
import { runSelector, type SavedOrigin } from "../tasks/taskOrigin";
import type { TurnOrigin } from "./askCapture";

/*
 * The sources a first mate turn holds, and the authority each one gives an
 * action that names it (INF-11307's plan, "Per action"). A turn may hold the
 * captain's messages beside clicks, reports, automation runs and notices; the
 * captain's authority is decided for each action from the one source it
 * names, never once for the turn, so what else shares the turn never lends
 * or takes away authority.
 */

type ChoseOrigin = Extract<SavedOrigin, { kind: "chose" }>;

/** One inbox row the turn has read, other than a message of the captain's. */
export type HeldSource =
  /** A click on a card the first mate is told of. */
  | { kind: "click"; label: string; chose?: ChoseOrigin }
  /** Another act of the captain's own (a taken-back message's wake). */
  | { kind: "act"; words: string }
  /** A crewmate's report; `relayed` when the host verified the captain's words it passes on. */
  | { kind: "report"; stamp: KnowledgeOrigin; relayed: boolean }
  /** An automation's run, or a notice about work one leads to. */
  | { kind: "run"; captainRequested: boolean }
  /** Any other wake: the host's notices, supervision. */
  | { kind: "notice"; canCreate: boolean };

/** A read source with the name `origin` accepts for it, when it has one. */
export type HeldRead = { source: HeldSource; turnOrigin?: TurnOrigin | undefined; name: string };

/**
 * What one action may do on the source it names, as every consent check
 * reads it. `origin` is the knowledge stamp, `canCreate` whether kept words
 * on the record may be cited, `appWake` the app actor's wake, `typed` whether
 * the source is words the captain typed, `asked` the captain's words it
 * carries and `clicks` the card choices it is.
 */
export type ActionAuthority = {
  origin: KnowledgeOrigin;
  canCreate: boolean;
  appWake: "captain" | "captain-choice" | "scheduled" | "other";
  typed: boolean;
  asked: readonly string[];
  clicks: readonly ChoseOrigin[];
};

/** No source, or one that carries none of the captain's authority. */
export const NO_AUTHORITY: ActionAuthority = {
  origin: "agent",
  canCreate: true,
  appWake: "other",
  typed: false,
  asked: [],
  clicks: [],
};

/** Messages the captain typed: full authority, with their words. */
export function messageAuthority(words: readonly string[]): ActionAuthority {
  return {
    origin: "captain-turn",
    canCreate: true,
    appWake: "captain",
    typed: true,
    asked: words,
    clicks: [],
  };
}

/** The authority a held source other than a message gives the action naming it. */
export function sourceAuthority(source: HeldSource): ActionAuthority {
  switch (source.kind) {
    case "click":
      // A click is that card's choice: its label is all it says, and a
      // project change from it goes only through the app's exact-change card.
      return {
        origin: "captain-turn",
        canCreate: true,
        appWake: "captain-choice",
        typed: false,
        asked: [source.label],
        clicks: source.chose ? [source.chose] : [],
      };
    case "act":
      return {
        origin: "captain-turn",
        canCreate: true,
        appWake: "captain",
        typed: false,
        asked: source.words ? [source.words] : [],
        clicks: [],
      };
    case "report":
      // Relayed words the host verified let the hands card they ask for go up
      // (INF-8837); they are never words this turn typed.
      return {
        ...NO_AUTHORITY,
        origin: source.stamp,
        appWake: source.relayed ? "captain" : "other",
      };
    case "run":
      // A run cites none of the captain's kept words: none arrived with it.
      return {
        ...NO_AUTHORITY,
        canCreate: false,
        appWake: source.captainRequested ? "scheduled" : "other",
      };
    case "notice":
      return { ...NO_AUTHORITY, canCreate: source.canCreate };
  }
}

/** Whether a source carries any of the captain's authority. */
function grants(authority: ActionAuthority): boolean {
  return authority.origin === "captain-turn" || authority.appWake !== "other";
}

/**
 * The authority of an action that names no message of the captain's and no
 * source, among the held sources that are not the captain's messages: the
 * one source's when the turn holds one; none when none of them grants any,
 * kept words citable only when every one may cite them; otherwise the host
 * never picks, and the action is refused with the names `origin` takes.
 */
export function unnamedAuthority(
  reads: readonly HeldRead[],
): ActionAuthority | { refused: string } {
  if (reads.length === 0) return NO_AUTHORITY;
  const authorities = reads.map((read) => sourceAuthority(read.source));
  const [only] = authorities;
  if (authorities.length === 1 && only) return only;
  if (!authorities.some(grants)) return leastAuthority(reads);
  return { refused: severalSourcesRefusal(reads) };
}

/**
 * The least any held source other than a message gives: none of the
 * captain's authority, the knowledge stamp they share or the agent's, and
 * kept words citable only when every one may cite them. It is what an action
 * gets that answers none of the captain's messages (`ask_id ""`) among
 * sources that disagree.
 */
export function leastAuthority(reads: readonly HeldRead[]): ActionAuthority {
  const authorities = reads.map((read) => sourceAuthority(read.source));
  const origins = new Set(authorities.map((authority) => authority.origin));
  const [origin] = origins;
  return {
    ...NO_AUTHORITY,
    origin: origins.size === 1 && origin && origin !== "captain-turn" ? origin : "agent",
    canCreate: authorities.every((authority) => authority.canCreate),
  };
}

/** Each held source once, by the name `origin` (or `ask_id`, for a message) accepts. */
export function heldNames(messages: readonly string[], reads: readonly HeldRead[]): string {
  const names = [
    // i18n-exempt: a refusal part served to the first mate, never shown to a person
    ...messages.map((id) => `the captain's message ${id} (ask_id)`),
    ...new Set(reads.map((read) => read.name)),
  ];
  // i18n-exempt: a refusal served to the first mate, never shown to a person
  return formatRefusalList(names, "read the turn's inbox wakes for the rest");
}

function severalSourcesRefusal(reads: readonly HeldRead[]): string {
  // i18n-exempt: a refusal served to the first mate, never shown to a person
  return `This turn holds several sources that carry different authority: name the one this action answers with origin, the captain's message with ask_id, or ask_id "" for work that takes none of the captain's authority. It holds ${heldNames([], reads)}.`;
}

/**
 * An action that left its source to the turn while the turn holds a
 * message of the captain's beside another source: the host never takes the
 * captain's words for it.
 */
export function messageBesideSourcesRefusal(
  messages: readonly string[],
  reads: readonly HeldRead[],
): string {
  // i18n-exempt: a refusal served to the first mate, never shown to a person
  return `This turn holds ${heldNames(messages, reads)}: name the one this action answers, the captain's message with ask_id, another source with origin, or ask_id "" for work that answers none of the captain's messages.`;
}

/**
 * The source an inbox row the turn reads is, other than a message of the
 * captain's: those are held by their saved message (`asks`). Every other
 * row is one, so a notice counts as much as a report does.
 */
export function heldReadOf(
  row: InboxRow,
  turnOrigin: TurnOrigin | undefined,
): HeldRead | undefined {
  const facts = row.facts;
  // The answer-delivery retry serves a held message of the captain's again,
  // alone: it is that message's, never a source of its own.
  if (facts?.kind === "answer-missing") return undefined;
  const name = nameOf(row, turnOrigin);
  if (row.origin === "captain") {
    if (facts?.kind === "captain-turn") {
      // A saved message is held through its ask; a row with none still holds its words.
      return facts.askId ? undefined : { source: { kind: "act", words: facts.words }, name };
    }
    if (facts?.kind === "card-choice")
      return {
        source: {
          kind: "click",
          label: facts.choice.label,
          ...(turnOrigin?.origin.kind === "chose" ? { chose: turnOrigin.origin } : {}),
        },
        turnOrigin,
        name,
      };
    return { source: { kind: "act", words: row.text ?? "" }, turnOrigin, name };
  }
  // A row the captain did not send is never their click, though it carries a
  // card's choice for filing: an answer-closed wake, the app's own pick among
  // them, is a notice.
  if (row.origin === "scheduled")
    return {
      source: {
        kind: "run",
        captainRequested: facts?.kind === "scheduled" && facts.captainRequested === true,
      },
      turnOrigin,
      name,
    };
  if (row.origin === "crewmate-report") {
    const stamp = classifyWake({ origin: row.origin, ref: row.ref }).origin;
    return {
      source: {
        kind: "report",
        stamp,
        relayed: facts?.kind === "report" && facts.captainWords !== undefined,
      },
      turnOrigin,
      name,
    };
  }
  // A notice about work an automation leads to answers that run.
  if (turnOrigin?.origin.kind === "automation")
    return { source: { kind: "run", captainRequested: false }, turnOrigin, name };
  return {
    source: {
      kind: "notice",
      canCreate: classifyWake({ origin: row.origin, ref: row.ref }).canCreate,
    },
    turnOrigin,
    name,
  };
}

function nameOf(row: InboxRow, turnOrigin: TurnOrigin | undefined): string {
  if (turnOrigin?.origin.kind === "automation") {
    const id = runSelector(turnOrigin.origin);
    return turnOrigin.origin.name ? `${id} ("${turnOrigin.origin.name}")` : id;
  }
  const ref = turnOrigin?.refs[turnOrigin.refs.length - 1];
  if (ref) return ref;
  const kind = row.facts?.kind ?? row.origin ?? "agent";
  // i18n-exempt: a refusal part served to the first mate, never shown to a person
  return `${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} wake${row.ref ? ` about ${row.ref}` : ""} (no origin names it)`;
}
