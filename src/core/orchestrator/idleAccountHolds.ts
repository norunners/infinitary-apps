import type { CutOffClass } from "@shared/authFailure";
import type { TaskRecord } from "../storage/taskRecords";
import type { IdleLadderHost } from "./idleLadder";
import {
  CUT_OFF_ONCE_PREFIX,
  cutOffOnce,
  heldModelOf,
  modelHoldKey,
  providerBackOnce,
  providerBackWake,
  providerCutOffWake,
} from "./outageWakes";
import type { IdleRule } from "./reportSort";
import type { TypedWake, WakeTask } from "./wakes";

/** What says which account serves a task: this Mac's own on its record, or where it runs. */
export type TaskAccount = Pick<TaskRecord, "id" | "accountId" | "deviceId">;

/**
 * What crew delivery reads of an account's serveability (the cut-off
 * contract, docs/quota.md "Typed cut-offs"): the typed cut-off standing on
 * it - the one predicate the hold and the wakes read - from the vault.
 */
export type AccountServeability = {
  /** The cut-off standing on the account, if any (`AccountVault.cutOff`). */
  cutOff(accountId: string): { class: CutOffClass; since: number; resetsAt?: number } | undefined;
  /**
   * A hold on one model of the account, for usage credits the plan does not
   * cover (`AccountVault.modelHolds`, or a computer's row of its own account); absent, none.
   */
  modelHeld?(accountId: string, model: string): { since: number; resetsAt: number } | undefined;
  /** The account's provider as the captain names it. */
  providerName(accountId: string): string;
  /**
   * Whether what stands on the account can be read now; absent, always. A
   * computer that runs work that has said nothing of its sign-ins since
   * this Mac started is not known yet, so a cut-off it told of is neither
   * held nor called over.
   */
  known?(accountId: string): boolean;
  /** Whether a task on the cut-off account moves by itself to another (`claudeRunOutTarget`). */
  movesByItself?(taskId: string, accountId: string): boolean;
};

/**
 * The ref an account's cut-off wakes go out under: none, since they are
 * about an account, not one task - so a task closing never purges them, and
 * their once-names are the account's alone.
 */
const ACCOUNT_WAKE_REF = "";

/** What the holds need of the ladder's host. */
export type AccountHoldsHost = Pick<
  IdleLadderHost,
  | "tasks"
  | "inbox"
  | "serveability"
  | "placedAccount"
  | "recordSort"
  | "notifyOp"
  | "accountBack"
  | "deliverLane"
>;

/**
 * The account holds on crew lanes (docs/inbox.md, "A lane on a withheld
 * account"): the one hold predicate every reader asks through the ladder,
 * and the wakes that tell the first mate once when a cut-off starts and once
 * when it ends. The ladder (`idleLadder.ts`) composes it and runs
 * `checkCutOffs` on each pass.
 */
export class AccountHolds {
  constructor(private readonly host: AccountHoldsHost) {}

  /**
   * The one hold predicate (the cut-off contract): a typed cut-off stands
   * on the task's account - a refusal, a lost sign-in, or a spent allowance
   * until the vault clears it at its reset. Its lane is not attempted, and
   * the account's wakes speak for it rather than the honest retry's own.
   * Every other reason an account serves nothing (no client, a read that
   * says not connected) holds nothing: the turn is attempted and fails the
   * way it always has, so someone hears it. A task on another computer is
   * served there by that computer's own sign-in (docs/helper.md, "Its own
   * sign-ins"), so a cut-off, or a hold on the task's model, that computer
   * says stands on it holds the task, and none on this Mac's accounts does.
   */
  cutOffHolds(record: TaskAccount): boolean {
    return this.heldBy(record) !== undefined;
  }

