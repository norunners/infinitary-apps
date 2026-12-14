import { said, saidLine } from "@shared/i18n/said";
import type { CrewCore } from "./crewCore";
import type { MoveTarget, TaskRuntime } from "./crewRuntime";
import type { CrewmateRestart, CrewmateSpec } from "./crewSession";
import { candidateHead, standingAuthorization } from "./mergeAuthorization";
import {
  type ConversationLane,
  type ConversationLevel,
  laneOnOpened,
  laneOnReplace,
  laneOnRest,
  laneOnSend,
  type OpenChoice,
  openChoice,
  type Sender,
} from "./repairLane";

/**
 * The host side of `repairLane.ts` (INF-10951 part 2): it reads and writes a
 * task's conversations on its running-work row, and turns the router's
 * choice into the open a delivery asks for.
 */

/** The task's conversations, when its approved builder ever rested. */
export function laneOf(core: CrewCore, taskId: string): ConversationLane | undefined {
  return core.options.tasks.turns.conversations(taskId);
}

/** Keeps the level a conversation opens at on its runtime, for its rest to keep (`levelOf`). */
export function noteOpenedAt(
  task: TaskRuntime,
  crewmate: CrewmateSpec,
  accountId: string | undefined,
): void {
  if (!crewmate.model) return;
  task.openedAt = {
    model: { provider: crewmate.model.provider, id: crewmate.model.id },
    thinkingLevel: crewmate.thinkingLevel ?? "medium",
    ...(crewmate.quick ? { quick: true as const } : {}),
    ...(accountId ? { accountId } : {}),
  };
}

/** The level a conversation runs at, read off its runtime before a rest lets it go. */
export function levelOf(runtime: TaskRuntime): ConversationLevel | undefined {
  if (runtime.openedAt) return runtime.openedAt;
  const served = runtime.session?.modelRef();
  return served
    ? {
        model: { provider: served.provider, id: served.id },
        thinkingLevel: "medium",
        ...(runtime.accountId ? { accountId: runtime.accountId } : {}),
      }
    : undefined;
}

/**
 * Keeps the builder's level and version once a rest let its conversation go
 * (`restBuilder`), or marks a repair's end the same way (`laneOnRest`).
 */
export function noteRest(
  core: CrewCore,
  taskId: string,
  token: string,
  level: ConversationLevel | undefined,
): void {
  const record = core.options.tasks.get(taskId);
  core.options.tasks.turns.setConversations(
    taskId,
    laneOnRest(laneOf(core, taskId), token, level, record?.delivery?.headSha),
  );
}

/**
 * Words or a row reached a task with no conversation open: the captain's
 * bring the builder back, the first mate's the one that worked last
 * (`laneOnSend`). A conversation open takes every row as it is; one closing
 * takes none, so the next open is the one the words ask for.
 */
export function noteSend(core: CrewCore, taskId: string, sender: Sender): void {
  const open = core.tasks.get(taskId);
  if (sender === "host" || (open && !open.turn.closing)) return;
  const lane = laneOf(core, taskId);
  if (!lane) return;
  const next = laneOnSend(lane, sender);
  if (next !== lane) core.options.tasks.turns.setConversations(taskId, next);
}

/**
 * Opens a task's conversation through its lane: a plain open of a task with
 * none open goes where the router sends it - a fresh repair, the builder's
 * own conversation, the newest repair, or the one the record names - and
 * the lane records what opened; a move or a restart opens as asked, and
 * takes the place of the conversation it replaced.
 */
export async function openOnLane(
  core: CrewCore,
  taskId: string,
  asked: { move: MoveTarget | undefined; restart: CrewmateRestart | undefined },
  open: (move?: MoveTarget, restart?: CrewmateRestart) => Promise<TaskRuntime>,
): Promise<TaskRuntime> {
  const plain = !asked.move && !asked.restart && !core.tasks.has(taskId);
  const laned = plain ? await prepareLaneOpen(core, taskId) : undefined;
  if (laned) {
    const asked = core.options.tasks.get(taskId)?.sessionFile;
    const runtime = await open(laned.move, laned.restart);
    noteLaneOpened(core, runtime, laned.choice, asked);
    sayOpen(core, taskId, laned.choice);
    return runtime;
  }
  const before = core.options.tasks.get(taskId)?.sessionFile;
  const runtime = await open(asked.move, asked.restart);
  noteLaneReplaced(core, runtime, before);
  return runtime;
}

/** What an open of a task with none open needs to ask for its conversation. */
export type LaneOpen = {
  choice: OpenChoice;
  move?: MoveTarget;
  restart?: CrewmateRestart;
};

/**
 * Prepares the open the router chose for `taskId`, or undefined when the task
 * keeps no conversations and opens as it always did. A repair routes its
 * level first; the builder or the newest repair has the record name it
 * again, with the model and account it ran on, and reopens at its own level
 * (`reopenedOn`).
 */
