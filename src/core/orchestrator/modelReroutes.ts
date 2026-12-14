import { isCustomApiProvider } from "@shared/customApi";
import { englishOf, type Said, said } from "@shared/i18n/said";
import { offeringKey } from "@shared/modelSlots";
import type { PlacementWait } from "@shared/placement";
import { levelDefaultReasoning } from "@shared/routingPolicy";
import type { ComputerPool, ServedPool } from "../routing/computerPool";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import { briefCarriesPictures } from "./crewBrief";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { moveAccount } from "./moveAccount";
import { keptOn } from "./reopenedOn";
import type { TaskMovesHost } from "./taskMoves";
import { limitWaitFor } from "./useOnHold";

export type RoutedAgain = {
  model: { provider: string; id: string };
  /** This Mac's account for it. */
  accountId?: string;
  /** The account of a computer that runs work that serves it there. */
  binding?: string;
  thinkingLevel: NonNullable<CrewmateSpec["thinkingLevel"]>;
  /** Quick care opens a rung lower, as its start did, unless an effort was chosen. */
  quick?: true;
  providerName: string;
  /**
   * The move is recorded only once a conversation opened on this model -
   * here, or as a computer that runs work answers - with what opened:
   * `commit` writes it then, the account that computer says it bound
   * recorded as the one that serves it. It answers "stale" when a stop, a
   * close or another move took the task meanwhile, "again" when Settings
   * changed so this is no longer the model routing picks, or when the
   * conversation opened on another model or an account that does not serve
   * it now, read again where it opened: that pair is passed over, and the
   * new conversation routes among the rest, waiting once none is left. Only
   * "committed" lets the conversation take work: on any other answer it is
   * let go.
   */
  commit: (opened: OpenedOn) => Promise<RerouteOutcome>;
  /**
   * The open failed before any conversation took words: that model and
   * account are passed over, and routing again tries the rest, waiting once
   * none is left.
   */
  passOver: () => void;
};

/** What a rerouted conversation opened on: its model, and the account a computer that runs work says it bound. */
export type OpenedOn = { model?: { provider: string; id: string }; account?: string };

export type RerouteOutcome = "committed" | "stale" | "again";

const UNREAD_ACCOUNTS_WAIT =
  // i18n-exempt: an internal outcome and error; no person reads it.
  "This Mac's accounts have not said yet which models they serve, so its conversation waits.";

/**
 * The account of a computer that runs work that serves `model` there,
 * passing over one that already failed to open it (`failed`, as
 * provider/id@account): the pin or first that lists it, else another that
 * lists it, else - from a computer too old to list what it serves - the one
 * that serves its provider.
 */
function bindingThere(
  pool: ComputerPool,
  model: { provider: string; id: string },
  failed: ReadonlySet<string> | undefined,
): string | undefined {
  const key = offeringKey(model);
  // A computer that lists what it serves names it in the pool chosen again
  // past failed opens (`passingOver`); an older one, its provider's account.
  const account = pool.servedBy ? pool.modelAccounts?.get(key) : pool.accounts.get(model.provider);
  return account !== undefined && failed?.has(`${key}@${account}`) !== true ? account : undefined;
}

/** Why a task waits for a model (`TaskMoves.modelWaitCause`). */
export type ModelWaitCause = "none" | "update" | "unread";

type ModelReroutesHost = Pick<
  TaskMovesHost,
  "machineOf" | "queuedShape" | "modelName" | "disposed"
> & {
  isMoving(taskId: string): boolean;
  servedThere(machine: string, taskId: string, fresh?: boolean): Promise<ServedPool> | undefined;
  providerName(provider: string): string;
  computerName(id: string): string;
  /** `TaskMoves.refuseOpened`: a refusal made here goes through the same entry as one a session makes. */
  refuseOpened(taskId: string, machine: string): void;
};

/**
 * A started task routing again when the model it routed to left every
 * level (docs/routing.md, "A model that left every level"), with its wait
 * for a model and the conversations a computer that runs work holds that
 * this Mac refused. Callers reach it through `TaskMoves`, which keeps
 * each public method.
 */
