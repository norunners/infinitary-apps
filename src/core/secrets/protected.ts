import { randomUUID } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { PairedCopyAnswer, PairedCopyInput } from "@shared/secrets";
import { secretAllowsWhere } from "./approvalCard";
import {
  type FreshAuthentication,
  LocalApprovals,
  type LocalProof,
  RemoteApprovals,
  type RemoteDecision,
  type RowsDecision,
} from "./approvals";
import { type Authority, type Evaluation, ProtectedAuthority } from "./authority";
import type { SourceOutput } from "./bringOutput";
import { BrokeredUses, type BrokerUseDescription } from "./brokeredUses";
import type { BrokeredUse, SecretBroker } from "./brokers";
import { type MoveSeal, type StandbyFiles, takeoverStart } from "./carriedApprovers";
import { type CustodyRefusal, canonical, RootKeys, type SecretCustody, sha256 } from "./custody";
import { type HistoryItem, type JournalEntry, UseJournal } from "./journal";
import { ReadAccess, type ReadPermission, SHORT_READ_SECONDS, SHORT_READ_USES } from "./readAccess";
import {
  elsewhereOperations,
  type PreparedRecipient,
  prepareRecipient,
  type RecipientFacts,
  type WorkingCopy,
} from "./recipient";
import {
  clearRecovery,
  openRecovery,
  type RecoveryContents,
  type RecoveryFiles,
} from "./recoveryArchive";
import {
  hasSecretHomeRecords,
  observeSecretHome,
  openSecretHome,
  type SecretHome,
  secretHistoryFiles,
} from "./recoveryHome";
import { type RecoveryBackup, type RecoverySave, RecoverySealing } from "./recoverySealing";
import { openRecoveryHistory, type StagedRecovery, stageRecovery } from "./recoveryStage";
import {
  type ElsewhereCheck,
  type ElsewhereUse,
  type EndedUseReceipt,
  elsewhereInjection,
  type Injection,
  inputDigest,
  type Prepared,
  type PreparedUse,
  type SecretReference,
  type SecretsBackend,
  type UseAsker,
  type UseCheck,
  type UseCheckInput,
  type UseComputer,
  type UseReceipt,
  type UseState,
  validInjection,
} from "./requests";
import { SecretCopies } from "./secretCopies";
import { type TaskUse, type TaskUseSecret, TaskUses } from "./taskUses";
import {
  type PreparedSecret,
  preparedSecret,
  type SecretMetadataInput,
  SecretVault,
  type VaultEntry,
} from "./vault";

export type { BrokerUseDescription, PreparedSecret, RecoveryBackup, RecoverySave };

/** Whether this owner can serve uses, or why not. Every state but `available` refuses every use. */
export type SecretsAvailability = "available" | CustodyRefusal | "tampered";

export type ProtectedSecretsOptions = {
  /** The owner's private folder, outside every project: `<userData>/secrets`. */
  dir: string;
  custody: SecretCustody;
  /** Absent on a computer that cannot confirm the person (a headless start): human Allow waits. */
  authentication?: FreshAuthentication;
  /** The host environment a recipient's few base variables come from (`hostEnv`). */
  environment: () => NodeJS.ProcessEnv;
  now?: () => number;
  /** Trusted consumer adapters, supplied as code by composition, never from agent or saved input. */
  brokers?: readonly SecretBroker[];
  /** A task's app-made working copy here, and on the computer that runs work it is placed on, so
   * a saved decision follows the project (docs/secrets.md, "A decision that follows the project"). */
  workingCopy?: (task: string) => WorkingCopy | undefined;
  placedCopy?: (task: string, computer: string) => WorkingCopy | undefined;
  /**
   * Whether the paired device an enrolled key came from may still approve
   * (`approvesSecretUses`): a computer whose Can control your first mate is
   * off keeps its key but its window is refused, so it is never named as where
   * to allow (docs/secrets.md, "Saved decisions"). Absent, every key counts.
   */
  approves?: (paired: string) => boolean;
  /**
   * Create the root key when nothing was ever sealed here. Only the trusted
   * controller's first Add sets it; an ordinary start never creates custody.
   */
  initialize?: boolean;
};

/** What a trusted approval screen shows: checked facts, and the requester's words beside them. */
export type UseDescription = {
  request: string;
  /** The operation key a saved Allow names (`recipient.ts`), so a card can save this exact run. */
  operation: string;
  /** Every key a saved decision may name for this run (`PreparedRecipient.operations`). */
  operations: string[];
  facts: RecipientFacts;
  /** The computer the program runs on, when it is not this one. */
  computer?: UseComputer;
  secrets: PreparedSecret[];
  reason: string;
  evaluation: Evaluation;
  /**
   * The task Allow for this task would cover, when the card may offer it
   * (docs/secrets.md, "Allow for this task"): a task asked, the program runs
   * on this computer or on a computer that runs a covered run in place, and
   * no saved Ask covers the run.
   */
  forTask?: string;
  /** The task allowance this use ran under, with no card. */
  allowance?: string;
};

type Ready = {
  home: SecretHome;
  keys: RootKeys;
  vault: SecretVault;
  authority: ProtectedAuthority;
  journal: UseJournal;
  local: LocalApprovals;
  remote: RemoteApprovals;
};

type Ended = Exclude<UseState, "waiting" | "executing" | "completed">;
export type RecoveryRestore =
  | "restored"
  | "refused"
  | "invalid"
  | "busy"
  | "changed"
  | "locked"
  | "unavailable"
  | "unknown";
/** What a move asks of the owner on the old home (docs/devices.md, "Secrets in a move"). */
export type MoveOwner = Pick<
  ProtectedSecrets,
  "canConfirm" | "confirmMove" | "sealForMove" | "endMove"
>;
/** A start-over's outcome; `unneeded` when storage does not read lost or tampered. */
export type SecretsStartOver =
  | "started"
  | "unneeded"
  | "refused"
  | "busy"
  | "changed"
  | "locked"
  | "unavailable"
  | "unknown";

const RESTORE_REASON =
  "Restore the selected Secrets archive, replace this computer's stored values and reset all saved permissions and approval devices.";
const STANDBY_REPLACE_REASON =
  "Use the Secrets kept with your first mate's copy, replace this computer's stored values and reset all saved permissions and approval devices.";
const START_OVER_REASON =
  "Start Secrets over with no stored values, leave the values it can no longer read unreadable for good and reset all saved permissions and approval devices.";

/**
 * The protected Secrets backend (docs/secrets.md): native root custody, a
 * sealed vault, protected rules, an exact recipient, a durable journal and
 * trusted approvals behind `SecretRequests`. It refuses whenever any of them is
 * unavailable - there is no plaintext, environment or unprotected fallback. The
 * app builds it on macOS and Linux from the host's native custody
 * (src/main/host/nativeSecrets.ts); without that capability every use refuses.
 */
