import { createHash, randomUUID } from "node:crypto";
import type { SecretAskAnswer, SecretAskInput, SecretAskStatus } from "./asks";
import { type BrokeredUse, brokerInputDigest, validBrokeredUse } from "./brokers";
import { keepsHostVariable, type LaunchResult, type RecipientFacts } from "./recipient";

/** Metadata only. Values never cross this contract. Task labels are not authority (INF-1093). */
/** One listed secret: metadata only, with the captain's environment label when it has one. */
export type SecretReference = { ref: string; label: string; version: string; environment?: string };
export type Injection = {
  id: string;
  reason: string;
  env: Record<string, string>;
  argv: string[];
  /** The folder relative arguments resolve from: context the backend binds, never authority. */
  cwd?: string;
};
export type UseState =
  | "waiting"
  | "executing"
  | "completed"
  | "denied"
  | "cancelled"
  | "expired"
  | "invalidated"
  | "unavailable"
  | "unknown";
/**
 * A use's receipt. `reason` says why an unavailable use asked nothing when
 * that is a typed fact: no allow can be carried out where Secrets is kept
 * (docs/secrets.md, "On a computer that cannot confirm you").
 */
export type UseReceipt = {
  request: string;
  state: UseState;
  exitCode?: number;
  reason?: UseRefused["refused"];
};

/** What the crew's pre-check reads: an injection's run, before it is asked with a reason. */
export type UseCheckInput = Pick<Injection, "argv" | "env" | "cwd">;
/**
 * Which check a run failed, as a typed fact (docs/secrets.md, "The crew's
 * pre-check"): a named secret the crew cannot use, the working folder, a
 * variable a recipient cannot receive a secret in, the program, the
 * interpreter its `#!` line names, protection that cannot answer now, or a
 * run that would need the captain's card on a computer where no allow can be
 * carried out (`confirmation`, docs/secrets.md, "On a computer that cannot
 * confirm you").
 */
export type UseCheckProblem =
  | "secret"
  | "folder"
  | "variable"
  | "program"
  | "interpreter"
  | "unavailable"
  | "confirmation";
/**
 * The pre-check's answer: the failed check, or the checked run - the program
 * and interpreter by real path, the file arguments bound by content, the
 * working folder - and the saved decision it meets, so the crew knows whether
 * asking raises a card, runs at once or is refused. Never a value.
 */
export type UseCheck =
  | { problem: UseCheckProblem }
  | {
      decision: "never" | "ask" | "allow";
      program: string;
      interpreter?: string;
      files: string[];
      folder: string;
    };
/**
 * A computer that runs work, where a use's program runs instead of here
 * (docs/secrets.md, "On a computer that runs work"): its device id, which a
 * saved decision binds, and the name the person knows it by. `inPlace` says
 * it binds again in place a run its task's allowance covers
 * (`secret-task-yes-elsewhere.md`), so Allow for this task can be offered for
 * its runs (docs/secrets.md, "Allow for this task"); a computer without the
 * change keeps today's card. The work route sets it from that computer's
 * listed changes, never from the request.
 */
export type UseComputer = { id: string; label: string; inPlace?: true };

/**
 * A use whose program runs on a computer that runs work: the facts that
 * computer's recipient bound there, and how the values reach it. `hand` gives
 * the values to that computer once and answers how its program ended; the
 * backend calls it only after its last authorization check, and `authorized`
 * is checked again when that computer takes them.
 */
export type ElsewhereUse = {
  id: string;
  reason: string;
  facts: RecipientFacts;
  computer: UseComputer;
  hand: (
    request: string,
    values: Record<string, Buffer>,
    authorized: () => boolean,
    launched?: () => void,
  ) => Promise<LaunchResult>;
};

/** A run elsewhere's pre-check on this side: the named secrets and the saved decision it meets. */
export type ElsewhereCheck =
  | { problem: "secret" | "unavailable" }
  | { decision: "never" | "ask" | "allow" };

export type EndedUseReceipt = UseReceipt & {
  state: Exclude<UseState, "waiting" | "executing">;
};

