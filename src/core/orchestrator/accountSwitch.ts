import { type Said, said, saidLine } from "@shared/i18n/said";
import { offeringKey, type Slot } from "@shared/modelSlots";
import { isOneActiveProvider } from "@shared/providers";
import { accountKeyOn, parseAccountKey } from "../placed/placedAccounts";
import type { ServedPool } from "../routing/computerPool";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import { briefCarriesPictures } from "./crewBrief";
import type { MoveAsk, TaskRuntime } from "./crewRuntime";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { TaskMovesHost } from "./taskMoves";

export type AccountSwitchDeps = {
  options: Pick<
    CrewSupervisorOptions,
    "tasks" | "router" | "accounts" | "inbox" | "machines" | "broadcastEvent"
  >;
  host: Pick<
    TaskMovesHost,
    | "machineOf"
    | "queuedShape"
    | "runtime"
    | "releaseSession"
    | "forgetRuntime"
    | "clearSignInCard"
    | "resumeTask"
    | "deliverPendingToTask"
    | "broadcastCrewCounts"
  >;
  /** Tasks moving now (`TaskMoves.isMoving`), shared with every other move. */
  moving: Set<string>;
  effortFor(
    record: TaskRecord,
    model: { provider: string; id: string },
    level: Slot,
  ): NonNullable<CrewmateSpec["thinkingLevel"]>;
  providerName(provider: string): string;
  servedThere(machine: string, taskId: string): Promise<ServedPool | undefined> | undefined;
  moveToProvider(taskId: string, ask: MoveAsk): Promise<void>;
};

/**
 * The task, the account it moves to, and optional context: `fromLabel` names
 * the spent account when the host moves it by itself (`ClaudeRunoutMoves`);
 * `queueIfBusy` queues the switch for after the current turn if mid-turn.
 */
export type SwitchMove = [
  taskId: string,
  accountId: string,
  ranOut?: { fromLabel?: string; queueIfBusy?: boolean },
];

/**
 * Move an idle task to another account of the provider it runs on
 * (docs/claude-client.md, "Moving work between Claude accounts"). A task on a
 * computer that runs work moves only to another of that computer's own
 * accounts, named by its key (`accountKey`). For spread providers (Claude),
 * the conversation carries on; for one-active providers (Antigravity), a new
 * conversation opens on the target account, and if the target's model list
 * lacks the task's current model, the task routes again at its level (handing
 * cross-provider replacements to `TaskMoves.runMove` rather than binding a
 * foreign model to the target account).
 */
