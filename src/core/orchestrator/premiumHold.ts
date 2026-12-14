import { type PlacementWait, placementPremiumModelWait } from "@shared/placement";
import { namedPremiumUnasked, programCaptainModel } from "../program/programScript";
import type { PiModelRef } from "../routing/routingEngine";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewCore } from "./crewCore";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

type PremiumReach = Pick<CrewSupervisorOptions, "tasks" | "router">;

/**
 * The model a part's script named that now sits at premium without its
 * program's ask (`namedPremiumUnasked`), judged on `opens` when a session
 * is about to open on that offering, otherwise on the name alone.
 */
export function premiumUnasked(
  options: PremiumReach,
  taskId: string,
  opens?: PiModelRef,
): string | undefined {
  const record = options.tasks.get(taskId);
  const shape = record?.shape;
  const program = record?.parentId ? options.tasks.get(record.parentId) : undefined;
  return namedPremiumUnasked(
    options.router,
    { model: shape?.program_part?.model, override_model_id: shape?.override_model_id?.trim() },
    program,
    programCaptainModel(options.tasks, program),
    opens,
  );
}

/**
 * The wait a new conversation on `model` takes instead of opening, when
 * it is a part's named model now at premium without its program's ask
 * (INF-7694). Read at the factory's open, by a start and a fresh reopen.
 * Without a model in the spec its backend picks one, so the name decides.
 */
export function premiumWaitAt(
  options: PremiumReach,
  taskId: string,
  model: PiModelRef | undefined,
): PlacementWait | undefined {
  const premium = premiumUnasked(options, taskId, model);
  return premium ? placementPremiumModelWait(premium) : undefined;
}

/**
 * `premiumWaitAt` for the model routing serves the task now, read by a
 * reopen on another computer before routing again: a reattach-only
 * computer is asked to keep what it holds before this, and the ordinary
 * resume holds the rest.
 */
export function premiumWaitServed(
  options: PremiumReach,
  taskId: string,
): PlacementWait | undefined {
  return premiumWaitAt(options, taskId, options.router?.servedChoice(taskId)?.model);
}

/** A start stopped just before its session opened, for a premium ask its program lacks. */
export class PremiumUnasked extends Error {
  constructor(readonly wait: PlacementWait) {
    super(wait.words);
  }
}

/** Throws `PremiumUnasked` when the model about to open is a part's named model now at premium without its program's ask. */
export function stopUnaskedPremium(
  core: CrewCore,
  taskId: string,
  model: PiModelRef | undefined,
): void {
  const wait = premiumWaitAt(core.options, taskId, model);
  if (wait) throw new PremiumUnasked(wait);
}

/**
 * A part whose script named a model the captain has since placed at
 * premium waits for its program's premium ask, never starting without it
 * (INF-7694); filing refused it already when it sat there. `before` is the
 * record as it stood before this attempt cleared its wait, which says
 * whether this wait was already said. `stopped` is the wait a session open
 * already decided on the offering it was about to open, which the name
 * alone may not decide.
 */
export function heldForPremium(
  core: CrewCore,
  taskId: string,
  before: TaskRecord,
  ignoreAsk: boolean,
  stopped?: PlacementWait,
): boolean {
  const premium = premiumUnasked(core.options, taskId);
  const wait = stopped ?? (premium ? placementPremiumModelWait(premium) : undefined);
  if (!wait) return false;
  // A reservation Automatic committed before a quit, whose preparation
  // never began, holds no room for a start that cannot happen: it ends,
  // and the computer it chose stays. One whose preparation may have begun
  // is left for the start that reconciles it.
  const placement = before.placement;
  if (placement?.reservation === "pending" && !placement.preparationStarted)
    core.options.tasks.placement.releasePlacement(taskId, placement.snapshot.orderId, "ended");
  core.options.tasks.placement.waitForPlacement(taskId, ignoreAsk, wait.words, wait.said);
  if (before.shape?.placement_wait?.words === wait.words)
    core.options.tasks.placement.setPlacementWait(taskId, before.shape.placement_wait);
  else core.placement.sayAutomaticWait(before, wait);
  core.facts.broadcastCrewCounts();
  return true;
}