/**
 * A protected backend snapshots code, dependencies, configuration and inputs and
 * binds all recipient/destination/delivery facts before returning this handle.
 * A hash of an agent-provided script or label is NOT such a backend.
 * `ProtectedSecrets` is that backend, which the app builds on macOS and Linux;
 * tests supply disposable adapters.
 */
export type PreparedUse = {
  /** Canonical digest of the backend-checked complete operation, including secret versions and policy. */
  digest: string;
  rule: "never" | "ask" | "allow";
  /** Revalidates every bound fact, including custody availability, immediately before consumption. */
  current: () => Promise<boolean>;
  /**
   * Journal and consume once before launching; never returns values, logs or arbitrary results.
   * A fact that changed after consumption, or a journal that could not be written, stops the
   * launch and says so; `unknown` or a thrown error means the effect may have happened.
   * `launched` is called once the last authorization check passed and the effect began,
   * after which a change to the saved decisions no longer stops it.
   */
  execute: (
    launched?: () => void,
  ) => Promise<
    | { exitCode: number }
    | { completed: true }
    | { state: "invalidated" | "unavailable" | "unknown" }
  >;
  /** Dispose snapshots and private output, recording how the use ended; failure makes the outcome unknown. */
  dispose: (ended: UseState) => Promise<void>;
};
/**
 * A use the backend checked and refused before asking anyone, for a typed
 * reason: only the captain's card could allow it, and no allow can be carried
 * out where Secrets is kept (docs/secrets.md, "On a computer that cannot confirm you").
 */
export type UseRefused = { refused: "confirmation" };
/** What a backend's prepare answers: the checked use, a typed refusal, or a refusal naming nothing. */
export type Prepared = PreparedUse | UseRefused | undefined;
export interface SecretsBackend {
  /** The captain's own entries' metadata, never system credentials or values. */
  list(): Promise<SecretReference[]>;
  /**
   * Unsupported or unavailable protection refuses before policy; no plaintext fallback.
   * `asker` names the task whose channel asked, as the app's own channel names it:
   * it can meet that task's own allowance (docs/secrets.md, "Allow for this task").
   */
  prepare(input: Injection, request: string, expires: number, asker?: UseAsker): Promise<Prepared>;
  /** The same checks `prepare` makes, and nothing recorded, approved or run. */
  check?(input: UseCheckInput, asker?: UseAsker): Promise<UseCheck>;
  /** A use whose program runs on a computer that runs work, bound there; `asker` as for `prepare`. */
  prepareElsewhere?(
    use: ElsewhereUse,
    request: string,
    expires: number,
    asker?: UseAsker,
  ): Promise<Prepared>;
  /**
   * The secrets and saved decision a run on a computer that runs work meets,
   * or the asking task's allowance there where that computer runs one in
   * place (`UseComputer.inPlace`).
   */
  checkElsewhere?(
    computer: UseComputer,
    facts: RecipientFacts,
    asker?: UseAsker,
  ): Promise<ElsewhereCheck>;
  /** A registered trusted adapter, not an arbitrary value getter. */
  prepareBrokered?(
    input: BrokeredUse,
    request: string,
    expires: number,
  ): Promise<PreparedUse | undefined>;
  /** Trusted controller checks fresh authentication, nonce, expiry and exact digest. Not an agent operation. */
  authenticate(request: string, digest: string, expires: number, proof: unknown): Promise<boolean>;
  /**
   * Uses settled before this process started, with the intent that named each, so
   * a restarted owner answers an earlier intent instead of running it again.
   */
  restored?(): { intent: string; inputDigest: string; receipt: UseReceipt }[];
}

/**
 * How long one confirmation stays good once it is asked for, also used for a
 * Settings rule proposal. A use a task asked for waits for the captain without
 * it (docs/secrets.md, "Trusted approvals"); one no task asked for still ends
 * once this passes.
 */
export const SECRET_REQUEST_LIFETIME_MS = 300_000;

/** The task whose channel asked for a use: the app's own word for it, never the request's. */
export type UseAsker = { task: string };

