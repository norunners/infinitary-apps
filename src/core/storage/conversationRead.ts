import { type SentFile, sentFilesOf, sentPicturesOf, shownLineText } from "@shared/attachments";
import { cardActionSchema, cardAuthorSchema, cardPresentation } from "@shared/cards";
import {
  CONVERSATION_PAGE_DEFAULT,
  type ConversationAnswer,
  type ConversationCard,
  type ConversationCursor,
  type ConversationPage,
  type ConversationPageRequest,
  type ConversationRound,
  newerRound,
} from "@shared/conversation";
import { THROUGH_THE_COMMAND } from "@shared/through";
import { z } from "zod";
import { parseDeliveryFacts } from "../orchestrator/answerDelivery";
import { askReceipt, replyOf } from "./askStore";
import { attachmentsOf } from "./cardThreadRows";
import type { AppDatabase } from "./db";
import { askFiles, choiceFiles, lineFiles } from "./sentFiles";
import { askPictures, choicePictures } from "./sentPictureRead";
import { prepared } from "./statements";

/**
 * The conversation's paged read (docs/composer.md "The conversation"): the
 * captain's messages (`captain_asks`), their own presses of a card's buttons
 * (`card_observations` rows of kind `action` whose actor is the captain; a
 * body script's choice is the `frame` actor and never counts) and the lines
 * they typed under cards (`card_messages`), merged newest first.
 *
 * A line typed under the first mate's own card is saved twice, as a card
 * line and as a message that names that line (`typed_card_id`,
 * `typed_line`, INF-6115 piece 3): the message draws the round and the
 * line it names is left out. A message saved before that link existed has
 * none, so it and its line both draw.
 *
 * Each record is read by its own time index up to one page past the cursor,
 * and the three are merged here. A round's id is its record's letter and
 * row number, the number padded to a fixed width, so rounds of the same
 * millisecond order the same way by id here, in SQL, and by row number in
 * each time index, which ends in the row.
 *
 * A page asked for one project (`projectId`, the window's project focus,
 * docs/project-focus.md) holds only the rounds about that project and those
 * about no project, as a card about no task stays on the stack, so it stays
 * full. A press or a line takes its card's project, the project of the
 * card's task. A message takes the card it was typed under, else the work
 * task it was tied to; a question filed in Scratch is about no project.
 * Each read tests its records' project itself, so it walks its time index
 * past the records about other projects without building their rounds; a
 * read for every project walks no further than the page. Each task's
 * project is read here, so a card about a closed task the board no longer
 * lists is placed too.
 */

/**
 * Before the cursor: `at` earlier, or the same `at` and a smaller id. The
 * bound on `at` alone comes first, so each read seeks its time index.
 */
// i18n-exempt: SQL, never shown to a person
const BEFORE = "at <= ? AND (at < ? OR key < ?)";

/** About the project asked for, or about no project; a bound null asks for every project. */
// i18n-exempt: SQL, never shown to a person
const IN_FOCUS = "(? IS NULL OR project_id IS NULL OR project_id = ?)";

/** The project of the card `id` names, its task's; null for a card about no task. */
// i18n-exempt: SQL, never shown to a person
const cardProject = (id: string) =>
  `(SELECT t.project_id FROM cards AS c JOIN tasks AS t ON t.id = c.task_id WHERE c.id = ${id})`;

// i18n-exempt: SQL, never shown to a person
const ASKS = `SELECT * FROM (
  SELECT 'a:' || printf('%019d', rowid) AS key, rowid AS seq, id AS ask_id, at, text, images_json, reply, delivery_facts, through, typed_card_id, typed_line, captain_text,
    taken_back_at, (SELECT o.text FROM captain_asks AS o WHERE o.id = q.correction_of) AS replaced,
    (SELECT o.delivery_facts FROM captain_asks AS o WHERE o.id = q.correction_of) AS replaced_facts,
    (SELECT o.images_json FROM captain_asks AS o WHERE o.id = q.correction_of) AS replaced_files,
    CASE WHEN EXISTS (SELECT 1 FROM cards AS c WHERE c.id = q.typed_card_id) THEN ${cardProject("q.typed_card_id")}
      ELSE (SELECT t.project_id FROM tasks AS t WHERE t.id = q.task_id AND t.kind = 'work') END AS project_id
  FROM captain_asks AS q) WHERE ${BEFORE} AND ${IN_FOCUS} ORDER BY at DESC, seq DESC LIMIT ?`;

// i18n-exempt: SQL, never shown to a person
const ACTIONS = `SELECT * FROM (
  SELECT 'o:' || printf('%019d', o.seq) AS key, o.seq, o.recorded_at AS at, o.card_id, o.payload_json,
    ${cardProject("o.card_id")} AS project_id FROM card_observations AS o
  WHERE o.kind = 'action' AND o.actor = 'captain') WHERE ${BEFORE} AND ${IN_FOCUS}
  ORDER BY at DESC, seq DESC LIMIT ?`;

