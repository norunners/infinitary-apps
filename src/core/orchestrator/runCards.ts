import { cardWindowLength } from "@shared/cardSize";
import {
  ANYTHING_ELSE_ANSWER,
  ANYTHING_ELSE_MAX_CHARS,
  CARD_ANSWER_TEXT_MAX,
  CARD_ANSWERS_MAX_BYTES,
  CARD_MAX_ANSWERS,
  CARD_WRITTEN_MAX,
  type Card,
  type CardAction,
  type CardAnswer,
  isPreviewBody,
  onStage,
} from "@shared/cards";
import { formatTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { FRAME_TEMPLATE_MAX_BYTES } from "@shared/plugins/frameDocument";
import type { TaskRecord } from "../storage/taskRecordTypes";
import type { AutomationOrigin } from "../tasks/taskOrigin";
import { TaskService } from "../tasks/taskService";
import { escapeCardText } from "./cardText";
import { RUN_READER_ROW } from "./readerData";
import { type RowField, rowAlias, rowForm } from "./runRowForm";

/**
 * One card per automation rule (INF-7712 part 2, docs/automation.md, "A
 * run's card"): the decision cards of the crew's own work an automation's
 * runs led to stay in the record, each on its own task, and the stack
 * shows one host card per rule in their place, a row for each. A row is
 * answered through its own card's click (`CardActions.answerRunCard`), so
 * a write, a Build row, a consent and a question each reach the task that
 * asked exactly as a click on its own card would.
 */
export const RUN_CARD_PREFIX = "card-run-";

/** How many rows take an answer at once; the rest wait in the card's fold, never dropped. */
export const RUN_CARD_ROWS = 8;

export function runCardIdOf(ruleId: string): string {
  return `${RUN_CARD_PREFIX}${ruleId}`;
}

export function isRunCard(cardId: string): boolean {
  return cardId.startsWith(RUN_CARD_PREFIX);
}

/**
 * One row as an offer of the run card drew it, kept by the host beside
 * that offer: the card it answers and the offer of it shown, the row's
 * choice field, and the fields of its own body under their aliases
 * (`rowForm`). A click answers from this list alone, never from the
 * markup, which a row's own body shares.
 */
export type DrawnRow = {
  cardId: string;
  offerId: string;
  lifecycleId?: string;
  /** The row's choice: one of its card's actions (`rowAlias`). */
  field: string;
  /** Each alias the row's body names a field or an id with, mapped to the name its own card gave it. */
  aliases: ReadonlyMap<string, string>;
  /** The fields its body asks, each one a send must read. */
  fields: readonly RowField[];
  /** The app's own approval card: each of its picks says yes or no to held work, so none may be left empty. */
  held: boolean;
};

/** The answers a click carried for one drawn row's own fields, under the names its own card gave them. */
export function rowOwnAnswers(
  row: DrawnRow,
  answers: readonly CardAnswer[] | undefined,
): CardAnswer[] {
  const asked = new Set(row.fields.map((field) => field.alias));
  return (answers ?? []).flatMap((answer) => {
    const name = asked.has(answer.name) ? row.aliases.get(answer.name) : undefined;
    return name ? [{ ...answer, name }] : [];
  });
}

/**
 * Whether one answer is a reading its field could send: a value from no
 * more of its controls than carry it - one per filled typed control, one
 * per ticked box, so boxes alike send a value twice - a pick from each
 * single select and radio group under its name at most, and words written
 * only where the field has a Something else row. A held pick says yes or
 * no to held work: one value, each once.
 */
export function validAnswer(field: RowField, answer: CardAnswer, held: boolean): boolean {
  if (field.kind === "mixed") return false;
  if (answer.written !== undefined && !field.writeIn) return false;
  if (field.kind === "text") return answer.values.length <= (held ? 1 : field.sources);
  const offered = (values: readonly string[], value: string) =>
    values.filter((each) => each === value).length;
  const room = held
    ? (value: string) => Math.min(1, offered(field.values, value))
    : (value: string) => offered(field.values, value);
  if (!answer.values.every((value) => offered(answer.values, value) <= room(value))) return false;
  if (field.kind !== "single") return true;
  return held
    ? answer.values.length + (answer.written ? 1 : 0) === 1
    : answer.values.length <= field.sources;
}

/** The two buttons' host operation argument: which answer, and for which rule. */
export function runCardArg(answer: "send" | "decline", ruleId: string): string {
  return `${answer}:${ruleId}`;
}

export function parseRunCardArg(
  arg: string | undefined,
): { answer: "send" | "decline"; ruleId: string } | undefined {
  const at = arg?.indexOf(":") ?? -1;
  if (!arg || at < 0) return undefined;
  const answer = arg.slice(0, at);
  const ruleId = arg.slice(at + 1);
  if ((answer !== "send" && answer !== "decline") || !ruleId) return undefined;
  return { answer, ruleId };
}

/** One card the run card lists: the version the stage shows, its task, and the run it came from. */
export type RunRow = { card: Card; task: TaskRecord; run: AutomationOrigin; at: number };

/** A row that left the run card while it stood: its card's title, its task, how it ended, and whether a reader wrote it. */
export type FinishedRow = { title: string; key: string; how: string; reader?: boolean };

/** What the run card keeps of a row it listed. */
type ListedRow = { title: string; key: string; reader?: boolean };

/** What the run cards read and write, each through the card service that owns the stack. */
export type RunCardsHost = {
  /** The open cards as the card service keeps them. */
  cards(): Iterable<Card>;
  /** A card as the stage shows it, with the app's Decline (`CardService.shown`). */
  shown(id: string): Card | undefined;
  /** The open card by id. */
  get(id: string): Card | undefined;
  task(id: string): TaskRecord | undefined;
  /** The run a task's work came from and when that was kept, in one read (`TaskCapture.automationRunKept`). */
  runOf(taskId: string): { run: AutomationOrigin; at: number } | undefined;
  /** Whether a captain's validation question is this card (`LiveValidation`): it keeps its own card. */
  validationCard(task: TaskRecord, cardId: string): boolean;
  put(card: Card, options: { revise?: boolean }): void;
  takeDown(id: string, resolution: string): void;
};

/**
 * Whether the run card takes a card as a row (INF-7712 part 2): a decision
 * the captain answers with one of its buttons and the fields of its own
 * body, from the crew's own work an automation run led to. The task is the crew's (its
 * `internal_step`, which the host sets from an automation's origin or the
 * first mate declares) and keeps a run; a task the captain started, or the
 * one the first mate kept as a run's answer, keeps its own cards.
 *
 * A merge, a plan, a preview, a validation question, a required action, a
 * put-off, a browser or a picture keeps its own card: those decide a change
 * or need the card's own frame. A crewmate's decision joins with a body the
 * run card can draw as it is - words, and a question's own choices, ticks,
 * selects and written-in fields under the row's aliases (`rowForm`) - but
 * no script, button, picture or media. Whether it
 * declared itself a question (`asking`) is not read, since the card store
 * keeps no such column and a restart would put every row back on the stack.
 * The app's own approval card of the task's held calls joins whole, since
 * its rows' fields are its own form.
 */
export function takesRow(card: Card, task: TaskRecord | undefined): boolean {
  if (!task || TaskService.isClosed(task) || task.shape?.internal_step !== true) return false;
  if (card.taskId !== task.id || card.status !== "ready" || !onStage(card)) return false;
  if (card.actions.length === 0 || card.ended || card.reviewTaskId) return false;
  if (card.requiredActions || card.attachment || card.designOnly || card.answering) return false;
  if ((card.pictures?.length ?? 0) > 0 || (card.files?.length ?? 0) > 0) return false;
  if (isPreviewBody(card.body)) return false;
  const plain = card.actions.every(
    (action) =>
      !action.until &&
      !action.care &&
      !action.passes &&
      (!action.effect || (action.effect.kind === "request_write" && !action.effect.pick)),
  );
  if (!plain) return false;
  if (card.author === "host")
    return card.actions.every(
      (action) => action.effect?.kind === "request_write" && action.effect.integration,
    );
  return card.author === "crewmate" && !OWN_CONTROLS.test(card.body);
}

/**
 * What only a card's own frame can draw: a script, a button, a picture or a
 * recording. A question's own fields - choices, ticks, a written-in answer -
 * are drawn in its row under the row's aliases (`rowForm`).
 */
const OWN_CONTROLS =
  /<script\b|<(?:button|iframe|img|video|audio|object|embed|form)\b|<input\b[^>]*\btype=["']?(?:file|password|image|submit|reset|button)\b|data-inf-(?:demo|sound)/i;

/** The action Not now answers a row with: its own way to say no, or a Not now on an approval card. */
export function decliningAction(card: Pick<Card, "actions">): CardAction | undefined {
  return (
    card.actions.find((action) => action.declines) ??
    card.actions.find(
      (action) => action.effect?.kind === "request_write" && action.effect.integration === "deny",
    )
  );
}

/** The action a row comes picked with: the crew's pick, its card's default. */
function crewPick(card: Pick<Card, "actions">): CardAction | undefined {
  return card.actions.find((action) => action.default) ?? card.actions[0];
}

/**
 * The run cards' owner inside the card service: which open cards each
 * rule's card lists, the card itself kept in step with them, the rows each
 * of its offers drew, and the rows that finished while it stood. A card is
 * hidden from the stack only while its rule's run card is up and lists it
 * (`reconcile`), so no card is ever out of sight without a card that shows it.
 */
export class RunCards {
  /** Rows that left each rule's card while it stood, newest last; gone with the card. */
  private readonly finished = new Map<string, FinishedRow[]>();
  /** The cards each rule's card last listed, to tell a row that left from one never shown. */
  private readonly listed = new Map<string, Map<string, ListedRow>>();
  /** The rows each offer of a rule's card drew, for the offers the stack may still show. */
  private readonly drawn = new Map<string, Map<string, DrawnRow[]>>();
  /** Rows the captain answered on the run card itself, by card id, with the answer's label. */
  private readonly answered = new Map<string, string>();
  /** While the run card's answer reaches its rows, the cards stay as they were. */
  private held: Set<string> | undefined;
  private last = new Set<string>();
  private reconciling = false;
  /** Each listed card's run card, as the last reconcile published it. */
  private shownIn = new Map<string, string>();
  /** When a run fired (`schedule_runs.fired_at`), bound once the Scheduler's store exists. */
  private firedAt: ((runId: number) => number | undefined) | undefined;

  constructor(private readonly host: RunCardsHost) {}

  /**
   * Read each run's firing time for the card's title; a run whose record
   * is gone (runs are kept 30 days) reads as when its task kept the run.
   */
  bindFiredAt(read: (runId: number) => number | undefined): void {
    this.firedAt = read;
  }

  /**
   * The open run card that lists this card in its place, as the last
   * reconcile left the stack: a read, so a task view never redraws cards.
   */
  showing(cardId: string): string | undefined {
    const id = this.shownIn.get(cardId);
    return id && this.host.get(id) ? id : undefined;
  }

  /** The cards a run card lists in its place, as the last reconcile left the stack: a read. */
  listedIn(runCardId: string): string[] {
    return [...this.shownIn].flatMap(([cardId, id]) => (id === runCardId ? [cardId] : []));
  }

  /** Every rule's rows, oldest first. */
  rows(): Map<string, RunRow[]> {
    const byRule = new Map<string, RunRow[]>();
    for (const open of this.host.cards()) {
      if (isRunCard(open.id) || !open.taskId || open.author === "firstmate") continue;
      const task = this.host.task(open.taskId);
      if (task?.shape?.internal_step !== true) continue;
      const card = this.host.shown(open.id);
      if (!card || !takesRow(card, task)) continue;
      const kept = this.host.runOf(task.id);
      if (!kept || this.host.validationCard(task, card.id)) continue;
      const fired = kept.run.run !== undefined ? this.firedAt?.(kept.run.run) : undefined;
      const row = { card, task, run: kept.run, at: fired ?? kept.at };
      // A card whose row alone would pass what a card may hold or send keeps its own card.
      if (!runCard(kept.run.ruleId, [row], [])) continue;
      const rows = byRule.get(kept.run.ruleId) ?? [];
      rows.push(row);
      byRule.set(kept.run.ruleId, rows);
    }
    for (const rows of byRule.values())
      rows.sort(
        (a, b) => a.card.createdAt - b.card.createdAt || a.card.id.localeCompare(b.card.id),
      );
    return byRule;
  }

  /**
   * The rows a click on an offer of a rule's card answers: those that offer
   * drew whose own card still shows the offer drawn there. A card that
   * joined, or changed, since the captain read it is left open, and the run
   * card raised next lists it again. An offer the host kept no rows for
   * answers none.
   */
  answerable(ruleId: string, offerId: string): { row: RunRow; drawn: DrawnRow }[] {
    const rows = new Map((this.rows().get(ruleId) ?? []).map((row) => [row.card.id, row]));
    return (this.drawn.get(ruleId)?.get(offerId) ?? []).flatMap((drawn) => {
      const row = rows.get(drawn.cardId);
      return row && (row.card.offerId ?? "") === drawn.offerId ? [{ row, drawn }] : [];
    });
  }

  /**
   * Whether a Send my picks carries a whole, valid reading of the offer it
   * answers: the offer's rows are known, and each row it would answer has
   * its choice, one of its card's actions, and for every field of its own
   * an answer that field could send (`validAnswer`). A missing or unknown
   * reading never stands for a yes.
   */
  complete(ruleId: string, offerId: string, answers: readonly CardAnswer[] | undefined): boolean {
    if (!this.drawn.get(ruleId)?.has(offerId)) return false;
    const read = new Map((answers ?? []).map((answer) => [answer.name, answer]));
    // Two answers under one name are no reading: each reader would take a different one.
    if (read.size !== (answers ?? []).length) return false;
    return this.answerable(ruleId, offerId).every(({ row, drawn }) => {
      const choice = read.get(drawn.field)?.values;
      if (choice?.length !== 1 || !row.card.actions.some((action) => action.id === choice[0]))
        return false;
      return drawn.fields.every((field) => {
        const answer = read.get(field.alias);
        return !!answer && validAnswer(field, answer, drawn.held);
      });
    });
  }

  /**
   * Answer rows with no reconcile under way: the run card the captain
   * answered is gone and its rows still open, and one raised in between
   * would list them again only to be revised at once.
   */
  holding(answer: () => void): void {
    this.held = this.last;
    try {
      answer();
    } finally {
      this.held = undefined;
    }
  }

  /** A row the captain answered on the run card, with the label of the answer it got. */
  noteAnswered(cardId: string, label: string): void {
    this.answered.set(cardId, label);
  }

  /**
   * Bring each rule's card in step with its rows: raised with its first
   * row, revised in place as rows come and go, and taken down once none is
   * left. A row that left since the card last drew is counted as finished.
   * Answers the ids of the cards an open run card lists, which the stack
   * draws only there: none is hidden without a card that shows it.
   */
  reconcile(): Set<string> {
    if (this.held) return this.held;
    // A put or take-down inside a reconcile asks the stack again; it reads
    // the cards the last reconcile published instead of starting another.
    if (this.reconciling) return this.last;
    this.reconciling = true;
    try {
      return this.bringInStep();
    } finally {
      this.reconciling = false;
    }
  }

  private bringInStep(): Set<string> {
    const held = new Set<string>();
    const shownIn = new Map<string, string>();
    const rows = this.rows();
    const shownRules = new Set<string>();
    for (const [ruleId, ruleRows] of rows) {
      const id = runCardIdOf(ruleId);
      const before = this.listed.get(ruleId) ?? new Map<string, ListedRow>();
      const now = new Set(ruleRows.map((row) => row.card.id));
      const finished = this.finished.get(ruleId) ?? [];
      for (const [cardId, row] of before) {
        if (now.has(cardId)) continue;
        finished.push({ ...row, how: this.answered.get(cardId) ?? m.cardRunRowLeft() });
        this.answered.delete(cardId);
      }
      this.finished.set(ruleId, finished);
      // A first row that fits no composition, its folds' counts beside it,
      // keeps its own card, and the rows after it are tried without it.
      let listing = ruleRows;
      let made = runCard(ruleId, listing, finished);
      while (!made && listing.length > 1) {
        listing = listing.slice(1);
        made = runCard(ruleId, listing, finished);
      }
      if (!made) continue;
      shownRules.add(ruleId);
      this.listed.set(ruleId, new Map(listing.map((row) => [row.card.id, listedRow(row)])));
      const open = this.host.get(id);
      const { card, drawn } = made;
      if (!same(open, card))
        this.host.put(open ? { ...card, createdAt: open.createdAt } : card, { revise: !!open });
      this.keepDrawn(ruleId, drawn);
      if (this.host.get(id))
        for (const row of listing) {
          held.add(row.card.id);
          shownIn.set(row.card.id, id);
        }
    }
    for (const open of [...this.host.cards()]) {
      if (!isRunCard(open.id)) continue;
      const ruleId = open.id.slice(RUN_CARD_PREFIX.length);
      if (shownRules.has(ruleId)) continue;
      this.host.takeDown(open.id, "no-rows-left");
    }
    for (const ruleId of [...this.listed.keys()]) {
      if (shownRules.has(ruleId)) continue;
      for (const cardId of this.listed.get(ruleId)?.keys() ?? []) this.answered.delete(cardId);
      this.listed.delete(ruleId);
      this.finished.delete(ruleId);
      this.drawn.delete(ruleId);
    }
    this.last = held;
    this.shownIn = shownIn;
    return held;
  }

  /**
   * Keep the rows the rule's card now offers beside its offer, and drop
   * those of offers the stack no longer shows: the card's own and, while a
   * revision waits on the stage, the one the stage still shows.
   */
  private keepDrawn(ruleId: string, drawn: DrawnRow[]): void {
    const id = runCardIdOf(ruleId);
    const offer = this.host.get(id)?.offerId;
    if (!offer) return;
    const kept = this.drawn.get(ruleId) ?? new Map<string, DrawnRow[]>();
    kept.set(offer, drawn);
    const live = new Set([offer, this.host.shown(id)?.offerId]);
    for (const known of [...kept.keys()]) if (!live.has(known)) kept.delete(known);
    this.drawn.set(ruleId, kept);
  }
}

function same(open: Card | undefined, card: Card): boolean {
  return (
    !!open &&
    open.title === card.title &&
    open.body === card.body &&
    open.priority === card.priority
  );
}

/**
 * A rule's card and the rows it draws: its name and the time of its
 * earliest run still asking, one row per card it lists - the task that
 * asks, its card's title and body under the row's aliases, and its buttons
 * as one choice with the crew's pick chosen - the rows past what one card
 * may hold or send (`RUN_CARD_ROWS`, `fits`) named in a fold to answer
 * next, and the rows that finished while it stood counted in another.
 * Nothing when not even the first row fits beside its folds' counts.
 */
export function runCard(
  ruleId: string,
  rows: readonly RunRow[],
  finished: readonly FinishedRow[],
): { card: Card; drawn: DrawnRow[] } | undefined {
  if (rows.length === 0) throw new Error("A run card lists at least one row.");
  // The most open rows that fit, then the fewest folded names: the folds'
  // counts and every row stay, only the names listed under them shorten.
  for (let count = Math.min(RUN_CARD_ROWS, rows.length); count >= 1; count--)
    for (const detail of FOLD_DETAIL) {
      const made = composed(ruleId, rows, count, finished, detail);
      if (fits(made.card, made.drawn, rows.slice(0, count))) return made;
    }
  return undefined;
}

/** How many names each fold lists, tried in turn until the card fits: all, a few, none. */
const FOLD_DETAIL = [Number.POSITIVE_INFINITY, 20, 0];

function composed(
  ruleId: string,
  rows: readonly RunRow[],
  count: number,
  finished: readonly FinishedRow[],
  detail: number,
): { card: Card; drawn: DrawnRow[] } {
  const first = rows[0] as RunRow;
  const text = escapeCardText;
  const rule = rows.find((row) => row.run.name)?.run.name ?? m.cardRunUnnamed();
  const at = Math.min(...rows.map((row) => row.at));
  const shown = rows.slice(0, count);
  const waiting = rows.slice(count);
  const drawn: DrawnRow[] = [];
  const rowLines = shown.map((row, index) => {
    const field = rowAlias(row.card);
    const own = rowForm(row.card);
    drawn.push({
      cardId: row.card.id,
      offerId: row.card.offerId ?? "",
      ...(row.card.lifecycleId ? { lifecycleId: row.card.lifecycleId } : {}),
      field,
      aliases: own.aliases,
      fields: own.fields,
      held: row.card.author === "host",
    });
    const pick = crewPick(row.card);
    return [
      // The offer drawn is part of the body, so a row whose own card changes revises the run card.
      `<li class="inf-build" data-inf-run-row="${text(row.card.id)}" data-inf-run-offer="${text(row.card.offerId ?? "")}">`,
      '<div class="inf-ask-head">',
      `<span class="inf-ask-n">${index + 1}</span>`,
      `<span class="inf-ask-name">${text(row.card.title)}</span>`,
      `<span class="inf-mono inf-muted">${text(row.task.key || row.task.id)}</span>`,
      "</div>",
      row.task.shape?.unsafe_data_reader === true
        ? `<p class="inf-muted" ${RUN_READER_ROW}>${text(m.cardRunRowUnsafe())}</p>`
        : "",
      `<div class="inf-build-facts">${own.body}</div>`,
      `<fieldset class="inf-build-choice" data-inf-options-only><legend>${text(m.cardRunRowChoice({ task: row.task.key || row.task.id }))}</legend>`,
      ...row.card.actions.map(
        (action) =>
          `<label><input type="radio" name="${field}" value="${text(action.id)}"${action.id === pick?.id ? " data-inf-recommended" : ""}> ${text(action.label)}</label>`,
      ),
      "</fieldset>",
      "</li>",
    ].join("");
  });
  const nameRow = (row: ListedRow, how?: string) =>
    `<li${row.reader ? ` ${RUN_READER_ROW}` : ""}><span class="inf-mono">${text(row.key)}</span> ${text(row.title)}${how ? `: ${text(how)}` : ""}</li>`;
  const card = {
    id: runCardIdOf(ruleId),
    author: "host" as const,
    priority: Math.max(...rows.map((row) => row.card.priority)),
    title: m.cardRunTitle({ rule, time: formatTime(at, { hour: "numeric", minute: "2-digit" }) }),
    meta: m.cardRunMeta(),
    answeredBy: "firstmate" as const,
    body: [
      `<p>${text(m.cardRunLead({ count: rows.length }))}</p>`,
      `<p>${text(m.cardRunHow())}</p>`,
      `<ol class="inf-asks inf-run-rows">${rowLines.join("")}</ol>`,
      ...(waiting.length > 0
        ? [
            `<details class="inf-run-waiting"><summary>${text(m.cardRunWaiting({ count: waiting.length }))}</summary>`,
            `<p>${text(m.cardRunWaitingHow())}</p>`,
            `<ul>${waiting
              .slice(0, detail)
              .map((row) => nameRow(listedRow(row)))
              .join("")}</ul>`,
            "</details>",
          ]
        : []),
      ...(finished.length > 0
        ? [
            `<details class="inf-run-finished"><summary>${text(m.cardRunFinished({ count: finished.length }))}</summary>`,
            `<ul>${finished
              .slice(detail === 0 ? finished.length : -Math.min(detail, finished.length))
              .map((row) => nameRow(row, row.how))
              .join("")}</ul>`,
            "</details>",
          ]
        : []),
      '<dl class="inf-asks-buttons">',
      `<dt>${text(m.cardRunSend())}</dt><dd>${text(m.cardRunSendWords())}</dd>`,
      `<dt>${text(m.cardRunDecline())}</dt><dd>${text(m.cardRunDeclineWords())}</dd>`,
      "</dl>",
    ].join(""),
    actions: [
      {
        id: "send",
        label: m.cardRunSend(),
        variant: "primary" as const,
        default: true,
        effect: {
          kind: "host" as const,
          op: "answer-run-card" as const,
          arg: runCardArg("send", ruleId),
        },
      },
      {
        id: "decline",
        label: m.cardRunDecline(),
        variant: "secondary" as const,
        declines: true as const,
        effect: {
          kind: "host" as const,
          op: "answer-run-card" as const,
          arg: runCardArg("decline", ruleId),
        },
      },
    ],
    status: "ready" as const,
    createdAt: first.card.createdAt,
  } satisfies Card;
  return { card, drawn };
}

/** What the run card keeps of a row: its card's title, its task, and whether a reader wrote it. */
function listedRow(row: RunRow): ListedRow {
  return {
    title: row.card.title,
    key: row.task.key || row.task.id,
    ...(row.task.shape?.unsafe_data_reader === true ? { reader: true } : {}),
  };
}

/**
 * Whether a composed run card asks only fields it can check (no `mixed`
 * one), and stays within what the window's card frame opens
 * (`cardWindowLength`, `FRAME_TEMPLATE_MAX_BYTES`) and its click may send: every answer it can carry - each row's choice and own fields at
 * their longest, their labels, written-in words, and the card's own field -
 * within `CARD_MAX_ANSWERS` and `CARD_ANSWERS_MAX_BYTES`, so no drawn
 * choice is ever unsendable.
 */
function fits(card: Card, drawn: readonly DrawnRow[], rows: readonly RunRow[]): boolean {
  if (drawn.some((row) => row.fields.some((field) => field.kind === "mixed"))) return false;
  if (cardWindowLength(card.body) > FRAME_TEMPLATE_MAX_BYTES) return false;
  // The card's own field: its name and the longest words it takes.
  let fields = 1;
  let bytes = answerBytes(ANYTHING_ELSE_ANSWER, ANYTHING_ELSE_MAX_CHARS * UTF8_MOST);
  rows.forEach((row, index) => {
    const most = mostAnswers(row.card, drawn[index]);
    fields += most.length;
    for (const answer of most) bytes += answer;
  });
  return fields <= CARD_MAX_ANSWERS && bytes <= CARD_ANSWERS_MAX_BYTES;
}

/** The most bytes a UTF-8 character typed into a field takes. */
const UTF8_MOST = 3;

/**
 * The JSON bytes of one answer at its longest, as `cardAnswersBytes`
 * counts: the record around it and its name, with `more` for its values,
 * labels and written words.
 */
function answerBytes(name: string, more: number): number {
  const shell = JSON.stringify({
    name,
    values: [],
    labels: [],
    changed: false,
    written: "",
    skipped: true,
  });
  return Buffer.byteLength(shell, "utf8") + more + 1;
}

/**
 * The longest answer each field of a row can send, one entry per field:
 * its choice among its card's actions, then each field of its own body
 * (`rowForm`). A typed field counts the most one value holds
 * (`CARD_ANSWER_TEXT_MAX`) for each of its controls; any other counts every value it
 * may send with the label the frame sends beside it, all at once, since a
 * skipped field sends each value its author recommended; a Something else
 * row adds its words.
 */
function mostAnswers(card: Card, drawn: DrawnRow | undefined): number[] {
  const quoted = (value: string) => Buffer.byteLength(JSON.stringify(value), "utf8") + 1;
  // The frame reads a choice's label from the words of its `<label>`, sliced as `words` slices them.
  const choice = Math.max(
    0,
    ...card.actions.map(
      (action) =>
        quoted(action.id) + quoted(action.label.replace(/\s+/g, " ").trim().slice(0, 500)),
    ),
  );
  const answers = [answerBytes(drawn?.field ?? "", choice)];
  for (const field of drawn?.fields ?? []) {
    const most =
      field.kind === "text"
        ? field.sources * (CARD_ANSWER_TEXT_MAX * UTF8_MOST + 3)
        : field.values.reduce(
            (sum, value, index) => sum + quoted(value) + quoted(field.labels[index] ?? value),
            0,
          );
    const written = field.writeIn ? CARD_WRITTEN_MAX * UTF8_MOST + 3 : 0;
    answers.push(answerBytes(field.alias, most + written));
  }
  return answers;
}
