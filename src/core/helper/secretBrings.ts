import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { PlacedSecretBringAnswer, PlacedSecretBringInput } from "@shared/workSecrets";
import {
  boundFrom,
  type SecretBringCommand,
  type SecretBringRequest,
  type SecretBringStarted,
  type SecretBringStatus,
  validSecretBring,
} from "../secrets/bring";
import type { SourceOutput } from "../secrets/bringOutput";
import { type BringRead, readBrought } from "../secrets/bringRead";
import { bindSource } from "../secrets/bringSource";
import { SECRET_BRING_WORDS } from "../secrets/commandWords";
import {
  type PreparedRecipient,
  prepareRecipient,
  type RecipientFacts,
} from "../secrets/recipient";
import { SECRET_REQUEST_LIFETIME_MS } from "../secrets/requests";

/** How this computer reaches the home's brings for one task: the work request, nothing else. */
export type SecretBringsHome = (input: PlacedSecretBringInput) => Promise<PlacedSecretBringAnswer>;

export type SecretBringsThereOptions = {
  home: SecretBringsHome;
  /** The environment a source starts from; only the recipient's base variables are kept (`hostEnv`). */
  environment: () => NodeJS.ProcessEnv;
  log?: (line: string) => void;
  /** How long a source may run; the request lifetime by default. */
  lifetimeMs?: number;
  /**
   * This app's own folder for the private copies a program that gets kept
   * keys runs from, present only while the home lists
   * `secret-bring-uses-elsewhere`; absent, a bring with `uses` is refused.
   */
  keysRunsDir?: () => string | undefined;
};

/** A program bound here for kept keys, and the output its one run captured. */
type Unlock = { recipient: PreparedRecipient; output?: SourceOutput };

type Run = Extract<PlacedSecretBringAnswer, { run: unknown }>["run"];
type Delivered = Extract<PlacedSecretBringInput, { op: "deliver" }>["result"];

/**
 * A task's bring on a computer that runs work (docs/secrets.md, "Bringing
 * secrets from another tool"; INF-4718's plan, piece 4). The source is bound
 * here, where the other tool is; the home raises its own card naming this
 * computer. Once the captain presses, the home answers what to run and which
 * names to read, and this computer runs or reads the source the home's card
 * showed, checking every digest again, reads only those names through a pipe
 * into this process, and delivers them to the home once over the work route.
 * A program that gets kept keys (`uses`) is bound when the bring is asked, as
 * the home binds one, from private copies; the home's card and confirmation
 * decide it, and its keys arrive with that one run (`runWithKeys`).
 * Every buffer is filled with zeros, and no value is written to disk.
 */
export class SecretBringsThere implements Required<SecretBringCommand> {
  /** Brings this computer follows to their press, by the asker's id. */
  private readonly following = new Set<string>();
  /** The recipient each waiting bring with kept keys bound here, by the asker's id. */
  private readonly unlocks = new Map<string, Unlock>();
  private readonly lifetime: number;

  constructor(private readonly options: SecretBringsThereOptions) {
    this.lifetime = options.lifetimeMs ?? SECRET_REQUEST_LIFETIME_MS;
  }

  async bring(input: SecretBringRequest, cwd?: string): Promise<SecretBringStarted> {
    const copied: SecretBringRequest = structuredClone(input);
    if (!validSecretBring(copied)) throw new Error("Invalid bring.");
    const unavailable = (help: string): SecretBringStarted => ({
      bring: copied.id,
      state: "unavailable",
      help,
    });
    const keysDir = this.options.keysRunsDir?.();
    if (copied.from.uses && !keysDir) return unavailable(SECRET_BRING_WORDS.usesNotThere);
    const bound = await bindSource(copied.from.source, this.options.environment(), cwd).catch(
      () => "program" as const,
    );
    if (typeof bound === "string") return unavailable(SECRET_BRING_WORDS.refused[bound]);
    let unlock: Unlock | undefined;
    if (copied.from.uses && keysDir) {
      if (bound.kind !== "run") return unavailable(SECRET_BRING_WORDS.unlockUnavailable);
      unlock = await this.bindUnlock(bound.argv, bound.folder, copied.from.uses, keysDir);
      // The program the keys go to is the one the card shows.
      if (!unlock || !sameProgram(bound, unlock.recipient.facts)) {
        await unlock?.recipient.dispose().catch(() => undefined);
        return unavailable(SECRET_BRING_WORDS.unlockUnavailable);
      }
    }
    const { source: _source, uses: _uses, ...from } = copied.from;
    let answer: PlacedSecretBringAnswer;
    try {
      answer = await this.options.home({
        op: "bring",
        id: copied.id,
        reason: copied.reason,
        from,
        source: bound,
        ...(unlock ? { unlock: unlock.recipient.facts } : {}),
      });
    } catch (error) {
      await unlock?.recipient.dispose().catch(() => undefined);
      throw error;
    }
    if (!("bring" in answer)) {
      await unlock?.recipient.dispose().catch(() => undefined);
      throw new Error("The home answered a bring with something else.");
    }
    // A bring already waiting here keeps the recipient its card was made from,
    // or none: a press on that card must not find one bound for another ask.
    if (unlock && (answer.bring.state !== "waiting" || this.following.has(copied.id)))
      await unlock.recipient.dispose().catch(() => undefined);
    else if (unlock) this.unlocks.set(copied.id, unlock);
    if (answer.bring.state === "waiting") this.follow(copied.id);
    return answer.bring;
  }