// i18n-exempt: SQL, never shown to a person
const LINES = `SELECT * FROM (
  SELECT 'm:' || printf('%019d', m.id) AS key, m.id AS line, m.at AS at, m.card_id, m.text, m.attachments_json,
    m.captain_text, m.files_json, ${cardProject("m.card_id")} AS project_id FROM card_messages AS m
  WHERE m.who = 'captain' AND NOT EXISTS (
    SELECT 1 FROM captain_asks AS a WHERE a.typed_card_id = m.card_id AND a.typed_line = m.id))
  WHERE ${BEFORE} AND ${IN_FOCUS} ORDER BY at DESC, line DESC LIMIT ?`;

// i18n-exempt: SQL, never shown to a person
const TYPED =
  "SELECT captain_text FROM card_messages WHERE id = ? AND card_id = ? AND who = 'captain'";

// i18n-exempt: SQL, never shown to a person
const CARD = `SELECT c.id, c.title, c.author, c.actions_json, c.task_id, t.key AS task_key
  FROM cards AS c LEFT JOIN tasks AS t ON t.id = c.task_id WHERE c.id = ?`;

/**
 * The author's first line after the captain's and before the captain's next
 * one, which has its own answer; the host's own lines are not an answer.
 */
// i18n-exempt: SQL, never shown to a person
const ANSWER = `SELECT who, text, at FROM card_messages AS a
  WHERE a.card_id = ? AND a.id > ? AND a.who IN ('firstmate', 'crewmate')
  AND NOT EXISTS (SELECT 1 FROM card_messages AS c
    WHERE c.card_id = a.card_id AND c.who = 'captain' AND c.id > ? AND c.id < a.id)
  ORDER BY a.id LIMIT 1`;

const ACTIONS_JSON = z.array(cardActionSchema);

type Keyed = { key: string; at: number };
type AskRow = Keyed & {
  ask_id: string;
  text: string;
  images_json: string | null;
  reply: string | null;
  delivery_facts: string | null;
  through: string | null;
  typed_card_id: string | null;
  typed_line: number | null;
  captain_text: string | null;
  taken_back_at: number | null;
  /** The words of the message this one replaced, when it did. */
  replaced: string | null;
  replaced_facts: string | null;
  replaced_files: string | null;
};
type ActionRow = Keyed & { seq: number; card_id: string; payload_json: string };
type LineRow = Keyed & {
  line: number;
  card_id: string;
  text: string;
  attachments_json: string | null;
  captain_text: string | null;
  files_json: string | null;
};
type CardRow = {
  id: string;
  title: string;
  author: string;
  actions_json: string;
  task_id: string | null;
  task_key: string | null;
};

type Pending =
  | { source: "ask"; row: AskRow }
  | { source: "action"; row: ActionRow }
  | { source: "line"; row: LineRow };

export function readConversation(
  db: AppDatabase,
  request: ConversationPageRequest = {},
): ConversationPage {
  const limit = request.limit ?? CONVERSATION_PAGE_DEFAULT;
  const cards = new Map<string, ConversationCard | null>();
  const cardOf = (id: string): ConversationCard | null => {
    if (!cards.has(id)) cards.set(id, cardRef(db, id));
    return cards.get(id) ?? null;
  };
  const rounds: ConversationRound[] = [];
  let before: ConversationCursor | undefined = request.before;
  // A round whose card is gone, or a press of a button the card never
  // declared, draws nothing: read on until the page is full or nothing is left.
  for (;;) {
    const { pending, more } = nextPage(db, before, request.projectId, limit - rounds.length);
    for (const item of pending) {
      const round = roundOf(db, item, cardOf);
      if (round) rounds.push(round);
    }
    const last = pending.at(-1);
    if (!more) return { rounds, more: false };
    if (rounds.length >= limit) return { rounds, more: true };
    if (!last) return { rounds, more: false };
    before = { at: last.row.at, id: last.row.key };
  }
}

/** The next `limit` records past `before` in `projectId`, merged newest first, and whether any remain. */
function nextPage(
  db: AppDatabase,
  before: ConversationCursor | undefined,
  projectId: string | undefined,
  limit: number,
): { pending: Pending[]; more: boolean } {
  const at = before?.at ?? Number.MAX_SAFE_INTEGER;
  const key = before?.id ?? "";
  const focus = projectId ?? null;
  const args = [at, at, key, focus, focus, limit + 1];
  const all: Pending[] = [
    ...(prepared(db, ASKS).all(...args) as AskRow[]).map((row) => ({
      source: "ask" as const,
      row,
    })),
    ...(prepared(db, ACTIONS).all(...args) as ActionRow[]).map((row) => ({
      source: "action" as const,
      row,
    })),
    ...(prepared(db, LINES).all(...args) as LineRow[]).map((row) => ({
      source: "line" as const,
      row,
    })),
  ];
  all.sort((a, b) => newerRound({ at: a.row.at, id: a.row.key }, { at: b.row.at, id: b.row.key }));
  return { pending: all.slice(0, limit), more: all.length > limit };
}

