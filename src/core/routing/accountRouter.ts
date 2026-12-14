import { usedOn } from "@shared/accountUseOn";
import { isOneActiveProvider } from "@shared/providers";
import type { QuotaSnapshotView } from "@shared/quota";
import { compareRunOutRoom } from "@shared/quotaSignals";
import {
  allowanceRowProviderOf,
  effectiveFromProvider,
  heldReadingNote,
  spentScopes,
} from "../quota/catalog";
import type { DecisionStore } from "../storage/decisionStore";
import { type AccountCandidate, isExhausted, selectAccount } from "./accountPolicy";
import type { PlacedWorkData, PlacedWorkScores } from "./placedWork";

/**
 * Binds the pure account-selection policy to live inputs (the vault's
 * account pool, the per-account quota snapshot, the provider pin, the
 * Firstmate flagship reservation) and records every decision with its
 * reasons in the decision ledger (`account` rows) - the "why this account"
 * surface, beside the `routing` rows.
 *
 * Selection happens only at attachment points: spawn and resume. A running
 * turn is never re-bound.
 *
 * Every pick reads the task's project first: an account whose Use on leaves
 * it out is never a candidate (`usedOn`), whatever else would rank it.
 */

/** The flagship keeps this much headroom in reserve from crewmate burn. */
export const FLAGSHIP_RESERVE_FLOOR_PERCENT = 15;

/**
 * The accounts one computer holds, as the selector reads them: the home's
 * own vault, or a computer that runs work's last report of its sign-ins
 * (`reportedAccountPool`). The rule reads both alike (docs/quota.md,
 * "Which account serves").
 */
export type AccountPool = {
  list(providerId?: string): {
    id: string;
    providerId: string;
    label: string;
    enabled: boolean;
    lastSelectedAt?: number;
  }[];
  pinnedAccount(providerId: string): string | undefined;
  connectedSync(accountId: string): boolean | undefined;
  /** Why a connected account serves nothing right now, if it does not. */
  withheldReason(accountId: string): string | undefined;
  markSelected(accountId: string): void;
  /** The account's Use on list; undefined is All projects (`AccountVault.limitedToSync`). */
  limitedToSync?(accountId: string): readonly string[] | undefined;
  /**
   * A spent allowance held on the account that its own reading does not
   * show (a standing `no_headroom` cut-off): the vault holds it as a typed
   * cut-off, and a computer that runs work reports it on the row while its
   * reading still shows room.
   */
  heldSpent?(accountId: string): boolean;
};

export type AccountSelectorOptions = {
  pool: AccountPool;
  placedWork?: PlacedWorkScores;
  /**
   * The computer that runs work whose accounts this selector picks among,
   * by its id: the work running there charges its reading (`PlacedWorkScores`).
   * Absent for the home's own.
   */
  placedSource?: string;
  quota: { latest(): QuotaSnapshotView | undefined };
  /** The Firstmate flagship account to protect, when one is pinned. */
  flagshipAccountId: () => string | null;
  /** The decision ledger every selection is recorded in. */
  decisions: Pick<DecisionStore, "recordAccount" | "latestRouting">;
  /** The clock a reading's windows and resets are read against; absent, the wall clock. */
  now?: () => number;
  /**
   * The models each account lists (`AccountVault.availableModelsByAccount`):
   * a crewmate's pick leaves out an account whose list names other models
   * but not this one, so the account bound serves the model routing chose.
   * An account with no list, or an empty one, stands in only when no
   * sibling's list names the model. Undefined, as for a computer too old
   * to list what it serves, every account stands in.
   */
  accountModels?: () =>
    | { accountId: string; models: { provider: string; id: string }[] }[]
    | undefined;
  /**
   * The project a task is in, by its id; null for an id that names no task,
   * such as a question asked for a purpose, which only an account on All
   * projects serves.
   */
  projectOf?: (taskId: string) => string | null;
  /**
   * How the decision row names the computer and its accounts, for a
   * computer that runs work: its id, and each account by its key at the
   * home (`accountKey`). Absent for the home, whose rows name its own ids.
   */
  recordAs?: { computer: string; key: (accountId: string) => string };
  /**
   * Runs one synchronous run of a resume's or a pick's reads inside one read
   * projection of the task record and the facts it composes, the computers'
   * sign-ins and settings among them (`TaskService.readProjection`); absent,
   * each read goes to its source.
   */
  readFacts?: <T>(read: () => T) => T;
};

