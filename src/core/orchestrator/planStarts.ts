import { ANYTHING_ELSE_ANSWER, anythingElseOf } from "@shared/cards";
import type { PlanChange, PlanEvent, PlanPart } from "@shared/planParts";
import type { RequiredAction } from "@shared/requiredActions";
import { appTool } from "../axi/appToolWords";
import { CardRefusedError } from "../session/tools";
import type { CardResolution } from "../storage/cardStore";
import type { TaskRecord } from "../storage/taskRecords";
import {
  answerPartRefusal,
  eventWaitRefusal,
  mergedNeedRefusal,
  missingKindRefusal,
  planChainRefusal,
  type StartedPlan,
  splitPlanDeclaration,
  startPlan,
  tagWaitRefusal,
} from "../tasks/planChain";
import { TaskGraphRefusal } from "../tasks/taskGraph";
import type { SavedOrigin } from "../tasks/taskOrigin";
import { TaskService } from "../tasks/taskService";
import type { CardService } from "./cardService";
import type { CrewSupervisorOptions, FirstmateHooks } from "./crewSupervisorOptions";
import type { TaskIntake } from "./intake";
import { carefulAskRefusal } from "./planPartsStrip";
import { planUnfiledWake } from "./startWakes";

export { keepPlanSteps } from "../tasks/planSteps";

/**
 * An approved plan's chain where the supervisor meets it (docs/task-graph.md,
 * "An approved plan's chain"): a plan card's declaration checked before the
 * card goes up, the first mate's start_plan, and the one reminder when that
 * call never came.
 */
export type PlanStartHost = {
  options: Pick<CrewSupervisorOptions, "tasks" | "repos">;
  cards: Pick<CardService, "newestResolutionForTask" | "holdStepsForTurn">;
  intake: Pick<TaskIntake, "plan" | "announcePlanned" | "closeUnhandled" | "dropTask">;
  /** The captain's pending Starts (`HostOps.pendingStarts`), and ending one without a start. */
  pendingStarts: { has(taskId: string): boolean; forget(taskId: string): boolean };
  notifyOp: FirstmateHooks["notifyOp"];
  sweepGates: () => void;
  /** Automation for a part's outside event (`HoldRules.eventRefusal`, `HoldRules.watchStart`). */
  events?: {
    refusal(event: PlanEvent): string | undefined;
    watch(taskId: string, event: PlanEvent): { ok: boolean; text: string };
  };
  now: () => number;
};

/** Why Automation cannot watch for a plan part's outside event (`HoldRules.eventRefusal`). */
export type PlanEventCheck = { eventRefusal?(event: PlanEvent): string | undefined };

/**
 * Refuses a step's `when` on a card whose steps start_plan never reads: a
 * card on a task that is no answer, or any card of the first mate's, so no
 * step is filed whatever the captain answered.
 */
export function refuseStepWhen(actions: readonly RequiredAction[] | undefined): void {
  const conditional = actions?.find((step) => step.when);
  if (conditional)
    throw new CardRefusedError(
      `Card refused: step ${conditional.id} carries when, which only a plan card's step takes, since only start_plan reads the captain's answers. Leave when out of a merge card's required actions.`,
      "shape",
      "a step's when on a task that is not an answer",
    );
  // Only start_plan watches a declared event; a merge card's step waits for its merge.
  const waiting = actions?.find((step) => step.waits_for);
  if (waiting)
    throw new CardRefusedError(
      `Card refused: step ${waiting.id} carries waits_for, which only a plan card's step takes, since only start_plan watches for it. Leave waits_for out here; once the step is filed, update_task hold with on_event holds its card.`,
      "shape",
      "a step's waits_for on a task that is not an answer",
    );
  // Only start_plan sets a declared tag wait; a merge card's step waits for its merge.
  const tagged = actions?.find((step) => step.moment || step.moment_tag);
  if (tagged)
    throw new CardRefusedError(
      `Card refused: step ${tagged.id} carries moment, which only a plan card's step takes, since only start_plan sets it. Leave moment and moment_tag out here; once the step is filed, update_task side_effect with moment tag holds its card for a tag.`,
      "shape",
      "a step's tag wait on a task that is not an answer",
    );
}