type Kept = {
  inputDigest: string;
  prepared?: PreparedUse;
  receipt: UseReceipt;
  /** When a waiting use ends unanswered; null while it waits for the captain however long. */
  expires: number | null;
  disposing?: boolean;
  notified?: UseReceipt;
};

/**
 * First-piece operation coordinator, not a credential store or task-authentication boundary.
 * Only the private controller gets approve(). The command facade cannot approve,
 * save policy or read values. Pending approvals are deliberately process-local.
 * Production wiring waits for protected native custody/journaling/authentication.
 */
export class SecretRequests {
  private readonly intents = new Map<string, Promise<Kept>>();
  private readonly requests = new Map<string, Kept>();
  private paused = false;
  private readonly active = new Set<Promise<unknown>>();

  private track<T>(work: Promise<T>): Promise<T> {
    this.active.add(work);
    void work.then(
      () => this.active.delete(work),
      () => this.active.delete(work),
    );
    return work;
  }

  /** Trusted recovery only: stop new work, drain metadata writes, and end unused approvals. */
  async pauseForRecovery(): Promise<(() => void) | undefined> {
    if (
      this.paused ||
      [...this.requests.values()].some((kept) => kept.receipt.state === "executing")
    )
      return undefined;
    this.paused = true;
    try {
      while (this.active.size > 0) await Promise.allSettled([...this.active]);
      for (const kept of this.requests.values()) {
        if (kept.receipt.state !== "waiting") continue;
        kept.receipt.state = "invalidated";
        await this.dispose(kept);
        this.notify(kept);
      }
      return () => {
        this.paused = false;
      };
    } catch (error) {
      this.paused = false;
      throw error;
    }
  }

  constructor(
    private readonly backend: SecretsBackend,
    private readonly now: () => number = Date.now,
    private readonly changed: (receipt: UseReceipt) => void = () => {},
    /** Waited on before a use runs, so a computer that takes over finds it recorded. */
    private readonly beforeUse: () => Promise<void> = async () => {},
    /**
     * Told once when a use's effect began: its program started here, or the
     * computer that runs it took the values. Always before the use's end.
     */
    private readonly began: (request: string) => void = () => {},
  ) {
    for (const { intent, inputDigest, receipt } of backend.restored?.() ?? []) {
      const kept: Kept = {
        inputDigest,
        receipt: { ...receipt },
        notified: { ...receipt },
        expires: 0,
      };
      this.requests.set(receipt.request, kept);
      this.intents.set(intent, Promise.resolve(kept));
    }
  }

  async list(): Promise<SecretReference[]> {
    return this.backend.list();
  }

  receipts(): UseReceipt[] {
    return [...this.requests.values()].map((kept) => this.view(kept));
  }

  /**
   * A task's use (`asker`) waits until it is answered, withdrawn or a fact
   * it binds changes; any other use ends unanswered after
   * SECRET_REQUEST_LIFETIME_MS.
   */
  async inject(input: Injection, asker?: UseAsker): Promise<UseReceipt> {
    // Copy before awaiting: the requesting program cannot mutate approved input.
    const copied: Injection = JSON.parse(JSON.stringify(input));
    if (!validInjection(copied)) throw new Error("Invalid injection request.");
    const by = asker?.task ? { task: asker.task } : undefined;
    return this.submit(
      copied.id,
      inputDigest(copied),
      (request, expires) =>
        by
          ? this.backend.prepare(copied, request, expires, by)
          : this.backend.prepare(copied, request, expires),
      !!by,
    );
  }

  /**
   * The crew's pre-check: what asking for this exact run would meet, before a
   * reason or an intent is spent on it. It records, approves and runs nothing.
   */
  async check(input: UseCheckInput, asker?: UseAsker): Promise<UseCheck> {
    const copied: UseCheckInput = JSON.parse(JSON.stringify(input));
    if (!validInjection({ ...copied, id: "check", reason: "Check before asking" }))
      throw new Error("Invalid check request.");
    if (this.paused || !this.backend.check) return { problem: "unavailable" };
    try {
      return await this.backend.check(copied, asker);
    } catch {
      // Backend errors may contain values; never serialize their text.
      return { problem: "unavailable" };
    }
  }