export class AccountSelector {
  private readonly listsByEvaluation = new WeakMap<
    PlacedWorkData,
    ReturnType<NonNullable<AccountSelectorOptions["accountModels"]>> | undefined
  >();
  constructor(private readonly options: AccountSelectorOptions) {}

  /**
   * What a pick reads of the accounts, as one comparable string
   * (`AccountAttachment.servingState`), on whichever computer the pool is
   * of: each account's state, held spent allowance and Use on, the models
   * it lists, and whether each of its own allowance scopes is spent and
   * whether it answers on credits as read now (`spentScopes`), so a reset
   * that passes changes it with no new reading, and its Use on, so a task
   * waiting on a limit tries again once the limit changes.
   */
  servingState(): string {
    const pool = this.options.pool;
    const rows = this.options.quota.latest()?.providers ?? [];
    const now = this.options.now?.() ?? Date.now();
    return JSON.stringify([
      pool
        .list()
        .map((account) => [
          account.id,
          account.providerId,
          account.enabled,
          pool.pinnedAccount(account.providerId) === account.id,
          pool.connectedSync(account.id) ?? null,
          pool.withheldReason(account.id) ?? null,
          pool.limitedToSync?.(account.id) ?? null,
          pool.heldSpent?.(account.id) ?? null,
          rows
            .filter((row) => row.accountId === account.id)
            .map((row) => [row.provider, spentScopes(row, now)]),
        ]),
      this.options.accountModels?.() ?? null,
    ]);
  }

  /**
   * Pick the account of `piProviderId` serving a task spawn, and record why.
   * A crewmate's spawn names its `crew` model: the accounts are read in that
   * model's scope and ranked by the crew allowance bands, as routing ranked
   * the model (INF-1714); a decision model's call names none.
   */
  async selectForSpawn(
    taskId: string,
    provider: string,
    crew?: { model: string },
  ): Promise<string | undefined> {
    const pick = await this.pickForSpawn(taskId, provider, crew);
    pick.record();
    pick.selected();
    return pick.accountId;
  }

  /**
   * The account `selectForSpawn` would pick, with its writes kept apart: a
   * move that may still be abandoned after the pick - a stop, a quit or
   * another move meanwhile - writes the decision row (`record`) in the
   * move's own transaction, and marks the account selected (`selected`,
   * the turn-taking mark no transaction rolls back) only once that
   * transaction committed, so an abandoned move leaves neither.
   */
  async pickForSpawn(
    taskId: string,
    piProviderId: string,
    crew?: { model: string; passing?: readonly string[] },
  ): Promise<{ accountId?: string; record(): void; selected(): void }> {
    const placed = await this.preparePlaced();
    const decision = this.readFacts(() => this.decide(piProviderId, crew, placed, taskId));
    if (!decision) return { record: () => {}, selected: () => {} };
    const as = this.options.recordAs;
    const key = (accountId: string) => (as ? as.key(accountId) : accountId);
    const record = () => {
      const skipped = this.readFacts(() => ({
        leftOut: this.leftOutReasons(piProviderId, decision.project),
        withheld: this.withheldElsewhere(piProviderId),
      }));
      this.options.decisions.recordAccount({
        taskId,
        provider: piProviderId,
        accountId: decision.accountId ? key(decision.accountId) : null,
        reasons: [
          ...skipped.leftOut,
          ...decision.reasons,
          ...heldReadings(decision.pool, Date.now()),
          ...skipped.withheld,
        ],
        facts: {
          kind: "account-candidates",
          candidates: decision.candidates.map((fact) => {
            const at = decision.pool.find((row) => row.accountId === fact.accountId)?.heldReadingAt;
            const keyed = { ...fact, accountId: key(fact.accountId) };
            return at !== undefined ? { ...keyed, heldReadingAt: at } : keyed;
          }),
          ...(decision.pinned ? { pinned: true as const } : {}),
          ...(as ? { computer: as.computer } : {}),
        },
      });
    };
    const selected = () => {
      if (decision.accountId) this.options.pool.markSelected(decision.accountId);
    };
    return { ...(decision.accountId ? { accountId: decision.accountId } : {}), record, selected };
  }