export class ProtectedSecrets implements SecretsBackend {
  private readonly described = new Map<string, UseDescription>();
  /** The exact records a use that may be allowed for its task prepared: a task yes is granted at these, never at what is saved by then. */
  private readonly forTaskRecords = new Map<string, TaskUseSecret[]>();
  private readonly now: () => number;
  private readonly brokered: BrokeredUses;
  private readonly readAccess: ReadAccess;
  private readonly copies: SecretCopies;
  private readonly taskUses: TaskUses;
  private readEpoch = 0;
  private materialEpoch = 0;
  /** Each secret's own count of writes and removals, so a use bound to it sees one at once, even one that reuses a version. */
  private readonly secretWrites = new Map<string, number>();
  private mutation: Promise<unknown> = Promise.resolve();
  private recovering = false;
  private retired = false;
  private readonly sealing: RecoverySealing;

  private constructor(
    private readonly options: ProtectedSecretsOptions,
    readonly availability: SecretsAvailability,
    private readonly ready?: Ready,
  ) {
    this.now = options.now ?? Date.now;
    this.readAccess = new ReadAccess(this.now);
    this.copies = new SecretCopies(ready, {
      now: this.now,
      authentication: options.authentication,
      current: () => this.custodyCurrent(),
      change: (work) => this.change(work),
    });
    this.taskUses = new TaskUses(this.now);
    this.brokered = new BrokeredUses(ready, {
      now: this.now,
      stopped: () => this.recovering || this.retired,
      materialEpoch: () => this.materialEpoch,
      readEpoch: () => this.readEpoch,
      readAccess: this.readAccess,
      current: () => this.custodyCurrent(),
      authorizationCurrent: (materialEpoch, authorityRevision) =>
        this.authorizationCurrent(materialEpoch, authorityRevision),
    });
    this.sealing = new RecoverySealing(ready, {
      now: this.now,
      authentication: options.authentication,
      stopped: () => this.recovering || this.retired,
      current: () => this.custodyCurrent(),
      change: (write) => this.change(write),
      canConfirm: () => this.canConfirm(),
    });
    for (const broker of options.brokers ?? []) this.registerBroker(broker);
  }

  registerBroker(broker: SecretBroker): void {
    this.brokered.registerBroker(broker);
  }

  /**
   * Open the owner. Always answers: an owner that cannot open is a refusing one,
   * so a headless start with no custody reports `unavailable` honestly. Private
   * run folders a previous process left are removed first, whatever happens next.
   */
  static async open(options: ProtectedSecretsOptions): Promise<ProtectedSecrets> {
    const now = options.now ?? Date.now;
    await mkdir(options.dir, { recursive: true, mode: 0o700 });
    await rm(join(options.dir, "runs"), { recursive: true, force: true });
    const home = await openSecretHome(options.dir, options.custody);
    if (typeof home === "string") return new ProtectedSecrets(options, home);
    const keys = await RootKeys.open(home.custody, {
      initialize: options.initialize === true,
      hasRecords: await hasSecretHomeRecords(options.dir),
    });
    if (typeof keys === "string") return new ProtectedSecrets(options, keys);
    const authority = await ProtectedAuthority.load(home.dir, keys, home.custody).catch(
      () => "unavailable" as const,
    );
    if (typeof authority === "string") {
      keys.destroy();
      return new ProtectedSecrets(options, authority);
    }
    return new ProtectedSecrets(options, "available", {
      home,
      keys,
      vault: new SecretVault(home.dir, keys, now),
      authority,
      journal: await UseJournal.open(home.dir, keys, now),
      local: new LocalApprovals(options.authentication, now),
      remote: new RemoteApprovals(now),
    });
  }

  async list(): Promise<SecretReference[]> {
    const entries = await this.metadata();
    return this.retired
      ? []
      : entries
          .filter((entry) => entry.discoverable)
          .map(({ ref, label, version, environment }) => ({
            ref,
            label,
            version: String(version),
            // Context for telling two of one name apart, never a filter.
            ...(environment ? { environment } : {}),
          }));
  }

  restored(): { intent: string; inputDigest: string; receipt: UseReceipt }[] {
    return this.ready?.journal.restored() ?? [];
  }

  /** The uses this opening ended because Infinitary stopped while they waited or ran (`UseJournal.cutOff`). */
  cutOff(): { intent: string; receipt: EndedUseReceipt }[] {
    return this.ready?.journal.cutOff() ?? [];
  }

  /** Live owner facts, rechecked synchronously at delivery after all awaited validation. */
  private authorizationCurrent(materialEpoch: number, authorityRevision: number): boolean {
    return (
      !this.recovering &&
      !this.retired &&
      materialEpoch === this.materialEpoch &&
      this.ready?.authority.authority.revision === authorityRevision
    );
  }

  async prepare(
    input: Injection,
    request: string,
    _expires: number,
    asker?: UseAsker,
  ): Promise<Prepared> {
    return this.prepareProgram(input, request, undefined, asker);
  }

  /** Bring is a one-time protected use: saved Allow never releases a key to an import. */
  async prepareBringProgram(
    input: Injection,
    request: string,
    capture: { limitMs: number; authorized(): boolean; receive(output: SourceOutput): void },
  ): Promise<Prepared> {
    if (!validInjection(input)) return undefined;
    return this.prepareProgram(input, request, capture);
  }

  private async prepareProgram(
    input: Injection,
    request: string,
    capture?: { limitMs: number; authorized(): boolean; receive(output: SourceOutput): void },
    asker?: UseAsker,
  ): Promise<Prepared> {
    if (this.recovering || this.retired) return undefined;
    const ready = this.ready;
    if (!ready || !input.cwd || !(await this.custodyCurrent())) return undefined;
    const entries = await this.crewEntries(ready, input.env);
    if (!entries) return undefined;
    const runDir = join(this.options.dir, "runs", request);
    const base = this.options.environment();
    const place = asker ? this.options.workingCopy?.(asker.task) : undefined;
    const recipientFor = (inPlace: boolean) =>
      prepareRecipient(
        { argv: input.argv, cwd: input.cwd as string, env: input.env, ...(place ? { place } : {}) },
        runDir,
        base.PATH ?? "",
        capture,
        inPlace,
      ).catch(() => undefined);
    // A task holding an allowance for these secrets runs in place when the
    // allowance covers the program; otherwise the run is prepared again as an
    // exact run, from private copies.
    const holds =
      !capture &&
      !!asker &&
      this.taskUses.holds(
        asker.task,
        entries.map((entry) => entry.ref),
      );
    let recipient = await recipientFor(holds);
    let allowance: TaskUse | undefined;
    if (holds && recipient && !("refused" in recipient)) {
      allowance = this.allowanceFor(ready, asker, entries, recipient, undefined);
      if (!allowance) {
        await recipient.dispose().catch(() => undefined);
        recipient = await recipientFor(false);
      }
    }
    if (!recipient || "refused" in recipient) {
      await rm(runDir, { recursive: true, force: true });
      return undefined;
    }
    return this.offerUse(
      ready,
      request,
      input,
      entries,
      recipient,
      base,
      undefined,
      !!capture,
      asker,
      allowance,
    );
  }