  /**
   * A use whose program runs on a computer that runs work (docs/secrets.md,
   * "On a computer that runs work"): the same intent, approval and journal as
   * one here, with that computer's bound facts. The intent is the caller's,
   * namespaced to that computer and task, so one task's id never answers
   * another's.
   */
  async injectElsewhere(intent: string, use: ElsewhereUse, asker?: UseAsker): Promise<UseReceipt> {
    const copied: ElsewhereUse = {
      ...structuredClone({ ...use, hand: undefined }),
      hand: use.hand,
    };
    if (
      !validInjection({
        id: copied.id,
        reason: copied.reason,
        env: copied.facts.env,
        argv: copied.facts.argv,
        cwd: copied.facts.cwd,
      })
    )
      throw new Error("Invalid injection request.");
    const digest = createHash("sha256")
      .update(
        JSON.stringify({
          computer: copied.computer.id,
          reason: copied.reason,
          facts: copied.facts,
        }),
      )
      .digest("hex");
    return this.submit(
      intent,
      digest,
      (request, expires) =>
        this.backend.prepareElsewhere
          ? asker?.task
            ? this.backend.prepareElsewhere(copied, request, expires, { task: asker.task })
            : this.backend.prepareElsewhere(copied, request, expires)
          : Promise.resolve(undefined),
      !!asker?.task,
    );
  }

  /** A run elsewhere's pre-check: it records, approves and runs nothing. */
  async checkElsewhere(
    computer: UseComputer,
    facts: RecipientFacts,
    asker?: UseAsker,
  ): Promise<ElsewhereCheck> {
    if (this.paused || !this.backend.checkElsewhere) return { problem: "unavailable" };
    try {
      return asker
        ? await this.backend.checkElsewhere({ ...computer }, structuredClone(facts), {
            task: asker.task,
          })
        : await this.backend.checkElsewhere({ ...computer }, structuredClone(facts));
    } catch {
      // Backend errors may contain values; never serialize their text.
      return { problem: "unavailable" };
    }
  }

  /** Trusted consumers submit brokered operations; AXI still exposes no raw result reader. */
  async broker(input: BrokeredUse): Promise<UseReceipt> {
    if (!validBrokeredUse(input)) throw new Error("Invalid brokered request.");
    const copied = structuredClone(input);
    return this.submit(
      copied.id,
      brokerInputDigest(copied),
      (request, expires) =>
        this.backend.prepareBrokered?.(copied, request, expires) ?? Promise.resolve(undefined),
    );
  }

  private async submit(
    intent: string,
    digest: string,
    prepare: (request: string, expires: number) => Promise<Prepared>,
    waits = false,
  ): Promise<UseReceipt> {
    if (this.paused) return { request: randomUUID(), state: "unavailable" };
    let work = this.intents.get(intent);
    if (!work) {
      work = this.track(this.prepare(prepare, digest, waits));
      this.intents.set(intent, work);
    }
    const kept = await work;
    oneOperation(kept.inputDigest === digest);
    return this.view(kept);
  }

  private async prepare(
    prepare: (request: string, expires: number) => Promise<Prepared>,
    inputDigest: string,
    waits: boolean,
  ): Promise<Kept> {
    const kept: Kept = {
      inputDigest,
      expires: waits ? null : this.now() + SECRET_REQUEST_LIFETIME_MS,
      receipt: { request: randomUUID(), state: "unavailable" },
    };
    this.requests.set(kept.receipt.request, kept);
    try {
      const prepared = await prepare(kept.receipt.request, this.window(kept));
      if (prepared && "refused" in prepared) kept.receipt.reason = prepared.refused;
      else kept.prepared = prepared;
      if (kept.prepared) {
        kept.receipt.state = kept.prepared.rule === "never" ? "denied" : "waiting";
        if (kept.prepared.rule === "allow") void this.start(kept);
        else if (kept.prepared.rule === "never") await this.dispose(kept);
      }
      this.notify(kept);
    } catch {
      // Backend errors may contain values; never serialize their text.
      kept.receipt.state = "unavailable";
    }
    return kept;
  }

