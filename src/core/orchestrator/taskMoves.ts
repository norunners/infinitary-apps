import { existsSync, mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, normalize, sep } from "node:path";
import { preparedPublicationRemote } from "@shared/contributions";
import { HERE } from "@shared/deviceNames";
import { englishOf, type SaidPart, said, saidPart } from "@shared/i18n/said";
import { namesOffering, offeringKey, parseOfferingKey, type Slot } from "@shared/modelSlots";
import type { ModelSwitch, ModelSwitchView, SwitchOptions } from "@shared/modelSwitch";
import { AUTOMATIC_COMPUTER, type ComputerMove } from "@shared/placement";
import { PROVIDER_CATALOG } from "@shared/providers";
import { agoWords, leftBehindLine, moveOutOfReach } from "@shared/recordBar";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { levelDefaultReasoning, type WorkShape } from "@shared/routingPolicy";
import type { MoveDestination, MoveOptions, TaskView } from "@shared/tasks";
import { computerBehind } from "../connection/contractChanges";
import {
  crewmateCardBodiesDir,
  crewmateEvidenceDir,
  crewmateSessionsDir,
  crewmateSourceCardsDir,
  crewmateTempDir,
} from "../paths";
import { errorText } from "../personal/errorText";
import type { RoutePreview } from "../routing/router";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";
import { TaskService } from "../tasks/taskService";
import { installText } from "../workspace/installText";
import { defaultTaskBranch } from "../workspace/taskBranches";
import { type MovedFolders, packHomeCopy, packWork, unpackWork } from "../workspace/workMove";
import type { DependencyInstall } from "../workspace/workspaceService";
import { runQueuedTaskAccountSwitch, type SwitchMove, switchTaskAccount } from "./accountSwitch";
import { ANSWER_BOUND, ComputerMoveEligibility } from "./computerMoveEligibility";
import { briefCarriesPictures } from "./crewBrief";
import type { MoveAsk, MoveTarget, TaskRuntime } from "./crewRuntime";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { ModelReroutes, type ModelWaitCause } from "./modelReroutes";
import { moveAccount } from "./moveAccount";
import { ModelWaitError, NotAcceptedError, OpenedNothingError } from "./moveErrors";
import { repairShape } from "./repairLane";
import { describeStatus } from "./settleService";
import { SourceConfirmations } from "./sourceConfirmations";
import {
  askOf,
  modelSwitchedLine,
  noSwitchWaiting,
  switchAskedLine,
  switchChoice,
  switchedShape,
  switchKeptLine,
  whoAsked,
} from "./switchLines";
import {
  choiceKeptLine,
  keepsChoice,
  levelPart,
  switchLevelOf,
  switchOptionsOf,
} from "./switchOptions";
import type { TaskPlacement } from "./taskPlacement";

export {
  ModelWaitError,
  modelSwitchedLine,
  NotAcceptedError,
  OpenedNothingError,
  switchAskedLine,
  switchKeptLine,
};

const AUTO_OFF = "Automatic model choice is off, so the app cannot pick another model.";

/** A move step that threw past its own handling; the next tick tries it again. */
function warnMove(caught: unknown): void {
  console.warn("[crew] a move to another computer could not go on yet:", caught);
}

export type { ModelWaitCause, OpenedOn, RerouteOutcome, RoutedAgain } from "./modelReroutes";

/** A destination as `readMoveOptions` reads it: `unanswered` when its refusal is that it did not answer. */
export type ReadDestination = MoveDestination & { unanswered?: true };

export type ReadMoveOptions =
  | Extract<MoveOptions, { ok: false }>
  | (Omit<Extract<MoveOptions, { ok: true }>, "destinations"> & {
      destinations: ReadDestination[];
    });

export type TaskMovesHost = {
  now(): number;
  /** Where each task runs: the computer a move names, read as Runs on reads it. */
  readonly placement: TaskPlacement;
  runtime(taskId: string): TaskRuntime | undefined;
  releaseSession(runtime: TaskRuntime): void;
  forgetRuntime(taskId: string): void;
  resumeTask(taskId: string, move?: MoveTarget): Promise<TaskRuntime>;
  /** Hand an idle crewmate what waits on its lane. */
  deliverPendingToTask(task: TaskRuntime): void;
  /** A lane's due rows go now, resuming the task if need be. */
  deliverLane(taskId: string): void;
  /** Where a task's crewmate runs: the computer that runs work its record names, or this Mac. */
  machineOf(taskId: string): string;
  /** The task's computer refused an order for it until it is updated (`CrewUpdates.waitsForUpdateThere`). */
  waitsForUpdate(taskId: string): boolean;
  isPersonalTask(taskId: string): boolean;
  /** The work shape a task is routed by. */
  queuedShape(record: TaskRecord): WorkShape;
  /** When work the crewmate's client started on its own began running, if it still runs. */
  clientJobStart(taskId: string): number | undefined;
  /** The background tasks the task's Claude client runs on this Mac now. */
  clientTaskCount(taskId: string): number;
  /** A model by its Settings name. */
  modelName(model: { provider: string; id: string }): string;
  beingUpdated(deviceId: string): boolean;
  /** Something holds the task's lane now (`CrewFacts.laneHeld`), so it takes no new turn. */
  laneHeld(taskId: string): boolean;
  clearSignInCard(taskId: string): void;
  /** The app is quitting: no move starts now. */
  disposed(): boolean;
  broadcastCrewCounts(): void;
  /** The record's Switch now: the Crewmate tab's Stop, keeping a kept merge approval. */
  stopForSwitch(taskId: string): Promise<{ ok: boolean; text?: string }>;
  /** Hand a reopened crewmate what waits on its lane, or else a turn that carries on its work. */
  carryOn(task: TaskRuntime): void;
};

/**
 * A started task's moves (docs/helper.md, "Moving a started task"; INF-849):
 * to another provider between turns, and to another computer at a safe
 * pause, with its key, branch, working copy and record kept, and each
 * standing move driven one step further on the shared tick.
 */
