import type { ChangeRequestKind } from "./forgeKinds";
import { pickedChoice, type ReaderOfferChoice, type ReaderOfferRow } from "./readerOffers";

/**
 * A write a crewmate asked to send where a project lives, kept on its task
 * until the captain's click sends it (FI3-1571 piece 4, `docs/forge.md`,
 * "A write that asks"): one outside the task's own project, any write of a
 * task that only answers or does an outside action but a run start or rerun
 * on its own project, and any write through the github.com sign-in. One
 * that named a yes still standing (`yes`) is kept already taken, and sent
 * once without a click.
 * The host stores the exact call; the card names it by `id` and never
 * carries the call itself, so only what was stored is ever sent.
 */
export type WriteAsk = ForgeWriteAsk | IntegrationAsk | WebReadAsk | BuildRowAsk;

/** A write where a project lives, through its host's REST API. */
export type ForgeWriteAsk = {
  id: string;
  /** The host's kind: GitHub, including Enterprise, or GitLab. */
  kind: ChangeRequestKind;
  /** The host's address: `github.com`, a GitHub Enterprise or GitLab server's own. */
  host: string;
  /** The host in a sentence: "GitHub", "GitLab", or a server's own address. */
  place: string;
  /** Whose sign-in sends it: the project's own host, or the github.com sign-in. */
  via: "project" | "account";
  /**
   * It addresses the task's own repository where the project lives, as the
   * host's route reads its path, not merely through its sign-in: only such a
   * write may offer a standing yes (docs/forge.md, "A yes that still stands").
   */
  own?: true;
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  /** The relative path as the host's policy spelled it, with its query. */
  path: string;
  /** The request's JSON text, as the crewmate gave it. */
  body?: string;
  /** A release file in the working copy, relative to it. The bytes are read when the click sends it. */
  file?: string;
  validationEffect?: string;
  /**
   * A /feedback report's issue or comment (docs/feedback.md): the card's
   * strip draws its title and body as readable text, never JSON.
   */
  feedback?: FeedbackAskFacts;
  /**
   * The host's approval card that lists it: an unsafe data reader's write
   * (docs/agents-reach.md, "An unsafe data reader") joins its task's card of
   * waiting writes, or raises its own. Absent on every other crewmate's
   * write, which its crewmate asks for on a card of its own.
   */
  card?: string;
  /**
   * How many times a reword replaced this ask's words (`withWriteAsk`). The
   * reword keeps the ask's id, so its row's Allow box keeps its name and an
   * untick holds in every version; the card marks the revision it drew, so
   * a click on older words takes nothing.
   */
  revision?: number;
  /**
   * The captain's yes the crewmate named as its allowance, which still stood
   * when it was sent without a click (`docs/forge.md`, "A write that asks"):
   * a heard direction's `d:` id the task's crew is served (its project's or
   * an everywhere one), a card on Already allowed, or `standing`. Absent on
   * a write the captain's click sent.
   */
  yes?: string;
  at: number;
  /** When the captain's click took it, set before it was sent: it is never sent again. */
  sentAt?: number;
  /** What came of the click: the host's answer, an outcome nobody knows, or nothing sent. */
  outcome?: WriteAskOutcome;
};

/**
 * A web page an unsafe data reader asked to open once it held something of
 * the captain's (docs/agents-reach.md, "Web pages"): the address itself
 * could carry what it read, so it waits on the reader's approval card, and
 * the captain's Only this time opens it once, signed out. An address the
 * captain opened this way opens at once after that.
 */
export type WebReadAsk = {
  id: string;
  kind: "web";
  /** The whole address, as the card shows it and the click opens it. */
  url: string;
  /** Its host, as the card and the timeline name where it goes. */
  place: string;
  /** The reader's approval card that lists it. */
  card?: string;
  at: number;
  sentAt?: number;
  outcome?: WriteAskOutcome;
};

/**
 * An unsafe data reader's `file_followup` naming the open issue it answers
 * and the runbook offer it proposes (docs/agents-reach.md, "A reader's offer
 * rows"): kept on its task's approval card as a row, unless the standing
 * answer of the rule whose run started the reader files it at once
 * (docs/automation.md, "Standing answers to offers to start work"). The
 * captain's pick on the row runs that choice's one effect.
 */
