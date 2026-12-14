import {
  type CardDraft,
  type CardDraftChange,
  type CardDraftChanged,
  type CardDraftPassed,
  emptyDraft,
} from "@shared/cardDrafts";
import type { CardNote } from "@shared/cardNotes";
import { CARD_ANSWERS_MAX_BYTES, CARD_MAX_ANSWERS, cardAnswersBytes } from "@shared/cards";
import type { FrameAnswer } from "@shared/plugins/bridge";
import type { AppDatabase } from "../storage/db";

/**
 * Each open card's unsent draft (docs/card-authoring.md, "Unsent picks
 * follow you"): the one writer of `card_drafts`. Every window that shows a
 * card reads its draft at each welcome and sends what it changed, and the
 * app writes Recommend defaults' picks as a card arrives, is revised or
 * comes back (`prefill`) and empties the field's words and notes with a
 * reply (`replied`); each
 * change goes to every window as a live frame (`inf:cards:draft`), never
 * through the journal. The table's triggers delete a card's draft in the
 * same write that resolves or removes the card, and a change for a card
 * that is no longer open is refused, so a deleted draft never comes back.
 * No agent, published view, card evidence or export reads a draft: a pick
 * sends nothing until the captain presses a button.
 */

type Row = { card_id: string; part: string; value_json: string; revision: number };
type Card = { resolved_at: number | null; lifecycle_id: string | null };

const ANSWER = "answer:";
const WORDS = "words";
const NOTES = "notes";
/** The app's own last pick of a question (`prefill`), which no draft carries. */
const APP = "app:";

function draftOf(cardId: string, lifecycle: string | null, rows: readonly Row[]): CardDraft {
  const draft: CardDraft = { ...emptyDraft(cardId), ...(lifecycle ? { lifecycle } : {}) };
  for (const row of rows) {
    draft.revision = Math.max(draft.revision, row.revision);
    const value: unknown = JSON.parse(row.value_json);
    if (row.part.startsWith(ANSWER)) draft.answers.push(value as FrameAnswer);
    else if (row.part === WORDS) draft.words = value as string;
    else if (row.part === NOTES) draft.notes = value as CardNote[];
  }
  return draft;
}

function partsOf(change: CardDraftChange): Map<string, string> {
  const parts = new Map<string, string>();
  for (const answer of change.answers ?? [])
    parts.set(ANSWER + answer.name, JSON.stringify(answer));
  if (change.words !== undefined) parts.set(WORDS, JSON.stringify(change.words));
  if (change.notes !== undefined) parts.set(NOTES, JSON.stringify(change.notes));
  return parts;
}

export class CardDrafts {
  constructor(
    private readonly db: AppDatabase,
    private readonly push: (draft: CardDraft) => void,
  ) {}

  /** Every open card's draft that holds anything. Only open cards have rows. */
  read(): CardDraft[] {
    const rows = this.db
      .prepare<[], Row & { lifecycle_id: string | null }>(
        // i18n-exempt: SQL, never shown
        `SELECT d.card_id, d.part, d.value_json, d.revision, c.lifecycle_id
         FROM card_drafts d JOIN cards c ON c.id = d.card_id ORDER BY d.card_id, d.part`,
      )
      .all();
    const byCard = new Map<string, { lifecycle: string | null; rows: Row[] }>();
    for (const row of rows) {
      const held = byCard.get(row.card_id);
      if (held) held.rows.push(row);
      else byCard.set(row.card_id, { lifecycle: row.lifecycle_id, rows: [row] });
    }
    return [...byCard].map(([cardId, held]) => draftOf(cardId, held.lifecycle, held.rows));
  }

  /** Whether an open card holds unsent reply words or queued notes in its reply field. */
  hasReplyDraft(cardId: string): boolean {
    for (const row of this.rows(cardId)) {
      if (row.part === WORDS) {
        const value: unknown = JSON.parse(row.value_json);
        if (typeof value === "string" && value.trim().length > 0) return true;
      } else if (row.part === NOTES) {
        const value: unknown = JSON.parse(row.value_json);
        if (Array.isArray(value) && value.length > 0) return true;
      }
    }
    return false;
  }

  /**
   * Takes what a window changed since it last heard the card's draft at
   * `change.since`. A part another window changed after that keeps the
   * newer value; every other part takes the window's, all at one new
   * revision. Refused for a card that is not open or opened anew since the
   * window's change (`change.lifecycle`), and for answers past what a press
   * may send in size or count.
   */
  change(cardId: string, change: CardDraftChange): CardDraftChanged {
    return this.write(cardId, change, true);
  }

  /**
   * A reply took the card's field whole, its words and queued notes, and the
   * field that sent it empties as it goes: the draft's words and notes empty
   * with the reply, in the request that records it. The window's own change
   * emptying them goes only after its pause (`DRAFT_QUIET_MS`), so a restart
   * within that pause would otherwise bring the sent words back into the
   * field, where the card's next choice carries them again. The picks stay,
   * as the card does. Pushed like a window's change, at a new revision, so a
   * change a window made before it heard this passes over the emptied parts.
   */
  replied(cardId: string): void {
    const held = this.rows(cardId);
    const holds = (part: string, empty: unknown) =>
      held.some((row) => row.part === part && row.value_json !== JSON.stringify(empty));
    const words = holds(WORDS, "");
    const notes = holds(NOTES, []);
    if (!words && !notes) return;
    const lifecycle = this.db
      .prepare<[string], Pick<Card, "lifecycle_id">>(
        // i18n-exempt: SQL, never shown
        "SELECT lifecycle_id FROM cards WHERE id = ?",
      )
      .get(cardId)?.lifecycle_id;
    this.write(
      cardId,
      {
        since: held.reduce((most, row) => Math.max(most, row.revision), 0),
        ...(lifecycle ? { lifecycle } : {}),
        ...(words ? { words: "" } : {}),
        ...(notes ? { notes: [] } : {}),
      },
      true,
    );
  }