  /**
   * The task allowance that covers this run (docs/secrets.md, "Allow for this
   * task"): the asking task's, on the computer the program runs on (absent
   * for this one), for the program that runs and these exact secrets, and
   * only where no saved decision covers the run, so Never and Ask still win.
   */
  private allowanceFor(
    ready: Ready,
    asker: UseAsker | undefined,
    entries: VaultEntry[],
    recipient: Pick<PreparedRecipient, "facts" | "operations">,
    computer: string | undefined,
  ): TaskUse | undefined {
    if (!asker) return undefined;
    const saved = ready.authority.evaluate(
      entries.map((entry) => entry.ref),
      recipient.operations,
    );
    if (saved.effect !== "ask" || saved.matched.length > 0) return undefined;
    const program = recipient.facts.interpreter ?? recipient.facts.executable;
    return this.taskUses.find(
      asker.task,
      computer,
      { path: program.path, sha256: program.sha256 },
      entries.map(({ ref, version, revision }) => ({ ref, version, revision })),
    );
  }

  /**
   * A use whose program runs on a computer that runs work (docs/secrets.md,
   * "On a computer that runs work"). That computer's recipient bound the
   * facts; this owner checks the secrets, meets the saved decisions on the
   * run's keys there (`elsewhereOperations`), journals the use, raises the
   * same approval, and after its last authorization check hands the values
   * to that computer once, which checks its bound facts again right before
   * the program starts. A run the asking task's allowance covers there runs
   * with no card, bound again in place (docs/secrets.md, "Allow for this
   * task"); only a computer that does so (`inPlace`) is offered or covered.
   */
  async prepareElsewhere(
    use: ElsewhereUse,
    request: string,
    _expires: number,
    asker?: UseAsker,
  ): Promise<Prepared> {
    if (this.recovering || this.retired) return undefined;
    const ready = this.ready;
    const input = elsewhereInjection(use);
    if (!ready || !input || !(await this.custodyCurrent())) return undefined;
    const entries = await this.crewEntries(ready, input.env);
    if (!entries) return undefined;
    const facts = structuredClone(use.facts);
    const place = asker ? this.options.placedCopy?.(asker.task, use.computer.id) : undefined;
    const recipient: PreparedRecipient = {
      facts,
      ...elsewhereOperations(use.computer.id, facts, place),
      // That computer checks its bound files again right before the start.
      check: async () => true,
      launch: async (values, _base, authorized, launched) =>
        authorized() ? use.hand(request, values, authorized, launched) : "changed",
      dispose: async () => {},
    };
    const allowance =
      asker && use.computer.inPlace
        ? this.allowanceFor(ready, asker, entries, recipient, use.computer.id)
        : undefined;
    return this.offerUse(
      ready,
      request,
      input,
      entries,
      recipient,
      {},
      use.computer,
      false,
      asker,
      allowance,
    );
  }

  /**
   * A bring's kept keys for a program on a computer that runs work
   * (docs/secrets.md, "A tool on a computer that runs work"): the run that
   * computer bound, as one-time a use as a bring here (`prepareBringProgram`),
   * so a saved Allow never skips the confirmation, and its keys go there once
   * through `use.hand`. No allowance or project key: a bring here has neither.
   */
  async prepareBringElsewhere(use: ElsewhereUse, request: string): Promise<Prepared> {
    if (this.recovering || this.retired) return undefined;
    const ready = this.ready;
    const input = elsewhereInjection(use);
    // A bring reads only what the program prints: no file argument is bound.
    if (!ready || !input || use.facts.inputs.length > 0 || !(await this.custodyCurrent()))
      return undefined;
    const entries = await this.crewEntries(ready, input.env);
    if (!entries) return undefined;
    const facts = structuredClone(use.facts);
    const recipient: PreparedRecipient = {
      facts,
      ...elsewhereOperations(use.computer.id, facts, undefined),
      // That computer checks its bound files again right before the start.
      check: async () => true,
      launch: async (values, _base, authorized, launched) =>
        authorized() ? use.hand(request, values, authorized, launched) : "changed",
      dispose: async () => {},
    };
    return this.offerUse(ready, request, input, entries, recipient, {}, use.computer, true);
  }

  /** Every secret a crew request names, each one the crew may use; nothing when any is not. */
  private async crewEntries(
    ready: Ready,
    env: Record<string, string>,
  ): Promise<VaultEntry[] | undefined> {
    const entries: VaultEntry[] = [];
    for (const ref of [...new Set(Object.values(env))].sort()) {
      const entry = await ready.vault.entry(ref);
      // Unknown and hidden references answer the same: unavailable, naming nothing.
      if (!entry?.discoverable) return undefined;
      entries.push(entry);
    }
    return entries;
  }