function roundOf(
  db: AppDatabase,
  item: Pending,
  cardOf: (id: string) => ConversationCard | null,
): ConversationRound | undefined {
  const { key: id, at } = item.row;
  if (item.source === "ask") {
    const row = item.row;
    const you = askReceipt({
      text: row.text,
      deliveryFacts: parseDeliveryFacts(row.delivery_facts),
      messageFiles: askFiles(row.images_json),
    });
    const reply = replyOf(row.reply);
    const sent = sentPicturesOf({ kind: "ask", id: row.ask_id }, askPictures(row.images_json));
    const files = askFiles(row.images_json).length
      ? withFiles(
          askReceiptWords(row) ?? typedUnder(db, row.typed_card_id, row.typed_line),
          askFiles(row.images_json),
        )
      : {};
    const card = row.typed_card_id ? cardOf(row.typed_card_id) : null;
    if (card && row.typed_card_id && row.typed_line !== null) {
      return {
        id,
        at,
        kind: "reply",
        card,
        you,
        answer: answerOf(db, row.typed_card_id, row.typed_line),
        reply,
        ...(sent ? { sent } : {}),
        ...files,
      };
    }
    return {
      id,
      at,
      kind: "message",
      you,
      reply,
      ...(row.through === THROUGH_THE_COMMAND ? { through: THROUGH_THE_COMMAND } : {}),
      ...(row.taken_back_at !== null ? { takenBack: true as const } : {}),
      ...(row.replaced !== null
        ? {
            replaces: askReceipt({
              text: row.replaced,
              deliveryFacts: parseDeliveryFacts(row.replaced_facts),
              messageFiles: askFiles(row.replaced_files),
            }),
          }
        : {}),
      ...(sent ? { sent } : {}),
      ...files,
    };
  }
  const card = cardOf(item.row.card_id);
  if (!card) return undefined;
  if (item.source === "line") {
    const row = item.row;
    const sent = sentPicturesOf({ kind: "card-message", id: row.line }, attachmentsOf(row));
    const files = withFiles(row.captain_text ?? undefined, lineFiles(row.files_json));
    return {
      id,
      at,
      kind: "reply",
      card,
      // A view without the file rows reads this; it never holds the preview.
      you: shownLineText({ text: row.text, ...files, sent }),
      answer: answerOf(db, row.card_id, row.line),
      ...(sent ? { sent } : {}),
      // A line that sent pictures shows their words without the app's picture line.
      ...(sent && row.captain_text !== null && !files.words ? { words: row.captain_text } : {}),
      ...files,
    };
  }
  const label = labelOf(item.row.payload_json);
  if (label === undefined) return undefined;
  const sent = sentPicturesOf(
    { kind: "choice", id: item.row.seq },
    choicePictures(item.row.payload_json),
  );
  const files = choiceFiles(item.row.payload_json);
  return {
    id,
    at,
    kind: "choice",
    card,
    label,
    ...(sent ? { sent } : {}),
    ...(files.length ? { files } : {}),
  };
}

/**
 * A round's files beside the captain's own words, which a view shows in
 * their place; without their words the round keeps its text and draws no row.
 */
function withFiles(
  words: string | undefined,
  files: readonly SentFile[],
): { files?: SentFile[]; words?: string } {
  const shown = sentFilesOf(files);
  return words !== undefined && shown ? { files: shown, words } : {};
}

/** A message's own words: the receipt a card reply kept, or what they typed in the message box. */
function askReceiptWords(row: AskRow): string | undefined {
  return parseDeliveryFacts(row.delivery_facts).receipt ?? row.captain_text ?? undefined;
}

/** What the captain typed on the card line a message names. */
function typedUnder(
  db: AppDatabase,
  cardId: string | null,
  line: number | null,
): string | undefined {
  if (cardId === null || line === null) return undefined;
  const row = prepared(db, TYPED).get(line, cardId) as { captain_text: string | null } | undefined;
  return row?.captain_text ?? undefined;
}

/** The button's words, from an action the card declared. */
function labelOf(payload: string): string | undefined {
  try {
    const parsed = JSON.parse(payload) as { recognized?: unknown; label?: unknown };
    if (parsed.recognized !== true) return undefined;
    return typeof parsed.label === "string" ? parsed.label : undefined;
  } catch {
    return undefined;
  }
}

function answerOf(db: AppDatabase, cardId: string, line: number): ConversationAnswer | null {
  const row = prepared(db, ANSWER).get(cardId, line, line) as ConversationAnswer | undefined;
  return row ? { who: row.who, text: row.text, at: row.at } : null;
}

function cardRef(db: AppDatabase, id: string): ConversationCard | null {
  const row = prepared(db, CARD).get(id) as CardRow | undefined;
  if (!row) return null;
  let actions: z.infer<typeof ACTIONS_JSON> = [];
  try {
    actions = ACTIONS_JSON.parse(JSON.parse(row.actions_json));
  } catch {
    // An unreadable list reads as a card with no buttons: a note.
  }
  const author = cardAuthorSchema.safeParse(row.author);
  return {
    id: row.id,
    title: row.title,
    presentation: cardPresentation({ author: author.success ? author.data : "crewmate", actions }),
    ...(row.task_id ? { taskId: row.task_id } : {}),
    ...(row.task_key ? { taskKey: row.task_key } : {}),
  };
}