  /**
   * The app's own picks in a card as it reaches the stage, is revised or
   * comes back (Recommend defaults, docs/fleet.md "Decision cards"):
   * `answers` is the card's newest recommendation, empty when it has none.
   * A question takes it only while it holds no pick or still holds the
   * app's last pick untouched, and a pick already in place is not written
   * again. A question the app picked that no longer has a recommendation
   * goes back to no pick (an answer with no values). Each pick the app
   * makes is kept beside the draft (`APP`, which no window reads), so a
   * window's change to another answer stays the captain's. Untouched
   * compares values, not who wrote them: a question set back to the app's
   * last pick reads as untouched and takes the next recommendation, which
   * also keeps the app's pick when a window briefly reads a revised card
   * differently and writes the same answer back.
   * Pushed like a window's change; a window that does not hold the card
   * yet reads the draft when its stack gains it.
   */
  prefill(cardId: string, lifecycle: string | undefined, answers: FrameAnswer[]): void {
    this.db.transaction(() => {
      const held = this.rows(cardId);
      const value = new Map(held.map((row) => [row.part, row.value_json]));
      const untouched = (name: string) => {
        const now = value.get(ANSWER + name);
        return now === undefined || now === value.get(APP + name);
      };
      const next = answers.filter(
        (answer) =>
          untouched(answer.name) && value.get(APP + answer.name) !== JSON.stringify(answer),
      );
      const recommended = new Set(answers.map((answer) => answer.name));
      const none = (name: string): FrameAnswer => ({ name, values: [], changed: false });
      for (const row of held) {
        const name = row.part.slice(APP.length);
        if (!row.part.startsWith(APP) || recommended.has(name) || !untouched(name)) continue;
        if (row.value_json !== JSON.stringify(none(name))) next.push(none(name));
      }
      if (next.length === 0) return;
      const since = held.reduce((most, row) => Math.max(most, row.revision), 0);
      const changed = this.write(
        cardId,
        { since, ...(lifecycle ? { lifecycle } : {}), answers: next },
        true,
      );
      if (!("draft" in changed)) return;
      const revision = changed.draft.revision;
      const keep = this.db.prepare<[string, string, string, number]>(
        // i18n-exempt: SQL, never shown
        `INSERT INTO card_drafts (card_id, part, value_json, revision) VALUES (?, ?, ?, ?)
         ON CONFLICT(card_id, part) DO UPDATE SET value_json = excluded.value_json, revision = excluded.revision`,
      );
      for (const answer of next)
        keep.run(cardId, APP + answer.name, JSON.stringify(answer), revision);
    })();
  }

  private write(
    cardId: string,
    change: CardDraftChange,
    push: boolean,
  ): CardDraftChanged & { moved?: true } {
    const result = this.db.transaction((): CardDraftChanged & { moved?: true } => {
      const card = this.db
        .prepare<[string], Card>(
          // i18n-exempt: SQL, never shown
          "SELECT resolved_at, lifecycle_id FROM cards WHERE id = ?",
        )
        .get(cardId);
      if (!card || card.resolved_at !== null) return { refused: "closed" };
      // A card written before openings were kept has none, and takes only a change naming none.
      if ((change.lifecycle ?? null) !== (card.lifecycle_id || null)) return { refused: "closed" };
      const held = this.rows(cardId);
      const byPart = new Map(held.map((row) => [row.part, row]));
      const revision = held.reduce((most, row) => Math.max(most, row.revision), 0) + 1;
      const write = this.db.prepare<[string, string, string, number]>(
        // i18n-exempt: SQL, never shown
        `INSERT INTO card_drafts (card_id, part, value_json, revision) VALUES (?, ?, ?, ?)
         ON CONFLICT(card_id, part) DO UPDATE SET value_json = excluded.value_json, revision = excluded.revision`,
      );
      let moved = false;
      const passed: CardDraftPassed = {};
      for (const [part, value] of partsOf(change)) {
        const now = byPart.get(part);
        if (now && now.revision > change.since) {
          if (part === WORDS) passed.words = true;
          else if (part === NOTES) passed.notes = true;
          else passed.answers = [...(passed.answers ?? []), part.slice(ANSWER.length)];
          continue;
        }
        if (now?.value_json === value) continue;
        write.run(cardId, part, value, revision);
        moved = true;
      }
      const draft = draftOf(cardId, card.lifecycle_id, moved ? this.rows(cardId) : held);
      if (
        draft.answers.length > CARD_MAX_ANSWERS ||
        cardAnswersBytes(draft.answers) > CARD_ANSWERS_MAX_BYTES
      )
        throw new DraftTooLarge();
      const answer = Object.keys(passed).length > 0 ? { draft, passed } : { draft };
      return moved ? { ...answer, moved: true } : answer;
    });
    let changed: ReturnType<typeof result>;
    try {
      changed = result();
    } catch (error) {
      if (error instanceof DraftTooLarge) return { refused: "too-large" };
      throw error;
    }
    if ("draft" in changed && push) {
      const { moved, ...answer } = changed;
      if (moved) this.push(answer.draft);
      return answer;
    }
    return changed;
  }

  private rows(cardId: string): Row[] {
    return this.db
      .prepare<[string], Row>(
        // i18n-exempt: SQL, never shown
        "SELECT card_id, part, value_json, revision FROM card_drafts WHERE card_id = ? ORDER BY part",
      )
      .all(cardId);
  }
}

/** Thrown inside the change's transaction so nothing it wrote stays. */
class DraftTooLarge extends Error {}
