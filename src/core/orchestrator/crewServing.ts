import type { ClaudeAccessSource } from "@shared/claudeAccess";
import type { FmEvent } from "@shared/events";
import { offeringKey } from "@shared/modelSlots";
import { LOCAL_MACHINE_ID, type SessionEvent } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import { modelMoveWords } from "../tasks/recordActivity";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import { signInCardText } from "./crewSignIn";
import { signInProvider } from "./crewTurnSignIn";
import { wakeTakenBy } from "./wakes";

/**
 * The sign-in card a crewmate's turn raises when its provider no longer
 * accepts the sign-in: one per task, taken down once the account it was held
 * on serves again (`IdleLadder.checkCutOffs`).
 */
export function crewSignInCardId(taskId: string): string {
  return `card-auth-${taskId}`;
}

/**
 * What a crewmate's turns are served on (docs/claude-client.md; docs/helper.md,
 * "Its own sign-ins"): the model kept on its task's record, the first mate told
 * once of a model its routing did not choose, each response's usage booked on
 * its account, and the sign-in card a turn raises when that account's provider
 * no longer accepts the sign-in. Shares the crew's state through `CrewCore`.
 */
export class CrewServing {
  constructor(private readonly core: CrewCore) {}

  /** The sign-in card's body (`signInCardText`), from what the host knows of the task. */
  private signInCardBody(task: TaskRuntime): string {
    const record = this.core.options.tasks.get(task.id);
    const device = record?.deviceId;
    const label = task.accountId ? this.core.options.accounts?.labelOf(task.accountId) : undefined;
    return signInCardText({
      where: device ? this.core.options.machines?.placeOf(device).where : undefined,
      provider: signInProvider(task.session?.modelRef()?.provider, record?.model),
      label,
      access: this.accessOf(task),
    });
  }

  /**
   * The Claude access set up for Claude Code on the account the task's turns
   * are served by, on whichever computer holds it (docs/helper.md, "Its own
   * sign-ins").
   */
  accessOf(task: TaskRuntime): ClaudeAccessSource | undefined {
    const account = this.servingAccount(task);
    return account ? this.core.options.accounts?.accessOf?.(account) : undefined;
  }

  async presentSignInCard(task: TaskRuntime): Promise<void> {
    let move: { arg: string; modelName: string } | undefined;
    try {
      const plan = await this.core.moves.planMove(task.id);
      if (!("refused" in plan) && plan.from)
        move = {
          arg: `${task.id}:${plan.from}:${offeringKey(plan.choice)}`,
          modelName: this.modelName(plan.choice),
        };
    } catch (error) {
      console.warn("[crew] another model could not be evaluated:", error);
    }
    const record = this.core.options.tasks.get(task.id);
    if (!record || TaskService.isClosed(record) || this.core.tasks.get(task.id) !== task) return;
    const access = this.accessOf(task);
    const account = this.core.ladder.accountOf(task.id);
    const facts = { ...(account ? { account } : {}), ...(move ? { move } : {}) };
    this.core.cards.hostCards.addAuthDecisionCard(
      crewSignInCardId(task.id),
      task.title,
      this.signInCardBody(task),
      { taskId: task.id, ...facts, ...(access ? { access } : {}) },
    );
  }

  /** A model by its Settings name, as the sign-in card's Move names it. */
  modelName(model: { provider: string; id: string }): string {
    return this.core.options.modelName?.(model) ?? model.id;
  }

