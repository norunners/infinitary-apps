import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { OtlpSignal } from "./usageReportFormats";

/** How long a batch waits for the collector before it is dropped. */
export const SPOOL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The most the waiting batches take on disk together; the oldest go first past it. */
export const SPOOL_MAX_BYTES = 100 * 1024 * 1024;

/** How a collector answered one batch, as the spool acts on it. */
export type SpoolAnswer = "accepted" | "refused" | "unreachable";

/**
 * In a row, refusals that end a pass: a collector refusing every batch, such
 * as for a token gone stale, is not asked for each of them on every pass.
 * A batch it refused waits behind every batch it has not refused yet, so
 * batches it will never take do not hold the rest back.
 */
const REFUSALS_PER_PASS = 3;

const SIGNALS: readonly OtlpSignal[] = ["logs", "metrics", "traces"];
const DROPPED_FILE = "dropped.json";

type Entry = { name: string; signal: OtlpSignal; at: number; seq: number; bytes: number };

/**
 * The batches waiting for the managed collector (docs/usage-report.md,
 * "Kept until the collector takes it"), one file each in `dir`, kept until
 * the collector accepts them, for at most `SPOOL_MAX_AGE_MS` and
 * `SPOOL_MAX_BYTES` together, the oldest dropped first. It is the folder's
 * one writer; each computer that sends has its own folder, so a batch is
 * only ever sent from one place.
 *
 * A batch is written whole under a temporary name and renamed into place,
 * so a run that stops mid-write leaves no half batch; it is removed only
 * once the collector accepted it, so a batch is sent again only when a run
 * stopped between the collector's answer and the removal.
 */
export class ManagedSpool {
  private entries: Entry[] = [];
  private seq = 0;
  private dropped = 0;
  /** The batches a collector refused since this run began, by `seq`: each later pass sends them last. */
  private readonly refused = new Set<number>();
  private draining: Promise<SpoolAnswer | "empty"> | undefined;

