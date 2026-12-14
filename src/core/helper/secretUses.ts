import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  PlacedSecretAskAnswer,
  PlacedSecretAskInput,
  PlacedSecretTakeAnswer,
  PlacedSecretUseAnswer,
  PlacedSecretUseInput,
} from "@shared/workSecrets";
import {
  type SecretAskAnswer,
  type SecretAskInput,
  type SecretAskStatus,
  validSecretAsk,
} from "../secrets/asks";
import type { SecretBringCommand } from "../secrets/bring";
import { canonical } from "../secrets/custody";
import {
  type LaunchResult,
  type PreparedRecipient,
  prepareRecipient,
  type RecipientFacts,
} from "../secrets/recipient";
import {
  type Injection,
  inputDigest,
  oneOperation,
  type SecretReference,
  type SecretsCommand,
  type UseCheck,
  type UseCheckInput,
  type UseReceipt,
  validInjection,
} from "../secrets/requests";
import { type SecretBringsHome, SecretBringsThere } from "./secretBrings";

/** How this computer reaches the home's Secrets for one task: the work requests, nothing else. */
export type SecretUsesHome = {
  list(): Promise<SecretReference[]>;
  use(input: PlacedSecretUseInput): Promise<PlacedSecretUseAnswer>;
  take(request: string): Promise<PlacedSecretTakeAnswer>;
};

/** How this computer asks the home to keep a secret for one task: the work request, nothing else. */
export type SecretAsksHome = (input: PlacedSecretAskInput) => Promise<PlacedSecretAskAnswer>;

export type SecretUsesThereOptions = {
  home: SecretUsesHome;
  /** This app's own folder for the private copies each run binds, never a task's folder. */
  runsDir: string;
  /** The environment a recipient keeps its few variables from (`hostEnv`). */
  environment: () => NodeJS.ProcessEnv;
  log?: (line: string) => void;
  /**
   * Where this task's receipts are kept on this computer's disk, never a
   * value (`PlacedTasks.secretReceipts`), so they outlive a restart here.
   */
  kept?: { read(): UseReceipt[]; write(receipts: UseReceipt[]): void };
};

type Ended = Extract<PlacedSecretUseInput, { op: "ended" }>["result"];

/**
 * A task's Secrets command on a computer that runs work (docs/secrets.md, "On
 * a computer that runs work"). The program, its interpreter and its file
 * arguments are bound here, where they run; the home checks the secrets,
 * meets the saved decisions, raises the approval and journals the use. Once
 * the use starts, the home hands its values here once, and the program starts
 * from this run's private copies with them in its environment; how it ended
 * goes back to the home. No value is written to disk or kept after the start.
 * A run the task's allowance covers (`inPlace` in the home's answer) is bound
 * again in place and starts where it is, so a script finds the files beside
 * it (docs/secrets.md, "Allow for this task").
 */
export class SecretUsesThere implements SecretsCommand {
  private readonly receiptsSeen = new Map<string, UseReceipt>();
  /** Each intent's input digest and its first answer, so asking again answers the same use. */
  private readonly intents = new Map<string, { digest: string; receipt: Promise<UseReceipt> }>();
  /** The recipient each use bound here, until the use ends. */
  private readonly running = new Map<string, PreparedRecipient>();

  /**
   * Asks the home to keep a secret for this task (docs/secrets.md, "Asking to
   * keep a secret"), present only while the home says it takes asks from here:
   * the home raises its own card, and whether it was kept reaches the task's
   * inbox there once. No value crosses either way.
   */
  ask?: (input: SecretAskInput) => Promise<SecretAskAnswer>;
  /** Withdraws this task's waiting ask by its id; false when none waits. */
  cancelAsk?: (id: string) => Promise<boolean>;
  /** Reads this task's ask by its id, present only while the home answers it (`secret-ask-status`). */
  askStatus?: (id: string) => Promise<SecretAskStatus | undefined>;