  heldBy(record: TaskAccount):
    | {
        account: string;
        cutOff: { class: CutOffClass; since: number; resetsAt?: number; model?: string };
      }
    | undefined {
    const account = this.servingAccount(record);
    if (!account) return undefined;
    const cutOff = this.host.serveability?.cutOff(account);
    if (cutOff) return { account, cutOff };
    const model = this.modelOf(record.id);
    const held = model ? this.host.serveability?.modelHeld?.(account, model) : undefined;
    return held
      ? {
          account,
          cutOff: { class: "no_headroom", since: held.since, resetsAt: held.resetsAt, model },
        }
      : undefined;
  }

  /** The model id a task's turns are routed to, without its provider. */
  private modelOf(taskId: string): string | undefined {
    const routed = this.host.tasks.get(taskId)?.model;
    return routed ? routed.slice(routed.indexOf("/") + 1) : undefined;
  }

  /**
   * The account a task's turns are served by, as the cut-off contract keys
   * it: its record's, one of this Mac's - or, for a task on a computer that
   * runs work, that computer's own account its conversation there is bound
   * to, never one of this Mac's.
   */
  private servingAccount(record: TaskAccount): string | undefined {
    if (record.deviceId) return this.host.placedAccount?.(record.deviceId, record.id);
    return record.accountId ?? undefined;
  }

  /**
   * The cut-off on crew lanes (docs/inbox.md, "A lane on a withheld
   * account"): the Firstmate hears one typed fact when a cut-off on an
   * account pauses the crewmates on it, and one when it ends. Each goes out
   * once, under a name the inbox keeps durably (`cutOffOnce`,
   * `providerBackOnce`), so a restart neither repeats the first nor loses
   * the second: a cut-off heard about and not yet over is read back from
   * those names. The end makes the lanes' kept rows due at once and
   * delivers them. Nothing here changes a crewmate's model - the Firstmate
   * decides that with its own tools.
   *
   * Runs on the tick, at boot, when a turn meets a cut-off, and when the
   * vault records or clears one; every run is idempotent.
   */
  checkCutOffs(): void {
    const serveability = this.host.serveability;
    if (!serveability) return;
    const open = this.openTasksByAccount();
    for (const [accountId, tasks] of open) {
      const cutOff = serveability.cutOff(accountId);
      if (!cutOff) {
        this.checkModelHolds(accountId, tasks);
        continue;
      }
      if (this.host.inbox.woken(ACCOUNT_WAKE_REF, cutOffOnce(accountId, cutOff.since))) continue;
      const wake = providerCutOffWake(
        { id: accountId, provider: serveability.providerName(accountId) },
        cutOff,
        tasks,
        (task) => serveability.movesByItself?.(task.id, accountId) === true,
      );
      this.recordAccountWake(
        tasks,
        wake,
        `its account stopped serving (${cutOff.class}), so its lane holds with its guidance kept, or moves by itself between turns to an account with room whose Use on allows its project; the first mate heard it once for the account.`,
        "provider-cut-off",
      );
    }
    for (const [key, since] of this.cutOffsHeard()) {
      if (this.host.inbox.woken(ACCOUNT_WAKE_REF, providerBackOnce(key, since))) continue;
      const heldModel = heldModelOf(key);
      const accountId = heldModel?.accountId ?? key;
      // Not known yet - a computer that has not said - is not over.
      if (serveability.known?.(accountId) === false) continue;
      // Back means the cut-off ended: the one predicate. A failure after it
      // speaks for itself.
      if (serveability.cutOff(accountId)) continue;
      if (heldModel && serveability.modelHeld?.(accountId, heldModel.model)) continue;
      const tasks = (open.get(accountId) ?? []).filter(
        (task) => !heldModel || this.modelOf(task.id) === heldModel.model,
      );
      const goingOn = tasks.filter((task) => this.host.inbox.endOutage(task.id));
      const wake = providerBackWake(
        {
          id: accountId,
          provider: serveability.providerName(accountId),
          ...(heldModel ? { model: heldModel.model } : {}),
        },
        since,
        goingOn,
      );
      this.recordAccountWake(
        goingOn,
        wake,
        "its account serves again, so its kept guidance is due now; the first mate heard it.",
        "provider-back",
      );
      for (const task of tasks) {
        this.host.accountBack?.(task.id);
        this.host.deliverLane(task.id);
      }
    }
  }