export type BuildRowAsk = {
  id: string;
  kind: "build";
  /** The host in a sentence, such as "GitHub". */
  place: string;
  /** The issue's number in the reader's own project, read open when the row was kept. */
  issue: number;
  /** The issue's page where the project lives, as the row links it. */
  issueUrl: string;
  /** What the row keeps of its offer; absent on a row an older build kept, which has `start`. */
  offer?: ReaderOfferRow;
  /**
   * How a row an older build kept starts, which reads as the built-in offer
   * of that id (docs/saved-data-compatibility.md, "Reader offers").
   */
  start?: "reproduce" | "plan";
  title: string;
  goal: string;
  why: string;
  /** The host's approval card that lists it, beside the reader's kept writes. */
  card?: string;
  at: number;
  sentAt?: number;
  outcome?: WriteAskOutcome;
};

export const BUILD_ROW_FIELD = "inf-build-";
export function buildRowFieldOf(askId: string): string {
  return `${BUILD_ROW_FIELD}${askId}`;
}
/**
 * A row's choice as the click read it; a row the click carries no reading
 * of answers as its card drew it, with the choice it comes picked with, as
 * an unread write row stays allowed (`notAllowedAsks`).
 */
export function buildRowChoiceOf(
  answers: readonly { name: string; values: readonly string[] }[] | undefined,
  askId: string,
  offer: Pick<ReaderOfferRow, "choices">,
): ReaderOfferChoice | undefined {
  const value = answers?.find((answer) => answer.name === buildRowFieldOf(askId))?.values[0];
  return offer.choices.find((choice) => choice.id === value) ?? pickedChoice(offer);
}

/**
 * A row's From now on tick, on a reader an enabled automation's run
 * started: ticked with a choice that may stand, the click also keeps that
 * choice as the rule's standing answer for the row's offer
 * (docs/automation.md, "Standing answers to offers to start work").
 */
export const BUILD_ROW_ALWAYS_FIELD = "inf-build-always-";
export const BUILD_ROW_ALWAYS_VALUE = "always";
export function buildRowAlwaysFieldOf(askId: string): string {
  return `${BUILD_ROW_ALWAYS_FIELD}${askId}`;
}
export function buildRowAlwaysOf(
  answers: readonly { name: string; values: readonly string[] }[] | undefined,
  askId: string,
): boolean {
  return (
    answers?.find((answer) => answer.name === buildRowAlwaysFieldOf(askId))?.values[0] ===
    BUILD_ROW_ALWAYS_VALUE
  );
}

/** What a feedback write is, beside its exact call: its kind, title, the issue it comments on and whose account sends it. */
export type FeedbackAskFacts = {
  kind: "bug" | "idea";
  title: string;
  commentOn?: number;
  /** The GitHub account the sign-in last said it is, as the captain's card names it. */
  login?: string;
};

/**
 * An integration's action at Asks you, requested with the agent's reason (`docs/integrations.md`, "The rules"): kept the same
 * way, with the exact checked input, and run once on the captain's click
 * through the integration's own binding.
 */
