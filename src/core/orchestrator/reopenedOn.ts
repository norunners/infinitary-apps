import { levelDefaultReasoning } from "@shared/routingPolicy";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewCore } from "./crewCore";
import type { CrewmateSpec } from "./crewSession";
import { type ConversationLevel, keptLevel } from "./repairLane";

/**
 * What a reopen asks for (INF-1272): the model of the task's newest
 * routing choice, its start's or its newest move's, at the effort a move
 * works out - here or on a computer that runs work. A Claude conversation
 * that starts over after an update has no transcript to restore a model
 * from, so without this it opens on the client's default. A client's
 * fallback is not a routing choice, so the reopen asks for the original
 * again. A task that never routed opens as its session restores it. A
 * model that left every level was routed again before this, or the open
 * waited for one (`TaskMoves.routeAgainIfLeft`), so the choice read here
 * is held, or was the newest model named.
 *
 * A conversation of a task whose approved builder rested keeps the level it
 * opened at (INF-10951 part 2, `repairLane.ts`): the builder's and each
 * repair's are read first, so a reopen asks for that conversation's own,
 * whichever opened last.
 */
export function reopenedOn(
  core: Pick<CrewCore, "options">,
  record: TaskRecord,
): Pick<CrewmateSpec, "model" | "thinkingLevel" | "quick"> {
  const kept = keptOn(core, record);
  if (kept)
    return {
      model: kept.model,
      thinkingLevel: kept.thinkingLevel,
      ...(kept.quick ? { quick: true } : {}),
    };
  const routed = core.options.router?.servedChoice(record.id);
  if (!routed) return {};
  const chosen =
    record.shape?.override_reasoning ??
    core.options.router?.reasoningChoice(routed.model, routed.slot);
  return {
    model: routed.model,
    thinkingLevel: chosen ?? levelDefaultReasoning(routed.slot),
    // As its start did: Quick care opens a rung lower unless an effort was chosen.
    ...(record.shape?.rigor === "quick" && !chosen ? { quick: true } : {}),
  };
}

/**
 * The level the conversation `record` names kept, when its task's approved
 * builder rested (`repairLane.ts`). The task's newest routing row may be a
 * later repair's, so a reopen of a kept conversation judges its model
 * leaving, its account and what it opened on by this level, never by that
 * row (`CrewSessions.openResumed`).
 */
export function keptOn(
  core: Pick<CrewCore, "options">,
  record: TaskRecord,
): ConversationLevel | undefined {
  return keptLevel(core.options.tasks.turns.conversations(record.id), record.sessionFile);
}