export class ModelReroutes {
  /** Tasks waiting for a model, with what Settings and the models were when they began. */
  private readonly modelWaits = new Map<string, string>();
  /**
   * What a task's new conversation opened on that took no words - a model
   * (provider/id), or a model and this Mac's account (provider/id@account) -
   * passed over until its routing again commits or waits (`routeAgainIfLeft`).
   */
  private readonly failedOpens = new Map<string, Set<string>>();
  /**
   * Tasks whose computer that runs work still holds a conversation this Mac
   * refused to give words to; the next open there opens anew instead of
   * reattaching to it (`refusedThere`), until an open there is accepted.
   */
  private readonly refused = new Set<string>();
  /** Tasks whose Use on wait was said since they last opened or moved (`firstUseOnWait`). */
  private readonly useOnSaid = new Set<string>();
  /** What each task's newest wait for a model said (`modelWaitWords`). */
  private readonly waitWords = new Map<string, Said>();
  /**
   * Why each task waits for a model (`modelWaitCause`): no other model can
   * take it, its computer must be updated first, or this Mac's accounts have
   * not said yet what they serve.
   */
  private readonly waitCauses = new Map<string, ModelWaitCause>();

  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: ModelReroutesHost,
  ) {}

  /**
   * A task's next conversation when the model it routed to left every level
   * (docs/routing.md, "A model that left every level"): before a reopen or a
   * restart opens a new conversation - on this Mac, on a computer that runs
   * work, or where a move to another computer took it - the task routes
   * again on its own shape, as its start did - a review still away from its
   * builder's provider (R9) - among the models that computer's sign-ins
   * serve. A custom connection routes only among its own models. It answers
   * the model the conversation opens with, its effort, and on this Mac its
   * account; the new routing row, the record's model and account and one
   * timeline and feed line commit together, only once the conversation
   * opened on it (`RoutedAgain.commit`). Undefined keeps the routed model: a level, a
   * pin or the defaults standing in for levels still hold it, the newest
   * model chosen was named and served (at the start or by a move), or it
   * never routed. "wait" says no other model on the levels that one of the
   * computer's accounts serves can take it: the conversation does not
   * open, the task's lane holds (`waitsForModel`) and it says so once. An
   * older computer that holds a conversation open there (`attach`) could
   * bring the removed model back, so it waits too; while this Mac's accounts
   * have not said what they serve, it waits saying nothing. "stale" says a stop, a quit, a
   * close or another move took the task while it waited, so the reopen
   * opens nothing; the account it picked is recorded only with the move it
   * commits.
   */
  /**
   * The model the task's next conversation reopens on, which routing judges:
   * the level its conversation kept once its approved builder rested
   * (`keptOn`), which a later repair's routing row does not name, else its
   * newest routing choice.
   */
  private reopensOn(
    taskId: string,
  ): { model: { provider: string; id: string }; named: boolean } | undefined {
    const record = this.options.tasks.get(taskId);
    const kept = record ? keptOn({ options: this.options }, record) : undefined;
    const routed = this.options.router?.servedChoice(taskId);
    if (!kept) return routed;
    // A model the captain named stays named while the kept level is on it.
    const named = routed?.named === true && offeringKey(routed.model) === offeringKey(kept.model);
    return { model: kept.model, named };
  }

  /**
   * Whether the task's next conversation may need routing again
   * (`routeAgainIfLeft`), read at once from the record and Settings: it is
   * active, its newest model was routed rather than named, and no pin or
   * level holds that model. A no clears its wait for a model.
   */
  mayRouteAgain(taskId: string): boolean {
    const router = this.options.router;
    const record = this.options.tasks.get(taskId);
    const routed = this.reopensOn(taskId);
    const may =
      !!router &&
      record?.status === "active" &&
      !!routed &&
      !routed.named &&
      // A pool known to be empty: only a pin or a level holds it.
      router.holdsAtALevel(routed.model, []) !== true;
    if (!may) {
      this.modelWaits.delete(taskId);
      this.failedOpens.delete(taskId);
    }
    return may;
  }

  /**
   * Whether a conversation that opened anew on the task's routed model,
   * routing nothing, keeps it: the task names it, a level where it opened
   * holds it, or nothing can have left (`routeAgainIfLeft`). One that does
   * not takes no words, and its task routes again.
   */
  async keepsModel(taskId: string, machine = this.host.machineOf(taskId)): Promise<boolean> {
    const router = this.options.router;
    if (!router || !this.mayRouteAgain(taskId)) return true;
    const local = machine === LOCAL_MACHINE_ID;
    // What serves there now, asked after the open, never an earlier report.
    const pool = local ? undefined : await this.host.servedThere(machine, taskId, true);
    if (!local && !pool) return true;
    const routed = this.reopensOn(taskId);
    if (!routed || routed.named) return true;
    const kept = router.holdsAtALevel(routed.model, pool?.available) === true;
    if (!kept) this.host.refuseOpened(taskId, machine);
    return kept;
  }

  /**
   * A conversation opened on `machine` takes no words: on a computer that
   * runs work it is still held there, so nothing reattaches to it, even
   * after this Mac restarts (`refusedThere`).
   */
  refuseOpened(taskId: string, machine: string): void {
    if (machine === LOCAL_MACHINE_ID) return;
    this.refused.add(taskId);
    this.options.machines?.refuseHeld?.(taskId, true);
  }

  /**
   * Whether the task's computer that runs work still holds a conversation
   * this Mac refused (`keepsModel`, a reroute's commit): one never reattached
   * to, so a removed model is not adopted as if it were live work.
   */
  refusedThere(taskId: string): boolean {
    return this.refused.has(taskId) || this.options.machines?.refusedHeld?.(taskId) === true;
  }

  /** An open there took words: nothing it holds is refused any more. */
  openedThere(taskId: string): void {
    if (!this.refusedThere(taskId)) return;
    this.refused.delete(taskId);
    this.options.machines?.refuseHeld?.(taskId, false);
  }

  async routeAgainIfLeft(
    taskId: string,
    asking: {
      machine?: string;
      /** This open is a move's own, so that move does not supersede it. */
      ownMove?: boolean;
      /**
       * An older computer holds a conversation open there, so its open may
       * reattach to it or open it again on the model it had: when the model
       * left every level, nothing is asked of it, and the task waits.
       */
      attach?: boolean;
    } = {},
  ): Promise<RoutedAgain | "stale" | "wait" | undefined> {
    const router = this.options.router;
    if (!router || !this.mayRouteAgain(taskId)) return undefined;
    const machine = asking.machine ?? this.host.machineOf(taskId);
    const local = machine === LOCAL_MACHINE_ID;
    const there = local ? null : machine;
    // A computer that runs work routes among its own sign-ins.
    const pool = local ? undefined : await this.host.servedThere(machine, taskId);
    if (!local && !pool) return undefined;
    // Read against what serves where it opens: the pool read first, or one read again since.
    const left = (record: TaskRecord | undefined, on = pool) => {
      const routed = this.reopensOn(taskId);
      if (!record || record.status !== "active" || !routed) return undefined;
      // The newest model named and served - at the start or by a move - is kept.
      if (routed.named) return undefined;
      // Undefined: what this Mac's accounts serve is not read yet.
      return router.holdsAtALevel(routed.model, on?.available) === false ? routed.model : undefined;
    };
    const asked = left(this.options.tasks.get(taskId));
    if (!asked) {
      // Whether the defaults standing in for levels hold it is not known
      // until this Mac's accounts said what they serve: nothing opens on it
      // meanwhile, and the lane holds, saying nothing, until they have.
      const routed = this.reopensOn(taskId);
      if (routed && router.holdsAtALevel(routed.model, pool?.available) === undefined) {
        this.modelWaits.set(taskId, this.modelsNow(taskId, machine));
        this.waitCauses.set(taskId, "unread");
        return "wait";
      }
      this.modelWaits.delete(taskId);
      return undefined;
    }
    // An older computer's open may only bring back the removed model there:
    // the task waits until that computer is updated, or holds no
    // conversation of it open, whatever else could take it.
    if (asking.attach) {
      this.waitForModel(taskId, asked, machine, true);
      return "wait";
    }
    // A stop, a quit, a close or a move - to another model or computer -
    // while this waited supersedes the reopen that asked: it opens nothing.
    const stale = () => {
      const current = this.options.tasks.get(taskId);
      const routed = this.reopensOn(taskId);
      return (
        !current ||
        current.status !== "active" ||
        this.host.disposed() ||
        (!asking.ownMove && this.host.isMoving(taskId)) ||
        this.host.machineOf(taskId) !== machine ||
        !routed ||
        offeringKey(routed.model) !== offeringKey(asked)
      );
    };
    return router.inOrder(async () => {
      if (stale()) return "stale";
      const record = this.options.tasks.get(taskId);
      const from = left(record);
      if (!record || !from) return undefined;
      // Routing again is no move to a model named: a name the start gave was not the newest choice.
      const { override_model_id: _named, ...shape } = this.host.queuedShape(record);
      const builder = shape.kind === "review" ? shape.basis : undefined;
      const avoidProvider = builder ? router.servedProvider(builder) : undefined;
      const images = briefCarriesPictures(this.options.tasks, taskId, record.shape ?? undefined);
      const custom = isCustomApiProvider(from.provider);
      // Each model there is ranked on the account that would serve it now,
      // passing over one whose allowance there is spent or that failed to
      // open it, so a preview and its binding name the same account.
      const ranked = (serving: ServedPool) =>
        serving.passingOver(
          (key, account) => this.failedOpens.get(taskId)?.has(`${key}@${account}`) === true,
        );
      const prepare = (serving: ServedPool | undefined) =>
        router.prepare({
          ...(serving ? { pool: ranked(serving) } : {}),
          ...(avoidProvider ? { avoidProvider } : {}),
          images,
        });
      const prepared = await prepare(pool);
      // A replacement no account there serves is passed over for the next,
      // and so is one that opened on another model or an account that does
      // not serve it, until this selection commits or waits.
      const passed = new Set<string>();
      const failed = this.failedOpens.get(taskId);
      const only = (model: { provider: string; id: string }) =>
        (!custom || model.provider === from.provider) &&
        !passed.has(offeringKey(model)) &&
        failed?.has(offeringKey(model)) !== true;
      let useOnOnly = false; // The newest look found none as Use on alone keeps them out.
      const look = (on = prepared) => {
        const preview = router.preview(record.prompt, shape, { ...on, only, taskId });
        const choice = preview.result.choice;
        useOnOnly = !choice && preview.result.useOnOnly === true;
        if (!choice || preview.requiresReasoningWait) return undefined;
        if (offeringKey(choice) === offeringKey(from)) return undefined;
        return { preview, to: { provider: choice.provider, id: choice.id } };
      };
      let found = look();
      while (found) {
        const { to } = found;
        // There too the comparison is recorded; the binding is the account its pool names.
        const pick = custom
          ? undefined
          : await moveAccount(this.options.accounts, taskId, to, failed, there);
        if (stale()) return "stale";
        // What Settings holds now, after the account was chosen: a level that
        // took the old model back keeps it, and a replacement that left its
        // level meanwhile gives way to the one routing picks now.
        if (!left(this.options.tasks.get(taskId))) return undefined;
        const now = look();
        if (!now || offeringKey(now.to) !== offeringKey(to)) {
          found = now;
          continue;
        }
        const accountId = custom
          ? (record.accountId ?? undefined)
          : local
            ? pick?.accountId
            : undefined;
        // There, the account that serves it, passing over one that already
        // failed to open it: its pin, else another that lists it.
        const binding = pool ? bindingThere(ranked(pool), to, failed) : undefined;
        // The model and account an open that failed passes over.
        const pair = (account: string | undefined) =>
          account !== undefined ? `${offeringKey(to)}@${account}` : offeringKey(to);
        const passOver = (whole: boolean) => {
          const passing = this.failedOpens.get(taskId) ?? new Set<string>();
          passing.add(whole ? offeringKey(to) : pair(pool ? binding : accountId));
          this.failedOpens.set(taskId, passing);
        };
        // Here, the account picked must serve the model now, or it would open on another.
        const servesHere = () =>
          accountId !== undefined
            ? this.options.accounts?.serves?.(accountId, to, taskId) !== false
            : custom || !this.options.accounts || this.options.accountlessServes?.(to) === true;
        const serves = pool
          ? binding !== undefined
          : servesHere() && (accountId === undefined || failed?.has(pair(accountId)) !== true);
        if (!serves) {
          passed.add(offeringKey(to));
          found = look();
          continue;
        }
        const fact = said("crewmateRoutedAgain", {
          left: this.host.modelName(from),
          model: this.host.modelName(to),
        });
        const commit = (opened: OpenedOn): Promise<RerouteOutcome> =>
          router.inOrder(async () => {
            // What serves there now, asked again after the open.
            const serving = pool ? await this.host.servedThere(machine, taskId, true) : undefined;
            const preparedNow = await prepare(serving);
            if (stale()) {
              this.failedOpens.delete(taskId);
              return "stale";
            }
            // What Settings holds now, after the open: a level that took the
            // old model back keeps it, and a replacement that left its level
            // meanwhile gives way to the one routing picks now.
            // What it opened there takes no words, so nothing reattaches to it.
            const refuse = () => {
              this.host.refuseOpened(taskId, machine);
              return "again" as const;
            };
            if (!left(this.options.tasks.get(taskId), serving)) return refuse();
            const current = look(preparedNow);
            if (!current || offeringKey(current.to) !== offeringKey(to)) return refuse();
            // That computer's own account, as it says it bound it, which must
            // serve the model there now; here, the account picked, which must
            // still serve it.
            const served = pool ? opened.account : accountId;
            const onModel =
              opened.model !== undefined && offeringKey(opened.model) === offeringKey(to);
            const eligible = pool ? serving?.servesNow(opened.account, to) === true : servesHere();
            if (!onModel || !eligible) {
              // The pair is passed over - the whole model only when no
              // account was asked for it - and the rest routing would pick,
              // a sibling account on the same model first, are tried before
              // the task waits.
              passOver(pool ? binding === undefined : accountId === undefined);
              return refuse();
            }
            const { accountId: _guessed, ...evaluated } = current.preview;
            this.options.tasks.atomic(
              () => {
                pick?.record();
                router.commit(taskId, served ? { ...evaluated, accountId: served } : evaluated);
                this.options.tasks.placement.recordMove(taskId, {
                  model: to,
                  accountId: accountId ?? null,
                  actor: "host",
                  text: englishOf(fact),
                  data: {
                    rerouted: { from: offeringKey(from), to: offeringKey(to) },
                    said: fact,
                    feedLine: true,
                  },
                });
              },
              () => pick?.selected(),
            );
            this.modelWaits.delete(taskId);
            this.failedOpens.delete(taskId);
            this.refused.delete(taskId);
            this.useOnSaid.delete(taskId);
            return "committed";
          });
        const level = now.preview.result.servedBucket ?? now.preview.result.bucket;
        const chosen =
          record.shape?.override_reasoning ?? router.reasoningChoice(to, level) ?? undefined;
        return {
          model: to,
          ...(accountId ? { accountId } : {}),
          ...(binding ? { binding } : {}),
          thinkingLevel: chosen ?? levelDefaultReasoning(level),
          ...(record.shape?.rigor === "quick" && !chosen ? { quick: true as const } : {}),
          providerName: this.host.providerName(to.provider),
          commit,
          passOver: () => passOver(pool ? binding === undefined : accountId === undefined),
        };
      }
      if (stale()) return "stale";
      if (!left(this.options.tasks.get(taskId))) return undefined;
      const useOn = useOnOnly && limitWaitFor({ options: this.options }, record, { useOnOnly });
      this.waitForModel(taskId, from, machine, false, useOn);
      return "wait";
    });
  }

  /**
   * Whether a task waits for a model to take it (`routeAgainIfLeft`): its
   * lane holds while it stays active and its routing choice, Settings, the
   * models here and what its computer last said it serves stay as they
   * were when the wait began, so a change to any lets it try again.
   */
  waitsForModel(taskId: string): boolean {
    const began = this.modelWaits.get(taskId);
    if (began === undefined) return false;
    if (
      this.options.tasks.get(taskId)?.status === "active" &&
      began === this.modelsNow(taskId, this.host.machineOf(taskId))
    )
      return true;
    this.modelWaits.delete(taskId);
    return false;
  }

  modelWaitCause(taskId: string): ModelWaitCause | undefined {
    return this.waitsForModel(taskId) ? (this.waitCauses.get(taskId) ?? "none") : undefined;
  }

  /** Why a reopen waiting for a model opens nothing, in the words it said once. */
  modelWaitWords(taskId: string): string {
    // i18n-exempt: an internal outcome; the wait for accounts says nothing to a person.
    if (this.modelWaitCause(taskId) === "unread") return UNREAD_ACCOUNTS_WAIT;
    const routed = this.reopensOn(taskId);
    return englishOf(
      this.waitWords.get(taskId) ??
        said("crewmateWaitsForModel", {
          left: routed ? this.host.modelName(routed.model) : taskId,
        }),
    );
  }

  /**
   * Whether the Use on wait is said now: once, from routing or a computer's refusal, whichever
   * comes first, until the task opens a conversation or moves (`forgetUseOnWait`).
   */
  firstUseOnWait(taskId: string): boolean {
    if (this.useOnSaid.has(taskId)) return false;
    this.useOnSaid.add(taskId);
    return true;
  }

  forgetUseOnWait(taskId: string): void {
    this.useOnSaid.delete(taskId);
  }

  /**
   * Holds the task's lane for a model, and says why once, until it routes
   * again: no model can take it, or (`update`) an older computer holds its
   * conversation open, which only that computer's update lets move.
   */
  private waitForModel(
    taskId: string,
    from: { provider: string; id: string },
    machine: string,
    update = false,
    useOn?: PlacementWait | false,
  ) {
    this.modelWaits.set(taskId, this.modelsNow(taskId, machine));
    this.waitCauses.set(taskId, update ? "update" : "none");
    this.failedOpens.delete(taskId);
    const key = `${offeringKey(from)}${update ? "#update" : useOn ? "#useOn" : ""}`;
    const fact = update
      ? said("crewmateWaitsForUpdate", {
          left: this.host.modelName(from),
          computer: this.host.computerName(machine),
        })
      : (useOn && useOn.said) || said("crewmateWaitsForModel", { left: this.host.modelName(from) });
    this.waitWords.set(taskId, fact);
    // Use on waits share one guard with a computer's refusal; a same-model reopen writes no reroute.
    const last = useOn
      ? undefined
      : this.options.tasks
          .timeline(taskId)
          .findLast(
            (event) => event.data?.rerouted !== undefined || event.data?.modelWait !== undefined,
          );
    if (useOn ? !this.firstUseOnWait(taskId) : last?.data?.modelWait === key) return;
    this.options.tasks.note(taskId, englishOf(fact), {
      news: true,
      feed: true,
      data: { feedLine: true, said: fact, modelWait: key },
    });
  }

  /**
   * What a wait for a model compares: where it opens, the task's newest
   * routing choice (a move writes a newer one), the routing settings, slot
   * record, levels, models and spent allowance here, and what a pick reads
   * of the accounts where it opens - and there, whether that computer opens
   * only what it holds, and whether it holds the task's conversation open.
   */
  private modelsNow(taskId: string, machine: string): string {
    const routed = this.reopensOn(taskId);
    return [
      machine,
      routed ? offeringKey(routed.model) : "",
      this.options.router?.routingState() ?? "",
      ...(machine === LOCAL_MACHINE_ID
        ? [this.options.accounts?.servingState?.() ?? ""]
        : [
            this.options.accounts?.servingState?.(machine) ?? "",
            this.options.machines?.reattachOnly?.(machine) === true,
            this.options.machines?.conversationOpen?.(machine, taskId) === true,
            this.refusedThere(taskId),
          ]),
    ].join("\n");
  }
}