  /**
   * The checked crew use, here or on a computer that runs work: its saved
   * decision, digest and journal lines, and the launch behind every check.
   */
  private async offerUse(
    ready: Ready,
    request: string,
    input: Injection,
    entries: VaultEntry[],
    recipient: PreparedRecipient,
    base: NodeJS.ProcessEnv,
    computer?: UseComputer,
    freshOnly = false,
    asker?: UseAsker,
    allowance?: TaskUse,
  ): Promise<Prepared> {
    const refs = entries.map((entry) => entry.ref);
    const authority = ready.authority.authority;
    const saved = ready.authority.evaluate(refs, recipient.operations);
    // Only a run that no saved decision covers can be allowed for its task:
    // here, or on a computer that binds a covered run again in place. One
    // without that change keeps today's card, since it would run the next
    // run from private copies, where the files beside a script are missing.
    const forTask =
      asker &&
      (!computer || computer.inPlace) &&
      !freshOnly &&
      saved.effect === "ask" &&
      saved.matched.length === 0
        ? asker.task
        : undefined;
    const covered = forTask && allowance?.task === forTask ? allowance : undefined;
    const evaluation: Evaluation =
      freshOnly && saved.effect === "allow"
        ? { effect: "ask", matched: [] }
        : covered
          ? { effect: "allow", matched: [] }
          : saved;
    // Only the captain's card could allow it, and no allow can be carried out here.
    if (evaluation.effect === "ask" && (await secretAllowsWhere(this)) === "nowhere")
      return recipient.dispose().then(() => ({ refused: "confirmation" }));
    const versions = entries.map(({ ref, version, revision }) => ({ ref, version, revision }));
    const digest = sha256(
      canonical({
        home: authority.home,
        request,
        operation: recipient.operation,
        facts: recipient.facts,
        secrets: versions,
        authority: authority.revision,
        ...(freshOnly ? { delivery: "bring" } : {}),
      }),
    );
    try {
      await ready.journal.append({
        kind: "requested",
        request,
        intent: input.id,
        inputDigest: inputDigest(input),
        digest,
        secrets: refs,
        program: recipient.facts.executable.path,
        reason: input.reason,
        rule: evaluation.effect,
        ...(computer ? { computer: computer.label } : {}),
        ...(covered ? { forTask: true as const } : {}),
      });
      if (evaluation.effect === "allow" && !covered)
        await ready.journal.append({ kind: "approved", request, method: "rule" });
    } catch {
      // A use the journal cannot hold is never offered.
      await recipient.dispose();
      return undefined;
    }
    this.described.set(request, {
      request,
      operation: recipient.operation,
      operations: [...recipient.operations],
      facts: recipient.facts,
      ...(computer ? { computer: { id: computer.id, label: computer.label } } : {}),
      secrets: entries.map(preparedSecret),
      reason: input.reason,
      evaluation,
      ...(forTask && !covered ? { forTask } : {}),
      ...(covered ? { allowance: covered.id } : {}),
    });

    if (forTask && !covered) this.forTaskRecords.set(request, versions);

    let recorded = false;
    const end = async (state: Ended) => {
      if (recorded) return;
      recorded = true;
      await ready.journal.append({ kind: "ended", request, state }).catch(() => {});
    };
    // A waiting use is bound to its own facts only (INF-7339's plan, piece 4,
    // the captain's answer): its secrets' records, checked in `current`, and
    // the saved decisions that meet this run, evaluated again here, so another
    // secret's write or a rule for another run leaves it waiting. A restore or
    // start-over retires this owner. A run under a task allowance stops if that
    // allowance ended before it started.
    const decided = canonical(saved);
    const writes = () => refs.map((ref) => this.secretWrites.get(ref) ?? 0).join();
    const written = writes();
    const authorized = () =>
      !this.recovering &&
      !this.retired &&
      this.ready === ready &&
      writes() === written &&
      canonical(ready.authority.evaluate(refs, recipient.operations)) === decided &&
      (!covered || this.taskUses.has(covered.id));
    const current = async (): Promise<boolean> => {
      if (!(await this.custodyCurrent()) || !authorized()) return false;
      for (const { ref, version, revision } of versions) {
        const entry = await ready.vault.entry(ref);
        if (
          !authorized() ||
          !entry?.discoverable ||
          entry.version !== version ||
          entry.revision !== revision
        )
          return false;
      }
      return (await recipient.check()) && authorized();
    };

    return {
      digest,
      rule: evaluation.effect,
      current,
      execute: async (began) => {
        try {
          await ready.journal.append({ kind: "consumed", request });
        } catch {
          // Consumption could not be made durable: nothing starts.
          await end("unavailable");
          return { state: "unavailable" };
        }
        const values: Record<string, Buffer> = {};
        try {
          for (const [name, ref] of Object.entries(input.env)) {
            const opened = await ready.vault.open(ref);
            const bound = versions.find((one) => one.ref === ref);
            if (
              !opened ||
              !bound ||
              opened.entry.version !== bound.version ||
              opened.entry.revision !== bound.revision
            ) {
              opened?.value.fill(0);
              await end("invalidated");
              return { state: "invalidated" };
            }
            values[name] = opened.value;
          }
          if (!(await current())) {
            await end("invalidated");
            return { state: "invalidated" };
          }
          const launched = await recipient
            .launch(values, base, authorized, began)
            .catch(() => "failed" as const);
          if (launched === "changed") {
            await end("invalidated");
            return { state: "invalidated" };
          }
          if (launched === "undeliverable") {
            await end("unavailable");
            return { state: "unavailable" };
          }
          if (launched === "failed" || "signal" in launched) {
            await end("unknown");
            return { state: "unknown" };
          }
          recorded = true;
          await ready.journal
            .append({ kind: "completed", request, exitCode: launched.exitCode })
            .catch(() => {
              // The effect happened; the next open reads this use as unknown, which is honest.
            });
          return { exitCode: launched.exitCode };
        } finally {
          for (const value of Object.values(values)) value.fill(0);
        }
      },
      dispose: async (ended) => {
        this.described.delete(request);
        this.forTaskRecords.delete(request);
        ready.remote.forget(request);
        try {
          await recipient.dispose();
        } catch (failure) {
          await end("unknown");
          throw failure;
        }
        if (ended !== "waiting" && ended !== "executing" && ended !== "completed") await end(ended);
      },
    };
  }

  prepareBrokered(
    input: BrokeredUse,
    request: string,
    expires: number,
  ): Promise<PreparedUse | undefined> {
    return this.brokered.prepareBrokered(input, request, expires);
  }

  async authenticate(
    request: string,
    digest: string,
    expires: number,
    proof: unknown,
  ): Promise<boolean> {
    const ready = this.ready;
    if (!ready) return false;
    const epoch = this.readEpoch;
    let device: string | undefined;
    const broker = this.brokered.get(request);
    const shortRead =
      broker?.description.shortReadEligible === true &&
      ready.local.consume(proof, `short-read:${request}`, this.shortReadDigest(digest));
    const script = this.described.get(request);
    const eligible = !shortRead && script?.forTask !== undefined;
    const localTask = eligible
      ? ready.local.consume(proof, `task-use:${request}`, this.taskUseDigest(request, digest))
      : false;
    const local = shortRead || localTask || ready.local.consume(proof, `use:${request}`, digest);
    // A device's signed task yes is the same grant as this computer's own
    // (INF-10968's plan, part 3): only for a use the owner marked eligible.
    let forTask = localTask;
    if (!local) {
      const authority = ready.authority.authority;
      const deviceTask = eligible ? ready.remote.spendTask(proof, request, digest) : undefined;
      forTask = deviceTask !== undefined;
      device =
        deviceTask ??
        ready.remote.spend(proof, request, digest) ??
        ready.remote.consume(proof, {
          home: authority.home,
          request,
          digest,
          devices: authority.devices,
        });
      if (!device) return false;
    }
    try {
      await ready.journal.append({
        kind: "approved",
        request,
        method: local ? "local" : "remote",
        ...(device ? { device } : {}),
      });
    } catch {
      return false;
    }
    if (shortRead && broker) {
      if (epoch !== this.readEpoch || this.now() >= expires) return false;
      broker.permission = this.readAccess.grant({
        key: broker.key,
        label: broker.description.facts.label,
        destination: broker.description.facts.destination,
        secrets: broker.description.secrets.map((secret) => secret.ref),
      });
      broker.permissionEpoch = epoch;
      broker.permissionExpires = this.readAccess.find(broker.key)?.expires;
    }
    if (forTask && script?.forTask) {
      const program = script.facts.interpreter ?? script.facts.executable;
      const records = this.forTaskRecords.get(request);
      if (!records || !(await this.stillSaved(ready, records)) || this.recovering || this.retired)
        return false;
      this.taskUses.grant({
        task: script.forTask,
        // A run on a computer that runs work is allowed there only.
        ...(script.computer ? { computer: { ...script.computer } } : {}),
        program: { path: program.path, sha256: program.sha256 },
        secrets: records,
      });
    }
    return true;
  }

