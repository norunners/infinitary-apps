import type { KeptFileRef } from "@shared/attachments";
import type { CardAsked } from "@shared/cards";
import { type AskRecord, askReceipt } from "../storage/askStore";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";

/**
 * Where a task's work began, when it was not a message of the captain's
 * (INF-2326, docs/card-authoring.md "The You asked line"). The first mate's
 * tools save one when they file or start a task while answering one of
 * these, at that moment: an automation keeps the name it had when it ran,
 * since a one-time automation leaves Settings once it has run and runs are
 * kept only 30 days; a click keeps the button's words and what the captain
 * wrote with it; a crewmate's report keeps the task that reported, whose own
 * origin the line then reads, and the captain's words the report passed on
 * with when he typed them on that task, when its crewmate named where
 * (INF-3202).
 */
export type SavedOrigin =
  | {
      kind: "automation";
      ruleId: string;
      name?: string;
      /** The run it answered (`schedule_runs.id`); absent on an origin saved before runs were kept with it. */
      run?: number;
    }
  | {
      kind: "chose";
      cardId: string;
      card: string;
      choice: string;
      written?: string;
      /** Kept non-text or >5 MB files sent with the choice, read by `TaskCapture.messageFiles`. */
      keptFiles?: KeptFileRef[];
    }
  | { kind: "report"; taskId: string; words?: RelayedWords };

export type AutomationOrigin = Extract<SavedOrigin, { kind: "automation" }>;

/**
 * The captain's words a report passed on, when they were typed, and the
 * number of their line in the card's thread when they were a reply there
 * (INF-6115 piece 3); a click or a Crewmate tab line has none.
 */
export type RelayedWords = { text: string; at: number; line?: number };

export const ORIGIN_NOTE_KEY = "origin";

/**
 * The automation run a task's work came from, kept beside its origin
 * (INF-7712 part 1): on a report origin's note, and on the note that files
 * work whose origin says nothing of it, such as a Build row the captain
 * chose or a program a crewmate started. It names provenance only - rule
 * notes and the run's history read it - never who the answer is for.
 */
export const RUN_NOTE_KEY = "run";

/**
 * Set on the origin note when the host marked the task an internal step
 * from that origin (INF-7712 part 1), never when the first mate declared it:
 * a captain's accepted Start clears the host's mark alone.
 */
export const HOST_MARK_KEY = "crewStarted";

/** The name the first mate gives one run with `origin`: its rule's id and its number. */
export function runSelector(run: AutomationOrigin): string {
  return run.run === undefined ? run.ruleId : `${run.ruleId}#${run.run}`;
}

/** Whether two automation origins name one run of one rule. */
export function sameRun(a: AutomationOrigin, b: AutomationOrigin): boolean {
  return a.ruleId === b.ruleId && a.run === b.run;
}

/** The automation run one event names: its saved automation origin, or the run kept beside another. */
export function savedRunOf(event: TaskEvent): AutomationOrigin | undefined {
  const saved = savedOriginOf(event);
  if (saved?.kind === "automation") return saved;
  if (event.kind !== "note") return undefined;
  const run = event.data?.[RUN_NOTE_KEY] as Partial<AutomationOrigin> | undefined;
  return run &&
    typeof run === "object" &&
    run.kind === "automation" &&
    typeof run.ruleId === "string"
    ? (run as AutomationOrigin)
    : undefined;
}

/** The saved origin's timeline line. */
export function originNoteText(origin: SavedOrigin, reporter?: string): string {
  switch (origin.kind) {
    case "automation":
      return origin.name
        ? `Filed while answering the automation "${origin.name}"`
        : "Filed while answering an automation";
    case "chose":
      return `Filed from your choice "${origin.choice}" on "${origin.card}"`;
    case "report":
      return `Filed after ${reporter ?? "a crewmate"}'s report${origin.words ? ", which passed on your words" : ""}`;
  }
}