  /**
   * Binds the program that gets kept keys as a bring at the home binds it
   * (`prepareBringProgram`): from private copies, its output captured into
   * this process, and no file argument.
   */
  private async bindUnlock(
    argv: string[],
    folder: string,
    uses: Record<string, string>,
    dir: string,
  ): Promise<Unlock | undefined> {
    const runDir = join(dir, `bring-${randomUUID()}`);
    const unlock: Partial<Unlock> = {};
    const recipient = await prepareRecipient(
      { argv, cwd: folder, env: uses },
      runDir,
      this.options.environment().PATH ?? "",
      {
        limitMs: this.lifetime,
        authorized: () => true,
        receive: (output) => {
          unlock.output = output;
        },
      },
    ).catch(() => undefined);
    if (!recipient || "refused" in recipient) {
      await rm(runDir, { recursive: true, force: true });
      return undefined;
    }
    unlock.recipient = recipient;
    return unlock as Unlock;
  }

  async bringStatus(id: string): Promise<SecretBringStatus | undefined> {
    const answer = await this.options.home({ op: "status", id });
    return "status" in answer ? (answer.status ?? undefined) : undefined;
  }

  async cancelBring(id: string): Promise<boolean> {
    const answer = await this.options.home({ op: "cancel", id });
    return "withdrawn" in answer && answer.withdrawn;
  }

  /** Waits for the captain's press on the home, then runs and delivers, until the bring ends. */
  private follow(id: string): void {
    if (this.following.has(id)) return;
    this.following.add(id);
    void (async () => {
      const ran = new Set<string>();
      try {
        for (;;) {
          const answer = await this.options.home({ op: "next", id });
          if ("over" in answer) return;
          if (!("run" in answer) || ran.has(answer.run.run)) continue;
          ran.add(answer.run.run);
          const unlock = this.unlocks.get(id);
          // A program bound for kept keys runs only with them, only for the
          // card it was bound for, and nothing else runs for it.
          const result: Delivered =
            unlock || answer.run.keys
              ? unlock && answer.run.keys && sameProgram(answer.run.source, unlock.recipient.facts)
                ? await this.runWithKeys(answer.run, answer.run.keys, unlock)
                : { ended: "changed" }
              : await this.read(answer.run);
          await this.options.home({ op: "deliver", id, run: answer.run.run, result });
        }
      } catch {
        // The home was not reached: its press ends the bring when no delivery arrives.
        // i18n-exempt: a log line, never shown
        this.options.log?.("a Secrets bring could not reach the home");
      } finally {
        this.following.delete(id);
        const unlock = this.unlocks.get(id);
        this.unlocks.delete(id);
        await unlock?.recipient.dispose().catch(() => undefined);
      }
    })();
  }

  /**
   * Starts the program bound here with the kept keys the home handed for
   * this one run, from its private copies after checking every digest again,
   * and reads only the names asked for from what it printed. The key buffers
   * are filled with zeros once it started; the base64 strings cannot be.
   */
  private async runWithKeys(
    run: Run,
    keys: Record<string, string>,
    unlock: Unlock,
  ): Promise<Delivered> {
    const values = Object.fromEntries(
      Object.entries(keys).map(([name, value]) => [name, Buffer.from(value, "base64")]),
    );
    let launched: Awaited<ReturnType<PreparedRecipient["launch"]>> | "failed";
    try {
      launched = await unlock.recipient
        .launch(values, this.options.environment(), () => true)
        .catch(() => "failed" as const);
    } finally {
      for (const value of Object.values(values)) value.fill(0);
    }
    const output = unlock.output;
    unlock.output = undefined;
    if (launched === "changed" || output === undefined || output === "changed") {
      if (typeof output === "object" && "output" in output) output.output.fill(0);
      return launched === "changed" || output === "changed" ? { ended: "changed" } : { failed: {} };
    }
    const read = await readBrought(
      boundFrom(run.source),
      this.options.environment(),
      this.lifetime,
      { reads: run.reads, ...(run.trim ? { trim: run.trim } : {}), names: run.names },
      output,
    ).catch(() => ({ failed: {} }) as const);
    return encoded(read);
  }

  /**
   * Runs or reads the source the home's card showed, once, and encodes only
   * the names the home asked for. The base64 strings cannot be filled with
   * zeros; every buffer behind them is.
   */
  private async read(run: Run): Promise<Delivered> {
    const read = await readBrought(
      boundFrom(run.source),
      this.options.environment(),
      this.lifetime,
      {
        reads: run.reads,
        ...(run.trim ? { trim: run.trim } : {}),
        names: run.names,
      },
    ).catch(() => ({ failed: {} }) as const);
    return encoded(read);
  }
}

/**
 * Whether the recipient bound here is the program a card's source names, as
 * the home compares them (`prepareBringUnlock`).
 */
function sameProgram(source: Run["source"], facts: RecipientFacts): boolean {
  return (
    source.kind === "run" &&
    facts.executable.path === source.program.path &&
    facts.executable.sha256 === source.program.sha256 &&
    facts.interpreter?.path === source.interpreter?.path &&
    facts.interpreter?.sha256 === source.interpreter?.sha256 &&
    facts.interpreter?.arg === source.interpreter?.arg &&
    facts.cwd === source.folder &&
    facts.argv.length === source.argv.length &&
    facts.argv.every((arg, index) => arg === source.argv[index])
  );
}

/** A read as it crosses: each value in base64, its buffer filled with zeros. */
function encoded(read: BringRead): Delivered {
  if (!("values" in read)) return read;
  const values: Extract<Delivered, { values: unknown }>["values"] = {};
  for (const [name, value] of read.values) {
    if (Buffer.isBuffer(value)) {
      values[name] = { value: value.toString("base64") };
      value.fill(0);
    } else values[name] = { cannot: value };
  }
  return { values };
}