  constructor(
    private readonly dir: string,
    private readonly options: {
      now?: () => number;
      maxAgeMs?: number;
      maxBytes?: number;
      log?: (line: string) => void;
    } = {},
  ) {
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      for (const name of readdirSync(dir)) {
        if (name.startsWith(".")) {
          rmSync(join(dir, name), { force: true });
          continue;
        }
        const entry = entryOf(name, () => statSync(join(dir, name)).size);
        if (entry) this.entries.push(entry);
      }
      this.entries.sort((a, b) => a.name.localeCompare(b.name));
      // Names go on from the highest kept, so a clock set back since the last
      // run never names a new batch as one still waiting and writes over it.
      this.seq = Math.max(0, ...this.entries.map((entry) => entry.seq));
      this.dropped = readDropped(join(dir, DROPPED_FILE));
    } catch (caught) {
      // i18n-exempt: a log line, never shown to a person
      this.log(`the kept batches could not be read (${reasonOf(caught)})`);
    }
    this.trim();
  }

  /** Batches waiting, the heartbeat's count. */
  waiting(): number {
    this.trim();
    return this.entries.length;
  }

  /** Keeps one signal's body until the collector accepts it. */
  put(signal: OtlpSignal, body: unknown): void {
    const at = this.now();
    this.seq += 1;
    const name = `${String(at).padStart(15, "0")}-${String(this.seq).padStart(9, "0")}-${signal}.json`;
    const text = JSON.stringify(body);
    try {
      const temp = join(this.dir, `.${name}.tmp`);
      writeFileSync(temp, text, { mode: 0o600 });
      renameSync(temp, join(this.dir, name));
    } catch (caught) {
      // i18n-exempt: a log line, never shown to a person
      this.log(`a ${signal} batch could not be kept (${reasonOf(caught)}); dropped`);
      this.addDropped(1);
      return;
    }
    this.entries.push({ name, signal, at, seq: this.seq, bytes: Buffer.byteLength(text) });
    this.trim();
  }

  /**
   * Sends what waits, oldest first, one batch at a time, removing each the
   * collector accepted; a batch it refused before goes after every batch it
   * did not. A collector out of reach ends the pass; a refusal keeps that
   * batch and goes on to the next, up to `REFUSALS_PER_PASS` in a row. One
   * pass runs at a time: a call during one waits for it. Answers `accepted`
   * when the collector took any batch and the pass did not end out of reach,
   * since a batch it refused before is sent last and would otherwise make a
   * pass that got through read as failed; else how its last send went, or
   * `empty` when nothing was sent.
   */
  drain(
    send: (signal: OtlpSignal, body: string) => Promise<SpoolAnswer>,
  ): Promise<SpoolAnswer | "empty"> {
    this.draining ??= this.pass(send).finally(() => {
      this.draining = undefined;
    });
    return this.draining;
  }

  /** The pass running now, if one is; it sends only what waited when it began. */
  running(): Promise<SpoolAnswer | "empty"> | undefined {
    return this.draining;
  }

  /** The batches dropped since the count was last taken, and zero from now. */
  takeDropped(): number {
    const count = this.dropped;
    if (count > 0) this.setDropped(0);
    return count;
  }

  private async pass(
    send: (signal: OtlpSignal, body: string) => Promise<SpoolAnswer>,
  ): Promise<SpoolAnswer | "empty"> {
    this.trim();
    let last: SpoolAnswer | "empty" = "empty";
    let refusals = 0;
    let took = false;
    const order = [
      ...this.entries.filter((entry) => !this.refused.has(entry.seq)),
      ...this.entries.filter((entry) => this.refused.has(entry.seq)),
    ];
    for (const entry of order) {
      if (!this.entries.includes(entry)) continue;
      let body: string;
      try {
        body = readFileSync(join(this.dir, entry.name), "utf8");
      } catch (caught) {
        // i18n-exempt: a log line, never shown to a person
        this.log(`a kept ${entry.signal} batch could not be read (${reasonOf(caught)}); dropped`);
        this.remove(entry);
        this.addDropped(1);
        continue;
      }
      last = await send(entry.signal, body);
      if (last === "accepted") {
        this.remove(entry);
        refusals = 0;
        took = true;
        continue;
      }
      if (last === "unreachable") break;
      this.refused.add(entry.seq);
      refusals += 1;
      if (refusals >= REFUSALS_PER_PASS) break;
    }
    return took && last !== "unreachable" ? "accepted" : last;
  }

  /** Drops what is past its age, then the oldest while the rest are over the size. */
  private trim(): void {
    const oldest = this.now() - (this.options.maxAgeMs ?? SPOOL_MAX_AGE_MS);
    const maxBytes = this.options.maxBytes ?? SPOOL_MAX_BYTES;
    let total = this.entries.reduce((sum, entry) => sum + entry.bytes, 0);
    let count = 0;
    for (const entry of [...this.entries]) {
      if (entry.at >= oldest && total <= maxBytes) break;
      this.remove(entry);
      total -= entry.bytes;
      count += 1;
    }
    if (count > 0) {
      // i18n-exempt: a log line, never shown to a person
      this.log(`${count} kept batches dropped, the oldest first, past 7 days or 100 MB`);
      this.addDropped(count);
    }
  }

  private remove(entry: Entry): void {
    this.entries = this.entries.filter((held) => held !== entry);
    this.refused.delete(entry.seq);
    try {
      rmSync(join(this.dir, entry.name), { force: true });
    } catch (caught) {
      // i18n-exempt: a log line, never shown to a person
      this.log(`a sent batch could not be removed (${reasonOf(caught)})`);
    }
  }

  private addDropped(count: number): void {
    this.setDropped(this.dropped + count);
  }

  private setDropped(count: number): void {
    this.dropped = count;
    try {
      const temp = join(this.dir, `.${DROPPED_FILE}.tmp`);
      writeFileSync(temp, JSON.stringify({ dropped: count }), { mode: 0o600 });
      renameSync(temp, join(this.dir, DROPPED_FILE));
    } catch (caught) {
      // i18n-exempt: a log line, never shown to a person
      this.log(`the dropped count could not be kept (${reasonOf(caught)})`);
    }
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private log(line: string): void {
    // i18n-exempt: a log line, never shown to a person
    (this.options.log ?? ((text) => console.warn(`[usage report] ${text}`)))(line);
  }
}

/** A kept batch's file name, `<at>-<seq>-<signal>.json`, read back; any other name is not a batch. */
function entryOf(name: string, size: () => number): Entry | null {
  const match = /^(\d{15})-(\d{9})-(logs|metrics|traces)\.json$/.exec(name);
  if (!match) return null;
  const signal = match[3] as OtlpSignal;
  if (!SIGNALS.includes(signal)) return null;
  return { name, signal, at: Number(match[1]), seq: Number(match[2]), bytes: size() };
}

function readDropped(path: string): number {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    const count =
      parsed && typeof parsed === "object" ? (parsed as { dropped?: unknown }).dropped : undefined;
    return typeof count === "number" && Number.isInteger(count) && count > 0 ? count : 0;
  } catch {
    return 0;
  }
}

function reasonOf(caught: unknown): string {
  return (
    (caught as NodeJS.ErrnoException)?.code ?? (caught instanceof Error ? caught.name : "error")
  );
}