  /**
   * Whether each record is still the one saved. The revision is compared too:
   * a secret removed and added again under its reference starts at version 1
   * again, so a version alone can name a record the card never showed.
   */
  private async stillSaved(ready: Ready, records: readonly TaskUseSecret[]): Promise<boolean> {
    for (const record of records) {
      const entry = await ready.vault.entry(record.ref);
      if (
        !entry?.discoverable ||
        entry.version !== record.version ||
        entry.revision !== record.revision
      )
        return false;
    }
    return true;
  }

  // Trusted controller only. None of what follows is reachable from the agent facade.

  describeBrokered(request: string): BrokerUseDescription | undefined {
    return this.brokered.describeBrokered(request);
  }

  takeBrokerResult(request: string): unknown {
    return this.brokered.takeBrokerResult(request);
  }

  readPermissions(): ReadPermission[] {
    return this.readAccess.list();
  }

  /** The task allowances held now, for Settings; volatile like bounded reads. */
  taskAllowances(): TaskUse[] {
    return this.taskUses.list();
  }

  /** Ends one task allowance by its id, or every allowance one task holds; true when one ended. */
  endTaskAllowance(which: { id: string } | { task: string }): boolean {
    return this.taskUses.end(which);
  }

  /**
   * Ask the system to confirm the person for this use and for its task's
   * allowance (docs/secrets.md, "Allow for this task"); the proof passes
   * `approve` once, which runs this use and grants the allowance.
   */
  async confirmTaskUse(
    request: string,
    digest: string,
    expires: number,
    reason: string,
  ): Promise<LocalProof | undefined> {
    if (this.described.get(request)?.forTask === undefined) return undefined;
    return this.ready?.local.confirm(
      `task-use:${request}`,
      this.taskUseDigest(request, digest),
      expires,
      reason,
    );
  }

  /** What a task allowance's confirmation binds: the use's digest and the task it covers. */
  private taskUseDigest(request: string, digest: string): string {
    return sha256(
      canonical({ digest, kind: "task-use", task: this.described.get(request)?.forTask ?? null }),
    );
  }
  endReadAccess(id?: string): void {
    this.readEpoch += 1;
    this.readAccess.end(id);
  }

  async confirmShortRead(
    request: string,
    digest: string,
    expires: number,
    reason: string,
  ): Promise<LocalProof | undefined> {
    if (!this.brokered.get(request)?.description.shortReadEligible) return undefined;
    return this.ready?.local.confirm(
      `short-read:${request}`,
      this.shortReadDigest(digest),
      expires,
      reason,
    );
  }

  private shortReadDigest(digest: string): string {
    return sha256(
      canonical({
        digest,
        epoch: this.readEpoch,
        seconds: SHORT_READ_SECONDS,
        uses: SHORT_READ_USES,
      }),
    );
  }

  /** The checked facts of a waiting use, for the trusted approval screen. */
  describe(request: string): UseDescription | undefined {
    const description = this.described.get(request);
    return description ? structuredClone(description) : undefined;
  }

  /** Metadata for the trusted Settings view, including entries hidden from agents. */
  async metadata(): Promise<VaultEntry[]> {
    if (this.retired) return [];
    try {
      const entries = (await this.ready?.vault.list()) ?? [];
      return this.retired ? [] : entries;
    } catch (error) {
      // A read already in flight can meet retirement's cleared derived keys.
      if (this.retired) return [];
      throw error;
    }
  }

  /** Report a lock or a replaced root without opening a new owner or changing system locking. */
  async status(): Promise<SecretsAvailability> {
    if (this.recovering || this.retired) return "unavailable";
    if (!this.ready) return this.availability;
    try {
      const read = await this.ready.home.custody.read("root");
      if (read.kind !== "value") return read.kind === "absent" ? "lost" : read.kind;
      const same = sha256(read.bytes).slice(0, 16) === this.ready.keys.fingerprint;
      read.bytes.fill(0);
      return this.retired || this.recovering ? "unavailable" : same ? "available" : "lost";
    } catch {
      return "unavailable";
    }
  }

  /**
   * What the store lacks before Secrets can keep anything here, read without
   * a prompt: only while `status` reads uninitialized or unavailable, so a
   * store holding the root key is never asked. A caller that just read
   * `status` passes it, sparing a second native read of the root key.
   */
  async setup(state?: SecretsAvailability): ReturnType<NonNullable<SecretCustody["setup"]>> {
    if (!this.options.custody.setup) return undefined;
    const now = state ?? (await this.status().catch(() => "unavailable" as const));
    if (now !== "uninitialized" && now !== "unavailable") return undefined;
    return this.options.custody.setup().catch(() => undefined);
  }

  /** Ask the system to confirm the person for this exact use; the proof passes `approve` once. */
  async confirmUse(
    request: string,
    digest: string,
    expires: number,
    reason: string,
  ): Promise<LocalProof | undefined> {
    return this.ready?.local.confirm(`use:${request}`, digest, expires, reason);
  }

  /**
   * One confirmation for Always allow: a proof for this exact use and a
   * proof for the exact next authority that saves it, each spent once by its
   * own owner (`approve`, then `saveAuthority`).
   */
  async confirmUseAndAuthority(
    use: { request: string; digest: string; expires: number },
    authority: { digest: string; expires: number },
    reason: string,
  ): Promise<{ use: LocalProof; authority: LocalProof } | undefined> {
    const proofs = await this.ready?.local.confirmEach(
      [
        { subject: `use:${use.request}`, digest: use.digest, expires: use.expires },
        { subject: "authority", digest: authority.digest, expires: authority.expires },
      ],
      reason,
    );
    const [usable, saving] = proofs ?? [];
    return usable && saving ? { use: usable, authority: saving } : undefined;
  }

  /**
   * One confirmation for the ticked rows of a Secrets card listing several
   * uses (docs/secrets.md, "Uses that wait together"): a proof for each use,
   * in order, bound to that use's own digest as `confirmUse` binds it, or as
   * `confirmTaskUse` does for `task`, and with `authority` one more for the
   * exact next authority that saves them. Each is spent once by its own
   * owner, and none is made unless every one is still live once the system
   * confirmed the person. A use not eligible for its task's allowance makes
   * nothing.
   */
  async confirmUses(
    uses: readonly { request: string; digest: string; expires: number }[],
    kind: "once" | "task",
    reason: string,
    authority?: { digest: string; expires: number },
  ): Promise<{ uses: LocalProof[]; authority?: LocalProof } | undefined> {
    if (uses.length === 0) return undefined;
    if (
      kind === "task" &&
      uses.some(({ request }) => this.described.get(request)?.forTask === undefined)
    )
      return undefined;
    const subjects = uses.map(({ request, digest, expires }) =>
      kind === "task"
        ? { subject: `task-use:${request}`, digest: this.taskUseDigest(request, digest), expires }
        : { subject: `use:${request}`, digest, expires },
    );
    const proofs = await this.ready?.local.confirmEach(
      authority ? [...subjects, { subject: "authority", ...authority }] : subjects,
      reason,
    );
    if (!proofs) return undefined;
    return {
      uses: proofs.slice(0, uses.length),
      ...(authority ? { authority: proofs[uses.length] } : {}),
    };
  }