  /**
   * Brings secrets from another tool here into the home's Secrets
   * (docs/secrets.md, "Bringing secrets from another tool"), present only
   * while the home says it takes brings from here.
   */
  bring?: SecretBringCommand["bring"];
  bringStatus?: SecretBringCommand["bringStatus"];
  cancelBring?: SecretBringCommand["cancelBring"];
  /** The home's brings for this task while it takes them; one follower, so a press runs once. */
  private bringsHome: SecretBringsHome | undefined;
  private bringsTakeKeys = false;
  private brings: SecretBringsThere | undefined;

  constructor(private readonly options: SecretUsesThereOptions) {
    // Nothing in this process follows a use asked before it started.
    for (const receipt of options.kept?.read() ?? [])
      this.receiptsSeen.set(receipt.request, afterRestart(receipt));
  }

  /**
   * The home takes brings from here, or no longer does (a conversation opened
   * again without them). `takesKeys` says whether it lists
   * `secret-bring-uses-elsewhere`, so a bring may hand kept keys to a program here.
   */
  offerBrings(home: SecretBringsHome | undefined, takesKeys = false): void {
    this.bringsHome = home;
    this.bringsTakeKeys = takesKeys;
    if (!home) {
      this.bring = undefined;
      this.bringStatus = undefined;
      this.cancelBring = undefined;
      return;
    }
    const brings =
      this.brings ??
      new SecretBringsThere({
        home: (input) => {
          if (!this.bringsHome) throw new Error("The home no longer takes brings from here.");
          return this.bringsHome(input);
        },
        environment: this.options.environment,
        keysRunsDir: () => (this.bringsTakeKeys ? this.options.runsDir : undefined),
        ...(this.options.log ? { log: this.options.log } : {}),
      });
    this.brings = brings;
    this.bring = (input, cwd) => brings.bring(input, cwd);
    this.bringStatus = (id) => brings.bringStatus(id);
    this.cancelBring = (id) => brings.cancelBring(id);
  }

  /**
   * The home takes asks from here, or no longer does (a conversation opened
   * again without them). `takesHow` says whether it draws an ask's how-to
   * (`secret-ask-how.md`): an older home gets the ask without it, and the
   * asker hears so. `takesStatus` says whether it answers a status read
   * (`secret-ask-status.md`).
   */
  offerAsks(home: SecretAsksHome | undefined, takesHow = false, takesStatus = false): void {
    if (!home) {
      this.ask = undefined;
      this.cancelAsk = undefined;
      this.askStatus = undefined;
      return;
    }
    this.ask = async (input) => {
      const copied: SecretAskInput = structuredClone(input);
      if (!validSecretAsk(copied)) throw new Error("Invalid ask.");
      const { how, ...rest } = copied;
      const dropped = how !== undefined && !takesHow;
      const answer = await home({ op: "ask", ...(dropped ? rest : copied) });
      if (!("ask" in answer)) throw new Error("The home answered an ask with something else.");
      return dropped && answer.ask.state === "waiting"
        ? { ...answer.ask, without: "how" }
        : answer.ask;
    };
    this.cancelAsk = async (id) => {
      const answer = await home({ op: "cancel", id });
      return "withdrawn" in answer && answer.withdrawn;
    };
    this.askStatus = takesStatus
      ? async (id) => {
          const answer = await home({ op: "status", id });
          if (!("status" in answer))
            throw new Error("The home answered a status with something else.");
          return answer.status ?? undefined;
        }
      : undefined;
  }

  list(): Promise<SecretReference[]> {
    return this.options.home.list();
  }

  receipts(): UseReceipt[] {
    return [...this.receiptsSeen.values()].map((receipt) => ({ ...receipt }));
  }