export function savedOriginOf(event: TaskEvent): SavedOrigin | undefined {
  if (event.kind !== "note") return undefined;
  const origin = event.data?.[ORIGIN_NOTE_KEY] as Partial<SavedOrigin> | undefined;
  if (!origin || typeof origin !== "object") return undefined;
  if (origin.kind === "automation" && typeof origin.ruleId === "string")
    return origin as SavedOrigin;
  if (origin.kind === "chose" && typeof origin.choice === "string") return origin as SavedOrigin;
  if (origin.kind === "report" && typeof origin.taskId === "string") {
    const words = origin.words;
    return {
      kind: "report",
      taskId: origin.taskId,
      ...(words && typeof words.text === "string" && typeof words.at === "number"
        ? {
            words: {
              text: words.text,
              at: words.at,
              ...(typeof words.line === "number" ? { line: words.line } : {}),
            },
          }
        : {}),
    };
  }
  return undefined;
}

/** The card and captain reply line recorded by `recordStartedFromCard`. */
export function startedFromCardOf(event: TaskEvent): { cardId: string; reply: number } | undefined {
  if (event.kind !== "note") return undefined;
  const start = event.data?.startedFromCard as { cardId?: unknown; reply?: unknown } | undefined;
  if (!start || typeof start !== "object") return undefined;
  return typeof start.cardId === "string" && start.cardId && typeof start.reply === "number"
    ? { cardId: start.cardId, reply: start.reply }
    : undefined;
}

/**
 * What a card's line says about where its work came from, nearest first
 * (INF-2326): the captain's message that filed or started the work (`asked`),
 * an automation that filed it, a card click it was filed from (`chose`), else
 * a steer or question of theirs aimed at that work alone (`said`), else the
 * nearest task it came from (`from`). `through` counts the tasks between the
 * card's task and the one the source sits on.
 */
export type TaskOriginLine =
  | { kind: "asked" | "said"; at: number; text: string; through: number }
  | {
      kind: "replied";
      at: number;
      text: string;
      cardId: string;
      card: string;
      through: number;
    }
  | {
      kind: "chose";
      at: number;
      choice: string;
      cardId?: string;
      card: string;
      text: string;
      through: number;
    }
  | { kind: "automation"; at: number; name: string; through: number }
  | { kind: "from"; at: number; key: string; title: string };

/** The facts the walk reads, each a typed read the task service already owns. */
export type OriginReader = {
  get(id: string): TaskRecord | undefined;
  /** Whether the host raised it on another task's work, read from its shape alone (`TaskStore.hostRaised`). */
  hostRaised(id: string): boolean;
  /** The tasks whose work this one took over: the task it replaced, retried or branched from. */
  handedOver(id: string): string[];
  /** Its plan: the task its basis names. */
  basis(id: string): string | undefined;
  /** The tasks it follows up: those it was discovered from, other than those in `foundOn`. */
  followsUp(id: string): string[];
  /**
   * The tasks a crewmate found it on (`file_followup`): a defect or risk
   * found outside that task's work, so a message that started that work
   * never asked for this one. A program the crewmate started for its own
   * work, which its task waits on, is never one.
   */
  foundOn(id: string): string[];
  /**
   * Whether the app filed it when a merge card that listed it merged
   * (`TaskDeliveries.activateAfterMergeSteps`): the captain's merge started
   * it, so the walk goes on past it (INF-4574).
   */
  filedAtMerge(id: string): boolean;
  /** Its `ask` events and the `note` events that save an origin, oldest first. */
  events(id: string): TaskEvent[];
  ask(id: string): AskRecord | undefined;
  /** The captain message typed under a card at a given thread line (`captain_asks.typed_card_id`/`typed_line`). */
  typedAsk?: (cardId: string, line: number) => AskRecord | undefined;
  /** The captain reply's own text and time in a card's thread, when no typed message names it. */
  cardReply?: (cardId: string, line: number) => { text: string; at: number } | undefined;
  /** The saved title of the card a reply was typed under. */
  cardTitle?: (cardId: string) => string | undefined;
  /** How many tasks this message attached to. */
  askReach(askId: string): number;
};

/**
 * The attachments that are never where a task's work came from: a settle or
 * an interruption, and the work the update to one thread per message carried
 * (INF-6115, `CARRIED_VIA` in `askThreads.ts`).
 */
const NEVER_QUOTED = new Set(["tool:settle_task", "tool:interrupt_crewmate", "host:carried"]);

/**
 * Whether an `ask` event filed or started its task. A newer event says so
 * itself (`starts`); an event saved before it did counts when the tool that
 * attached it files or starts work, or when it was the message's first task
 * and attached by a card the first mate raised for it or the host's fallback.
 */