/**
 * Refuses a plan card whose declaration start_plan could not file, before the
 * card goes up: parts on a task that is no answer, a chain with a cycle or
 * an unresolved reference, a step's `when` on a card that is no plan's, a
 * part that names no kind
 * (`missingKindRefusal`), a review or a merged need on an answer part
 * (`answerPartRefusal`), a merged need that does not say why
 * (`mergedNeedRefusal`), a part waiting for an outside event Automation
 * cannot watch, or careful review asked in the card's own words where the
 * app asks it on each part's row (`carefulAskRefusal`). A step's part
 * prerequisites wait in the chain; the rest name existing tasks, checked as
 * any required action's are.
 */

export function checkPlanDeclaration(
  { tasks, repos }: PlanStartHost["options"],
  taskId: string,
  isAnswer: boolean,
  input: { body?: string; planParts?: PlanPart[]; requiredActions?: RequiredAction[] },
  events?: PlanEventCheck,
): void {
  if (!isAnswer) refuseStepWhen(input.requiredActions);
  for (const step of input.requiredActions ?? []) {
    const unwatched = eventWaitRefusal(
      events?.eventRefusal ? { events: (event) => events.eventRefusal?.(event) } : {},
      // i18n-exempt: served only to the model that declared the plan card
      `step ${step.id}`,
      step.waits_for,
    );
    if (unwatched) throw new CardRefusedError(`Card refused: ${unwatched}`, "shape", unwatched);
    const untagged = tagWaitRefusal(
      // i18n-exempt: served only to the model that declared the plan card
      `step ${step.id}`,
      step,
      step.prerequisites,
      input.planParts ?? [],
      (input.requiredActions ?? []).map((one) => one.id),
    );
    if (untagged) throw new CardRefusedError(`Card refused: ${untagged}`, "shape", untagged);
  }
  if (input.planParts === undefined) {
    if (input.requiredActions !== undefined)
      tasks.delivery.validateRequiredActions(taskId, input.requiredActions);
    return;
  }
  if (!isAnswer)
    throw new CardRefusedError(
      `Card refused: parts are for an answer task's plan card, whose approval files them. File work you found with ${appTool("file_followup")} instead.`,
      "shape",
      "parts on a task that is not an answer",
    );
  const careful = carefulAskRefusal(input.planParts, input.body ?? "", input.requiredActions);
  if (careful) throw new CardRefusedError(`Card refused: ${careful}`, "shape", careful);
  const unsaid =
    missingKindRefusal(input.planParts) ??
    answerPartRefusal(input.planParts, input.planParts) ??
    mergedNeedRefusal(input.planParts);
  if (unsaid) throw new CardRefusedError(`Card refused: ${unsaid}`, "shape", unsaid);
  const steps = input.requiredActions ?? [];
  const split = splitPlanDeclaration(input.planParts, steps);
  const refusal = planChainRefusal(
    {
      tasks,
      repos,
      ...(events?.eventRefusal ? { events: (event) => events.eventRefusal?.(event) } : {}),
    },
    taskId,
    input.planParts,
    steps.map((step) => step.id),
    split.chain.stepNeeds,
  );
  if (refusal) throw new CardRefusedError(`Card refused: ${refusal}`, "shape", refusal);
  tasks.delivery.validateRequiredActions(taskId, split.actions);
}

/**
 * The first mate's start of an approved plan (`startPlan`): its parts and
 * steps for the captain, filed in one write with the changes the words sent
 * with the approval make. The captain's answers on the plan's card decide its
 * conditional parts and its careful ones. Each step's card goes up at the end
 * of the first mate's turn, once what it waits on is done, and one sweep
 * starts each part nothing holds. A saved build of the plan the captain
 * pressed Start on is their approval, so the parts take its place
 * (`giveWay`) and its Start ends with nothing started; other open work on
 * the plan stays for the first mate to read.
 */