export type IntegrationAsk = {
  id: string;
  kind: "integration";
  /**
   * The first mate asked it, so it waits on the row the host filed for its
   * card and runs as the first mate's call (INF-1108); `panel`, a panel
   * asked it, so it waits the same way and runs as that panel's call
   * (`panel`); absent, the task's crewmate asked it.
   */
  by?: "firstmate" | "panel";
  /** The panel that asked it (`by: "panel"`): its key and what the card calls it. */
  panel?: { key: string; title: string };
  /** The integration's id, such as `google`. */
  integration: string;
  /**
   * Which connection the id stood for when it was asked
   * (docs/integrations.md, "Which connection"); absent on an ask kept
   * before connections had one, which is never sent.
   */
  connection?: string;
  /** Its name when it was asked, as the card says it. */
  place: string;
  action: string;
  /** Facts shown on the host's approval card (absent on older kept asks). */
  label?: string;
  description?: string;
  effect?: "reads" | "changes" | "sends";
  reason?: string;
  signature?: string;
  /** The action's input as JSON text, after its schema checked it. */
  input: string;
  /**
   * What Allow for the rest of this task would cover for a crewmate's ask
   * (INF-2993), read from its input when it was asked; absent on the first
   * mate's, a panel's and older kept asks, whose cards offer no such choice.
   */
  scope?: IntegrationScope;
  /**
   * What Always allow saves on its card (INF-7339 piece 2): `place`, a
   * lasting yes for `scope` alone, offered as Always allow here; `none`, no
   * lasting yes, so the card offers no Always allow. Absent, the whole
   * action, as on a read, an action whose kind names no place, and every
   * ask kept before this field.
   */
  always?: "place" | "none";
  /**
   * The approval card that lists it (INF-2993 piece 2): a crewmate's ask
   * that arrives while an unanswered card of its task waits for the same
   * connection joins that card. Absent on asks kept before cards listed
   * several, whose card is `integration-ask-<id>`.
   */
  card?: string;
  /**
   * A row a crewmate asked ahead of the call (INF-7339 piece 3): its input
   * is an example in the action's own shape, never run; the captain's Allow
   * for this task keeps a yes for its scope and nothing else. Such an ask
   * carries its signature here and none at the top, so a build that
   * predates asking ahead refuses it as a changed action instead of running
   * the example. `request` is the `at` of the first row its one request
   * kept, shared by every row of that request.
   */
  ahead?: { signature: string; request?: number };
  /**
   * The place stopped this call to ask the captain first (Google's
   * confirmation, docs/integrations.md, "Google"): its own words, question
   * line and choices, shown on a card of its own that no other ask joins,
   * and the state the same call takes back with the captain's pick. Its
   * card offers one button per choice, each sending that pick once.
   * `asker` names the service that asks (Gmail); it and `question` are
   * absent on a question kept before the card named them. `step` names the
   * call the place asks about, by its own name (get_message), when that
   * call only reads, as a step of an action that changes or sends something.
   * `tool` names the call asked about, step or not (send_message); it is
   * absent on a question kept before the card read it. `unasked` marks a
   * question about a call the app ran with no card of its own, under a
   * standing yes or inside an allowed job (INF-9048).
   * `ran` is words for the crew naming what the action already changed
   * before the place asked, which every outcome of this ask repeats.
   */
  confirm?: {
    message: string;
    question?: string;
    options: { value: string; label: string }[];
    state: string;
    asker?: string;
    step?: string;
    tool?: string;
    unasked?: true;
    ran?: string;
  };
  at: number;
  sentAt?: number;
  outcome?: WriteAskOutcome;
};

/**
 * The calls one allowance covers (`IntegrationActionSpec.scope`): `key`
 * compares two calls, and `words` say it to the captain and the crewmate,
 * such as "adds and changes in octo/repo". `forge` is a forge change's place
 * as typed facts, which the approval card words in the reader's language;
 * only `key` decides what an allowance covers.
 */
export type IntegrationScope = { key: string; words: string; forge?: ForgePlace };

/**
 * Where a change through a forge's sign-in lands (INF-7339 piece 1):
 * `changes` is a POST, PATCH or PUT inside a project, `removals` a DELETE
 * inside it, `project` any change to the project's own path, and `outside`
 * a path in no project or one that could leave it, kept exact.
 */
export type ForgePlace = {
  size: "changes" | "removals" | "project" | "outside";
  /** The project as its host names it, such as `octo/meterlab`; absent outside one. */
  project?: string;
  /** The call's path inside the project, or the whole path outside one, without its query. */
  path: string;
  /** A DELETE: the call removes rather than adds or changes. */
  removes: boolean;
};

/**
 * The captain's Always allow here (INF-7339 piece 2), kept by the
 * integrations store for one connection and action: any caller's later
 * call of that action inside `scope` runs without a card. It binds what
 * ends Always allow - the action's signature and rule mark - and `card` is
 * the approval card it was chosen on.
 */
export type IntegrationPlaceGrant = {
  scope: string;
  words: string;
  forge?: ForgePlace;
  signature: string;
  mark: string;
  at: number;
  card: string;
};

/**
 * The captain's Allow for the rest of this task (INF-2993), kept on the
 * task: its crewmate's later calls of the same action, within the same
 * scope, run without a card until the task closes. It binds what ends
 * Always allow - the connection's reference, the action's signature and
 * the action's rule mark, which every Settings change of that action's rule
 * or switch renews - and `card` is the approval card it was chosen on.
 */