function startedBy(event: TaskEvent): boolean {
  const data = event.data ?? {};
  if (typeof data.starts === "boolean") return data.starts;
  const via = data.via;
  if (via === "tool:spawn_crewmate" || via === "tool:create_task") return true;
  return data.first === true && (via === "tool:emit_card" || via === "host:fallback");
}

type Found =
  | { kind: "asked"; at: number; ask: AskRecord }
  | { kind: "cardReply"; cardId: string; text: string; at: number }
  | { kind: "relayed"; text: string; at: number; taskId: string }
  | { kind: "saved"; at: number; origin: SavedOrigin };

/** What a task's own origin needs read: whether the host raised it, its origin events and the messages they name. */
export type OwnOriginReader = Pick<
  OriginReader,
  "hostRaised" | "events" | "ask" | "typedAsk" | "cardReply"
>;

/**
 * A task's own origin: the oldest message that filed or started it, or the
 * oldest origin saved on it, whichever came first. A report origin is a
 * route, not a source: the walk follows it to the reporting task. One that
 * keeps the captain's words its report passed on is a source: those words,
 * typed on the reporting task (INF-3202). The host's own delivery child (a
 * review, a repair assessment) has none: it is always part of its builder,
 * whatever turn filed it (INF-6115).
 */
function ownOrigin(reader: OwnOriginReader, id: string): Found | undefined {
  const found = savedOrAsked(reader, id);
  // Read the task's shape only when it holds an origin, so a walk over parts
  // with none reads no task row (INF-2278).
  if (found && reader.hostRaised(id)) return undefined;
  return found;
}

/**
 * The automation a task's work leads back to with none of the captain's
 * words on the way (INF-7712 part 1): its own saved automation origin, or,
 * through a report that passed on none of the captain's words, the automation the
 * reporting task leads back to. A message of the captain's that started the task
 * ends the walk, since they then asked for it themselves. A task with no
 * origin of its own, such as a Build row the captain chose, leads back to
 * the run it keeps (`keptRun`): who its own answer is for does not change
 * where the work it leads to came from.
 */
export function automationLead(
  reader: Pick<OwnOriginReader, "events">,
  id: string,
  keptRun: (taskId: string) => AutomationOrigin | undefined = () => undefined,
): AutomationOrigin | undefined {
  const seen = new Set<string>();
  let at: string | undefined = id;
  while (at && !seen.has(at)) {
    seen.add(at);
    const events = reader.events(at);
    if (events.some((event) => event.kind === "ask" && event.ref && startedBy(event)))
      return undefined;
    const saved = events.map(savedOriginOf).find((origin) => origin !== undefined);
    if (!saved) return keptRun(at);
    if (saved.kind === "automation") return saved;
    at = saved.kind === "report" && !saved.words ? saved.taskId : undefined;
  }
  return undefined;
}

/** The oldest message that started a task or origin saved on it. */
function savedOrAsked(reader: OwnOriginReader, id: string): Found | undefined {
  for (const event of reader.events(id)) {
    if (event.kind === "ask" && event.ref && startedBy(event)) {
      const ask = reader.ask(event.ref);
      if (ask) return { kind: "asked", at: ask.at, ask };
    }
    const saved = savedOriginOf(event);
    if (saved?.kind === "report" && saved.words)
      return {
        kind: "relayed",
        text: saved.words.text,
        at: saved.words.at,
        taskId: saved.taskId,
      };
    if (saved && saved.kind !== "report") return { kind: "saved", at: event.at, origin: saved };
    const fromCard = startedFromCardOf(event);
    if (fromCard) {
      const typed = reader.typedAsk?.(fromCard.cardId, fromCard.reply);
      if (typed) return { kind: "asked", at: typed.at, ask: typed };
      const reply = reader.cardReply?.(fromCard.cardId, fromCard.reply);
      if (reply)
        return { kind: "cardReply", cardId: fromCard.cardId, text: reply.text, at: reply.at };
    }
  }
  return undefined;
}

/**
 * The origin that decides which captain's message a task's work belongs to
 * (INF-6115, docs/task-capture.md "How a message ends"): the message that
 * filed or started it (`asked`), an automation run, the card whose choice
 * filed it (`card`), or the task whose report passed the captain's words on
 * (`report`). A click and passed-on words continue the thread of the card
 * or report they were made on; a message or an automation is a thread's
 * own start. Undefined when the task has no origin of its own, so it
 * inherits one through the link it was filed with. The You asked line
 * reads the same origin (`originAbout`).
 */