  /**
   * A resume keeps a healthy account; otherwise it prepares a serving
   * sibling, whose decision (`record`) and selection mark (`selected`) are
   * written only once the resumed conversation is accepted. Healthy is on,
   * not known signed out and allowed the task's project by its Use on;
   * given the `model` it resumes on, also of that model's provider and
   * listing it, or listing nothing while no sibling's list names it, since
   * an account that does not serve the model cannot open the turn on any
   * computer. A spent allowance never moves a resume: its work moves only
   * through the run-out move (`runOutTarget`).
   */
  async reselectForResume(
    taskId: string,
    accountId: string | null,
    model?: { provider: string; id: string },
  ): Promise<{
    accountId?: string;
    changed: boolean;
    leftOut?: true;
    record?(): void;
    selected?(): void;
  }> {
    const ran = this.readFacts(() => this.resumeKeeps(taskId, accountId, model));
    if (accountId && ran.keeps) return { accountId, changed: false };
    // With no account left to bind, Use on is the cause only when an account
    // that is on would serve the model but leaves the project out.
    const leftOut = (provider: string, model?: string) =>
      this.readFacts(() => this.servesProject(provider, taskId, model))
        ? {}
        : { leftOut: true as const };
    const latest = this.options.decisions.latestRouting(taskId);
    if (!latest?.provider)
      return { changed: Boolean(accountId), ...(ran.providerId ? leftOut(ran.providerId) : {}) };
    // A sibling serves the model the resume asks for: a conversation that kept
    // its level resumes on that, not on a later routing row's.
    const routed = model
      ? { provider: model.provider, model: model.id }
      : { provider: latest.provider, model: latest.model };
    const pick = await this.pickForSpawn(
      taskId,
      routed.provider,
      routed.model ? { model: routed.model } : undefined,
    );
    return {
      ...(pick.accountId
        ? { accountId: pick.accountId }
        : leftOut(routed.provider, routed.model ?? undefined)),
      changed: pick.accountId !== (accountId ?? undefined),
      record: pick.record,
      selected: pick.selected,
    };
  }

  /**
   * Whether a resume keeps `accountId` (`reselectForResume`), and that
   * account's provider while the pool still lists it.
   */
  private resumeKeeps(
    taskId: string,
    accountId: string | null,
    model: { provider: string; id: string } | undefined,
  ): { keeps: boolean; providerId?: string } {
    const project = this.projectOf(taskId);
    const account = accountId
      ? this.options.pool.list().find((row) => row.id === accountId)
      : undefined;
    const serves =
      !model ||
      this.candidatesFor(model.provider, model.id, undefined, project).some(
        (row) => row.accountId === accountId,
      );
    const activeAllowed =
      !account ||
      !isOneActiveProvider(account.providerId) ||
      this.options.pool.pinnedAccount(account.providerId) === accountId;
    const keeps =
      accountId !== null &&
      account?.enabled === true &&
      activeAllowed &&
      serves &&
      this.options.pool.connectedSync(accountId) !== false &&
      this.allows(accountId, project);
    return { keeps, ...(account ? { providerId: account.providerId } : {}) };
  }