export function startApprovedPlan(
  host: PlanStartHost,
  planId: string,
  input: { changes?: PlanChange[]; careful?: string[] },
):
  | (StartedPlan & {
      replaced: TaskRecord[];
      standing: TaskRecord[];
      /** Each part's or step's event watch as made: ok, or why it waits only on its other waits. */
      watched: { id: string; ok: boolean; text: string }[];
    })
  | { refused: string } {
  const offer = host.options.tasks.get(planId)?.delivery?.requiredActionOffer;
  const resolution = offer
    ? host.cards.newestResolutionForTask(planId, offer.cardId, true)
    : undefined;
  const answers = resolution?.answers ?? [];
  const origin = approvalOrigin(resolution);
  const started = startPlan(
    {
      tasks: host.options.tasks,
      repos: host.options.repos,
      // Saved in the filing's write, before the sweep below can start a part
      // and mint its brief, which reads the origin.
      file: (filing) => {
        const part = host.intake.plan(filing, undefined, true);
        if (origin) host.options.tasks.capture.saveOrigin(part.id, origin);
        return part;
      },
      ...(host.events ? { events: host.events.refusal } : {}),
    },
    planId,
    { changes: input.changes ?? [], answers, ...(input.careful ? { careful: input.careful } : {}) },
  );
  if ("refused" in started) return started;
  if (started.again) return { ...started, replaced: [], standing: [], watched: [] };
  const filed = new Set(started.filed.map((entry) => entry.task.id));
  const open = host.options.tasks.graph
    .builtOn(planId)
    .filter((task) => task.status === "open" && task.kind === "work" && !filed.has(task.id));
  const parts = started.filed.flatMap((entry) => (entry.kind === "part" ? [entry.task] : []));
  host.cards.holdStepsForTurn(
    started.filed.flatMap((entry) => (entry.kind === "step" ? [entry.task.id] : [])),
  );
  // Each part's or step's event rule follows the write, which a rule could not join. A part's
  // gate held it meanwhile; a step's card waits for this turn's end (`holdStepsForTurn`) and
  // its watch sets its event gate here (`HoldRules.watchPlanned`).
  const watched = started.filed.flatMap((entry) =>
    entry.event
      ? [
          {
            id: entry.id,
            ...(host.events?.watch(entry.task.id, entry.event) ?? {
              ok: false,
              // i18n-exempt: a tool answer served to the first mate, not shown to a person
              text: `${entry.task.key} has nothing to watch for its event.`,
            }),
          },
        ]
      : [],
  );
  host.intake.announcePlanned(parts.map((part) => host.options.tasks.get(part.id) ?? part));
  // A plan of steps alone still needs its saved build, so only parts take its place.
  const replaced = parts.length
    ? open.filter((task) => host.pendingStarts.has(task.id) && giveWay(host, task, parts))
    : [];
  host.sweepGates();
  return {
    ...started,
    // As the watches and the sweep left them.
    filed: started.filed.map((entry) => ({
      ...entry,
      task: host.options.tasks.get(entry.task.id) ?? entry.task,
    })),
    replaced,
    standing: open.filter((task) => !replaced.includes(task)),
    watched,
  };
}

/**
 * The captain's click that approved a plan, as the origin each part it files
 * keeps (docs/card-authoring.md, "The You asked line"): the card, the button's
 * words and what they wrote with it. A dismissal, a declining choice or the
 * app's own choice under Decision cards is no approval of the captain's, so
 * its parts keep the origin their walk reaches through the plan.
 */
function approvalOrigin(resolution: CardResolution | undefined): SavedOrigin | undefined {
  if (!resolution || resolution.by === "host") return undefined;
  const actions = resolution.offer?.actions ?? resolution.card.actions;
  const action = actions.find((entry) => entry.id === resolution.action);
  if (!action || action.declines) return undefined;
  const written = anythingElseOf(resolution.answers);
  const files = resolution.carried?.keptFiles;
  return {
    kind: "chose",
    cardId: resolution.card.id,
    card: resolution.card.title,
    choice: action.label,
    ...(written ? { written } : {}),
    ...(files?.length ? { keptFiles: files } : {}),
  };
}

