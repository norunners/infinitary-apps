/**
 * Lane rows whose words a crewmate's conversation already holds from a turn
 * its provider failed (docs/inbox.md, "The honest retry"). A conversation
 * keeps a failed turn's input - Pi drops only the failed reply when it next
 * sends - so the retry leaves those words out and says the provider failed
 * an earlier turn instead (`PROVIDER_FAILED_RETRY_LINE`); rows that arrived
 * since go as usual.
 *
 * Held only for the conversation that heard them, by its session id: a
 * renewed conversation holds none of them, so they go there whole. Held in
 * memory only, past any runtime let go between turns: after a restart of
 * this app each held row goes once more, whole.
 */
export class HeldWords {
  private readonly held = new Map<string, { conversation: string; rows: Set<number> }>();

  /** The rows conversation `conversation` of task `taskId` holds. */
  of(taskId: string, conversation: string | undefined): ReadonlySet<number> {
    const held = this.held.get(taskId);
    return held && conversation !== undefined && held.conversation === conversation
      ? held.rows
      : new Set();
  }

  /**
   * The provider failed the turn that carried `inFlight`: the rows still
   * held from an earlier failure in this conversation stay held, and so do
   * those its session read in this turn (`input_read`). A row the session
   * never read, as a prompt that failed before the conversation took it,
   * holds nothing and goes whole.
   */
  afterFailure(
    taskId: string,
    conversation: string | undefined,
    inFlight: readonly number[],
    heard: ReadonlySet<number>,
  ): void {
    const before = this.of(taskId, conversation);
    // A row held from an earlier failure stays held even when this turn did not carry it: its own
    // backoff can keep it off a newer row's turn, and the conversation still holds its words.
    const rows = new Set([...before, ...inFlight.filter((id) => heard.has(id))]);
    if (conversation === undefined || rows.size === 0) this.held.delete(taskId);
    else this.held.set(taskId, { conversation, rows });
  }

  /** The turn that carried `rows` ended any other way: none of them is held any more. */
  release(taskId: string, rows: readonly number[]): void {
    const held = this.held.get(taskId);
    if (!held) return;
    for (const id of rows) held.rows.delete(id);
    if (held.rows.size === 0) this.held.delete(taskId);
  }
}