  /**
   * The account a crewmate's spawn on `model` would bind now, recording
   * nothing: routing ranks the model by this account's reading, so the
   * model and the account that serves it are judged on the same facts.
   * `placed` is the work the routing evaluation already read; `passing`
   * names accounts already failed to open the model. Undefined when no
   * account the task's project may use serves the model, which leaves the
   * model out of that task's choice.
   */
  crewAccount(
    piProviderId: string,
    model: string | undefined,
    placed?: PlacedWorkData,
    taskId?: string,
    passing?: readonly string[],
  ): string | undefined {
    const picked = this.decide(
      piProviderId,
      { ...(model !== undefined ? { model } : {}), ...(passing ? { passing } : {}) },
      placed,
      taskId,
    )?.accountId;
    if (picked) return picked;
    const project = this.projectOf(taskId);
    // In one-active mode, answer the active account even when spent so routing
    // ranks the model on its spent reading rather than falling back to another
    // account or the provider's aggregate reading.
    if (isOneActiveProvider(piProviderId)) {
      const active = this.options.pool.pinnedAccount(piProviderId);
      if (!active) return undefined;
      const candidate = this.candidatesFor(piProviderId, model, placed, project).find(
        (row) =>
          row.accountId === active &&
          row.enabled &&
          row.connected !== false &&
          row.withheld === undefined &&
          !passing?.includes(row.accountId),
      );
      return candidate?.accountId;
    }
    // No account the project may use has room: the model is ranked by the
    // allowed one with the most, so it reads as spent and the task waits.
    // Undefined would rank it by the provider's whole reading, a left-out
    // account's room among it.
    const all = this.options.pool.list(piProviderId);
    if (all.every((account) => this.allows(account.id, project))) return undefined;
    return this.candidatesFor(piProviderId, model, placed, project)
      .filter((row) => row.enabled && !passing?.includes(row.accountId))
      .sort(compareRunOutRoom)[0]?.accountId;
  }

  /**
   * Whether Use on leaves the task's project the offering: false only when
   * an account that is on would serve the provider's model (by the same
   * model lists a pick reads, `offering`) and every such account leaves the
   * project out. Without a model, any model of the provider counts. A
   * provider with no account at all is not this selector's to judge.
   * `placed` is the routing evaluation it is asked in, whose model lists
   * it shares (`modelLists`).
   */
  servesProject(
    piProviderId: string,
    taskId?: string,
    model?: string,
    placed?: PlacedWorkData,
  ): boolean {
    const all = this.options.pool.list(piProviderId);
    if (all.length === 0) return true;
    const project = this.projectOf(taskId);
    const lists = model ? this.modelLists(placed) : undefined;
    const on = (accounts: typeof all) =>
      this.offering(accounts, piProviderId, model, lists).some((account) => account.enabled);
    return !on(all) || on(all.filter((account) => this.allows(account.id, project)));
  }

  /** Whether the account's Use on allows `project` (`usedOn`). */
  allows(accountId: string, project: string | null): boolean {
    return usedOn(this.options.pool.limitedToSync?.(accountId), project);
  }

  /** The project a task is in, or null for work tied to no project. */
  projectOf(taskId: string | undefined): string | null {
    return taskId ? (this.options.projectOf?.(taskId) ?? null) : null;
  }

  /**
   * Each lookup reads the pool anew, and a computer's pool narrows its last
   * report against the kept models in settings on every read: a run of
   * lookups inside one projection narrows that report once.
   */
  private readFacts<T>(read: () => T): T {
    return this.options.readFacts ? this.options.readFacts(read) : read();
  }