export type ThreadOrigin =
  | { kind: "asked"; askId: string }
  | { kind: "automation" }
  | { kind: "card"; cardId: string }
  | { kind: "report"; taskId: string };

export function threadOrigin(reader: OwnOriginReader, id: string): ThreadOrigin | undefined {
  const found = ownOrigin(reader, id);
  if (!found) return undefined;
  if (found.kind === "asked") return { kind: "asked", askId: found.ask.id };
  if (found.kind === "cardReply") return { kind: "card", cardId: found.cardId };
  if (found.kind === "relayed") return { kind: "report", taskId: found.taskId };
  const origin = found.origin;
  if (origin.kind === "automation") return { kind: "automation" };
  // A click saved without its card names no thread to continue.
  if (origin.kind === "chose" && typeof origin.cardId === "string")
    return { kind: "card", cardId: origin.cardId };
  return undefined;
}

/** The oldest message on a task aimed at it alone, never one that only settled or interrupted it. */
function ownSaying(reader: OriginReader, id: string): AskRecord | undefined {
  for (const event of reader.events(id)) {
    if (event.kind !== "ask" || !event.ref) continue;
    if (NEVER_QUOTED.has(String(event.data?.via ?? ""))) continue;
    if (reader.askReach(event.ref) > 1) continue;
    const ask = reader.ask(event.ref);
    if (ask) return ask;
  }
  return undefined;
}

/**
 * Whether the first mate marked this change its own (`shape.internal_step`
 * on a change, INF-1467): the captain did not ask for it, the fact that
 * writes "the captain did not ask for it" into its brief. The walk reads no
 * task beyond it, so its cards never quote a message of the captain's from
 * the work it followed (INF-3653, the captain's rule A). An answer step of
 * a sequence carries the same mark and still reads the message it answers.
 */
function startedByFirstMate(reader: OriginReader, record: TaskRecord | undefined): boolean {
  return (
    record?.shape?.internal_step === true &&
    (record.shape.deliverable ?? "change") === "change" &&
    // A step the app filed at the captain's merge carries the same mark, and
    // its line still reads where that merge came from (INF-4574).
    !reader.filedAtMerge(record.id)
  );
}

/**
 * The tasks a task's work came from, in the order the walk tries them;
 * `named` marks one the walk names but never quotes. A task found and
 * reported on is tried as found first, so a report from the task it was
 * found on never quotes that task's message either.
 */
function sources(reader: OriginReader, id: string): { id: string; named: boolean }[] {
  const record = reader.get(id);
  const reports = reader.events(id).flatMap((event) => {
    const saved = savedOriginOf(event);
    return saved?.kind === "report" ? [saved.taskId] : [];
  });
  const quoted = (ids: string[]) => ids.map((next) => ({ id: next, named: false }));
  return [
    ...quoted(reader.handedOver(id)),
    ...quoted(record?.parentId ? [record.parentId] : []),
    ...quoted([reader.basis(id)].filter((next): next is string => !!next)),
    ...quoted(reader.followsUp(id)),
    ...reader.foundOn(id).map((next) => ({ id: next, named: true })),
    ...quoted(reports),
  ];
}

/**
 * The line for a card on task `id`: one walk outward from it, nearest first
 * (each task before any task one step further away), through the work it
 * took over, its parent, its plan and the task it follows up. The first
 * origin wins; with none anywhere, the nearest message aimed at one task
 * alone; with nothing of the captain's, the nearest task it came from.
 * Work handed over is tried before the task's own origin, so a replacement's
 * own message about the move never takes the first message's place. The
 * walk goes no further than a change the first mate marked its own, or than
 * the task a crewmate found a follow-up on, which then reads "From" the
 * task it came from.
 */