  /**
   * What a trusted controller approves: the checked digest, and until when a
   * confirmation asked for now stays good. Never an agent operation.
   */
  pending(request: string): { digest: string; expires: number } | undefined {
    const kept = this.requests.get(request);
    if (!kept?.prepared || this.view(kept).state !== "waiting") return undefined;
    return { digest: kept.prepared.digest, expires: this.window(kept) };
  }

  /**
   * A waiting task's use has no end of its own, so each confirmation gets a
   * fresh window from when it is asked; any other use's window is its own end.
   */
  private window(kept: Kept): number {
    return kept.expires ?? this.now() + SECRET_REQUEST_LIFETIME_MS;
  }

  status(request: string): UseReceipt | undefined {
    const kept = this.requests.get(request);
    return kept ? this.view(kept) : undefined;
  }

  /** A terminal observation only after disposal/journaling, for callers attaching after submission. */
  settled(request: string): EndedUseReceipt | undefined {
    const receipt = this.requests.get(request)?.notified;
    return receipt && receipt.state !== "waiting" && receipt.state !== "executing"
      ? { ...receipt, state: receipt.state }
      : undefined;
  }

  private view(kept: Kept): UseReceipt {
    if (
      !this.paused &&
      kept.receipt.state === "waiting" &&
      kept.expires !== null &&
      this.now() >= kept.expires
    ) {
      kept.receipt.state = "expired";
      void this.dispose(kept).then(() => this.notify(kept));
    }
    return { ...kept.receipt };
  }

  cancel(request: string): Promise<UseReceipt | undefined> {
    return this.paused
      ? Promise.resolve(this.status(request))
      : this.track(this.cancelNow(request));
  }

  private async cancelNow(request: string): Promise<UseReceipt | undefined> {
    const kept = this.requests.get(request);
    if (!kept) return undefined;
    if (this.view(kept).state === "waiting") {
      kept.receipt.state = "cancelled";
      await this.dispose(kept);
      this.notify(kept);
    }
    // Already sent is not reported as cancelled; it may have external effects.
    return this.view(kept);
  }

  /** A trusted human refusal ends the intent; repeating its command does not ask again. */
  deny(request: string): Promise<UseReceipt | undefined> {
    return this.paused ? Promise.resolve(this.status(request)) : this.track(this.denyNow(request));
  }

  private async denyNow(request: string): Promise<UseReceipt | undefined> {
    const kept = this.requests.get(request);
    if (!kept) return undefined;
    if (this.view(kept).state === "waiting") {
      kept.receipt.state = "denied";
      await this.dispose(kept);
      this.notify(kept);
    }
    return this.view(kept);
  }

  /**
   * Whether a waiting use still binds what it checked, read before the person
   * is asked to confirm: one whose facts changed ends `invalidated` now, so no
   * fingerprint or password is asked for a run that cannot start.
   */
  recheck(request: string): Promise<boolean> {
    return this.paused ? Promise.resolve(false) : this.track(this.recheckNow(request));
  }

  private async recheckNow(request: string): Promise<boolean> {
    const kept = this.requests.get(request);
    if (!kept?.prepared || this.view(kept).state !== "waiting") return false;
    if (await kept.prepared.current()) return true;
    if (this.view(kept).state !== "waiting") return false;
    kept.receipt.state = "invalidated";
    await this.dispose(kept);
    this.notify(kept);
    return false;
  }

  /**
   * Called by trusted app chrome/native authentication only, never through AXI.
   * `until: "started"` answers once the proof passed and the use began, for a
   * caller on another device that hears the end through Secrets' own change;
   * `until: "launched"` answers once the effect itself began (or the use ended
   * first), so a decision saved then cannot stop it.
   */
  approve(
    request: string,
    proof: unknown,
    until: "ended" | "started" | "launched" = "ended",
    onStarted?: (receipt: UseReceipt) => void,
  ): Promise<UseReceipt | undefined> {
    return this.paused
      ? Promise.resolve(this.status(request))
      : this.track(this.approveNow(request, proof, until, onStarted));
  }