  private decide(
    piProviderId: string,
    crew: { model?: string; passing?: readonly string[] } | undefined,
    placed: PlacedWorkData | undefined,
    taskId?: string,
  ) {
    const project = this.projectOf(taskId);
    // An account that already failed to open the model is passed over.
    const candidates = this.candidatesFor(piProviderId, crew?.model, placed, project).filter(
      (row) => !crew?.passing?.includes(row.accountId),
    );
    if (candidates.length === 0) return undefined;
    const pinned = this.options.pool.pinnedAccount(piProviderId);
    const flagship = this.options.flagshipAccountId();
    return {
      ...selectAccount({
        providerId: piProviderId,
        candidates,
        ...(pinned ? { pinnedAccountId: pinned } : {}),
        ...(flagship
          ? { protect: { accountId: flagship, floorPercent: FLAGSHIP_RESERVE_FLOOR_PERCENT } }
          : {}),
        ...(crew ? { bands: true } : {}),
        project,
      }),
      pool: candidates,
      project,
    };
  }

  /**
   * The account of the provider that would take `project`'s work off
   * `fromAccountId` if the captain moved it (the switch card): past the pin,
   * since the captain's click is the move, never past Use on. Records
   * nothing.
   */
  roomElsewhere(
    piProviderId: string,
    fromAccountId: string | undefined,
    project: string | null,
  ): string | undefined {
    const candidates = this.candidatesFor(piProviderId, undefined, undefined, project).filter(
      (row) => fromAccountId === undefined || row.accountId !== fromAccountId,
    );
    if (candidates.length === 0) return undefined;
    const flagship = this.options.flagshipAccountId();
    return selectAccount({
      providerId: piProviderId,
      candidates,
      ...(flagship
        ? { protect: { accountId: flagship, floorPercent: FLAGSHIP_RESERVE_FLOOR_PERCENT } }
        : {}),
      project,
      // Only for the switch card's offer to the captain, never for binding.
      accountMode: "spread",
    }).accountId;
  }

  /**
   * The account work on `fromAccountId` moves to by itself once that one
   * ran out (docs/claude-client.md, "Moving work between Claude accounts"):
   * one that serves `model` now and whose Use on allows the work's
   * `project`, ranked by room alone (`compareRunOutRoom`). An account a
   * spent allowance still holds whatever its reading says reads as no room
   * (`AccountPool.heldSpent`), so work never moves onto it only to move
   * again. Records nothing.
   */
  runOutTarget(
    piProviderId: string,
    fromAccountId: string,
    model: string | undefined,
    project: string | null,
  ): string | undefined {
    if (isOneActiveProvider(piProviderId)) return undefined;
    const candidates = this.candidatesFor(piProviderId, model, undefined, project).filter(
      (row) =>
        row.accountId !== fromAccountId &&
        row.enabled &&
        row.connected !== false &&
        row.withheld === undefined &&
        !isExhausted(row),
    );
    const best = candidates.sort(compareRunOutRoom)[0];
    return best?.accountId;
  }

  /** The active account (pin) of a one-active provider, or undefined. */
  activeAccount(providerId: string): string | undefined {
    return isOneActiveProvider(providerId)
      ? this.options.pool.pinnedAccount(providerId)
      : undefined;
  }

  /**
   * Whether the account's model list offers `model` (ignoring allowance,
   * health, and pin). Answers true when no non-empty model list is on hand
   * for the account.
   */
  offersModel(accountId: string, model: { provider: string; id: string }): boolean {
    const listed = this.options
      .accountModels?.()
      ?.find((row) => row.accountId === accountId)?.models;
    if (!listed || listed.length === 0) return true;
    return listed.some((entry) => entry.provider === model.provider && entry.id === model.id);
  }

  /**
   * Whether the account serves `model` for `project`'s work now, as a pick
   * reads it: its Use on allows the project, and it is on, connected,
   * withheld by nothing, with allowance left, and listing the model - or
   * listing nothing while no allowed sibling's list names it.
   */
  servesNow(
    accountId: string,
    model: { provider: string; id: string },
    project: string | null,
  ): boolean {
    if (
      isOneActiveProvider(model.provider) &&
      this.options.pool.pinnedAccount(model.provider) !== accountId
    )
      return false;
    const candidate = this.candidatesFor(model.provider, model.id, undefined, project).find(
      (row) => row.accountId === accountId,
    );
    return (
      candidate !== undefined &&
      candidate.enabled &&
      candidate.connected !== false &&
      candidate.withheld === undefined &&
      !isExhausted(candidate)
    );
  }