export async function prepareLaneOpen(
  core: CrewCore,
  taskId: string,
): Promise<LaneOpen | undefined> {
  const record = core.options.tasks.get(taskId);
  const lane = laneOf(core, taskId);
  if (!record || !lane) return undefined;
  const rows = core.facts.deliverableRows(taskId, core.now()).map((row) => row.facts);
  const choice = openChoice(lane, record.sessionFile, rows);
  switch (choice.to) {
    case "current":
      return { choice };
    case "repair": {
      const from = record.sessionFile;
      if (!from) return { choice: { to: "current" } };
      const standing = standingAuthorization(record.delivery);
      const head = standing ? candidateHead(standing) : undefined;
      const restart: CrewmateRestart = {
        from,
        changed: "repair",
        ...(standing ? { issuer: standing.issuer } : {}),
        level: choice.level,
        ...(head ? { head } : {}),
        at: core.now(),
      };
      if (choice.level === "builder") onBuilderLevel(core, lane.builder.level, taskId);
      const move = choice.level === "normal" ? await core.moves.planRepair(taskId) : undefined;
      return { choice, restart, ...(move ? { move } : {}) };
    }
    case "builder": {
      const level = lane.builder.level;
      core.options.tasks.placement.recordConversation(taskId, {
        sessionFile: lane.builder.token,
        ...(level ? { model: level.model, accountId: level.accountId ?? null } : {}),
      });
      if (choice.told) tellReturn(core, taskId, lane);
      return { choice };
    }
    case "last-repair": {
      const repair = lane.repair;
      if (!repair?.token) return { choice: { to: "current" } };
      core.options.tasks.placement.recordConversation(taskId, {
        sessionFile: repair.token,
        model: repair.level.model,
        accountId: repair.level.accountId ?? null,
      });
      return { choice };
    }
  }
}

/**
 * Records what opened, once its conversation was accepted (`laneOnOpened`):
 * `asked` is the conversation the record named as the open began.
 */
export function noteLaneOpened(
  core: CrewCore,
  runtime: TaskRuntime,
  choice: OpenChoice,
  asked: string | null | undefined,
): void {
  const lane = laneOf(core, runtime.id);
  const record = core.options.tasks.get(runtime.id);
  if (!lane || !record?.sessionFile) return;
  core.options.tasks.turns.setConversations(
    runtime.id,
    laneOnOpened(lane, choice, asked, {
      token: record.sessionFile,
      ...(runtime.openedAt ? { level: runtime.openedAt } : {}),
      ...(record.delivery?.headSha ? { head: record.delivery.headSha } : {}),
    }),
  );
}

/**
 * A conversation opened outside the router (`laneOnReplace`): when it
 * replaced the one the record named before, it takes that one's place.
 */
export function noteLaneReplaced(
  core: CrewCore,
  runtime: TaskRuntime,
  before: string | null | undefined,
): void {
  const lane = laneOf(core, runtime.id);
  const token = core.options.tasks.get(runtime.id)?.sessionFile;
  if (!lane || !token) return;
  const next = laneOnReplace(lane, before, {
    token,
    ...(runtime.openedAt ? { level: runtime.openedAt } : {}),
  });
  if (next !== lane) core.options.tasks.turns.setConversations(runtime.id, next);
}

/**
 * A repair at the builder's level opens fresh as a reopen of the builder's
 * conversation would, on the model and account it ran on: the open, which
 * names no move, asks for its kept level (`reopenedOn`) and judges that
 * model leaving every level and that account by it (`keptOn`).
 */
function onBuilderLevel(
  core: CrewCore,
  level: ConversationLevel | undefined,
  taskId: string,
): void {
  if (!level) return;
  core.options.tasks.placement.recordConversation(taskId, {
    model: level.model,
    accountId: level.accountId ?? null,
  });
}

/** The wake the builder reads first when the captain's words bring it back after a repair. */
function tellReturn(core: CrewCore, taskId: string, lane: ConversationLane): void {
  const record = core.options.tasks.get(taskId);
  if (!record) return;
  const transcript = lane.repair?.token
    ? core.sessions.savedConversation(taskId, core.facts.machineOf(taskId), lane.repair.token)
    : undefined;
  const to = record.delivery?.headSha;
  const from = lane.repair?.head ?? lane.builder.head;
  core.options.inbox.enqueueWake(
    taskId,
    {
      facts: {
        kind: "repair-returned",
        taskKey: record.key || record.id,
        ...(transcript ? { transcript } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      },
      once: `repair-returned:${taskId}:${lane.repair?.token ?? ""}`,
    },
    "agent",
    taskId,
  );
}

/**
 * One quiet timeline line once a repair's open was accepted, or the
 * builder's after a repair worked since it last did.
 */
function sayOpen(core: CrewCore, taskId: string, choice: OpenChoice): void {
  const line =
    choice.to === "repair"
      ? saidLine(
          said(choice.level === "normal" ? "keptRepairOpenedNormal" : "keptRepairOpenedBuilder"),
        )
      : choice.to === "builder" && choice.told
        ? saidLine(said("keptRepairBuilderBack"))
        : undefined;
  if (!line) return;
  core.options.tasks.note(taskId, line.text, {
    news: false,
    data: { said: line.said, repairLane: choice.to },
  });
}