  /**
   * One device's signature over several waiting uses (docs/secrets.md,
   * "Remote decisions"): a proof for each, in order, that `approve` passes
   * once for that use, granting its task's allowance too for a task yes, or
   * none when the signature does not cover exactly these uses with their
   * kept challenges; a device removed or set up again since it read them
   * signs nothing that passes.
   */
  confirmRemoteUses(
    decision: RowsDecision,
    uses: readonly { request: string; digest: string }[],
  ): object[] | undefined {
    const ready = this.ready;
    if (!ready || uses.some(({ request }) => !this.described.has(request))) return undefined;
    // A task yes spends nothing unless every use may be allowed for its task, as `confirmUses`.
    if (
      decision.kind === "task" &&
      uses.some(({ request }) => this.described.get(request)?.forTask === undefined)
    )
      return undefined;
    const authority = ready.authority.authority;
    return ready.remote.consumeRows(decision, {
      home: authority.home,
      uses,
      devices: authority.devices,
    })?.proofs;
  }

  /** The nonce an enrolled device signs with its decision on this use. */
  challenge(
    request: string,
    digest: string,
    expires: number,
  ): { nonce: string; expires: number; home: string } | undefined {
    const ready = this.ready;
    if (!ready || (!this.described.has(request) && !this.brokered.has(request))) return undefined;
    const challenge = ready.remote.challenge(request, digest, expires);
    return challenge ? { ...challenge, home: ready.authority.authority.home } : undefined;
  }

  authority(): Authority | undefined {
    return this.ready?.authority.authority;
  }

  /** The enrolled devices that can sign a decision now; a key with no paired device always can. */
  approvers(): Authority["devices"] {
    const approves = this.options.approves;
    return (this.authority()?.devices ?? []).filter(
      (device) => device.paired === undefined || !approves || approves(device.paired),
    );
  }

  /** The next revision and the digest the captain approves before it is saved. */
  proposeAuthority(
    next: Pick<Authority, "rules" | "devices">,
  ): { authority: Authority; digest: string } | undefined {
    return this.ready?.authority.proposal(next);
  }

  async confirmAuthority(
    digest: string,
    expires: number,
    reason: string,
  ): Promise<LocalProof | undefined> {
    return this.ready?.local.confirm("authority", digest, expires, reason);
  }

  proposeAuthorityRemoval(
    next: Pick<Authority, "rules" | "devices">,
    paired: string,
    expires: number,
  ) {
    const removal = this.ready?.authority.removal(next, paired, expires, this.now);
    if (!removal) return undefined;
    return {
      challenge: removal.challenge,
      save: async (proof: RemoteDecision | undefined) =>
        (await this.writeAuthority(removal.authority, () => removal.consume(proof))) === "stored",
    };
  }

  /**
   * Saves one approving device whose setting up a computer that controls this
   * one confirmed with its own system confirmation (`controller`), only while
   * this computer cannot confirm the person itself: every rule and every other
   * device stays as it is (`ProtectedAuthority.enrollment`).
   */
  async saveEnrollmentConfirmedOn(
    next: Pick<Authority, "rules" | "devices">,
    controller: string,
  ): Promise<"stored" | "refused" | "invalid" | "locked" | "unavailable"> {
    if (await this.canConfirm()) return "refused";
    const proposal = this.ready?.authority.enrollment(next, controller);
    if (!proposal) return "refused";
    const revision = proposal.authority.revision;
    return this.writeAuthority(
      proposal.authority,
      ({ authority }) => authority.authority.revision + 1 === revision,
    );
  }

  async saveAuthority(authority: Authority, proof: unknown) {
    return this.writeAuthority(authority, ({ local }) =>
      local.consume(proof, "authority", sha256(canonical(authority))),
    );
  }

  private async writeAuthority(authority: Authority, authorize: (ready: Ready) => boolean) {
    return this.change(async () => {
      const ready = this.ready;
      if (!ready || !(await this.custodyCurrent())) return "unavailable";
      if (!authorize(ready)) return "refused";
      try {
        const saved = await ready.authority.save(authority);
        if (saved === "stored") this.endReadAccess();
        return saved;
      } catch (error) {
        // The native head may have moved; reopening must reconcile the pending record.
        this.retired = true;
        this.endReadAccess();
        this.taskUses.end();
        throw error;
      }
    });
  }

  /**
   * The crew's pre-check (docs/secrets.md, "The crew's pre-check"): the same
   * checks `prepare` makes before any card - every named secret, the working
   * folder, the program, its interpreter and file arguments - and the saved
   * decision the exact run meets, without journaling, approving or running
   * anything. A failure names which check, never a path or a value; an
   * unknown and a hidden secret answer alike. `asker` is the task whose
   * channel asked, so the decision it reads is the one its request would meet.
   * It refuses what `offerUse` would.
   */
  async check(input: UseCheckInput, asker?: UseAsker): Promise<UseCheck> {
    if (this.recovering || this.retired) return { problem: "unavailable" };
    const ready = this.ready;
    if (!ready || !(await this.custodyCurrent())) return { problem: "unavailable" };
    if (!input.cwd) return { problem: "folder" };
    if (!validInjection({ ...input, id: "check", reason: "Check before asking" }))
      return { problem: "variable" };
    const entries = await this.crewEntries(ready, input.env);
    if (!entries) return { problem: "secret" };
    const runDir = join(this.options.dir, "runs", `check-${randomUUID()}`);
    const place = asker ? this.options.workingCopy?.(asker.task) : undefined;
    try {
      const recipient = await prepareRecipient(
        { argv: input.argv, cwd: input.cwd, env: input.env, ...(place ? { place } : {}) },
        runDir,
        this.options.environment().PATH ?? "",
      ).catch(() => undefined);
      if (!recipient) return { problem: "unavailable" };
      if ("refused" in recipient) return { problem: recipient.refused };
      const { facts } = recipient;
      const refs = entries.map((entry) => entry.ref);
      const saved = ready.authority.evaluate(refs, recipient.operations).effect;
      // A run the asking task's allowance covers answers allow, as its use runs with no card.
      const decision =
        saved === "ask" && this.allowanceFor(ready, asker, entries, recipient, undefined)
          ? "allow"
          : saved;
      if (decision === "ask" && (await secretAllowsWhere(this)) === "nowhere")
        return { problem: "confirmation" };
      return {
        decision,
        program: facts.executable.path,
        ...(facts.interpreter ? { interpreter: facts.interpreter.path } : {}),
        files: facts.inputs.map((file) => file.path),
        folder: facts.cwd,
      };
    } finally {
      await rm(runDir, { recursive: true, force: true });
    }
  }