export type IntegrationAllowance = {
  connection: string;
  action: string;
  signature: string;
  scope: string;
  words: string;
  /** A forge change's place as typed facts, for Settings' words; absent on older allowances. */
  forge?: ForgePlace;
  /** The action's rule mark when it was chosen (`IntegrationSettingsStore.ruleMarks`). */
  mark: string;
  at: number;
  /** The approval card the captain said yes on, shared by every row a grouped or asked-ahead card lists. */
  card: string;
  /** The ask whose row that yes answered; absent on older allowances, whose card named the row. */
  ask?: string;
  /**
   * The crewmate's reason on the card the captain said yes on, which a
   * decision model reads as the job's reason (INF-7339 piece 6); absent on
   * older allowances and an ask kept without one.
   */
  reason?: string;
};

/**
 * A connection and action the captain turned down a crewmate's ask of on a
 * task (`WriteAskOutcome` `declined`), kept until the task closes: a
 * decision model never screens that connection and action for the task
 * (INF-7339 piece 6). One is kept per connection and action, the newest.
 */
export type IntegrationDecline = { connection: string; action: string; at: number };

/**
 * A task's write asks and turn-downs once this outcome is kept on its ask:
 * only a crewmate's integration ask the captain declined adds a turn-down,
 * so the turn-down outlasts the ask leaving the capped list (`WRITE_ASK_CAP`).
 */
export function withWriteAskOutcome(
  delivery: { integrationDeclines?: readonly IntegrationDecline[] } | null | undefined,
  asks: readonly WriteAsk[],
  askId: string,
  outcome: WriteAskOutcome,
  at: number,
): { writeAsks: WriteAsk[]; integrationDeclines?: IntegrationDecline[] } {
  const writeAsks = asks.map((kept) => (kept.id === askId ? { ...kept, outcome } : kept));
  const ask = asks.find((one) => one.id === askId);
  if (outcome.kind !== "refused" || outcome.declined !== true) return { writeAsks };
  if (ask?.kind !== "integration" || ask.by !== undefined || ask.connection === undefined)
    return { writeAsks };
  const { connection, action } = ask;
  const integrationDeclines = [
    ...(delivery?.integrationDeclines ?? []).filter(
      (one) => one.connection !== connection || one.action !== action,
    ),
    { connection, action, at },
  ];
  return { writeAsks, integrationDeclines };
}

/**
 * Whether an allowance covers a task's waiting ask (INF-2993): the same
 * connection, action, signature and scope. The ask's rule is checked again
 * when it runs.
 */
export function allowanceCovers(allowance: IntegrationAllowance, ask: IntegrationAsk): boolean {
  return (
    ask.by === undefined &&
    ask.scope !== undefined &&
    ask.connection === allowance.connection &&
    ask.action === allowance.action &&
    ask.signature === allowance.signature &&
    ask.scope.key === allowance.scope
  );
}

export type WriteAskOutcome =
  | { kind: "answered"; status: number; requestId: string | null }
  /** An integration's action ran and answered. */
  | { kind: "ran" }
  /** A row asked ahead (`IntegrationAsk.ahead`): the captain kept its yes for this task; nothing ran. */
  | { kind: "allowed" }
  | { kind: "unknown"; why: string }
  | {
      kind: "refused";
      why: string;
      /**
       * The place asked the captain first (`IntegrationAsk.confirm`): the
       * new ask holding its question, whose outcome the asker hears once.
       * Nothing ran yet, so the asker waits for it and never calls again.
       */
      confirming?: string;
      /**
       * The captain turned it down: Not now, or a row left unticked. A
       * crewmate's integration ask turned down this way keeps its task from
       * having that connection and action screened by a decision model
       * (`TaskRecord.delivery.integrationDeclines`).
       */
      declined?: true;
    }
  /** A reader's offer row's task was filed, and asked to start when its choice starts it. */
  | {
      kind: "filed";
      /** The filed task's key. */
      task: string;
      /** The captain's choice starts it, and the app asked for its start. */
      started: boolean;
      /** What that start answered, such as a refusal or that the first mate applies directions first. */
      start?: string;
    };

/**
 * How many rows one approval card shows. An ask that finds its task's newest
 * card full starts the next card, which comes up once the captain answers
 * the one before (`IntegrationAsks`). A task keeps every waiting ask: past
 * this many kept asks only the oldest answered ones drop.
 */
export const WRITE_ASK_CAP = 8;

/**
 * Whether `old` is a kept ask the reword `ask` may replace
 * (`GithubWriteInput.replaces`): an unsafe data reader's write still waiting
 * on its approval card, and the same call to the same place whose JSON
 * changes only its words (`WORDING_FIELDS`). A release file, a /feedback
 * report or a validation effect is never reworded.
 */