/**
 * The saved build the captain started gives way to the plan's parts: each
 * live wait on it becomes a wait on every part, keeping its merge mark, and
 * a waiter that named the build in needs_merge names every part there too,
 * as a wait on a later plan moves to what it files, so no moved wait starts
 * its waiter at an approval the filer ruled out; the build is dropped,
 * carried on by the first part. Its Start ends either way: a build the close
 * rule holds, such as one with open work under it, stays open and unstarted,
 * since starting it whole would build the plan beside its parts.
 */
function giveWay(host: PlanStartHost, build: TaskRecord, parts: TaskRecord[]): boolean {
  const { tasks } = host.options;
  const [carrier, ...rest] = parts;
  host.pendingStarts.forget(build.id);
  if (!carrier || tasks.graph.closeRefusal(build.id)) return false;
  for (const link of tasks.graph.linksFrom(build.id)) {
    const waiter = tasks.get(link.toId);
    if (link.type !== "blocks" || !waiter || TaskService.isClosed(waiter)) continue;
    const linked: TaskRecord[] = [];
    for (const part of rest) {
      try {
        tasks.graph.link(part.id, waiter.id, "blocks", "host", link.holdsMerge);
        linked.push(part);
      } catch (caught) {
        // A wait whose move would close a cycle stays where it is, as a replaced-by move leaves it.
        if (!(caught instanceof TaskGraphRefusal)) throw caught;
      }
    }
    const declared = waiter.shape?.needs_merge ?? [];
    // The build's own entry moves to the carrier with the drop's replaced-by move.
    if (
      linked.length &&
      waiter.startedAt === null &&
      declared.some((ref) => tasks.resolve(ref)?.id === build.id)
    )
      tasks.updateFields(
        waiter.id,
        { needsMerge: [...declared, ...linked.map((part) => part.key ?? part.id)] },
        "host",
      );
  }
  host.intake.dropTask(build.id, {
    // i18n-exempt: recorded as the drop's reason, as the first mate's own drop reasons are
    reason: "its plan's parts were filed in its place",
    replacedBy: carrier.id,
  });
  return tasks.get(build.id)?.status !== "open";
}

/**
 * The one reminder for an approved plan whose chain start_plan never filed:
 * only after a default-choice approval with no words sent beside it, since
 * any other choice or words are the first mate's to read, and only once its
 * turn on the plan's close has ended, since that turn is where it files.
 * Every plan it reads is marked, so none is read twice.
 */
export function remindUnfiledPlans(host: PlanStartHost): void {
  const { tasks } = host.options;
  for (const plan of tasks.listUnfiledPlans()) {
    const offer = plan.delivery?.requiredActionOffer;
    const chain = offer?.chain;
    if (!offer || !chain || host.intake.closeUnhandled(plan.id)) continue;
    const resolution = host.cards.newestResolutionForTask(plan.id, offer.cardId, true);
    const actions = resolution?.offer?.actions ?? resolution?.card.actions ?? [];
    const approved =
      resolution !== undefined &&
      actions.find((action) => action.id === resolution.action)?.default === true &&
      !resolution.carried?.notes?.length &&
      !(resolution.answers ?? []).some(
        (answer) =>
          answer.name === ANYTHING_ELSE_ANSWER &&
          (Boolean(answer.written?.trim()) || answer.values.some((value) => value.trim())),
      );
    tasks.delivery.recordPermissionRecords(plan.id, {
      requiredActionOffer: { ...offer, chain: { ...chain, remindedAt: host.now() } },
    });
    if (approved)
      host.notifyOp(
        planUnfiledWake(plan, {
          parts: chain.parts.map((part) => part.title),
          steps: offer.actions.map((step) => step.title),
        }),
        "agent",
        plan.id,
      );
  }
}