  private async approveNow(
    request: string,
    proof: unknown,
    until: "ended" | "started" | "launched",
    onStarted?: (receipt: UseReceipt) => void,
  ): Promise<UseReceipt | undefined> {
    const kept = this.requests.get(request);
    if (!kept?.prepared || this.view(kept).state !== "waiting")
      return kept ? this.view(kept) : undefined;
    let authenticated = false;
    try {
      authenticated = await this.backend.authenticate(
        request,
        kept.prepared.digest,
        this.window(kept),
        proof,
      );
    } catch {
      /* Authentication failure reveals no backend detail. */
    }
    if (authenticated && this.view(kept).state === "waiting") {
      // start never rejects: every failure becomes the use's own state.
      let launched = () => {};
      const began = new Promise<void>((resolve) => {
        launched = resolve;
      });
      const started = this.start(kept, launched);
      const receipt = this.view(kept);
      if (onStarted && receipt.state === "executing") {
        try {
          onStarted(receipt);
        } catch {
          /* Observers cannot alter the effect's outcome. */
        }
      }
      if (until === "ended") await started;
      if (until === "launched") await Promise.race([began, started]);
    }
    return this.view(kept);
  }

  private start(kept: Kept, launched?: () => void): Promise<void> {
    return this.paused ? Promise.resolve() : this.track(this.startNow(kept, launched));
  }

  private async startNow(kept: Kept, launched?: () => void): Promise<void> {
    // Reserve synchronously before the first await: racing approvals cannot launch twice.
    if (this.view(kept).state !== "waiting" || !kept.prepared) return;
    kept.receipt.state = "executing";
    this.notify(kept);
    try {
      await this.beforeUse();
      const current = await kept.prepared.current();
      if ((kept.expires !== null && this.now() >= kept.expires) || !current) {
        kept.receipt.state = "invalidated";
      } else {
        let begun = false;
        const result = await kept.prepared.execute(() => {
          launched?.();
          if (begun) return;
          begun = true;
          try {
            this.began(kept.receipt.request);
          } catch {
            /* Observers cannot alter the effect's outcome. */
          }
        });
        if ("state" in result) kept.receipt.state = result.state;
        else if ("completed" in result)
          kept.receipt = { request: kept.receipt.request, state: "completed" };
        else if (!Number.isInteger(result.exitCode)) throw new Error("Invalid exit status.");
        else
          kept.receipt = {
            request: kept.receipt.request,
            state: "completed",
            exitCode: result.exitCode,
          };
      }
    } catch {
      kept.receipt.state = "unknown";
    } finally {
      await this.dispose(kept);
      this.notify(kept);
    }
  }

  private dispose(kept: Kept): Promise<void> {
    return this.track(this.disposeNow(kept));
  }

  private async disposeNow(kept: Kept): Promise<void> {
    const prepared = kept.prepared;
    kept.prepared = undefined;
    kept.disposing = true;
    try {
      await prepared?.dispose(kept.receipt.state);
    } catch {
      kept.receipt.state = "unknown";
    } finally {
      kept.disposing = false;
    }
  }

  private notify(kept: Kept): void {
    if (kept.disposing) return;
    kept.notified = { ...kept.receipt };
    try {
      this.changed({ ...kept.receipt });
    } catch {
      /* Observers cannot alter the effect's outcome. */
    }
  }
}

/**
 * One intent names one operation, on every computer and across restarts:
 * asking it again for anything else is refused, never run as the first.
 */
export function oneOperation(same: boolean): void {
  if (!same) throw new Error("This intent already names a different operation.");
}