export function originAbout(reader: OriginReader, id: string): TaskOriginLine | undefined {
  if (!reader.get(id)) return undefined;
  // `beyond` marks a task reached past a change the first mate marked its
  // own, or one a crewmate found this work on: the walk names it as where
  // the work came from, never quotes it.
  const order: { id: string; through: number; beyond: boolean }[] = [];
  const seen = new Set<string>([id]);
  // Handed-over work sits at the same distance, ahead of the task itself.
  const place = (next: string, through: number, beyond: boolean): void => {
    for (const from of reader.handedOver(next)) {
      if (seen.has(from) || !reader.get(from)) continue;
      seen.add(from);
      place(from, through + 1, beyond);
    }
    order.push({ id: next, through, beyond });
  };
  place(id, 0, false);
  // Each task's own origin is read as the walk reaches it, and the first one
  // ends the walk: the walk only appends, so every task it would place
  // later comes after this one in the same order. The card stack walks once
  // for each open card on every rebuild; reading the graph past the nearest
  // origin was a fifth to a third of a rebuild on a long record (INF-6958).
  for (let index = 0; index < order.length; index += 1) {
    const at = order[index] as { id: string; through: number; beyond: boolean };
    if (at.beyond) continue;
    const found = ownOrigin(reader, at.id);
    const line = found && originLine(reader, found, at.through);
    if (line) return line;
    const beyond = startedByFirstMate(reader, reader.get(at.id));
    for (const next of sources(reader, at.id)) {
      if (seen.has(next.id) || !reader.get(next.id)) continue;
      seen.add(next.id);
      place(next.id, at.through + 1, beyond || next.named);
    }
  }
  const quotable = order.filter((entry) => !entry.beyond);
  for (const { id: taskId, through } of quotable) {
    const ask = ownSaying(reader, taskId);
    if (ask) return { kind: "said", at: ask.at, text: askReceipt(ask), through };
  }
  const nearest = order.find((entry) => entry.through > 0);
  const task = nearest && reader.get(nearest.id);
  return task
    ? { kind: "from", at: task.createdAt, key: task.key || task.id, title: task.title }
    : undefined;
}

/** The line a task's own origin gives, `through` tasks from the card's. */
function originLine(
  reader: Pick<OriginReader, "cardTitle">,
  found: Found,
  through: number,
): TaskOriginLine | undefined {
  if (found.kind === "asked") {
    const cardId = found.ask.typedUnder?.cardId;
    if (cardId)
      return {
        kind: "replied",
        at: found.ask.at,
        text: askReceipt(found.ask),
        cardId,
        card: reader.cardTitle?.(cardId) ?? "",
        through,
      };
    return { kind: "asked", at: found.ask.at, text: askReceipt(found.ask), through };
  }
  if (found.kind === "cardReply")
    return {
      kind: "replied",
      at: found.at,
      text: found.text,
      cardId: found.cardId,
      card: reader.cardTitle?.(found.cardId) ?? "",
      through,
    };
  // The words sit on the reporting task, one further back.
  if (found.kind === "relayed")
    return { kind: "asked", at: found.at, text: found.text, through: through + 1 };
  const origin = found.origin;
  if (origin.kind === "automation")
    return { kind: "automation", at: found.at, name: origin.name ?? "", through };
  if (origin.kind === "chose")
    return {
      kind: "chose",
      at: found.at,
      choice: origin.choice,
      ...(typeof origin.cardId === "string" && origin.cardId ? { cardId: origin.cardId } : {}),
      card: typeof origin.card === "string" ? origin.card : "",
      text: origin.written ?? "",
      through,
    };
  return undefined;
}

/** A task's origin line as the card carries it (`cardAskedSchema`). */
export function cardAskedOf(line: TaskOriginLine | undefined): CardAsked | undefined {
  if (!line) return undefined;
  if (line.kind === "from") return { at: line.at, text: line.title, kind: "from", key: line.key };
  const through = line.through > 0 ? { through: line.through } : {};
  switch (line.kind) {
    case "asked":
      return { at: line.at, text: line.text, ...through };
    case "said":
      return { at: line.at, text: line.text, kind: "said", ...through };
    case "replied":
      return {
        at: line.at,
        text: line.text,
        kind: "replied",
        ...(line.card ? { card: line.card } : {}),
        ...(line.cardId ? { cardId: line.cardId } : {}),
        ...through,
      };
    case "chose":
      return {
        at: line.at,
        text: line.text,
        kind: "chose",
        choice: line.choice,
        ...(line.card ? { card: line.card } : {}),
        ...(line.cardId ? { cardId: line.cardId } : {}),
        ...through,
      };
    case "automation":
      return { at: line.at, text: line.name, kind: "automation", ...through };
  }
}