  /**
   * The crew's pre-check for a run on a computer that runs work: that
   * computer checked the folder, program and files and bound their facts;
   * this owner checks each named secret and the saved decision the exact run
   * there meets, without journaling, approving or running anything. A run
   * the asking task's allowance covers there answers allow, as its use would
   * run with no card, where that computer runs a covered run in place.
   */
  async checkElsewhere(
    computer: UseComputer,
    facts: RecipientFacts,
    asker?: UseAsker,
  ): Promise<ElsewhereCheck> {
    if (this.recovering || this.retired) return { problem: "unavailable" };
    const ready = this.ready;
    if (!ready || !(await this.custodyCurrent())) return { problem: "unavailable" };
    const input = elsewhereInjection({
      id: "check",
      reason: "Check before asking",
      facts,
      computer,
      hand: async () => "undeliverable",
    });
    if (!input) return { problem: "unavailable" };
    const refs = [...new Set(Object.values(input.env))].sort();
    const entries: VaultEntry[] = [];
    for (const ref of refs) {
      const entry = await ready.vault.entry(ref);
      if (!entry?.discoverable) return { problem: "secret" };
      entries.push(entry);
    }
    const place = asker ? this.options.placedCopy?.(asker.task, computer.id) : undefined;
    const { operations } = elsewhereOperations(computer.id, facts, place);
    const decision = ready.authority.evaluate(refs, operations).effect;
    if (
      decision === "ask" &&
      computer.inPlace &&
      this.allowanceFor(ready, asker, entries, { facts, operations }, computer.id)
    )
      return { decision: "allow" };
    return { decision };
  }

  /**
   * Metadata-only rehearsal for the `inf:secrets:rehearse` request: which rules
   * a use would meet and its checked facts, without journaling, approving or
   * running anything. No surface calls it since the crew's pre-check (`check`)
   * took its place; the request goes with the contract's next major.
   */
  async rehearse(
    input: UseCheckInput,
  ): Promise<{ evaluation: Evaluation; operation: string; facts: RecipientFacts } | undefined> {
    const ready = this.ready;
    if (
      !ready ||
      !input.cwd ||
      !validInjection({ ...input, id: "rehearsal", reason: "Check rules without running" })
    )
      return undefined;
    const runDir = join(this.options.dir, "runs", `rehearsal-${randomUUID()}`);
    try {
      const recipient = await prepareRecipient(
        { argv: input.argv, cwd: input.cwd, env: input.env },
        runDir,
        this.options.environment().PATH ?? "",
      ).catch(() => undefined);
      if (!recipient || "refused" in recipient) return undefined;
      const refs = [...new Set(Object.values(input.env))].sort();
      return {
        evaluation: ready.authority.evaluate(refs, recipient.operations),
        operation: recipient.operation,
        facts: recipient.facts,
      };
    } finally {
      await rm(runDir, { recursive: true, force: true });
    }
  }

  /** Trusted secure entry's write. Never an agent operation, and there is no reveal. */
  async putSecret(
    ref: string,
    label: string,
    value: Buffer,
    options: SecretMetadataInput & {
      expectedVersion?: number;
      expectedRevision?: string | null;
    } = {},
  ): Promise<VaultEntry | undefined> {
    return this.change(async () => {
      if (!(await this.custodyCurrent())) return undefined;
      const previous = await this.ready?.vault.entry(ref);
      if (
        (options.expectedVersion !== undefined &&
          options.expectedVersion !== (previous?.version ?? 0)) ||
        (options.expectedRevision !== undefined &&
          options.expectedRevision !== (previous?.revision ?? null))
      )
        return undefined;
      // Invalidate already-prepared uses even if a remove/add would reuse a version number.
      this.materialEpoch += 1;
      this.secretWrites.set(ref, (this.secretWrites.get(ref) ?? 0) + 1);
      this.endReadAccess();
      // Only the allowances naming this secret end; another secret's write, such as a sign-in renewing its token, leaves them.
      this.taskUses.end({ ref });
      return this.ready?.vault.put(ref, label, value, options);
    });
  }

  async forgetSecret(
    ref: string,
    expectedVersion?: number,
    expectedRevision?: string,
  ): Promise<boolean> {
    return this.change(async () => {
      if (!(await this.custodyCurrent())) return false;
      const current = await this.ready?.vault.entry(ref);
      if (
        (expectedVersion !== undefined && current?.version !== expectedVersion) ||
        (expectedRevision !== undefined && current?.revision !== expectedRevision)
      )
        return false;
      this.materialEpoch += 1;
      this.secretWrites.set(ref, (this.secretWrites.get(ref) ?? 0) + 1);
      this.endReadAccess();
      this.taskUses.end({ ref });
      await this.ready?.vault.remove(ref);
      return true;
    });
  }

  backupRecovery(write: (files: RecoveryFiles) => Promise<RecoverySave>): Promise<RecoveryBackup> {
    return this.sealing.backupRecovery(write);
  }

  /** Whether this computer can confirm the person now; a headless start cannot. */
  async canConfirm(): Promise<boolean> {
    try {
      return (await this.options.authentication?.available()) === true;
    } catch {
      return false;
    }
  }

  copyValue(
    ref: string,
    shown: { version: number; revision: string },
    reason: (label: string) => string,
    write: (value: Buffer) => Promise<boolean>,
  ) {
    return this.copies.copyValue(ref, shown, reason, write);
  }

  pairedCopy(paired: string, input: PairedCopyInput): Promise<PairedCopyAnswer> {
    return this.copies.pairedCopy(paired, input);
  }

  sealedState(): Promise<{ home: string; revisions: string[] } | undefined> {
    return this.sealing.sealedState();
  }

  sealForStandbys<T>(seal: (files: RecoveryFiles, home: string) => T): Promise<T | "unavailable"> {
    return this.sealing.sealForStandbys(seal);
  }

  confirmMove(
    move: string,
    lock: { device: string; key: string; pq?: string },
    reason: string,
  ): Promise<"confirmed" | "refused" | "unavailable"> {
    return this.sealing.confirmMove(move, lock, reason);
  }

  endMove(move: string): void {
    this.sealing.endMove(move);
  }

  sealForMove<T>(move: string, seal: MoveSeal<T>): Promise<T | "unavailable"> {
    return this.sealing.sealForMove(move, seal);
  }