  /** The same checks a request meets, here and at the home, with nothing recorded, approved or run. */
  async check(input: UseCheckInput): Promise<UseCheck> {
    const copied: UseCheckInput = structuredClone(input);
    if (!validInjection({ ...copied, id: "check", reason: "Check before asking" }))
      throw new Error("Invalid check request.");
    if (!copied.cwd) return { problem: "folder" };
    const runDir = join(this.options.runsDir, `check-${randomUUID()}`);
    try {
      const recipient = await this.bind(copied, runDir);
      if (!recipient) return { problem: "unavailable" };
      if ("refused" in recipient) return { problem: recipient.refused };
      const { facts } = recipient;
      const answer = await this.options.home.use({ op: "check", facts });
      if (!("check" in answer)) return { problem: "unavailable" };
      if ("problem" in answer.check) return { problem: answer.check.problem };
      return {
        decision: answer.check.decision,
        program: facts.executable.path,
        ...(facts.interpreter ? { interpreter: facts.interpreter.path } : {}),
        files: facts.inputs.map((file) => file.path),
        folder: facts.cwd,
      };
    } catch {
      // An answer's text may name what it could not reach; none crosses here.
      return { problem: "unavailable" };
    } finally {
      await rm(runDir, { recursive: true, force: true });
    }
  }

  async inject(input: Injection): Promise<UseReceipt> {
    // Copy before awaiting: the requesting program cannot change what is asked.
    const copied: Injection = structuredClone(input);
    if (!validInjection(copied)) throw new Error("Invalid injection request.");
    const digest = inputDigest(copied);
    const known = this.intents.get(copied.id);
    if (known) {
      oneOperation(known.digest === digest);
      const receipt = await known.receipt;
      return this.receiptsSeen.get(receipt.request) ?? receipt;
    }
    const asked = this.askHome(copied);
    this.intents.set(copied.id, { digest, receipt: asked });
    // A use that could not be asked may be asked again under the same intent.
    asked.catch(() => this.intents.delete(copied.id));
    return asked;
  }

  /**
   * The home's receipt, or this task's kept one when the home no longer
   * knows the use as this task's here (either side started again since),
   * read as the home's journal reads a use a restart cut off.
   */
  async status(request: string): Promise<UseReceipt | undefined> {
    const answer = await this.options.home.use({ op: "status", request });
    const receipt = this.seen("receipt" in answer ? answer.receipt : null);
    if (receipt) return receipt;
    const kept = this.receiptsSeen.get(request);
    if (!kept || this.running.has(request)) return kept ? { ...kept } : undefined;
    return this.seen(afterRestart(kept));
  }

  async cancel(request: string): Promise<UseReceipt | undefined> {
    const answer = await this.options.home.use({ op: "cancel", request });
    return this.seen("receipt" in answer ? answer.receipt : null);
  }

  private async askHome(input: Injection): Promise<UseReceipt> {
    if (!input.cwd) return { request: input.id, state: "unavailable" };
    const runDir = join(this.options.runsDir, randomUUID());
    const recipient = await this.bind(input, runDir).catch(() => undefined);
    if (!recipient || "refused" in recipient) {
      await rm(runDir, { recursive: true, force: true });
      return { request: input.id, state: "unavailable" };
    }
    let answer: PlacedSecretUseAnswer;
    try {
      answer = await this.options.home.use({
        op: "inject",
        id: input.id,
        reason: input.reason,
        facts: recipient.facts,
      });
    } catch (error) {
      await recipient.dispose().catch(() => undefined);
      throw error;
    }
    const receipt = this.seen("receipt" in answer ? answer.receipt : null) ?? {
      request: input.id,
      state: "unavailable" as const,
    };
    if (
      (receipt.state !== "waiting" && receipt.state !== "executing") ||
      this.running.has(receipt.request)
    ) {
      await recipient.dispose().catch(() => undefined);
      return receipt;
    }
    let bound = recipient;
    if ("inPlace" in answer && answer.inPlace) {
      bound = await this.bindInPlace(input, recipient.facts);
      await recipient.dispose().catch(() => undefined);
    }
    this.running.set(receipt.request, bound);
    void this.follow(receipt.request, bound);
    return receipt;
  }