  /**
   * The crewmates on one held model of an account that serves its others:
   * the Firstmate hears the hold once per model, as for an account's cut-off,
   * and its end through the same back wake (`checkCutOffs`).
   */
  private checkModelHolds(accountId: string, tasks: readonly WakeTask[]): void {
    const serveability = this.host.serveability;
    if (!serveability?.modelHeld) return;
    const byModel = new Map<string, WakeTask[]>();
    for (const task of tasks) {
      const model = this.modelOf(task.id);
      if (!model) continue;
      byModel.set(model, [...(byModel.get(model) ?? []), task]);
    }
    for (const [model, onModel] of byModel) {
      const held = serveability.modelHeld(accountId, model);
      if (!held) continue;
      const once = cutOffOnce(modelHoldKey(accountId, model), held.since);
      if (this.host.inbox.woken(ACCOUNT_WAKE_REF, once)) continue;
      const wake = providerCutOffWake(
        { id: accountId, provider: serveability.providerName(accountId), model },
        { class: "no_headroom", since: held.since, resetsAt: held.resetsAt },
        onModel,
      );
      this.recordAccountWake(
        onModel,
        wake,
        // i18n-exempt: the decision ledger's reason, read by no person
        `its model ${model} needs usage credits that are used up, so its lane holds with its guidance kept; the first mate heard it once for the model.`,
        "provider-cut-off",
      );
    }
  }

  accountOf(taskId: string): string | undefined {
    const record = this.host.tasks.get(taskId);
    return record ? this.servingAccount(record) : undefined;
  }

  /** The open work tasks one account serves, oldest first. */
  tasksOnAccount(accountId: string): WakeTask[] {
    return this.openTasksByAccount().get(accountId) ?? [];
  }

  /**
   * The open work tasks served by each account, oldest first: this Mac's
   * own, and a computer's own for a task on that computer.
   */
  private openTasksByAccount(): Map<string, WakeTask[]> {
    const open = new Map<string, WakeTask[]>();
    for (const record of this.host.tasks.listActive()) {
      if (record.kind !== "work") continue;
      const account = this.servingAccount(record);
      if (!account) continue;
      const tasks = open.get(account) ?? [];
      tasks.push({ id: record.id, title: record.title });
      open.set(account, tasks);
    }
    return open;
  }

  /**
   * The newest hold the Firstmate heard about under each hold key (an
   * account id, or a `modelHoldKey`), read back from the names its wakes
   * went out once under.
   */
  private cutOffsHeard(): Map<string, number> {
    const heard = new Map<string, number>();
    for (const name of this.host.inbox.wokenNames(ACCOUNT_WAKE_REF, CUT_OFF_ONCE_PREFIX)) {
      const split = name.lastIndexOf(":");
      const holdKey = name.slice(CUT_OFF_ONCE_PREFIX.length, split);
      const since = Number(name.slice(split + 1));
      if (!holdKey || !Number.isFinite(since)) continue;
      heard.set(holdKey, Math.max(heard.get(holdKey) ?? since, since));
    }
    return heard;
  }

  /**
   * An account's wake, and one ledger row per task it names, each with the
   * wake's facts; the wake itself rides the first row's transaction. A wake
   * that names no task has no row to ride.
   */
  private recordAccountWake(
    tasks: readonly WakeTask[],
    wake: TypedWake,
    reason: string,
    rule: IdleRule,
  ): void {
    const [first, ...rest] = tasks;
    if (!first) {
      this.host.notifyOp(wake, "agent");
      return;
    }
    this.host.recordSort(first.id, first.title, wake, "captain", reason, rule, () =>
      this.host.notifyOp(wake, "agent"),
    );
    for (const task of rest) {
      this.host.recordSort(task.id, task.title, wake, "captain", reason, rule, () => {});
    }
  }
}