  /**
   * Whether the account serves the task's work at all now, so its
   * provider's models are offered where it runs: it serves (`serving`) and
   * its Use on allows the task's project. A spent reading still offers;
   * routing reads it and holds.
   */
  offers(accountId: string, taskId?: string): boolean {
    return this.serving(accountId) && this.allows(accountId, this.projectOf(taskId));
  }

  /**
   * Whether the account serves any work now, whatever its Use on: on, not
   * known signed out, withheld by nothing and holding no spent allowance
   * its reading misses (`AccountPool.heldSpent`).
   */
  serving(accountId: string): boolean {
    return this.servingButSpent(accountId) && this.options.pool.heldSpent?.(accountId) !== true;
  }

  /**
   * Whether a standing spent allowance alone keeps the account from serving
   * the task's work (`AccountPool.heldSpent`): its provider's models stay
   * offered where it runs, read as spent until the hold's reset, so a start
   * there names the spent allowance and never asks for a sign-in it has.
   */
  heldOnlySpent(accountId: string, taskId?: string): boolean {
    return (
      this.options.pool.heldSpent?.(accountId) === true &&
      this.servingButSpent(accountId) &&
      this.allows(accountId, this.projectOf(taskId))
    );
  }

  private servingButSpent(accountId: string): boolean {
    const pool = this.options.pool;
    const account = pool.list().find((row) => row.id === accountId);
    if (!account?.enabled || pool.connectedSync(accountId) === false) return false;
    if (
      isOneActiveProvider(account.providerId) &&
      pool.pinnedAccount(account.providerId) !== accountId
    )
      return false;
    return pool.withheldReason(accountId) === undefined;
  }

  /** The work running on each account, read once for one pick, against this computer's reading. */
  private async preparePlaced(): Promise<PlacedWorkData | undefined> {
    return this.options.placedWork?.prepare(
      this.options.quota.latest()?.providers ?? [],
      Date.now(),
      this.options.placedSource,
    );
  }

  labelOf(accountId: string): string | undefined {
    return this.options.pool.list().find((account) => account.id === accountId)?.label;
  }

  providerOf(accountId: string): string | undefined {
    return this.options.pool.list().find((account) => account.id === accountId)?.providerId;
  }

  /** The accounts of the provider whose Use on leaves out `project`, for the record. */
  private leftOutReasons(piProviderId: string, project: string | null): string[] {
    return this.options.pool
      .list(piProviderId)
      .filter((account) => account.enabled && !this.allows(account.id, project))
      .map(
        // i18n-exempt: a routing record's reason, read by the first mate's model, never shown as is.
        (account) => `skipped ${account.label}: its Use on leaves out this project`,
      );
  }

  /**
   * The accounts of other providers the pool left out because they serve
   * nothing right now (their models never reached routing), so the row says
   * why they were not in the running.
   */
  private withheldElsewhere(piProviderId: string): string[] {
    return this.options.pool.list().flatMap((account) => {
      if (account.providerId === piProviderId || !account.enabled) return [];
      const reason = this.options.pool.withheldReason(account.id);
      return reason
        ? [`skipped ${account.label} (${account.providerId}): withheld (${reason})`]
        : [];
    });
  }

  /**
   * Which models each account's sign-in lists, read once per routing
   * evaluation: every model it ranks shares that evaluation's `placed`
   * read, and an actual pick prepares its own.
   */
  private modelLists(placed: PlacedWorkData | undefined) {
    if (!placed) return this.options.accountModels?.();
    if (!this.listsByEvaluation.has(placed))
      this.listsByEvaluation.set(placed, this.options.accountModels?.());
    return this.listsByEvaluation.get(placed);
  }