export class TaskMoves {
  /** Tasks moving to another provider now (INF-849). */
  private readonly moving = new Set<string>();
  /**
   * Each switch to another model running now, by task (`runMove`): a second
   * ask to run it joins this one, and the record reads Switching model
   * until it reopened on the new model.
   */
  private readonly switches = new Map<string, { run: Promise<void>; view: ModelSwitchView }>();
  /** Switches the record's Switch now asked, whose work carries on once reopened (`switchNowAsked`). */
  private readonly carrying = new Set<string>();
  /** When each waiting move last asked the computer it leaves whether it answers (`sourceSilent`). */
  private readonly sourceAsked = new Map<string, number>();
  /** Waiting moves whose ask of the computer they leave is in flight (`sourceSilent`). */
  private readonly sourceAsking = new Set<string>();
  /** Waiting moves whose last pack on the computer they leave failed, so it is asked next. */
  private readonly packFailedThere = new Set<string>();
  /** Tasks whose move to another computer is being carried out now (`runComputerMove`). */
  private readonly computerMoving = new Set<string>();
  private readonly confirmations: SourceConfirmations;
  /** Tasks whose moved-off or unfinished copy is being removed now (`retireMovedSource`, `undoMovedDestination`). */
  private readonly clearingMoves = new Set<string>();
  /** In-flight moves, including reopening and source/destination cleanup, until their writes end. */
  private readonly computerMoveOperations = new Set<Promise<void>>();
  private readonly moveFact = Symbol("computer move facts");
  readonly eligibility: ComputerMoveEligibility;
  private readonly reroutes: ModelReroutes;

  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: TaskMovesHost,
  ) {
    this.eligibility = new ComputerMoveEligibility(options, {
      now: () => host.now(),
      runtime: (id) => host.runtime(id),
      isPersonalTask: (id) => host.isPersonalTask(id),
      clientJobStart: (id) => host.clientJobStart(id),
      clientTaskCount: (id) => host.clientTaskCount(id),
      modelName: (model) => host.modelName(model),
      beingUpdated: (id) => host.beingUpdated(id),
      waitsOnAwaySource: (record) => this.waitsOnAwaySource(record),
      isCrossing: (id) => this.computerMoving.has(id),
      laneHeld: (id) => host.laneHeld(id),
      switchingModel: (id) => this.moving.has(id) || this.switches.has(id),
    });
    const look = (id: string) => void this.runComputerMove(id).catch(warnMove);
    this.confirmations = new SourceConfirmations(options, host, look, this.eligibility);
    this.reroutes = new ModelReroutes(options, {
      machineOf: (id) => host.machineOf(id),
      queuedShape: (record) => host.queuedShape(record),
      modelName: (model) => host.modelName(model),
      disposed: () => host.disposed(),
      isMoving: (id) => this.isMoving(id),
      servedThere: (machine, id, fresh) => this.servedThere(machine, id, fresh),
      providerName: (provider) => this.providerName(provider),
      computerName: (id) => this.computerName(id),
      refuseOpened: (id, machine) => this.refuseOpened(id, machine),
    });
  }

  private servedThere(machine: string, taskId: string, fresh = false) {
    return this.options.machines?.served(machine, fresh, taskId);
  }

  /**
   * What a task routes among where it runs: on a computer that runs work,
   * that computer's own sign-ins, never this Mac's (docs/helper.md, "Its own
   * sign-ins"), where one that has said nothing of them serves an empty pool.
   */
  private async poolWhere(taskId: string) {
    const machine = this.host.machineOf(taskId);
    return machine === LOCAL_MACHINE_ID ? undefined : await this.servedThere(machine, taskId);
  }

  /** The account a new model takes: on another computer its own account binds when it reopens, and the comparison is recorded. */
  private async accountWhere(taskId: string, model: { provider: string; id: string }) {
    const machine = this.host.machineOf(taskId);
    const there = machine === LOCAL_MACHINE_ID ? null : machine;
    const pick = await moveAccount(this.options.accounts, taskId, model, undefined, there);
    return { pick, accountId: there ? undefined : pick?.accountId };
  }

  isMoving(taskId: string): boolean {
    return this.moving.has(taskId) || this.computerMoving.has(taskId);
  }

  isCrossing(taskId: string): boolean {
    return this.computerMoving.has(taskId);
  }

  /** Every move operation still writing, for the quit to wait on. */
  operations(): Iterable<Promise<void>> {
    return this.computerMoveOperations.values();
  }

  /**
   * The effort a move or a reopen asks for on `model` at `level`: the
   * captain's word on the task, else the model's Settings choice, else the
   * level's default.
   */
  private effortFor(
    record: TaskRecord,
    model: { provider: string; id: string },
    level: Slot,
  ): NonNullable<CrewmateSpec["thinkingLevel"]> {
    return (
      record.shape?.override_reasoning ??
      this.options.router?.reasoningChoice(model, level) ??
      levelDefaultReasoning(level)
    );
  }

  /** A provider as the captain names it, for words outside the move. */
  providerLabel(provider: string): string {
    return this.providerName(provider);
  }

  private providerName(provider: string): string {
    return PROVIDER_CATALOG.find((entry) => entry.id === provider)?.name ?? provider;
  }

  private signedInWhere(taskId: string): string {
    const machine = this.host.machineOf(taskId);
    return machine === LOCAL_MACHINE_ID
      ? "signed-in provider"
      : `provider signed in on ${this.computerName(machine)}`;
  }

  private offerGone(
    plan: { record: TaskRecord; choice: { provider: string; id: string } },
    ask: MoveAsk,
  ): string | undefined {
    if (!ask.offered || offeringKey(plan.choice) === ask.offered) return undefined;
    const handle = `${plan.record.key || plan.record.id} "${plan.record.title}"`;
    return `${handle} did not move: the app would now pick ${this.host.modelName(plan.choice)}, not the model its card offered.`;
  }

  /**
   * Where a move would take a started task now (INF-849): the router's
   * evaluation for its own shape, with its current provider left out - or
   * the model named, as R0 pins one - never recorded. A task on a computer
   * that runs work is routed among that computer's own sign-ins. A task
   * whose brief carries the captain's pictures moves only to a model that
   * reads them (docs/routing.md, "Pictures"). A refusal is text: a task not
   * started or closed, one whose computer is out of reach, none that serves.
   */
  async planMove(taskId: string, model?: string, level?: Slot) {
    const source = this.modelMoveSource(taskId);
    if ("refused" in source) return source;
    const pool = await this.poolWhere(taskId);
    const images = briefCarriesPictures(
      this.options.tasks,
      taskId,
      source.record.shape ?? undefined,
    );
    const prepared = await this.options.router?.prepare({ ...(pool ? { pool } : {}), images });
    return this.preparedMove(taskId, { model, level }, prepared && { ...prepared, taskId });
  }

  /** What the record's model menu lists for a started task (`switchOptionsOf`); a refusal is text. */
  async switchOptions(taskId: string): Promise<SwitchOptions> {
    const source = this.modelMoveSource(taskId);
    if ("refused" in source) return { ok: false, text: source.refused };
    const { record } = source;
    const router = this.options.router;
    const pool = await this.poolWhere(taskId);
    const images = briefCarriesPictures(this.options.tasks, taskId, record.shape ?? undefined);
    const prepared = router && (await router.prepare({ ...(pool ? { pool } : {}), images }));
    if (!router || !prepared) return { ok: false, text: AUTO_OFF };
    const options = { ...prepared, taskId };
    const { override_model_id: _named, ...shape } = this.host.queuedShape(record);
    return switchOptionsOf({
      record,
      shape,
      router,
      prepared: options,
      pickAt: (level) => this.preparedMove(taskId, { level }, options).choice,
      modelName: (model) => this.host.modelName(model),
      providerName: (provider) => this.providerName(provider),
    });
  }

  /**
   * Where a repair of an approved change opens (INF-10951 part 2,
   * `repairLane.ts`): the router's choice for the task's shape as a grounded
   * fix (rule R6), the captain's named model, premium ask and escalation
   * floor still winning, among the sign-ins where the task runs. The choice
   * is recorded as the task's newest routing row, and the record names its
   * model and account, before the fresh conversation opens on it. Undefined
   * when nothing routes here (automatic choice off, or no model serves the
   * level): the repair then opens on the level the task's newest routing
   * names, as a reopen would.
   */
  async planRepair(taskId: string): Promise<MoveTarget | undefined> {
    const router = this.options.router;
    const record = this.options.tasks.get(taskId);
    if (!router || !record) return undefined;
    const pool = await this.poolWhere(taskId);
    const images = briefCarriesPictures(this.options.tasks, taskId, record.shape ?? undefined);
    return router.inOrder(async () => {
      const current = this.options.tasks.get(taskId);
      if (!current || current.status !== "active") return undefined;
      const prepared = await router.prepare({ ...(pool ? { pool } : {}), images });
      const shape = repairShape(this.host.queuedShape(current), taskId);
      const preview = router.preview(current.prompt, shape, { ...prepared, taskId });
      const choice = preview.result.choice;
      if (!choice || preview.requiresReasoningWait) return undefined;
      const model = { provider: choice.provider, id: choice.id };
      const { pick, accountId } = await this.accountWhere(taskId, model);
      this.options.tasks.atomic(
        () => {
          pick?.record();
          router.commit(taskId, preview);
          this.options.tasks.placement.recordConversation(taskId, {
            model,
            accountId: accountId ?? null,
          });
        },
        () => pick?.selected(),
      );
      const level = preview.result.servedBucket ?? preview.result.bucket;
      return {
        model,
        ...(accountId ? { accountId } : {}),
        thinkingLevel: this.effortFor(current, model, level),
        providerName: this.providerName(model.provider),
        fresh: true as const,
      };
    });
  }

  /** The record's switch to a named model or a Difficulty level, its Switch now, or with null its Keep. */
  async switchModel(
    taskId: string,
    to: { model?: string; level?: Slot } | "now" | null,
  ): Promise<Answer> {
    if (to === null) return this.keepModel(taskId, "captain");
    if (to === "now") return this.switchNowAsked(taskId);
    const { model, level } = to;
    return this.requestMove(taskId, {
      by: "captain",
      ...(model ? { model } : {}),
      ...(level ? { level } : {}),
    });
  }

  /**
   * The record's Switch now, the captain's choice: the running turn ends as
   * the Crewmate tab's Stop ends it, keeping a kept merge approval, the
   * waiting switch runs at that turn's end, and the work carries on on the
   * new model (`carrying`). With no turn running, the switch runs at once.
   */
  private async switchNowAsked(taskId: string): Promise<Answer> {
    const record = this.options.tasks.get(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    const ok = { ok: true as const, text: `${handle} switches once its turn ends.` };
    if (this.switches.has(taskId)) return ok;
    if (!record.shape?.model_switch) return { ok: false, text: noSwitchWaiting(handle) };
    this.carrying.add(taskId);
    if (this.host.runtime(taskId)?.turn.busy) {
      const stopped = await this.host.stopForSwitch(taskId);
      if (stopped.ok) return ok;
      this.carrying.delete(taskId);
      return { ok: false, text: stopped.text || noSwitchWaiting(handle) };
    }
    void this.runWaitingSwitch(taskId);
    return ok;
  }

  async requestMove(taskId: string, ask: MoveAsk) {
    return this.requestPreparedMove(taskId, ask, await this.planMove(taskId, ask.model, ask.level));
  }

  private modelMoveSource(taskId: string): { record: TaskRecord } | { refused: string } {
    const record = this.options.tasks.get(taskId);
    if (!record) return { refused: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    if (record.kind !== "work" || record.status !== "active")
      return { refused: `${handle} is ${describeStatus(record)}; only started work moves.` };
    const machine = this.host.machineOf(taskId);
    // Its conversation reopens there on the new model, so that computer must be in reach.
    if (machine !== LOCAL_MACHINE_ID && this.options.machines?.ready(machine, taskId) !== true)
      return {
        refused: `${handle} stays where it runs: ${moveOutOfReach(this.computerName(machine))}`,
      };
    return { record };
  }

  private preparedMove(
    taskId: string,
    asked: { model?: string | undefined; level?: Slot | undefined },
    prepared: import("../routing/router").PreparedRouteOptions | undefined,
  ):
    | { refused: string; already?: true; choice?: { provider: string; id: string } }
    | {
        record: TaskRecord;
        from: string | undefined;
        preview: RoutePreview;
        choice: { provider: string; id: string };
      } {
    const source = this.modelMoveSource(taskId);
    if ("refused" in source) return source;
    const { record } = source;
    const handle = `${record.key || record.id} "${record.title}"`;
    const router = this.options.router;
    const from =
      router?.servedProvider(taskId) ??
      (record.model ? parseOfferingKey(record.model).provider || undefined : undefined);
    const { model, level } = asked;
    const routes = model !== undefined || level !== undefined;
    if (!routes && !from)
      return { refused: `${handle} has no provider on its record to move off.` };
    const { override_model_id: _named, ...shape } = this.host.queuedShape(record);
    const preview =
      router && prepared
        ? router.preview(record.prompt, switchedShape(shape, asked), {
            ...prepared,
            ...(routes || !from ? {} : { withoutProvider: from }),
          })
        : undefined;
    if (!preview) return { refused: AUTO_OFF };
    const choice = preview.result.choice;
    const named = choice && model ? (preview.named?.served ?? namesOffering(model, choice)) : true;
    if (!choice || !named)
      return {
        refused: model
          ? `${model} cannot take ${handle} now, so it stays where it runs.`
          : level
            ? `No model for ${level} work can take ${handle} now, so it stays where it runs.`
            : `No other ${this.signedInWhere(taskId)} can take ${handle} now, so it stays on ${this.providerName(from ?? "")}.`,
      };
    if (record.model === offeringKey(choice))
      return {
        refused: `${handle} already runs on ${offeringKey(choice)}.`,
        already: true,
        choice,
      };
    return { record, from, preview, choice: { provider: choice.provider, id: choice.id } };
  }

  /**
   * Move a started task to another provider (INF-849): the sign-in card's
   * Move, update_task's model on started work, or the record's switch. It
   * keeps its key, branch, working copy and record. A crewmate mid-turn
   * switches once that turn ends, and is never cut short: the switch waits
   * on the record (`model_switch`), so a quit keeps it, and a new ask
   * replaces it. An ask for the model it already runs on ends a switch
   * waiting, as Keep does. A refusal is text and changes nothing.
   */
  private requestPreparedMove(
    taskId: string,
    ask: MoveAsk,
    plan: Awaited<ReturnType<TaskMoves["planMove"]>>,
  ): Answer {
    if ("refused" in plan) {
      const kept = "already" in plan && ask.by === "captain" && this.keepChoice(taskId, ask);
      if (kept) return kept;
      if ("already" in plan && this.options.tasks.get(taskId)?.shape?.model_switch)
        return this.keepModel(taskId, ask.by);
      return { ok: false, text: plan.refused };
    }
    const { record, from, choice } = plan;
    const handle = `${record.key || record.id} "${record.title}"`;
    if (ask.from && from !== ask.from)
      return { ok: false, text: `${handle} already moved off ${this.providerName(ask.from)}.` };
    const gone = this.offerGone(plan, ask);
    if (gone) return { ok: false, text: gone };
    // A crossing to another computer carries the conversation between
    // computers, so a switch waits for no turn there and is refused.
    const crossing = record.shape?.computer_move && record.shape.computer_move.phase !== "waiting";
    if (this.isMoving(taskId) || this.switches.has(taskId) || crossing)
      return { ok: false, text: `${handle} is already moving.` };
    const to = `${this.host.modelName(choice)} on ${this.providerName(choice.provider)}`;
    const runtime = this.host.runtime(taskId);
    if (runtime && runtime.turn.busy) {
      this.waitForTurn(taskId, ask, offeringKey(choice));
      return { ok: true, text: `${handle} moves to ${to} once its crewmate's turn ends.` };
    }
    void this.runMove(taskId, ask);
    return {
      ok: true,
      text: `Moving ${handle} to ${to}; it keeps its key, branch and working copy.`,
    };
  }

  /**
   * Saves a switch asked while the crewmate's turn runs, replacing one that
   * waited, with one Activity line naming who asked and where it goes.
   */
  private waitForTurn(taskId: string, ask: MoveAsk, to: string | undefined): void {
    const record = this.options.tasks.get(taskId);
    if (!record) return;
    const next: ModelSwitch = {
      at: this.host.now(),
      by: ask.by,
      ...(to ? { to } : {}),
      ...(record.model ? { running: record.model } : {}),
      ...(ask.model ? { model: ask.model } : {}),
      ...(ask.level ? { level: ask.level } : {}),
      ...(ask.from ? { from: ask.from } : {}),
      ...(ask.offered ? { offered: ask.offered } : {}),
      ...(ask.keepCrashHold ? { keepCrashHold: true as const } : {}),
    };
    this.options.tasks.placement.setModelSwitch(taskId, next, {
      actor: ask.by,
      ...switchAskedLine(ask.by, this.switchTarget(to)),
    });
  }

  /**
   * Keep: ends the switch waiting for the turn's end, so the task goes on
   * on the model it runs on (the record's Keep, or the first mate's
   * update_task with an empty model). A switch already under way is past
   * keeping.
   */
  keepModel(taskId: string, by: "captain" | "firstmate"): Answer {
    const record = this.options.tasks.get(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    const waiting = record.shape?.model_switch;
    if (!waiting || this.switches.has(taskId)) return { ok: false, text: noSwitchWaiting(handle) };
    const running = this.offeringName(record.model ?? waiting.running);
    this.carrying.delete(taskId);
    const line = switchKeptLine(by, running, this.switchTarget(waiting.to));
    this.options.tasks.placement.setModelSwitch(taskId, null, { actor: by, ...line });
    return { ok: true, text: `${handle} keeps ${running}; its switch to another model ended.` };
  }

  /**
   * The captain's choice whose route lands on the model the task runs on
   * (the menu's Running model, or a level whose pick it is): kept on the
   * shape with no switch, ending one that waits, so the menu checks it and
   * a later reopen routes by it. Nothing when the shape already keeps it, or
   * while a switch is under way, which goes on with its own choice as Keep leaves it.
   */
  private keepChoice(taskId: string, ask: MoveAsk) {
    const record = this.options.tasks.get(taskId);
    const { choice } = switchChoice(ask);
    if (!record || !choice || keepsChoice(record.shape ?? undefined, choice)) return undefined;
    if (this.switches.has(taskId) || this.isMoving(taskId)) return undefined;
    const waiting = record.shape?.model_switch;
    const running = this.offeringName(record.model);
    const chose = choice.override_model_id
      ? this.offeringName(choice.override_model_id)
      : levelPart(choice);
    this.carrying.delete(taskId);
    const line = choiceKeptLine(chose, running, waiting && this.switchTarget(waiting.to));
    this.options.tasks.placement.setModelSwitch(
      taskId,
      null,
      { actor: "captain", ...line },
      choice,
    );
    return { ok: true as const, text: line.text };
  }

  /** A switch's target as its lines name it, or as another model when the ask named none. */
  private switchTarget(key: string | undefined): string | SaidPart {
    return key ? this.offeringName(key) : saidPart("crewmateModelSwitchAnother");
  }

  /** A model as the record names it (`provider/id`), by its Settings name. */
  private offeringName(key: string | null | undefined, none = "its model"): string {
    if (!key) return none;
    const { provider, id } = parseOfferingKey(key);
    return provider ? this.host.modelName({ provider, id }) : key;
  }

  /**
   * A switch to another model as the record shows it (`TaskView.modelSwitch`):
   * the one waiting for its turn to end, or the one running now.
   */
  modelSwitchFacts(record: TaskRecord): Pick<TaskView, "modelSwitch" | "modelSwitchable"> {
    const switchable =
      record.model && !("refused" in this.modelMoveSource(record.id))
        ? { modelSwitchable: true as const }
        : {};
    const running = this.switches.get(record.id);
    if (running) return { ...switchable, modelSwitch: running.view };
    const waiting = record.shape?.model_switch;
    if (!waiting || record.status !== "active") return switchable;
    const level =
      waiting.level ?? (waiting.to ? switchLevelOf(this.options.router, waiting.to) : undefined);
    return {
      ...switchable,
      modelSwitch: {
        ...(waiting.to ? { to: this.offeringName(waiting.to) } : {}),
        ...(level ? { level } : {}),
        running: this.offeringName(record.model ?? waiting.running),
        state: "waiting",
      },
    };
  }

  /**
   * The switch to run before a task with no crewmate opens again: one under
   * way, which the open joins, or one saved that a quit kept from its turn's
   * end. None while the task moves otherwise or the app quits, so an open
   * that asks again after it reaches its own open.
   */
  switchBeforeOpen(taskId: string): Promise<void> | undefined {
    if (this.switches.has(taskId)) return this.switches.get(taskId)?.run;
    if (this.isMoving(taskId) || this.host.disposed()) return undefined;
    return this.options.tasks.get(taskId)?.shape?.model_switch
      ? this.runWaitingSwitch(taskId, false)
      : undefined;
  }

  /**
   * The switch waiting on the record runs now: at its turn's end, or before
   * a task with no crewmate here opens again, as after a restart. `deliver`
   * hands the reopened crewmate what waits on its lane; an open that
   * delivers its own rows passes false. A run already under way is joined.
   */
  runWaitingSwitch(taskId: string, deliver = true): Promise<void> {
    const joined = this.switches.get(taskId);
    if (joined) return joined.run;
    const waiting = this.options.tasks.get(taskId)?.shape?.model_switch;
    if (!waiting) return Promise.resolve();
    return this.runMove(taskId, askOf(waiting), deliver);
  }

  /**
   * The move itself, between turns: route again and record why, pick the
   * account, let go of the old session, write the record, take the sign-in
   * card down, end the lane's outage, and reopen in the same working copy -
   * the same conversation between two Pi providers, a new one told it moved
   * otherwise - then deliver what waited. A failure is a feed line and a
   * timeline row; the record then reopens on its new provider when next asked.
   */
  runMove(taskId: string, ask: MoveAsk, deliver = true): Promise<void> {
    const joined = this.switches.get(taskId);
    if (joined) return joined.run;
    if (this.moving.has(taskId)) return Promise.resolve();
    const record = this.options.tasks.get(taskId);
    const waiting = record?.shape?.model_switch;
    const named = waiting?.to ?? ask.model;
    const level = ask.level ?? (named ? switchLevelOf(this.options.router, named) : undefined);
    const view: ModelSwitchView = {
      ...(named ? { to: this.offeringName(named) } : {}),
      ...(level ? { level } : {}),
      running: this.offeringName(record?.model),
      state: "switching",
    };
    const run = this.switchNow(taskId, ask, waiting?.at, deliver);
    this.switches.set(taskId, { run, view });
    const ended = () => {
      if (this.switches.get(taskId)?.run === run) this.switches.delete(taskId);
      this.host.broadcastCrewCounts();
    };
    run.then(ended, ended);
    this.host.broadcastCrewCounts();
    return run;
  }

  private async switchNow(
    taskId: string,
    ask: MoveAsk,
    /** The waiting switch this run carries out, by when it was asked. */
    waitingAt: number | undefined,
    deliver: boolean,
  ): Promise<void> {
    this.moving.add(taskId);
    /** The turn began again first: the switch keeps waiting on the record. */
    let waits = false;
    try {
      const busy = () => {
        const runtime = this.host.runtime(taskId);
        if (!runtime?.turn.busy) return false;
        if (waitingAt === undefined) this.waitForTurn(taskId, ask, ask.model ?? ask.offered);
        waits = true;
        return true;
      };
      const move = async () => {
        if (busy()) return;
        const plan = await this.planMove(taskId, ask.model, ask.level);
        const refused = "refused" in plan ? plan.refused : this.offerGone(plan, ask);
        if (refused || "refused" in plan) {
          this.options.broadcastEvent({ type: "firstmate_note", text: refused ?? "", taskId });
          return;
        }
        if (busy()) return;
        const { record, from, preview, choice } = plan;
        // The footer names the pick once planning has it, not the ask's words.
        const live = this.switches.get(taskId);
        if (live) live.view = { ...live.view, to: this.host.modelName(choice) };
        this.host.broadcastCrewCounts();
        const who = whoAsked(ask.by);
        preview.reasons.push(
          // i18n-exempt: a routing ledger reason, which no view shows (docs/routing.md, "Why this model")
          ask.model
            ? `moved by ${who} to the model named`
            : ask.level
              ? `moved by ${who} to ${ask.level} work`
              : `moved by ${who} off ${from ?? "its provider"}`,
        );
        const { pick, accountId } = await this.accountWhere(taskId, choice);
        if (busy()) return;
        const runtime = this.host.runtime(taskId);
        const current = this.options.tasks.get(taskId);
        if (current?.status !== "active") return;
        if (this.host.disposed()) {
          // A quit keeps the switch for the next start.
          waits = true;
          return;
        }
        if (runtime) {
          this.host.releaseSession(runtime);
          this.host.forgetRuntime(taskId);
        }
        const toName = this.providerName(choice.provider);
        const fromModel = record.model
          ? this.offeringName(record.model)
          : this.providerName(from ?? choice.provider);
        // The account decision, the routing row and the record move together;
        // the account is marked selected only once they committed.
        this.options.tasks.atomic(
          () => {
            pick?.record();
            this.options.router?.commit(taskId, preview);
            this.options.tasks.placement.recordMove(taskId, {
              model: choice,
              accountId: accountId ?? null,
              actor: ask.by,
              ...modelSwitchedLine(ask.by, fromModel, this.host.modelName(choice), {
                provider: from === choice.provider ? undefined : toName,
              }),
              data: {
                moved: {
                  from: record.model,
                  to: offeringKey(choice),
                  ...(accountId ? { accountId } : {}),
                },
              },
              ...switchChoice(ask),
            });
          },
          () => pick?.selected(),
        );
        const level = preview.result.servedBucket ?? preview.result.bucket;
        return {
          model: choice,
          ...(accountId ? { accountId } : {}),
          thinkingLevel: this.effortFor(record, choice, level),
          providerName: toName,
        };
      };
      const router = this.options.router;
      const prepared = router ? await router.inOrder(move) : await move();
      if (!prepared) return;
      this.host.clearSignInCard(taskId);
      this.options.inbox.movedProvider(taskId, { keepCrashHold: ask.keepCrashHold === true });
      const resumed = await this.host.resumeTask(taskId, prepared);
      // A held lane (a cost limit, an update, a computer out of reach) takes no new turn.
      if (this.carrying.has(taskId) && !this.host.laneHeld(taskId)) this.host.carryOn(resumed);
      else if (deliver) this.host.deliverPendingToTask(resumed);
    } catch (caught) {
      // Its computer must be updated before it reopens: the task waits for
      // that, and the wait already said so (`CrewUpdates.waitForUpdate`).
      if (computerBehind(caught) && this.host.waitsForUpdate(taskId)) return;
      const message = caught instanceof Error ? caught.message : String(caught);
      this.options.tasks.note(taskId, `its move could not reopen it: ${message}`, { news: true });
      this.options.broadcastEvent({
        type: "firstmate_note",
        text: `Task ${this.options.tasks.get(taskId)?.title ?? taskId} could not move: ${message}`,
        taskId,
      });
    } finally {
      // The switch this run carried out is spent whatever happened, unless
      // it waits for a turn or a start again; one asked since stays.
      if (!waits) this.carrying.delete(taskId);
      if (!waits && waitingAt !== undefined) {
        const now = this.options.tasks.get(taskId)?.shape?.model_switch;
        if (now?.at === waitingAt) this.options.tasks.placement.setModelSwitch(taskId, null);
      }
      this.moving.delete(taskId);
      this.host.broadcastCrewCounts();
    }
  }

  switchAccount(...move: SwitchMove): ReturnType<typeof switchTaskAccount> {
    const { options, host, moving } = this;
    const effortFor = this.effortFor.bind(this);
    const providerName = this.providerName.bind(this);
    const servedThere = this.servedThere.bind(this);
    const moveToProvider = this.runMove.bind(this);
    const deps = { options, host, moving, effortFor, providerName, servedThere, moveToProvider };
    return switchTaskAccount(deps, ...move);
  }
  runQueuedAccountSwitch(task: TaskRuntime, onFallback: () => void): boolean {
    const sw = this.switchAccount.bind(this);
    return runQueuedTaskAccountSwitch(this.options, sw, task, onFallback);
  }

  mayRouteAgain(taskId: string): boolean {
    return this.reroutes.mayRouteAgain(taskId);
  }

  keepsModel(...asked: Parameters<ModelReroutes["keepsModel"]>): Promise<boolean> {
    return this.reroutes.keepsModel(...asked);
  }

  refuseOpened(taskId: string, machine: string): void {
    this.reroutes.refuseOpened(taskId, machine);
  }

  refusedThere(taskId: string): boolean {
    return this.reroutes.refusedThere(taskId);
  }

  openedThere(taskId: string): void {
    this.reroutes.openedThere(taskId);
  }

  routeAgainIfLeft(
    ...asked: Parameters<ModelReroutes["routeAgainIfLeft"]>
  ): ReturnType<ModelReroutes["routeAgainIfLeft"]> {
    return this.reroutes.routeAgainIfLeft(...asked);
  }

  waitsForModel(taskId: string): boolean {
    return this.reroutes.waitsForModel(taskId);
  }

  modelWaitCause(taskId: string): ModelWaitCause | undefined {
    return this.reroutes.modelWaitCause(taskId);
  }

  modelWaitWords(taskId: string): string {
    return this.reroutes.modelWaitWords(taskId);
  }

  firstUseOnWait(taskId: string): boolean {
    return this.reroutes.firstUseOnWait(taskId);
  }

  forgetUseOnWait(taskId: string): void {
    this.reroutes.forgetUseOnWait(taskId);
  }

  /**
   * Where a started task could move now (docs/helper.md, "Moving a started
   * task"): the computer it runs on, and each other computer with why it
   * cannot take the task, when it cannot. A refusal is text.
   */
  async moveOptions(taskId: string): Promise<MoveOptions> {
    const read = await this.readMoveOptions(taskId);
    if (!read.ok) return read;
    return {
      ...read,
      destinations: read.destinations.map(({ id, name, unavailable }) => ({
        id,
        name,
        ...(unavailable ? { unavailable } : {}),
      })),
    };
  }

  /**
   * `moveOptions`, each destination marked when its refusal is that it did
   * not answer, for the home move's Ready list, which names that computer
   * once instead of each task (docs/devices.md, "The Ready list").
   */
  async readMoveOptions(taskId: string, only?: ReadonlySet<string>): Promise<ReadMoveOptions> {
    const record = this.options.tasks.get(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const refused = this.moveRefusal(record);
    if (refused) return { ok: false, text: refused };
    const from = this.computerOf(record);
    const away = this.eligibility.isAway(from, record.id) ? await this.awayLine(record) : undefined;
    if (away && "refused" in away) return { ok: false, text: away.refused };
    const ids = [RUNS_ON_THIS_MAC, ...(this.options.machines?.computers() ?? [])].filter(
      (id) => id !== from && (only === undefined || only.has(id)),
    );
    const destinations: ReadDestination[] = [];
    for (const id of ids) {
      const refused = await this.eligibility.destinationRefusal(record, id);
      destinations.push({
        id,
        name: this.computerName(id),
        ...(refused ? { unavailable: refused.text } : {}),
        ...(refused?.unanswered ? { unanswered: true } : {}),
      });
    }
    return {
      ok: true,
      from: this.computerName(from),
      destinations,
      ...(away ? { leftBehind: away.line } : {}),
    };
  }

  /**
   * What a move off a computer out of reach continues from - the commit of
   * the task's branch this Mac holds - and what stays behind, in one line;
   * a refusal naming the ways out when this Mac holds none of its commits.
   */
  private async awayLine(
    record: TaskRecord,
  ): Promise<{ head: string; at?: number; line: string } | { refused: string }> {
    const from = this.computerName(this.computerOf(record));
    const home = await this.options.machines?.homeCopy?.(record.id).catch(() => undefined);
    if (!home)
      return {
        refused: `${record.key || record.id} "${record.title}" stays on ${from}: ${moveOutOfReach(from)} ${HERE.This} holds none of its commits, so nothing could continue elsewhere. Wait for ${from} to be back, or drop the task.`,
      };
    return {
      head: home.head,
      ...(home.at !== undefined ? { at: home.at } : {}),
      line: leftBehindLine(
        from,
        home.head,
        home.at !== undefined ? { at: home.at, now: this.host.now() } : undefined,
        HERE.this,
      ),
    };
  }

  /**
   * Move a started task to another computer (docs/helper.md, "Moving a
   * started task"): the record's Move to a computer, or move_task. It keeps
   * its key, branch, working copy, files and record. It moves at a safe
   * pause - its crewmate's turn over and nothing it started still running.
   * Its crewmate keeps working until then; the lane is held only once the
   * work starts crossing (`moveHoldsLane`). A refusal is text and changes nothing.
   */
  async requestComputerMove(
    taskId: string,
    ask: string,
    by: "captain" | "firstmate",
    keep: readonly string[] = [],
    leaveBehind = false,
  ): Promise<{ ok: boolean; text: string }> {
    const record = this.options.tasks.get(taskId) ?? this.options.tasks.resolve(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    // A move waiting on a computer that went out of reach may go without it.
    const replacing = leaveBehind && this.waitsOnAwaySource(record);
    const refused = this.moveRefusal(record, replacing);
    if (refused) return { ok: false, text: refused };
    let to: string;
    try {
      to = this.host.placement.resolveRunsOn(ask);
    } catch (caught) {
      return { ok: false, text: caught instanceof Error ? caught.message : String(caught) };
    }
    if (to === AUTOMATIC_COMPUTER)
      return { ok: false, text: `Name the computer ${handle} moves to.` };
    const from = this.computerOf(record);
    if (to === from)
      return { ok: false, text: `${handle} already runs on ${this.computerName(to)}.` };
    const kept = [...new Set(keep.map((path) => path.trim()).filter(Boolean))];
    const outside = kept.find(
      (path) => isAbsolute(path) || path === ".." || normalize(path).startsWith(`..${sep}`),
    );
    if (outside)
      return {
        ok: false,
        text: `${handle} cannot move: ${outside} is outside its working copy; keep names files in it.`,
      };
    const unavailable = await this.eligibility.destinationRefusal(record, to);
    if (unavailable) return { ok: false, text: `${handle} cannot move: ${unavailable.text}` };
    const fromName = this.computerName(from);
    const toName = this.computerName(to);
    // The captain's yes to leaving work behind asks that computer first: one
    // that is connected but refuses every order is as out of reach as one gone.
    if (leaveBehind && from !== RUNS_ON_THIS_MAC && !this.eligibility.isAway(from, record.id))
      await this.options.machines?.answers?.(from);
    // Off a computer out of reach, it continues from what this Mac holds,
    // and only once what stays behind was said and the move leaves it.
    const away = this.eligibility.isAway(from, record.id) ? await this.awayLine(record) : undefined;
    if (away && "refused" in away) return { ok: false, text: away.refused };
    if (away && !leaveBehind)
      return {
        ok: false,
        text: `${handle} did not move: ${moveOutOfReach(fromName)} ${away.line} Move it to ${toName} leaving that behind only on the captain's yes, or wait for ${fromName} to be back and it moves with everything.`,
      };
    if (away && kept.length)
      return {
        ok: false,
        text: `${handle} cannot move: keep names files in its working copy on ${fromName}, which is out of reach.`,
      };
    // The record may have moved on while the destination was read.
    const now = this.options.tasks.get(record.id);
    const again = now
      ? this.moveRefusal(now, replacing && this.waitsOnAwaySource(now))
      : `Unknown task "${taskId}".`;
    if (again) return { ok: false, text: again };
    const who = whoAsked(by);
    const at = this.host.now();
    // A computer out of reach cannot answer; its move leaves it as it is.
    const answers = Boolean(this.options.moveChangedLine) && !away;
    this.options.tasks.placement.setComputerMove(
      record.id,
      {
        from,
        to,
        by,
        at,
        phase: "waiting",
        ...(answers ? { unconfirmed: true as const } : {}),
        ...(kept.length ? { keep: kept } : {}),
        ...(away
          ? { away: { head: away.head, ...(away.at !== undefined ? { at: away.at } : {}) } }
          : {}),
        ...(away && SourceConfirmations.mayList(now, from) ? { listed: true as const } : {}),
      },
      {
        text: away
          ? `${who} asked to move it from ${fromName}, out of reach, to ${toName}, leaving behind what only ${fromName} holds`
          : `${who} asked to move it from ${fromName} to ${toName}`,
        actor: by,
      },
    );
    this.host.broadcastCrewCounts();
    if (!(await this.confirmations.move(record.id, from, at)))
      return { ok: true, text: SourceConfirmations.unconfirmedMove(handle, toName, fromName) };
    const waiting = this.eligibility.pauseBlockers(record.id);
    // The answer comes before the move lands, so it says only that it was asked.
    return {
      ok: true,
      text: waiting.length
        ? `Asked to move ${handle} to ${toName}; it has not moved yet and moves once ${waiting.join(" and ")}. Messages to it wait from when its work starts crossing until it is open on ${toName}.`
        : away
          ? `Asked to move ${handle} to ${toName} from commit ${away.head.slice(0, 7)}, which ${HERE.this} holds; it has not moved yet, keeps its key, cards and branch, and leaves what only ${fromName} holds there.`
          : `Asked to move ${handle} to ${toName}; it has not moved yet, and keeps its key, branch, working copy and files.`,
    };
  }

  /**
   * The crew line's word on a started task whose computer is out of reach
   * (docs/helper.md, "Moving a task off a computer that is out of reach"):
   * what this Mac holds of it, and that a move on the captain's yes
   * continues it elsewhere. Undefined while its computer is in reach, or
   * it cannot move at all. Never a wake: the first mate reads it when
   * the captain asks about the task.
   */
  awayFact(record: TaskRecord): string | undefined {
    const from = this.computerOf(record);
    if (!this.eligibility.isAway(from, record.id)) return undefined;
    const waiting = this.waitsOnAwaySource(record);
    if (this.eligibility.moveBlocker(record, waiting)) return undefined;
    const name = this.computerName(from);
    const home = record.shape?.home_copy;
    const held = home
      ? `${HERE.This} holds its commit ${home.sha.slice(0, 7)}, brought here ${agoWords(home.at, this.host.now())}.`
      : `${HERE.This} has no record of which of its commits it holds.`;
    return `${moveOutOfReach(name)} ${held} On the captain's yes, move_task with leave_behind continues it on another computer from what ${HERE.this} holds, leaving behind what only ${name} holds; without leave_behind, move_task says what that is and moves nothing.${waiting ? " Its move asked earlier waits for that computer meanwhile." : ""}`;
  }

  /** A move waits on the computer it leaves, which is out of reach now, and leaves nothing behind yet. */
  private waitsOnAwaySource(record: TaskRecord): boolean {
    const move = record.shape?.computer_move;
    return (
      move?.phase === "waiting" &&
      !move.away &&
      !this.computerMoving.has(record.id) &&
      this.eligibility.isAway(move.from, record.id)
    );
  }

  async cancelComputerMove(
    taskId: string,
    by: "captain" | "firstmate",
  ): Promise<{ ok: boolean; text: string }> {
    const record = this.options.tasks.get(taskId) ?? this.options.tasks.resolve(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    const move = record.shape?.computer_move;
    if (!move || move.phase === "undoing")
      return { ok: false, text: `${handle} is not moving to another computer.` };
    if (move.phase !== "waiting" || this.computerMoving.has(record.id))
      return {
        ok: false,
        text: `${handle} is already moving to ${this.computerName(move.to)}, so the move can no longer be cancelled.`,
      };
    return {
      ok: true,
      text: await this.confirmations.cancelMove(record.id, handle, move, by),
    };
  }

  /**
   * A task's move as its record shows it: whether it may move now, and the
   * move that stands with what still stops a safe pause (`TaskView`).
   */
  computerMoveFacts(record: TaskRecord): Pick<TaskView, "movable" | "computerMove"> {
    return this.options.tasks.projectedFact(record, this.moveFact, () =>
      this.eligibility.readComputerMoveFacts(record),
    );
  }

  computerOf(record: TaskRecord): string {
    return this.eligibility.computerOf(record);
  }

  computerName(id: string): string {
    return this.eligibility.computerName(id);
  }

  private moveRefusal(record: TaskRecord, replacing = false): string | undefined {
    return this.eligibility.moveBlocker(record, replacing)?.();
  }

  private localMoveFolders(taskId: string): MovedFolders {
    const paths = this.options.paths;
    return {
      evidence: crewmateEvidenceDir(paths, taskId),
      "card-bodies": crewmateCardBodiesDir(paths, taskId),
      "source-cards": crewmateSourceCardsDir(paths, taskId),
      sessions: crewmateSessionsDir(paths, taskId),
      handover: join(crewmateTempDir(paths, taskId), HANDOVER_IN_DIR_NAME),
    };
  }

  /**
   * Every standing move to another computer goes one step further: one
   * waiting for a safe pause moves once nothing stops it, a commit's old
   * working copy is removed, and a copy a move that did not finish made is
   * removed. A move a quit cut off while its work crossed did not finish.
   * Runs on the shared tick and once at boot. The work crossing and the
   * new conversation's install run on their own, so a large pack or a long
   * install never holds the rest of the tick; `computerMoving` keeps a
   * later tick from starting either twice.
   */
  async driveComputerMoves(): Promise<void> {
    for (const record of this.options.tasks.listActive()) {
      this.confirmations.resume(record);
      const move = record.shape?.computer_move;
      if (!move || this.computerMoving.has(record.id)) continue;
      if (move.phase === "waiting") void this.runComputerMove(record.id).catch(warnMove);
      else if (move.phase === "moving")
        await this.endUnfinishedMove(record.id, "Infinitary stopped while its work moved");
      else if (move.phase === "retiring" && (move.restartFrom !== undefined || move.preparing)) {
        // A reopen waiting for a model, or for its computer's update, goes
        // again once that wait ends.
        if (!this.waitsForModel(record.id) && !this.host.waitsForUpdate(record.id))
          void this.reopenMovedTask(record.id).catch(warnMove);
      } else if (move.phase === "retiring") await this.retireMovedSource(record.id);
      else await this.undoMovedDestination(record.id);
    }
    // A task closed meanwhile moves no further; what its move left goes with its close.
    for (const record of this.options.tasks.listWithComputerMove()) {
      if (!TaskService.isClosed(record)) continue;
      if (this.computerMoving.has(record.id)) continue;
      this.options.tasks.placement.setComputerMove(record.id, null);
    }
  }

  /**
   * A computer the task moved off while it was out of reach came back and
   * its copy was kept (`PlacedCopies.retireLeftover`): the task's crewmate
   * is told where, once per move, as guidance for its next turn.
   */
  tellAwayCopies(taskId: string): void {
    const record = this.options.tasks.get(taskId);
    if (!record) return;
    const copies = record.shape?.away_copies ?? [];
    if (!copies.some((copy) => copy.kept && !copy.told)) return;
    const here = this.computerOf(record);
    for (const copy of copies) {
      if (!copy.kept || copy.told) continue;
      this.options.inbox.enqueueSteerOnce(record.id, {
        facts: {
          kind: "away-copy-kept",
          computer: this.computerName(copy.from),
          ...(copy.kept.folder ? { folder: copy.kept.folder } : {}),
          ...(copy.kept.sha && copy.kept.ref
            ? { kept: { sha: copy.kept.sha, ref: copy.kept.ref } }
            : {}),
          here: here === RUNS_ON_THIS_MAC,
        },
        once: `away-copy-kept:${copy.from}:${copy.at}`,
      });
    }
    this.options.tasks.placement.setAwayCopies(
      record.id,
      copies.map((copy) => (copy.kept ? { ...copy, told: true as const } : copy)),
    );
  }

  /**
   * A task whose conversation the work service on this computer ran
   * reopened here from its own file (docs/devices.md, "The work already
   * there"): its crewmate is told once that its task folders moved, and,
   * when a turn was under way, that it stopped there and to carry on.
   */
  private tellHandedOver(taskId: string, running: boolean): void {
    const record = this.options.tasks.get(taskId);
    const move = record?.shape?.computer_move;
    if (!record) return;
    this.options.inbox.enqueueSteerOnce(record.id, {
      facts: { kind: "work-handed-over", running },
      once: `work-handed-over:${move?.at ?? record.id}`,
    });
  }

  /**
   * Whether a waiting move off a computer in reach that answers nothing - it
   * refuses its roster read, or has caught up for no answer past
   * `ANSWER_BOUND` - stops here rather than packing there. That computer is
   * asked again while it refuses, after a pack there failed, and once per
   * `ANSWER_BOUND` past that bound from the ask. Its notice is said once,
   * on the move and its timeline, with the choice to move without what only
   * it holds (`waitsOnAwaySource`), and goes once that computer answers.
   */
  private async sourceSilent(move: ComputerMove, taskId: string): Promise<boolean> {
    if (move.away || move.from === RUNS_ON_THIS_MAC) return false;
    // A sweep meanwhile waits for the ask in flight rather than packing past it.
    if (this.sourceAsking.has(taskId)) return true;
    const machines = this.options.machines;
    const now = this.host.now();
    const last = this.sourceAsked.get(taskId);
    if (
      machines?.refusingSince?.(move.from) !== undefined ||
      this.packFailedThere.delete(taskId) ||
      (now - move.at >= ANSWER_BOUND && (last === undefined || now - last >= ANSWER_BOUND))
    ) {
      this.sourceAsked.set(taskId, now);
      this.sourceAsking.add(taskId);
      try {
        await machines?.answers?.(move.from);
      } finally {
        this.sourceAsking.delete(taskId);
      }
    }
    const record = this.options.tasks.get(taskId);
    const current = record?.shape?.computer_move;
    if (!record || current?.phase !== "waiting" || current.at !== move.at || current.away)
      return false;
    if (this.computerMoving.has(taskId)) return false;
    const fact = said("crewmateMoveSourceSilent", { computer: this.computerName(move.from) });
    const notice = englishOf(fact);
    // Out of reach, the move's own footer already says so.
    const silent =
      this.eligibility.isAway(move.from, taskId) &&
      (machines?.refusingSince?.(move.from) !== undefined ||
        machines?.catchingUpSince?.(move.from, taskId) !== undefined);
    if (!silent) {
      if (current.problem === notice)
        this.options.tasks.placement.setComputerMove(taskId, { ...current, problem: undefined });
      return false;
    }
    if (current.problem !== notice)
      this.options.tasks.placement.setComputerMove(
        taskId,
        { ...current, problem: notice },
        { text: notice, said: fact, actor: "host" },
      );
    return true;
  }

  /** Keep the whole lifetime, not just the task-id exclusion, for the quit to await. */
  private trackComputerMove(operation: Promise<void>): Promise<void> {
    const tracked = operation.finally(() => this.computerMoveOperations.delete(tracked));
    this.computerMoveOperations.add(tracked);
    return tracked;
  }

  /**
   * The move itself, at a safe pause: the crewmate's conversation is let
   * go, the work is packed where it runs - the branch's commits, what is
   * staged and what is not, the files git does not track and the task's own
   * folders - and unpacked on the destination, checked against what left.
   * Then the record names the destination once, the old conversation's
   * execution state is set aside, a new conversation opens there with the
   * brief and where the earlier conversation is, and the old working copy
   * goes. A failure before that commit leaves the task where it was.
   */
  runComputerMove(taskId: string, stays?: () => void): Promise<void> {
    return this.trackComputerMove(
      this.runComputerMoveOperation(taskId).then((started) => {
        if (!started) stays?.();
      }),
    );
  }

  /** Resolves true once the move started carrying the work, false when it stays put for now. */
  private async runComputerMoveOperation(taskId: string): Promise<boolean> {
    if (this.computerMoving.has(taskId) || this.host.disposed()) return false;
    const record = this.options.tasks.get(taskId);
    let move = record?.shape?.computer_move;
    if (!record || move?.phase !== "waiting") return false;
    if (move.away && !this.eligibility.isAway(move.from, taskId)) {
      // Back in reach, it no longer leaves that computer as it is, so its line confirms it first.
      const { away: _back, listed: _was, ...whole } = move;
      move = this.options.moveChangedLine ? { ...whole, unconfirmed: true } : whole;
      this.options.tasks.placement.setComputerMove(taskId, move, {
        text: `${this.computerName(whole.from)} is back before it moved, so it moves with everything it holds there`,
        actor: "host",
      });
      if (move.unconfirmed && !(await this.confirmations.move(taskId, move.from, move.at)))
        return false;
      move = whole;
    }
    const away = move.away;
    if ((await this.sourceSilent(move, taskId)) || this.eligibility.pauseBlockers(taskId).length) {
      this.host.broadcastCrewCounts();
      return false;
    }
    // The ask above waited: a move another call started or changed meanwhile is that call's.
    const fresh = this.options.tasks.get(taskId)?.shape?.computer_move;
    if (fresh?.phase !== "waiting" || fresh.at !== move.at || fresh.unconfirmed) return false;
    if (this.computerMoving.has(taskId) || this.host.disposed()) return false;
    this.sourceAsked.delete(taskId);
    this.computerMoving.add(taskId);
    const machines = this.options.machines;
    const attempt = String(this.host.now());
    const pack = join(this.options.paths.crewmatesDir, taskId, "move", `move-${attempt}.pack`);
    let committed = false;
    try {
      const runtime = this.host.runtime(taskId);
      if (runtime) {
        this.host.releaseSession(runtime);
        this.host.forgetRuntime(taskId);
        // A conversation on a computer out of reach closes there once it is back.
        if (!away) await runtime.session?.closed().catch(() => {});
      }
      // A copy it left there when it moved off that computer out of reach
      // goes first, its work saved here: its closed conversation there
      // takes no moved work.
      const leftThere = record.shape?.away_copies?.findLast((entry) => entry.from === move.to);
      if (leftThere && leftThere.kept?.removed === undefined) {
        try {
          if (!machines?.removeAwayCopy) throw new Error(`${HERE.this} cannot remove it`);
          await machines.removeAwayCopy(move.to, taskId);
        } catch (caught) {
          this.options.tasks.placement.setComputerMove(taskId, {
            ...move,
            problem: `the working copy it left on ${this.computerName(move.to)} could not be removed first: ${errorText(caught)}`,
          });
          this.host.broadcastCrewCounts();
          return true;
        }
      }
      this.options.tasks.placement.setComputerMove(taskId, {
        ...move,
        phase: "moving",
        problem: undefined,
      });
      this.host.broadcastCrewCounts();
      mkdirSync(dirname(pack), { recursive: true, mode: 0o700 });
      let out: { head: string; branch: string; repoDir: string };
      try {
        if (away) {
          // What this Mac holds stands in for the working copy out of reach.
          const home = await machines?.homeCopy?.(taskId);
          if (!home) throw new Error(`${HERE.this} holds none of its commits`);
          if (home.head !== away.head)
            throw new Error(
              `the commit ${HERE.this} holds changed since the move was asked; ask again`,
            );
          if (move.to !== RUNS_ON_THIS_MAC)
            await packHomeCopy(
              home.repoDir,
              home.head,
              home.branch,
              this.localMoveFolders(taskId),
              pack,
            );
          out = { head: home.head, branch: home.branch, repoDir: home.repoDir };
        } else if (move.from === RUNS_ON_THIS_MAC) {
          const { manifest } = await packWork(
            record.worktreeDir || "",
            record.branch || "",
            this.localMoveFolders(taskId),
            pack,
            move.keep,
          );
          out = { head: manifest.head, branch: manifest.branch, repoDir: record.repoDir };
        } else {
          if (!machines?.moveOut) throw new Error("this Mac cannot reach that computer's work");
          out = await machines.moveOut(move.from, taskId, attempt, pack, move.keep);
        }
      } catch (caught) {
        // Nothing has changed anywhere yet: the move waits, and says why.
        this.options.tasks.placement.setComputerMove(taskId, {
          ...move,
          problem: `its work could not be packed: ${errorText(caught)}`,
        });
        this.packFailedThere.add(taskId);
        this.host.broadcastCrewCounts();
        return true;
      }
      const toName = this.computerName(move.to);
      let cwd: string;
      let branch = out.branch;
      let accountId: string | undefined;
      if (move.to === RUNS_ON_THIS_MAC) {
        const model = this.eligibility.modelOfTask(record);
        const selecting = model
          ? this.options.accounts?.selectForSpawn(taskId, model.provider)
          : undefined;
        accountId = selecting instanceof Promise ? await selecting : selecting;
        if (model && this.options.accounts && !accountId)
          throw new Error(
            `${HERE.this} has no signed-in account that serves ${this.host.modelName(model)}`,
          );
        const workspace = await this.options.workspace.createTaskWorktree(
          taskId,
          out.repoDir,
          {
            headSha: out.head,
          },
          preparedPublicationRemote(record),
          out.branch,
        );
        // Its folders here are already the ones a move off a computer out of reach carries.
        if (!away) await unpackWork(workspace.cwd, pack, this.localMoveFolders(taskId));
        cwd = workspace.cwd;
        branch = workspace.branch;
      } else {
        if (!machines?.moveIn) throw new Error(`${toName} cannot take a started task`);
        const copy = await machines.moveIn(move.to, taskId, attempt, {
          repoId: record.repoId,
          head: out.head,
          branch: out.branch,
          pack,
        });
        cwd = copy.cwd;
        branch = copy.branch || out.branch;
      }
      if (move.from !== RUNS_ON_THIS_MAC) machines?.forgetExecution?.(taskId);
      const who = whoAsked(move.by);
      const fromName = this.computerName(move.from);
      this.options.tasks.placement.commitComputerMove(taskId, {
        deviceId: move.to === RUNS_ON_THIS_MAC ? null : move.to,
        repoDir: out.repoDir,
        worktreeDir: move.to === RUNS_ON_THIS_MAC ? cwd : "",
        branch,
        move: {
          ...move,
          phase: "retiring",
          problem: undefined,
          ...(move.from === RUNS_ON_THIS_MAC && record.worktreeDir
            ? { fromDir: record.worktreeDir }
            : {}),
          restartFrom: basename(record.sessionFile ?? "").replace(/\.jsonl$/, ""),
          preparing: true,
        },
        actor: move.by,
        text: away
          ? `${who} moved it from ${fromName}, out of reach, to ${toName}; it continues from commit ${out.head.slice(0, 7)}, which ${HERE.this} held, and keeps its key, cards and branch; what only ${fromName} held stays there`
          : `${who} moved it from ${fromName} to ${toName}; it keeps its key, branch, working copy and files`,
        ...(away ? { awayCopy: { from: move.from, head: out.head, at: this.host.now() } } : {}),
      });
      committed = true;
      // A computer that runs work binds its own account there again.
      this.options.tasks.placement.setAccountId(taskId, accountId ?? null);
      this.host.broadcastCrewCounts();
      await rm(pack, { force: true });
      // Still held: nothing on its lane starts a turn before it reopened there.
      await this.reopenMovedTask(taskId, true);
    } catch (caught) {
      if (!committed) {
        this.computerMoving.delete(taskId);
        await this.endUnfinishedMove(taskId, errorText(caught));
      } else {
        // Its record names the destination: the next tick reopens it there.
        this.options.tasks.note(
          taskId,
          `it moved, but could not reopen yet: ${errorText(caught)}`,
          {
            news: true,
          },
        );
      }
    } finally {
      await rm(pack, { force: true }).catch(() => {});
      this.computerMoving.delete(taskId);
      this.host.broadcastCrewCounts();
    }
    if (committed) {
      this.host.deliverLane(taskId);
      await this.retireMovedSource(taskId);
    }
    return true;
  }

  /**
   * A committed move's new conversation where the task runs now: it opens
   * told it moved (`restartFrom`, read by `resumeTask`), and its
   * dependencies install there before anything on its lane starts a turn,
   * as a first turn's do (`prepareFirstTurn`). The lane stays held
   * meanwhile, by the record's `preparing` until the install is over, so a
   * quit mid-install installs again at the next launch before any turn;
   * `held` says the caller already holds it, and retires the copy it left
   * itself. A failure is kept for the next tick.
   */
  private reopenMovedTask(taskId: string, held = false): Promise<void> {
    return this.trackComputerMove(this.reopenMovedTaskOperation(taskId, held));
  }

  private async reopenMovedTaskOperation(taskId: string, held = false): Promise<void> {
    if (!held) {
      if (this.computerMoving.has(taskId) || this.host.disposed()) return;
      this.computerMoving.add(taskId);
    }
    const before = this.options.tasks.get(taskId);
    // A copy a work service handed over is the one its dependencies were installed in.
    const joined = before?.shape?.computer_move?.joined === true;
    try {
      const resumed = this.host.runtime(taskId) ?? (await this.host.resumeTask(taskId));
      const machine = this.host.machineOf(taskId);
      const installing = joined
        ? undefined
        : machine !== LOCAL_MACHINE_ID
          ? this.options.machines?.install(machine, taskId)
          : resumed.workspace?.cwd
            ? this.options.workspace.installDependencies(resumed.workspace.cwd)
            : undefined;
      const install = await installing?.catch(
        (caught): DependencyInstall => ({ outcome: "failed", ms: 0, error: errorText(caught) }),
      );
      if (install && install.outcome !== "skipped" && this.options.tasks.get(taskId))
        this.options.tasks.note(taskId, installText(install), {
          news: install.outcome === "failed",
          data: {
            install: install.outcome,
            ms: install.ms,
            ...(install.outcome === "failed" ? { error: install.error } : {}),
          },
        });
      const prepared = this.options.tasks.get(taskId)?.shape?.computer_move;
      if (prepared?.preparing) {
        const { preparing: _done, ...rest } = prepared;
        this.options.tasks.placement.setComputerMove(taskId, rest);
      }
      if (joined && before?.shape?.computer_move?.restartFrom === undefined)
        this.tellHandedOver(taskId, before.activity === "running");
    } catch (caught) {
      // Its record names the destination: the next tick reopens it there,
      // and a wait for a model, or for that computer's update, already said
      // why once.
      if (caught instanceof ModelWaitError) return;
      if (computerBehind(caught) && this.host.waitsForUpdate(taskId)) return;
      // A handed-over conversation that cannot reopen here opens a new one
      // on the next tick, told what changed (`restartFrom`).
      const handed = this.options.tasks.get(taskId)?.shape?.computer_move;
      if (handed?.joined && handed.restartFrom === undefined && before?.sessionFile) {
        this.options.tasks.placement.setComputerMove(taskId, {
          ...handed,
          restartFrom: basename(before.sessionFile).replace(/\.jsonl$/, ""),
        });
        return;
      }
      const problem = `it moved, but could not reopen yet: ${errorText(caught)}`;
      const move = this.options.tasks.get(taskId)?.shape?.computer_move;
      if (move && move.problem !== problem) {
        this.options.tasks.placement.setComputerMove(taskId, { ...move, problem });
        this.options.tasks.note(taskId, problem, { news: true });
      }
    } finally {
      if (!held) this.computerMoving.delete(taskId);
    }
    if (held || !this.host.runtime(taskId)) return;
    this.host.deliverLane(taskId);
    await this.retireMovedSource(taskId);
  }

  /**
   * A move that did not finish before its commit: the task stays where it
   * was, with its work and conversation there untouched, and its timeline
   * and the feed say why. What the move made on the destination is
   * removed next (`undoing`).
   */
  private async endUnfinishedMove(taskId: string, reason: string): Promise<void> {
    const record = this.options.tasks.get(taskId);
    const move = record?.shape?.computer_move;
    if (!record || !move) return;
    const from = this.computerName(move.from);
    this.options.tasks.placement.setComputerMove(
      taskId,
      { ...move, phase: "undoing", problem: reason },
      {
        text: `its move to ${this.computerName(move.to)} did not finish: ${reason}. It stays on ${from}`,
        actor: "host",
        feed: true,
      },
    );
    this.host.broadcastCrewCounts();
    await this.undoMovedDestination(taskId);
    this.host.deliverLane(taskId);
  }

  /** Removes the copy an unfinished move made on its destination; retried while out of reach. */
  private undoMovedDestination(taskId: string): Promise<void> {
    return this.trackComputerMove(this.undoMovedDestinationOperation(taskId));
  }

  private async undoMovedDestinationOperation(taskId: string): Promise<void> {
    const record = this.options.tasks.get(taskId);
    const move = record?.shape?.computer_move;
    if (!record || move?.phase !== "undoing" || this.clearingMoves.has(taskId)) return;
    this.clearingMoves.add(taskId);
    try {
      if (move.to === RUNS_ON_THIS_MAC) {
        const cwd = join(this.options.paths.worktreesDir, taskId);
        // The branch here is the copy this Mac holds of a task on another
        // computer, and an away move's only one in reach: only the tree goes.
        if (existsSync(cwd) && cwd !== record.worktreeDir)
          await this.options.workspace.removeTaskWorktree(
            {
              taskId,
              cwd,
              branch: record.branch || defaultTaskBranch(taskId),
              repoDir: record.repoDir,
            },
            { keepBranch: move.from !== RUNS_ON_THIS_MAC },
          );
      } else {
        await this.options.machines?.retireMoved?.(move.to, taskId);
      }
      if (this.sameMove(taskId, move)) this.options.tasks.placement.setComputerMove(taskId, null);
    } catch (caught) {
      // Kept, and tried again on the next tick.
      console.warn("[crew] a moved copy could not be removed yet:", caught);
    } finally {
      this.clearingMoves.delete(taskId);
    }
  }

  /** The task's move is still `move` in the same phase: a newer ask is never cleared by an older one's end. */
  private sameMove(taskId: string, move: Pick<ComputerMove, "at" | "to" | "phase">): boolean {
    const now = this.options.tasks.get(taskId)?.shape?.computer_move;
    return (
      now !== undefined && now.at === move.at && now.to === move.to && now.phase === move.phase
    );
  }

  /** Removes the working copy a committed move left on the computer it left; retried while out of reach. */
  private retireMovedSource(taskId: string): Promise<void> {
    return this.trackComputerMove(this.retireMovedSourceOperation(taskId));
  }

  private async retireMovedSourceOperation(taskId: string): Promise<void> {
    const record = this.options.tasks.get(taskId);
    const move = record?.shape?.computer_move;
    if (!record || move?.phase !== "retiring" || this.clearingMoves.has(taskId)) return;
    // Its old conversation stays until a new one opened where it runs now.
    if (move.restartFrom !== undefined || move.preparing) return;
    // A copy left on a computer out of reach stays there; its return keeps
    // it by the leftover rule (`away_copies`, `PlacedCopies.retireLeftover`).
    // A work service that handed its work over left no copy: its copy is
    // the one the task runs in now.
    if (move.away || move.joined) {
      if (this.sameMove(taskId, move)) this.options.tasks.placement.setComputerMove(taskId, null);
      return;
    }
    this.clearingMoves.add(taskId);
    try {
      if (move.from === RUNS_ON_THIS_MAC) {
        if (move.fromDir && existsSync(move.fromDir))
          await this.options.workspace.removeTaskWorktree({
            taskId,
            cwd: move.fromDir,
            branch: record.branch || defaultTaskBranch(taskId),
            repoDir: record.repoDir,
          });
      } else {
        if (!this.options.machines?.retireMoved)
          throw new Error(`${this.computerName(move.from)} cannot remove it`);
        await this.options.machines.retireMoved(move.from, taskId);
      }
      if (this.sameMove(taskId, move))
        this.options.tasks.placement.setComputerMove(taskId, null, {
          text: `the working copy it left on ${this.computerName(move.from)} was removed`,
          actor: "host",
        });
    } catch (caught) {
      const problem = `the working copy it left on ${this.computerName(move.from)} is not removed yet: ${errorText(caught)}`;
      if (move.problem !== problem && this.sameMove(taskId, move))
        this.options.tasks.placement.setComputerMove(taskId, { ...move, problem });
    } finally {
      this.clearingMoves.delete(taskId);
      this.host.broadcastCrewCounts();
    }
  }
}

/** A request's answer, which a refusal carries as its text. */
type Answer = { ok: true; text: string } | { ok: false; text: string };