export function replaceableAsk(old: WriteAsk, ask: WriteAsk): old is ForgeWriteAsk {
  if (!isForgeWrite(old) || !isForgeWrite(ask)) return false;
  return (
    old.sentAt === undefined &&
    old.card !== undefined &&
    old.file === undefined &&
    old.feedback === undefined &&
    old.validationEffect === undefined &&
    old.kind === ask.kind &&
    old.host === ask.host &&
    old.via === ask.via &&
    old.method === ask.method &&
    callPath(old.path) === callPath(ask.path) &&
    sameButWording(old.body, ask.body)
  );
}

/** The JSON fields a reword may change: what an issue, pull request or comment says. */
const WORDING_FIELDS: ReadonlySet<string> = new Set(["body", "title"]);

function sameButWording(old: string | undefined, next: string | undefined): boolean {
  const before = jsonObject(old);
  const after = jsonObject(next);
  if (!before || !after) return false;
  const keys = Object.keys(before);
  if (keys.length !== Object.keys(after).length) return false;
  return keys.every(
    (key) =>
      key in after &&
      (WORDING_FIELDS.has(key)
        ? typeof after[key] === "string"
        : JSON.stringify(before[key]) === JSON.stringify(after[key])),
  );
}

function jsonObject(text: string | undefined): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text ?? "");
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function isForgeWrite(ask: WriteAsk): ask is ForgeWriteAsk {
  return ask.kind !== "integration" && ask.kind !== "web" && ask.kind !== "build";
}

function callPath(path: string): string {
  return path.replace(/^\/+/, "").replace(/\/+(?=\?|$)/, "");
}

/**
 * Each waiting ask a refusal names, marked taken with that refusal as its
 * outcome, so neither a stop nor a later click sends it; an ask already
 * taken or no longer kept is left as it is.
 */
export function refuseWaiting(
  asks: readonly WriteAsk[],
  refusals: readonly { askId: string; why: string }[],
  at: number,
): { asks: WriteAsk[]; refused: { ask: WriteAsk; why: string }[] } {
  const whys = new Map(refusals.map((one) => [one.askId, one.why]));
  const refused: { ask: WriteAsk; why: string }[] = [];
  const next = asks.map((kept) => {
    const why = whys.get(kept.id);
    if (why === undefined || kept.sentAt !== undefined) return kept;
    const taken = { ...kept, sentAt: at, outcome: { kind: "refused" as const, why } };
    refused.push({ ask: taken, why });
    return taken;
  });
  return { asks: next, refused };
}

/**
 * A task's kept asks with one more, newest first. Past `WRITE_ASK_CAP` kept
 * asks the oldest answered ones drop; a waiting ask never drops, since the
 * captain has not answered it. With `replaces`, the captain asked to reword
 * that waiting write: the new words take its place under its id - its spot
 * in the list, its time and its card - with the next `revision`, and the old
 * words are never sent. Undefined when `replaces` names no write it may
 * replace.
 */
export function withWriteAsk(
  asks: readonly WriteAsk[],
  ask: WriteAsk,
  replaces?: string,
): WriteAsk[] | undefined {
  const found = replaces === undefined ? undefined : asks.find((one) => one.id === replaces);
  const old = found && replaceableAsk(found, ask) ? found : undefined;
  if (replaces !== undefined && !old) return undefined;
  const next = old
    ? asks.map((one) =>
        one === old
          ? ({
              ...ask,
              id: old.id,
              at: old.at,
              card: old.card,
              revision: (old.revision ?? 0) + 1,
            } as WriteAsk)
          : one,
      )
    : [ask, ...asks.filter((one) => one.id !== ask.id)];
  for (let index = next.length - 1; index >= 0 && next.length > WRITE_ASK_CAP; index--) {
    if ((next[index] as WriteAsk).sentAt !== undefined) next.splice(index, 1);
  }
  return next;
}

/** What the crewmate hears when `replaces` names no waiting write of its task. */
export function replacesRefusal(askId: string): string {
  // i18n-exempt: served to the crewmate as a tool answer
  return `replaces names ask ${askId}, which is no write of this task still waiting on its approval card with the same method, path and place and the same JSON but its body or title, so nothing was kept or sent.`;
}

/** What a refusal says about a send the captain's click already took: it is never sent again. */
export const NEVER_SENT_AGAIN = "never sent again";