  /**
   * A home started from a copy takes the values sealed to this computer's own
   * lock (docs/devices.md, "Secrets on a computer that keeps a copy"): the
   * archive opens only with the key that lock opened, and becomes a new home
   * of Secrets exactly as a restore does - a fresh root, no saved decisions
   * and no approving devices. Where Secrets here hold none of their own it
   * asks no confirmation, since the captain confirmed this computer's lock on
   * it when it was named; replacing values this computer keeps (`replaceOwn`)
   * asks a fresh confirmation, as a restore does. The one exception to the
   * empty start is a move's: `files.carried` names the approving devices
   * sealed beside the archive and this computer's lock, which opened it, and
   * the new home starts with them only when they were sealed for that very
   * lock (docs/devices.md, "Approving devices in a move").
   */
  adoptStandby(
    files: StandbyFiles,
    pause: () => Promise<(() => void) | undefined>,
    replaceOwn = false,
  ): Promise<RecoveryRestore> {
    const carried = files.carried;
    const archive = Buffer.from(files.archive);
    const key = Buffer.from(files.key);
    return this.change(async () => {
      let contents: RecoveryContents | undefined;
      try {
        if (this.retired) return "unavailable";
        if (this.brokered.holdsResults()) return "busy";
        contents = openRecovery(archive, key);
        if (!contents) return "invalid";
        const start = takeoverStart({ archive, key, carried }, replaceOwn, STANDBY_REPLACE_REASON);
        return await this.replaceHome(start.reason, contents, pause, start.devices);
      } catch {
        return "unavailable";
      } finally {
        if (contents) clearRecovery(contents);
        archive.fill(0);
        key.fill(0);
      }
    });
  }

  /** A private native source and a pause capability from this owner's request coordinator. */
  restoreRecovery(
    files: RecoveryFiles,
    pause: () => Promise<(() => void) | undefined>,
  ): Promise<RecoveryRestore> {
    const archive = Buffer.from(files.archive);
    const key = Buffer.from(files.key);
    return this.change(async () => {
      let contents: RecoveryContents | undefined;
      try {
        if (this.retired) return "unavailable";
        if (this.brokered.holdsResults()) return "busy";
        contents = openRecovery(archive, key);
        if (!contents) return "invalid";
        return await this.replaceHome(RESTORE_REASON, contents, pause);
      } catch {
        return "unavailable";
      } finally {
        if (contents) clearRecovery(contents);
        archive.fill(0);
        key.fill(0);
      }
    });
  }

  /**
   * Start over where storage needs recovery (docs/secrets.md, "Starting over"):
   * a fresh root and empty authority, activated by the one native write a
   * restore makes, with no archive. A removed data folder beside its custody
   * items reads as tampered, as a rolled-back record does; the owner cannot tell
   * them apart, so only the captain's confirmed choice replaces that custody.
   * Values sealed under the old root are left unreadable and history is kept.
   */
  startOver(pause: () => Promise<(() => void) | undefined>): Promise<SecretsStartOver> {
    return this.change(async () => {
      try {
        if (this.retired) return "unavailable";
        const reading = await this.status();
        if (reading === "available" || reading === "uninitialized") return "unneeded";
        if (reading === "locked" || reading === "unavailable") return reading;
        const result = await this.replaceHome(START_OVER_REASON, undefined, pause);
        return result === "restored" ? "started" : result === "invalid" ? "unavailable" : result;
      } catch {
        return "unavailable";
      }
    });
  }

  /**
   * Restore's and start-over's shared activation: fresh native confirmation of
   * `reason` (none, null, for a copy's sealed values where none are kept here), a paused
   * coordinator, a synced stage, then one native write over the custody
   * observed before confirmation. The caller serializes it.
   */
  private async replaceHome(
    reason: string | null,
    contents: RecoveryContents | undefined,
    pause: () => Promise<(() => void) | undefined>,
    devices?: ReturnType<typeof takeoverStart>["devices"],
  ): Promise<RecoveryRestore> {
    let stage: StagedRecovery | undefined;
    let resume: (() => void) | undefined;
    try {
      if (this.brokered.holdsResults()) return "busy";
      const expected = await observeSecretHome(this.options.custody);
      if (typeof expected === "string") return expected === "lost" ? "unavailable" : expected;
      // Only a copy's sealed values where none are kept here come with no confirmation (`adoptStandby`).
      let confirmed = reason === null;
      try {
        if (reason !== null)
          confirmed = (await this.options.authentication?.confirm(reason)) === true;
      } catch {
        /* No fresh confirmation means no replacement. */
      }
      if (!confirmed) return "refused";
      resume = await pause();
      if (!resume || this.brokered.holdsResults()) return "busy";
      this.recovering = true;
      this.materialEpoch += 1;
      this.endReadAccess();
      this.taskUses.end();
      const history = this.ready
        ? await this.ready.journal.snapshot()
        : await openRecoveryHistory(this.options.dir, this.options.custody, this.now);
      if (typeof history === "string") return history;
      stage = await stageRecovery(this.options.dir, contents, history, this.now(), devices);
      const result = await stage.commit(this.options.custody, expected);
      if (result === "committed" || result === "unknown") {
        this.retired = true;
        this.ready?.keys.destroy();
        this.described.clear();
        this.forTaskRecords.clear();
        this.brokered.clear();
      }
      return result === "committed" ? "restored" : result;
    } finally {
      try {
        await stage?.dispose();
      } catch {
        /* An unused encrypted stage may remain; never claim erasure. */
      }
      this.recovering = false;
      resume?.();
    }
  }

  private change<T>(write: () => Promise<T>): Promise<T> {
    const next = this.mutation.then(write);
    this.mutation = next.catch(() => {});
    return next;
  }

  history(): HistoryItem[] {
    return this.ready?.journal.history() ?? [];
  }

  /** A bring's lines in the use journal (`bring.ts`): metadata only, never a value. */
  async journalBring(entry: JournalEntry): Promise<void> {
    if (!this.ready || this.retired || this.recovering)
      throw new Error("Secrets history is unavailable.");
    await this.ready.journal.append(entry);
  }

  async storageUse(): Promise<number> {
    let bytes = 0;
    for (const path of await secretHistoryFiles(this.options.dir)) bytes += (await stat(path)).size;
    return bytes;
  }

  exportHistory(): string | undefined {
    return this.ready?.journal.export();
  }

  async clearHistory(): Promise<"cleared" | "busy" | "unavailable"> {
    return this.change(async () => {
      if (this.retired || this.recovering) return "unavailable";
      if (!this.ready) return "unavailable";
      // All generations are removed inside the journal's writer turn, never
      // after a new request has been allowed to create the current file again.
      return this.ready.journal.clear(await secretHistoryFiles(this.options.dir));
    });
  }

  /** Custody is read again at every consumption: a locked or replaced root stops the use. */
  private async custodyCurrent(): Promise<boolean> {
    const ready = this.ready;
    if (!ready || this.recovering || this.retired) return false;
    try {
      const read = await ready.home.custody.read("root");
      if (read.kind !== "value") return false;
      const same = sha256(read.bytes).slice(0, 16) === ready.keys.fingerprint;
      read.bytes.fill(0);
      return same && !this.retired && !this.recovering;
    } catch {
      return false;
    }
  }
}
