import { type AskedVersion, asksTheSame } from "@shared/quietRevision";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";

type Released = { id: string; seq: number; offer_id: string | null };

/**
 * Which released updates of a card are quiet (INF-11335, docs/card-threads.md
 * "A quiet revision"): an update whose decision asks what the update released
 * just before it on its lifecycle asked (`asksTheSame`), with nothing but the
 * app's own lines written in the thread between them. It only reads
 * `card_observations`, whose one writer is `CardStore`.
 */
export class QuietUpdates {
  /**
   * By update: the position of the first update of the quiet run it ends.
   * Observations are only ever added, and a run is read from rows written
   * before its last update, so a start, once read, is kept.
   */
  private readonly starts = new Map<string, number>();

  constructor(
    private readonly db: AppDatabase,
    private readonly offerOf: (cardId: string, offerId: string) => AskedVersion | undefined,
    private readonly seen: (cardId: string, lifecycleId: string, updateId: string) => boolean,
  ) {}

  /** Whether the captain saw this update or any update of the quiet run it ends. */
  read(cardId: string, lifecycleId: string, updateId: string): boolean {
    return this.through(cardId, lifecycleId, updateId).some((id) =>
      this.seen(cardId, lifecycleId, id),
    );
  }

  /** The updates a sighting reads this one through: the quiet run it ends, newest first. */
  through(cardId: string, lifecycleId: string, updateId: string): string[] {
    const update = this.released(cardId, lifecycleId, updateId);
    if (!update) return [updateId];
    const from = this.start(cardId, lifecycleId, update);
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown
      `SELECT id FROM card_observations
        WHERE card_id = ? AND lifecycle_id = ? AND kind = 'availability'
          AND json_extract(payload_json, '$.state') = 'available' AND seq BETWEEN ? AND ?
        ORDER BY seq DESC`,
    ).all(cardId, lifecycleId, from, update.seq) as { id: string }[];
    return rows.map((row) => row.id);
  }

  /**
   * Whether releasing `version` now would be quiet after the lifecycle's last
   * released update: what keeps a card the captain put aside where they put it.
   */
  next(cardId: string, lifecycleId: string, version: AskedVersion): boolean {
    const last = this.before(cardId, lifecycleId, Number.MAX_SAFE_INTEGER);
    const was = last?.offer_id ? this.offerOf(cardId, last.offer_id) : undefined;
    return (
      last !== undefined &&
      was !== undefined &&
      asksTheSame(was, version) &&
      !this.linesBetween(cardId, last.seq, Number.MAX_SAFE_INTEGER)
    );
  }

  /** Where the quiet run `update` ends begins, walking back to a known start. */
  private start(cardId: string, lifecycleId: string, update: Released): number {
    const walked: string[] = [];
    let current = update;
    let from = this.starts.get(current.id);
    while (from === undefined) {
      walked.push(current.id);
      const before = this.before(cardId, lifecycleId, current.seq);
      if (!before || !this.quietPair(cardId, before, current)) from = current.seq;
      else {
        current = before;
        from = this.starts.get(current.id);
      }
    }
    for (const id of walked) this.starts.set(id, from);
    return from;
  }

  private quietPair(cardId: string, before: Released, after: Released): boolean {
    if (!before.offer_id || !after.offer_id) return false;
    if (this.linesBetween(cardId, before.seq, after.seq)) return false;
    const was = this.offerOf(cardId, before.offer_id);
    const now = this.offerOf(cardId, after.offer_id);
    return was !== undefined && now !== undefined && asksTheSame(was, now);
  }

  private released(cardId: string, lifecycleId: string, updateId: string): Released | undefined {
    return prepared(
      this.db,
      // i18n-exempt: SQL, never shown
      `SELECT id, seq, offer_id FROM card_observations
        WHERE id = ? AND card_id = ? AND lifecycle_id = ? AND kind = 'availability'`,
    ).get(updateId, cardId, lifecycleId) as Released | undefined;
  }

  /** The update released last on the lifecycle before position `seq`. */
  private before(cardId: string, lifecycleId: string, seq: number): Released | undefined {
    return prepared(
      this.db,
      // i18n-exempt: SQL, never shown
      `SELECT id, seq, offer_id FROM card_observations
        WHERE card_id = ? AND lifecycle_id = ? AND kind = 'availability'
          AND json_extract(payload_json, '$.state') = 'available' AND seq < ?
        ORDER BY seq DESC LIMIT 1`,
    ).get(cardId, lifecycleId, seq) as Released | undefined;
  }

  /** Whether anyone but the app wrote in the card's thread between two positions. */
  private linesBetween(cardId: string, from: number, to: number): boolean {
    return (
      prepared(
        this.db,
        // i18n-exempt: SQL, never shown
        `SELECT 1 FROM card_observations
          WHERE card_id = ? AND kind = 'message_ref' AND seq > ? AND seq < ?
            AND json_extract(payload_json, '$.who') <> 'host'
          LIMIT 1`,
      ).get(cardId, from, to) !== undefined
    );
  }
}