export async function switchTaskAccount(
  deps: AccountSwitchDeps,
  ...[taskId, accountId, ranOut]: SwitchMove
): Promise<{ ok: boolean; said: Said }> {
  const { options, host, moving } = deps;
  const record = options.tasks.get(taskId);
  if (record?.status !== "active") return { ok: false, said: said("crewmateSwitchNotRunning") };
  const task = `${record.key || record.id} "${record.title}"`;
  const machine = host.machineOf(taskId);
  const there = parseAccountKey(accountId);
  if (machine !== (there?.deviceId ?? LOCAL_MACHINE_ID))
    return { ok: false, said: said("crewmateSwitchElsewhere", { task }) };
  const current = there ? options.machines?.accountOf(machine, taskId) : record.accountId;
  if (current === accountId)
    return { ok: false, said: said("crewmateSwitchAlreadyThere", { task }) };
  // Use on holds for every move, the captain's click included.
  if (options.accounts?.allowsTask?.(accountId, taskId) === false)
    return { ok: false, said: said("crewmateSwitchNotForProject", { task }) };
  const routed = options.router?.servedChoice(taskId);
  if (!routed) return { ok: false, said: said("crewmateSwitchNoModel", { task }) };
  if (moving.has(taskId)) return { ok: false, said: said("crewmateSwitchMoving", { task }) };
  const runtime = host.runtime(taskId);
  if (runtime?.turn.busy) {
    if (ranOut?.queueIfBusy) {
      runtime.turn.queueAccountSwitch({
        providerId: routed.model.provider,
        fallbackAccountId: accountId,
      });
      return { ok: true, said: said("crewmateSwitchAfterTurn", { task }) };
    }
    return { ok: false, said: said("crewmateSwitchBusy", { task }) };
  }
  moving.add(taskId);
  let crossProviderMove: MoveAsk | undefined;
  try {
    const thereSignIns = there
      ? await options.machines?.signInsOf(machine).catch(() => null)
      : null;
    const targetProvider = there
      ? thereSignIns?.accounts.find((row) => row.id === there.accountId)?.providerId
      : options.accounts?.providerOf?.(accountId, null);
    if (targetProvider && targetProvider !== routed.model.provider) {
      return { ok: false, said: said("crewmateSwitchOtherProvider", { task }) };
    }
    const label = there
      ? (thereSignIns?.accounts.find((row) => row.id === there.accountId)?.label ?? there.accountId)
      : (options.accounts?.labelOf?.(accountId) ?? accountId);
    // Decide "lacks the model" from the target account's model list alone,
    // never from allowance or sign-in state.
    let targetModel = routed.model;
    let targetSlot = routed.slot;
    const lacksModel = (() => {
      if (there) {
        const listed = thereSignIns?.served?.find(
          (entry) => entry.accountId === there.accountId,
        )?.models;
        if (!listed || listed.length === 0) return false;
        return !listed.some(
          (entry) => entry.provider === routed.model.provider && entry.id === routed.model.id,
        );
      }
      return options.accounts?.offersModel?.(accountId, routed.model, null) === false;
    })();
    if (lacksModel && options.router) {
      const router = options.router;
      const pool = there ? await deps.servedThere(machine, taskId) : undefined;
      const images = briefCarriesPictures(options.tasks, taskId, record.shape ?? undefined);
      const { override_model_id: _named, ...shape } = host.queuedShape(record);
      const builder = shape.kind === "review" ? shape.basis : undefined;
      const avoidProvider = builder ? router.servedProvider(builder) : undefined;
      const rerouted = await router.inOrder(async () => {
        const prepared = await router.prepare({
          ...(pool ? { pool } : {}),
          ...(avoidProvider ? { avoidProvider } : {}),
          images,
        });
        const preview = router.preview(record.prompt, shape, { ...prepared, taskId });
        const choice = preview.result.choice;
        if (!choice || preview.requiresReasoningWait) return { kind: "none" as const };
        if (choice.provider !== routed.model.provider) {
          return { kind: "cross" as const, model: offeringKey(choice) };
        }
        router.commit(taskId, preview);
        return {
          kind: "same" as const,
          model: { provider: choice.provider, id: choice.id },
          slot: preview.result.servedBucket ?? preview.result.bucket,
        };
      });
      if (rerouted.kind === "none") {
        return { ok: false, said: said("crewmateSwitchNoModel", { task }) };
      }
      if (rerouted.kind === "cross") {
        // Hand cross-provider reroutes to TaskMoves.runMove after releasing `moving`.
        crossProviderMove = { by: "captain", model: rerouted.model, keepCrashHold: true };
        return { ok: true, said: said("crewmateSwitchDone", { task, account: label }) };
      }
      targetModel = rerouted.model;
      targetSlot = rerouted.slot;
    }
    if (runtime) {
      host.releaseSession(runtime);
      host.forgetRuntime(taskId);
    }
    const oneActive = isOneActiveProvider(targetModel.provider);
    const line = saidLine(
      ranOut?.fromLabel
        ? said("crewmateClaudeRanOutMoved", { from: ranOut.fromLabel, account: label })
        : oneActive
          ? said("crewmateAccountSwitchedNewConversation", { account: label })
          : said("crewmateClaudeSwitched", { account: label }),
    );
    options.tasks.placement.recordMove(taskId, {
      model: targetModel,
      accountId: there ? null : accountId,
      actor: ranOut?.fromLabel ? "host" : "captain",
      text: line.text,
      data: {
        moved: { from: record.model, to: offeringKey(targetModel), accountId },
        said: line.said,
      },
    });
    host.clearSignInCard(taskId);
    // What waits was held to the account it left: its spent allowance's
    // reset, and the attempts it spent there. The new account takes it now.
    // Every account switch is the host's own or account-wide (a card naming
    // the tasks on a spent account, a pin, a queued switch), so it keeps a
    // crash hold: only a move asked for this task (`TaskMoves.requestMove`) answers it.
    options.inbox.movedProvider(taskId, { keepCrashHold: true });
    const resumed = await host.resumeTask(taskId, {
      model: targetModel,
      accountId: there?.accountId ?? accountId,
      thinkingLevel: deps.effortFor(record, targetModel, targetSlot),
      providerName: deps.providerName(targetModel.provider),
      ...(oneActive ? { fresh: true as const } : {}),
    });
    host.deliverPendingToTask(resumed);
    return { ok: true, said: said("crewmateSwitchDone", { task, account: label }) };
  } finally {
    moving.delete(taskId);
    host.broadcastCrewCounts();
    if (crossProviderMove) {
      void deps.moveToProvider(taskId, crossProviderMove);
    }
  }
}

/**
 * Carry out an account switch queued mid-turn once the turn reaches its idle
 * boundary: re-resolves the provider's current active account (never moving
 * onto an account that is no longer active), catches and broadcasts failures,
 * and falls back to `onFallback` when the switch is skipped, refused or fails.
 */
export function runQueuedTaskAccountSwitch(
  options: Pick<
    CrewSupervisorOptions,
    "tasks" | "router" | "machines" | "accounts" | "broadcastEvent"
  >,
  switchAccount: (taskId: string, accountId: string) => ReturnType<typeof switchTaskAccount>,
  task: TaskRuntime,
  onFallback: () => void,
): boolean {
  const queued = task.turn.takeAccountSwitch();
  if (!queued) return false;
  const taskId = task.id;
  const routedProvider = options.router?.servedChoice(taskId)?.model.provider;
  if (routedProvider && routedProvider !== queued.providerId) {
    onFallback();
    return true;
  }
  const computer = parseAccountKey(queued.fallbackAccountId)?.deviceId ?? null;
  let target: string | undefined;
  if (isOneActiveProvider(queued.providerId)) {
    const active = options.accounts?.activeAccount?.(queued.providerId, computer);
    if (options.accounts?.activeAccount) {
      target = active ? accountKeyOn(computer, active) : undefined;
    } else {
      target = queued.fallbackAccountId;
    }
  } else {
    target = queued.fallbackAccountId;
  }
  const record = options.tasks.get(taskId);
  const there = target ? parseAccountKey(target) : undefined;
  const current = there ? options.machines?.accountOf(there.deviceId, taskId) : record?.accountId;
  if (!target || current === target) {
    onFallback();
    return true;
  }
  void switchAccount(taskId, target)
    .then((answer) => {
      if (!answer.ok) {
        options.broadcastEvent({
          type: "firstmate_note",
          ...saidLine(answer.said),
          taskId,
        });
        onFallback();
      }
    })
    .catch((error) => {
      const detail = error instanceof Error ? error.message : String(error);
      const label = record ? `${record.key || record.id} "${record.title}"` : taskId;
      options.broadcastEvent({
        type: "firstmate_note",
        ...saidLine(said("crewmateAccountSwitchFailed", { task: label, detail })),
        taskId,
      });
      onFallback();
    });
  return true;
}
