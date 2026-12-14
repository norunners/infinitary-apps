import type { SelfSourceFacts } from "../selfSource/resolve";

/**
 * The app's own source facts for the first mate's context
 * (`self_source_facts`, docs/architecture.md "Self-source"). A read walks
 * every indexed file of the install, a few hundred milliseconds, so a
 * captain's message does not wait on it while the source's stamp
 * (`selfSourceStamp`) is the one the newest read was taken under: its turn
 * carries that read's facts, and a new read starts when the turn ends, for
 * the next one, so the walk never competes with the turn's own request.
 * With no read yet, a changed stamp or no stamp to compare, a turn waits for
 * a read.
 */
export class SourceFactsRead {
  private latest: { facts: SelfSourceFacts; stamp: string | undefined } | undefined;
  private started = 0;
  private kept = 0;
  /** A captain's turn carried the newest facts as they were: read again when it ends. */
  private due = false;

  constructor(
    private readonly read: (() => Promise<SelfSourceFacts>) | undefined,
    private readonly stamp?: () => string,
  ) {}

  /** Facts read now, waited for: an operational drain, which nobody is watching. */
  fresh(): Promise<SelfSourceFacts | undefined> {
    return this.read ? this.start(this.read) : Promise.resolve(undefined);
  }

  /** Facts for a captain's turn: the newest read's at once while its stamp holds, else a read's. */
  forCaptain(): Promise<SelfSourceFacts | undefined> {
    if (!this.read) return Promise.resolve(undefined);
    const latest = this.latest;
    if (!latest || latest.stamp === undefined || latest.stamp !== this.stamp?.())
      return this.start(this.read);
    this.due = true;
    return Promise.resolve(latest.facts);
  }

  /** A turn ended: the read a captain's turn put off starts now. */
  turnEnded(): void {
    if (!this.due || !this.read) return;
    this.due = false;
    void this.start(this.read);
  }

  private start(read: () => Promise<SelfSourceFacts>): Promise<SelfSourceFacts> {
    // Each caller walks on its own: a drain never waits behind a captain's
    // read still under way (INF-2373's order), and the read started last
    // keeps its facts, whichever finishes first.
    const started = ++this.started;
    // Taken before the walk, so a change during it shows at the next turn.
    const stamp = this.stamp?.();
    return read().then((facts) => {
      if (started >= this.kept) {
        this.kept = started;
        this.latest = { facts, stamp };
      }
      return facts;
    });
  }
}