  /**
   * The accounts among `accounts` that serve `model`: those whose sign-in
   * lists it, or, when none does, those with no list yet to stand in.
   */
  private offering<T extends { id: string }>(
    accounts: T[],
    piProviderId: string,
    model: string | undefined,
    lists: ReturnType<NonNullable<AccountSelectorOptions["accountModels"]>> | undefined,
  ): T[] {
    if (!model) return accounts;
    const serving = (accountId: string): boolean | undefined => {
      const listed = lists?.find((row) => row.accountId === accountId)?.models;
      if (!listed || listed.length === 0) return undefined;
      return listed.some((entry) => entry.provider === piProviderId && entry.id === model);
    };
    const confirmed = accounts.filter((account) => serving(account.id) === true);
    return confirmed.length > 0
      ? confirmed
      : accounts.filter((account) => serving(account.id) === undefined);
  }

  private candidatesFor(
    piProviderId: string,
    model: string | undefined,
    placed: PlacedWorkData | undefined,
    project: string | null,
  ): AccountCandidate[] {
    const snapshot = this.options.quota.latest();
    const rows = placed?.readings ?? snapshot?.providers;
    const quotaId = allowanceRowProviderOf(piProviderId);
    const now = this.options.now?.() ?? Date.now();
    // Every account is scored against one read of the placed work.
    const placedWork = this.options.placedWork;
    const data = placed;
    const lists = model ? this.modelLists(placed) : undefined;
    // Use on comes first: an account the project may not use never stands
    // in for, or is stood in for by, one it may.
    const accounts = this.options.pool
      .list(piProviderId)
      .filter((account) => this.allows(account.id, project));
    return this.offering(accounts, piProviderId, model, lists).map((account) => {
      const row = rows?.find(
        (provider) => provider.accountId === account.id && provider.provider === quotaId,
      );
      const effective = effectiveFromProvider(row, now, model);
      const score =
        row && data
          ? placedWork?.score(row, now, model, data, this.options.placedSource)
          : undefined;
      const connected = this.options.pool.connectedSync(account.id);
      const withheld = this.options.pool.withheldReason(account.id);
      const useOn = this.options.pool.limitedToSync?.(account.id);
      // A held spent allowance reads as no room left, whatever the reading says.
      const held = this.options.pool.heldSpent?.(account.id) === true;
      return {
        ...(useOn ? { useOn } : {}),
        accountId: account.id,
        label: account.label,
        enabled: account.enabled,
        ...(connected !== undefined ? { connected } : {}),
        ...(withheld ? { withheld } : {}),
        ...(effective.effectivePercentRemaining !== undefined
          ? { effectivePercentRemaining: effective.effectivePercentRemaining }
          : {}),
        ...(effective.paceStatus ? { paceStatus: effective.paceStatus } : {}),
        ...(effective.spendPriority !== undefined
          ? { spendPriority: effective.spendPriority }
          : {}),
        ...(effective.lastsThroughReset !== undefined
          ? { lastsThroughReset: effective.lastsThroughReset }
          : {}),
        ...(effective.heldReadingAt !== undefined
          ? { heldReadingAt: effective.heldReadingAt }
          : {}),
        ...score,
        ...(held ? { effectivePercentRemaining: 0 } : {}),
        ...(effective.onCredits && !held ? { onCredits: true, band: "credits" as const } : {}),
        ...(account.lastSelectedAt !== undefined ? { lastSelectedAt: account.lastSelectedAt } : {}),
      };
    });
  }
}

/**
 * One record line per account read from a held Claude row's last reading
 * (`routingRow`), naming its age, so the record never passes it off as a
 * fresh reading.
 */
function heldReadings(candidates: readonly AccountCandidate[], now: number): string[] {
  return candidates.flatMap((candidate) =>
    candidate.heldReadingAt === undefined
      ? []
      : [`${candidate.label}: ${heldReadingNote(candidate.heldReadingAt, now)}`],
  );
}