  /**
   * The model answering for a crewmate, kept on its task's record whenever
   * the record names another (FI3-967): the record, and so the fact strip
   * and the crew's labels, name the model doing the work, and the timeline
   * and the feed say what moved it - the backend's own fallback, or a
   * reattach that asked for the routed model again. The routing ledger keeps
   * the router's decision as it was made. A record that named no model
   * learns it without a line: nothing moved.
   */
  recordServedModel(
    task: TaskRuntime,
    event: Extract<SessionEvent, { type: "model_served" }>,
  ): void {
    const record = this.core.options.tasks.get(task.id);
    if (!record || TaskService.isClosed(record)) return;
    const served = `${event.model.provider}/${event.model.id}`;
    if (record.model === served) return;
    this.noticeUnaskedModel(task, record, event);
    if (!record.model) {
      this.core.options.tasks.starts.recordServedModel(task.id, event.model);
      return;
    }
    const name = (ref: { provider: string; id: string }) =>
      this.core.options.router?.modelLabel(ref) ?? ref.id;
    const slash = record.model.indexOf("/");
    const was =
      slash > 0
        ? { provider: record.model.slice(0, slash), id: record.model.slice(slash + 1) }
        : undefined;
    const fallback = event.fallback;
    const from = fallback?.from ?? was;
    this.core.options.tasks.starts.recordServedModel(task.id, event.model, {
      text: modelMoveWords({
        from: from ? name(from) : record.model,
        to: name(event.model),
        fallback: fallback !== undefined,
      }),
      data: {
        servedModel: served,
        from: record.model,
        ...(fallback
          ? {
              fallback: {
                from: `${fallback.from.provider}/${fallback.from.id}`,
                ...(fallback.category ? { category: fallback.category } : {}),
              },
            }
          : {}),
      },
    });
  }

  /**
   * The first mate is told once when a task answers on a model its routing
   * did not choose (INF-1272): both models, why, and whether the captain
   * named the one asked for, so it can tell them. An answer back on the
   * asked model, or on a task that never routed, says nothing.
   */
  private noticeUnaskedModel(
    task: TaskRuntime,
    record: TaskRecord,
    event: Extract<SessionEvent, { type: "model_served" }>,
  ): void {
    const choice = this.core.options.router?.servedChoice(task.id);
    const asked = choice?.model;
    if (!asked || offeringKey(asked) === offeringKey(event.model)) return;
    const named = record.shape?.override_model_id;
    const category = event.fallback?.category;
    this.core.hooks().notifyOp(
      {
        facts: {
          kind: "model-unasked",
          task: { id: record.id, key: record.key || record.id, title: record.title },
          asked: this.modelName(asked),
          served: this.modelName(event.model),
          cause: event.fallback ? "fallback" : "client",
          ...(category ? { category } : {}),
          named: named !== undefined && choice?.named === true,
        },
        once: `model-unasked:${offeringKey(asked)}:${offeringKey(event.model)}`,
      },
      "agent",
      record.id,
    );
  }

  /**
   * `observed` usage (`FmEvent` `observed`) had no accounting record: Observe
   * keeps it with its wake, and no cost limit checks it.
   */
  recordUsage(
    task: TaskRuntime,
    usage: NonNullable<Extract<FmEvent, { type: "turn_end" }>["usage"]>,
    observed = false,
  ): void {
    const model = task.session?.modelRef();
    const accountId = this.usageAccount(task);
    const wokenBy = wakeTakenBy(usage.request, task.wokenBy);
    if (wokenBy !== undefined) task.wokenBy = undefined;
    this.core.options.recordUsage?.({
      taskId: task.id,
      ...(accountId ? { accountId } : {}),
      ...(model ? { model } : {}),
      usage,
      ...(wokenBy !== undefined ? { wokenBy } : {}),
      ...(observed ? { observed } : {}),
      ...(task.lastRequestStartedAt !== undefined
        ? { requestStartedAt: task.lastRequestStartedAt }
        : {}),
      ...(task.quietLook !== undefined ? { quietLook: task.quietLook } : {}),
    });
    // Each recorded response is where a task meets its cost limit.
    if (!observed) this.core.costLimits.recorded(task.id);
  }

  /**
   * The account a task's usage is booked on: the account picked here for a
   * task on this Mac, and for a task on another computer that computer's own
   * id as it said, unkeyed, as saved usage rows have always named it.
   */
  private usageAccount(task: TaskRuntime): string | undefined {
    if (this.core.facts.machineOf(task.id) === LOCAL_MACHINE_ID) return task.accountId;
    return task.session ? this.core.options.machines?.servingAccount(task.session) : undefined;
  }

  /** The account a task's turns are served by, on whichever computer it runs (`IdleLadder.accountOf`). */
  private servingAccount(task: TaskRuntime): string | undefined {
    return this.core.ladder.accountOf(task.id);
  }
}