  /**
   * The same run bound again in place, for a run the task's allowance covers:
   * the program, or a script's interpreter, is bound by digest and checked
   * again right before it starts, while the script and file arguments are
   * read where they are. Its facts must be the ones the home covered; any
   * difference, or a run that no longer binds, starts nothing and ends as
   * changed.
   */
  private async bindInPlace(input: Injection, sent: RecipientFacts): Promise<PreparedRecipient> {
    const runDir = join(this.options.runsDir, randomUUID());
    const placed = await prepareRecipient(
      { argv: input.argv, cwd: input.cwd ?? "", env: input.env },
      runDir,
      this.options.environment().PATH ?? "",
      undefined,
      true,
    ).catch(() => undefined);
    if (placed && !("refused" in placed) && canonical(placed.facts) === canonical(sent))
      return placed;
    if (placed && !("refused" in placed)) await placed.dispose().catch(() => undefined);
    await rm(runDir, { recursive: true, force: true });
    return {
      facts: sent,
      operation: "",
      operations: [],
      check: async () => false,
      launch: async () => "changed",
      dispose: async () => {},
    };
  }

  /**
   * Take the use's values once the home starts it, start the program with
   * them, and tell the home how it ended; or end here with the state the use
   * reached without them.
   */
  private async follow(request: string, recipient: PreparedRecipient): Promise<void> {
    try {
      const taken = await this.options.home.take(request);
      if ("state" in taken) {
        // Values another ask already took may have reached a program: unknown.
        if (taken.state === "taken") await this.end(request, { outcome: "lost" });
        else this.seen({ request, state: taken.state });
        return;
      }
      const values = Object.fromEntries(
        Object.entries(taken.values).map(([name, value]) => [name, Buffer.from(value, "base64")]),
      );
      this.seen({ request, state: "executing" });
      let ended: Ended;
      try {
        // The home checked the saved decisions as it handed the values over.
        const result: LaunchResult = await recipient.launch(
          values,
          this.options.environment(),
          () => true,
        );
        ended = result === "changed" || result === "undeliverable" ? { outcome: result } : result;
      } catch {
        ended = { outcome: "failed" };
      } finally {
        for (const value of Object.values(values)) value.fill(0);
      }
      await this.end(request, ended);
    } catch {
      // The home was not reached: it ends the use itself when no take arrives.
      this.options.log?.("a Secrets use's values did not arrive from the home");
    } finally {
      this.running.delete(request);
      await recipient.dispose().catch(() => undefined);
      await this.status(request).catch(() => undefined);
    }
  }

  private async end(request: string, result: Ended): Promise<void> {
    await this.options.home.use({ op: "ended", request, result });
  }

  private bind(input: UseCheckInput, runDir: string) {
    return prepareRecipient(
      { argv: input.argv, cwd: input.cwd ?? "", env: input.env },
      runDir,
      this.options.environment().PATH ?? "",
    );
  }

  private seen(receipt: UseReceipt | null): UseReceipt | undefined {
    if (!receipt) return undefined;
    const kept = { ...receipt };
    this.receiptsSeen.set(kept.request, kept);
    try {
      this.options.kept?.write(this.receipts());
    } catch {
      // The receipt still answers from memory; only a restart here forgets it.
      // i18n-exempt: a log line, never shown
      this.options.log?.("a Secrets receipt could not be kept on disk");
    }
    return { ...kept };
  }
}

/**
 * A receipt no process here follows any more, as the home's journal reads a
 * use a restart cut off (docs/secrets.md, "Journal and reconciliation"): one
 * still waiting is `invalidated`, and one executing is `unknown`, since its
 * program may have run.
 */
function afterRestart(receipt: UseReceipt): UseReceipt {
  if (receipt.state === "waiting") return { ...receipt, state: "invalidated" };
  if (receipt.state === "executing") return { ...receipt, state: "unknown" };
  return { ...receipt };
}