/** The digest of what a requester submitted: one intent names one operation, across restarts too. */
export function inputDigest(input: Injection): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        reason: input.reason,
        argv: input.argv,
        env: Object.entries(input.env).sort(([a], [b]) => a.localeCompare(b)),
        cwd: input.cwd ?? null,
      }),
    )
    .digest("hex");
}

/**
 * The request a run elsewhere stands for, checked as a request here is: no
 * variable a recipient keeps from its computer or a launcher controls, and
 * facts that name each variable and argument as the injection would.
 */
export function elsewhereInjection(use: ElsewhereUse): Injection | undefined {
  const input: Injection = {
    id: use.id,
    reason: use.reason,
    env: { ...use.facts.env },
    argv: [...use.facts.argv],
    cwd: use.facts.cwd,
  };
  if (!validInjection(input)) return undefined;
  if (Object.keys(input.env).some((name) => keepsHostVariable(name))) return undefined;
  if (use.facts.delivery !== "environment") return undefined;
  return input;
}

/** Typed mapping validation, not a heuristic for whether code is safe. */
export function validInjection(input: Injection): boolean {
  return (
    typeof input?.id === "string" &&
    Object.keys(input).every((key) => ["id", "reason", "env", "argv", "cwd"].includes(key)) &&
    (input.cwd === undefined ||
      (typeof input.cwd === "string" &&
        /^(?:\/|[A-Za-z]:[\\/])/.test(input.cwd) &&
        !input.cwd.includes("\0"))) &&
    input.id.length > 0 &&
    typeof input.reason === "string" &&
    input.reason.trim().length > 0 &&
    Array.isArray(input.argv) &&
    input.argv.length > 0 &&
    input.argv.every((arg) => typeof arg === "string" && !arg.includes("\0")) &&
    !!input.argv[0] &&
    input.env !== null &&
    typeof input.env === "object" &&
    !Array.isArray(input.env) &&
    Object.keys(input.env).length > 0 &&
    Object.entries(input.env).every(
      ([name, ref]) =>
        /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
        !controlVariable(name) &&
        typeof ref === "string" &&
        ref.length > 0 &&
        !ref.includes("\0"),
    )
  );
}

/** Interpreter and launcher controls cannot be credential delivery variables. */
function controlVariable(name: string): boolean {
  return (
    [
      "PATH",
      "HOME",
      "SHELL",
      "ENV",
      "BASH_ENV",
      "IFS",
      "CDPATH",
      "NODE_OPTIONS",
      "NODE_PATH",
    ].includes(name) ||
    name.startsWith("LD_") ||
    name.startsWith("DYLD_") ||
    name.startsWith("INFINITARY_") ||
    name.startsWith("FM3000_") // Firstmate 3000's launcher controls remain forbidden.
  );
}

/** Closed command facade. Context is for organization only, never authority. */
export type SecretsCommand = Pick<
  SecretRequests,
  "list" | "receipts" | "check" | "inject" | "cancel"
> & {
  /** A lazy native owner may need to read its durable receipts before answering. */
  status: (request: string) => UseReceipt | undefined | Promise<UseReceipt | undefined>;
  /**
   * Asks the captain to keep secrets by name, place and reason, never a value
   * (docs/secrets.md, "Asking to keep a secret"); the outcome reaches the
   * task's inbox once.
   */
  ask?: (input: SecretAskInput) => Promise<SecretAskAnswer>;
  /** Withdraws this task's waiting ask by its id; false when none waits. */
  cancelAsk?: (id: string) => boolean | Promise<boolean>;
  /** This task's ask by its id: waiting, or how it ended; none for an id it never asked with. */
  askStatus?: (id: string) => SecretAskStatus | undefined | Promise<SecretAskStatus | undefined>;
} & Partial<SecretBringCommand>;
/**
 * Discovery alone, for a task on another computer (docs/secrets.md, "Current
 * command seam"): the same metadata a local task lists, asked of the home.
 * It has no use, receipt or approval, so nothing there can reach a value or custody.
 */
export type SecretsCatalog = Pick<SecretsCommand, "list">;
export { SECRETS_COMMAND } from "./commandWords";

import type { SecretBringCommand } from "./bring";
