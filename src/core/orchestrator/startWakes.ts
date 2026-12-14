/**
 * Starting work: a queued task starting or not, the captain's Start, a
 * wait that can never end or waits on a model or a computer, and a
 * program's bound and end.
 *
 * The wake envelope, `renderWake` and `WAKE_WORDS`, the map of every
 * kind's words, are in `wakes.ts`.
 */

import { chipWords, HERE, SYSTEM_WORDS } from "@shared/deviceNames";
import type { DeviceChip, DeviceSystem } from "@shared/devices";
import { softHoldWords } from "@shared/holds";
import type { PlacementRequirements, WorkSystem } from "@shared/placement";
import { appTool } from "../axi/appToolWords";
import { formatServedLocalTime } from "../prompts/timeZone";
import type { LeftOut, LeftOutReason } from "../routing/placementEngine";
import type { TaskRecord } from "../storage/taskRecords";
import { FIRSTMATE_TASK_CLOSE_WORDS } from "../tasks/firstmateTasks";
import type { TaskGraph } from "../tasks/taskGraph";
import { RESULT_WORDS, resultText } from "../tasks/taskResult";
import { type NamedModel, namedModelWords } from "./namedModel";
import { rulePointerText, type WakeRule } from "./rulePointer";
import type { KindWords, TypedWake, WakeFacts, WakeKeyedTask, WakeTask } from "./wakes";

export type StartFacts =
  | {
      /**
       * A program's next task() call reached the bound the first mate
       * proposed and is held, nothing filed (INF-799 piece 2; the
       * `program-bound` hold): the captain's word raises it.
       */
      kind: "program-bound";
      task: WakeTask;
      key: string;
      bound: number;
      /** The parts it filed so far. */
      calls: number;
      /** Told to the crewmate that started it, whose task is open (INF-3022). */
      to?: "crewmate";
    }
  | {
      /**
       * A program's script ended (INF-799 piece 2): its typed result and the
       * part its script returned as its branch, or why it stopped.
       */
      kind: "program-ended";
      task: WakeTask;
      key: string;
      parts: number;
      error?: string;
      result?: unknown;
      /** The part, by key, whose saved work a shipping task branches from. */
      branch?: string;
    }
  | {
      /**
       * A queued task started on another model than the one named, or with
       * none recorded to confirm it (INF-5123, INF-6536): any other start is
       * told by the next context block's crew rows. The captain's Start
       * raises none (FI3-695).
       */
      kind: "queued-started";
      task: WakeTask;
      /** The model the user named and the one that took the task (FI3-444). */
      model?: NamedModel;
      /**
       * A start the first mate asked for, answered before it ran
       * (INF-3060): its wake says only which model took it.
       */
      asked?: true;
    }
  | {
      /** A queued task's start failed; `by` is the captain when he pressed Start. */
      kind: "queued-start-failed";
      task: WakeTask;
      error: string;
      by?: "captain";
      /** A start the first mate asked for, answered before it ran (INF-3060). */
      asked?: true;
      /** That task is still open, waiting for update_task start_now or a drop. */
      open?: true;
    }
  | {
      /**
       * Starts a spent allowance stopped on one computer at one level, told
       * once for the group (`SpentStarts`): the app's own card asks the
       * captain. `reset` is the one word when that allowance reset, or a
       * reading showed it back (`back`), while tasks still waited.
       */
      kind: "spent-start";
      /** When the group opened, or for `left` when this start stopped: tells one telling from the next. */
      at: number;
      /** The computer, as a sentence names it. */
      who: string;
      /** The spent providers as the captain names them. */
      providers: string;
      /** The level in a sentence's words: hard, normal, simple, premium. */
      level: string;
      resetsAt?: number;
      /** The models signed in there with room, by label. */
      room: string[];
      tasks: WakeKeyedTask[];
      reset?: true;
      /** With `reset`: a reading showed room again before the predicted reset. */
      back?: true;
      /** With `reset`: the captain chose Wait on the app's card, so the first mate starts these now. */
      waited?: true;
      /** The captain chose Wait on the app's card: one later start it stopped, told on its own. */
      left?: true;
      /**
       * The captain chose Run on this model, by label, and these listed
       * tasks' own stops found no room on it, such as when their project's
       * Use on leaves its account out: they stay on their usual route.
       */
      notOn?: string;
    }
  | {
      /**
       * A start the first mate asked for, answered before it ran (INF-3060),
       * ended in a wait its task's tile does not name: `words` say it.
       */
      kind: "asked-start-waits";
      task: WakeTask;
      words: string;
    }
  | {
      /**
       * The captain moved a task toward starting (Start, a drag to Working,
       * or a drag to Queued): his standing directions apply to it before a
       * crewmate begins. `start` is held as Starting until the turn that
       * reads this starts it; `queue` only asks for the directions, and the
       * host starts the task when its wait ends. `at` tells one press from
       * the next.
       */
      kind: "captain-start";
      task: WakeKeyedTask;
      move: "start" | "queue";
      at: number;
      /** Where the press came from, so the history still records it as his. */
      from?: "task-card";
      panel?: string;
      /** The saved plan this build stands on, while its declared chain is unfiled. */
      savedPlan?: WakeKeyedTask;
    }
  | {
      /**
       * The ready sweep would start a queued task for the first time - a
       * when-ready filing, a plan's part, work a merge or approval unblocked,
       * or a set start time (docs/task-graph.md, "A queued task's go"): it
       * is held as Starting until the turn that reads this starts or holds
       * it, so the captain's standing directions apply first. `at` tells
       * one sweep's ask from the next.
       */
      kind: "ready-start";
      task: WakeKeyedTask;
      at: number;
      /**
       * The ids of the tasks it waited on when asked, unserved: a wait added
       * after, such as the first mate's link, is its hold, also once a quit
       * restores this row (`HostOps.stillReady`).
       */
      waits?: string[];
    }
  | {
      /**
       * A task assigned to the first mate (`WorkShape.doer`) was handed to
       * it by a start it did not make itself: the captain's Start, or the
       * ready sweep once nothing it waits for through `blocks` is open. No
       * crewmate starts on it; the first mate does it with its own tools
       * and closes it.
       */
      kind: "firstmate-task-handed";
      task: WakeKeyedTask;
      goal: string;
      by: "captain" | "host";
    }
  | {
      /**
       * The captain's pick filed an unsafe data reader's offer row
       * (docs/agents-reach.md, "A reader's offer rows"): the filed task and
       * reader by key, since the row's title is the reader's words, and the
       * issue's address the host read open where the project lives.
       */
      kind: "build-row-filed";
      task: { id: string; key: string };
      reader: { id: string; key: string };
      issue: number;
      url: string;
      /** The runbook offer the row made and the choice that filed it, by id. */
      offer: string;
      choice: string;
      /** The Automation rule whose run started the reader, while that rule is kept. */
      rule?: WakeRule;
      /** The choice starts the task; the captain's Start reaches the first mate as its own wake. */
      start: boolean;
      /**
       * Filed on the reader's automation's standing answer, with no row
       * (docs/automation.md, "Standing answers to offers to start work").
       */
      standing?: true;
      /**
       * The captain also ticked the row's From now on, and the app kept the
       * pick as that automation's standing answer for the row's offer.
       */
      kept?: true;
    }
  | {
      /**
       * An unstarted part's start waits for an outside event, and the
       * Automation rule watching for it is gone (docs/task-graph.md, "A part
       * that waits for an outside event"): nothing will start it.
       */
      kind: "event-watch-gone";
      task: WakeKeyedTask;
      /** The few words the part waits for, its gate's reason. */
      waitsFor: string;
      /** The event the gone rule watched, when the app still knows it. */
      watched?: { integration: string; event: string; filter?: Record<string, string> };
      /** True for a step for the captain, whose card the event holds (docs/required-actions.md, "A step's waits"). */
      step?: true;
    }
  | {
      /** A queued task waits on a task that closed without finishing. */
      kind: "dead-gate";
      task: WakeKeyedTask;
      blocker: WakeKeyedTask;
      edgeGeneration: string;
      /** How the blocker closed. */
      closed: string;
      /** The waiting task is a side-effect task, an outside action's own task. */
      sideEffect?: boolean;
    }
  | {
      /**
       * Queued side-effect work whose every wait closed done with nothing
       * merged (docs/task-graph.md, "A side-effect task"): it stays
       * unstarted, since its outside action has nothing to tell.
       */
      kind: "nothing-merged";
      task: WakeKeyedTask;
      /** Each wait, with how it closed (its closed reason, or done). */
      waits: (WakeKeyedTask & { closed: string })[];
    }
  | {
      /**
       * A plan the captain approved with its card's default choice, whose
       * declared parts start_plan never filed once the first mate's turn on
       * its close ended (docs/task-graph.md, "An approved plan's chain").
       */
      kind: "plan-unfiled";
      task: WakeKeyedTask;
      /** The titles of the parts and steps the plan card declared; either may be empty. */
      parts: string[];
      steps: string[];
      /** The saved build whose Start, unanswered by start_plan, the host held back instead of starting it whole. */
      savedBuild?: WakeKeyedTask;
    }
  | {
      /**
       * Queued work waiting on an answered plan whose card declared parts
       * (docs/task-graph.md, "A wait on a later plan"): it stays unstarted,
       * since the plan's answer is not the work it needs, and no filed part
       * took its wait.
       */
      kind: "plan-parts-wait";
      task: WakeKeyedTask;
      /**
       * Each such plan. Unfiled, `parts` are the titles its card declared;
       * filed, they are the keys of the parts start_plan filed, none when the
       * approval dropped them all, and otherwise parts whose wait would close
       * a cycle.
       */
      plans: (WakeKeyedTask & { filed: boolean; parts: string[] })[];
    }
  | {
      /** The ask-first wake: a reasoning class no model can serve now. */
      kind: "reasoning-wait";
      task: WakeTask;
      requested: string;
      /** The class that could serve it now; absent for the default model. */
      served?: string;
      /**
       * No model sits in the requested class at all, so no quota reset ends
       * the wait: placing a model there does (FI3-848).
       */
      empty?: true;
      /**
       * The requested class's models that could serve read text only and the
       * task carries pictures (`RouteResult.picturesUnread`), so no quota
       * reset ends the wait: placing a model that reads pictures there does.
       */
      pictures?: true;
    }
  | {
      /**
       * An Automatic start waits for a system no computer runs (INF-720):
       * this one, and each paired computer that runs work by what it last
       * said it runs. No room or reading ends that wait.
       */
      kind: "system-wait";
      task: WakeKeyedTask;
      required: WorkSystem[];
      computers: { name: string; system: DeviceSystem }[];
    }
  | {
      /**
       * An Automatic start waits for the model the captain named, which no
       * computer whose models were read serves now: it never starts on
       * another model in silence, so the first mate asks the captain.
       */
      kind: "named-model-wait";
      task: WakeKeyedTask;
      model: string;
    }
  | {
      /**
       * An Automatic comparison left an added computer out of a project's
       * tasks for a reason only a change ends (INF-1456): a system or chip
       * inherited from this computer, a missing program, or no access to the
       * project there. Once per project, computer and reasons, whichever
       * computer took the task.
       */
      kind: "computer-left-out";
      task: WakeKeyedTask;
      project: { id: string; name: string };
      computer: { name: string; system?: DeviceSystem; chip?: DeviceChip };
      /** The computer that took the task; absent while it waits. */
      took?: string;
      reasons: LeftOutReason[];
      /** The project's requirements that let it in (`LeftOut.widened`). */
      widened?: PlacementRequirements;
    };

/** An added computer Automatic left out, as the Firstmate hears it once (INF-1456). */
function renderComputerLeftOut(facts: Extract<WakeFacts, { kind: "computer-left-out" }>): string {
  const { computer, project, task } = facts;
  const why = facts.reasons.map((reason) =>
    leftOutReasonWords(reason, computer.name, computer.system),
  );
  const where = facts.took ? `${facts.took} took the task.` : "The task waits.";
  const ways: string[] = [];
  if (facts.widened)
    ways.push(
      `Ask the captain once whether ${computer.name} may run this project's tasks: propose app_change project-settings for ${project.id} with changes {"placementRequirements":${JSON.stringify(facts.widened)}}, without on_words and with this wake as evidence, so the app's exact-change card asks them with Apply change as its default. Never apply it on your own judgment. Runs on stays Automatic, a started task stays where it is, and the project's next tasks compare ${computer.name} equally.`,
    );
  for (const reason of facts.reasons) {
    if (reason.kind === "programs")
      ways.push(
        `${computer.name} takes them once ${reason.missing.join(", ")} is installed there.`,
      );
    if (reason.kind === "project")
      ways.push(
        `${computer.name} takes them once it can reach the project, such as by signing in there to where the project lives.`,
      );
  }
  return `[fm-op] Automatic left ${computer.name} out of project "${project.name}" when it compared computers for task ${task.id} ${task.key} "${task.title}": ${why.join("; ")}. ${where} No room or reading changes this. ${ways.join(" ")} You hear this once for this project, computer and reason.`;
}

/**
 * The one wake about a task no computer can run (INF-720), once per system
 * it requires: every later sweep compares the same computers again.
 */
export function systemWaitWake(
  task: WakeKeyedTask,
  unserved: { required: WorkSystem[]; computers: { name: string; system: DeviceSystem }[] },
): TypedWake {
  return {
    facts: {
      kind: "system-wait",
      task: { id: task.id, key: task.key, title: task.title },
      required: [...unserved.required],
      computers: unserved.computers.map(({ name, system }) => ({ name, system })),
    },
    once: `system-wait:${[...unserved.required].sort().join("+")}`,
  };
}

/**
 * The one wake about a task waiting for the model the captain named, once
 * per task and model: every later sweep compares the same computers again.
 */
export function namedModelWaitWake(task: WakeKeyedTask, model: string): TypedWake {
  return {
    facts: {
      kind: "named-model-wait",
      task: { id: task.id, key: task.key, title: task.title },
      model,
    },
    once: `named-model-wait:${model}`,
  };
}

/** The once-name of a left-out computer's wake: its project, the computer and why. */
export function computerLeftOutOnce(
  project: { id: string },
  left: Pick<LeftOut, "computerId" | "reasons">,
): string {
  const kinds = [...new Set(left.reasons.map((reason) => reason.kind))].sort().join("+");
  return `computer-left-out:${project.id}:${left.computerId}:${kinds}`;
}

/**
 * The one wake about an added computer Automatic leaves out of a project's
 * tasks (INF-1456). It goes out on the first comparison that leaves it out,
 * and never again for the same project, computer and reasons.
 */
export function computerLeftOutWake(
  task: WakeKeyedTask,
  project: { id: string; name: string },
  left: LeftOut & { name: string; took?: string },
): TypedWake {
  const { took } = left;
  return {
    facts: {
      kind: "computer-left-out",
      task: { id: task.id, key: task.key, title: task.title },
      project: { id: project.id, name: project.name },
      computer: {
        name: left.name,
        ...(left.system ? { system: left.system } : {}),
        ...(left.chip ? { chip: left.chip } : {}),
      },
      ...(took ? { took } : {}),
      reasons: left.reasons,
      ...(left.widened ? { widened: left.widened } : {}),
    },
    once: computerLeftOutOnce(project, left),
  };
}

function leftOutReasonWords(reason: LeftOutReason, name: string, system?: DeviceSystem): string {
  switch (reason.kind) {
    case "chip":
      return `${name} runs on ${chipWords(reason.runs, system)} (${reason.runs}), and neither the project nor the task declares a chip, so the task was held to ${HERE.this}'s ${reason.heldTo.map((chip) => `${chipWords(chip, reason.heldOn)} (${chip})`).join(" or ")}`;
    case "system":
      return `${name} runs ${SYSTEM_WORDS[reason.runs]}, and neither the project nor the task declares a system, so the task was held to ${HERE.this}'s ${reason.heldTo.map((each) => SYSTEM_WORDS[each]).join(" or ")}`;
    case "programs":
      return `${name} does not have ${reason.missing.join(", ")}, which this project's tasks require`;
    case "project":
      return `${name} cannot reach where the project lives`;
  }
}

export const START_WORDS: KindWords<StartFacts> = {
  "program-bound": (facts) =>
    facts.to === "crewmate"
      ? `Your program ${facts.key} "${facts.task.title}" filed ${facts.calls} parts and reached its bound of ${facts.bound} task() calls: its next call is held and nothing more is filed. Ask the captain on a card whether it may go on, saying what has run and the new bound you propose; on their words raise it with ${appTool("start_program")} program and bound, or stop it with ${appTool("start_program")} program and stop.`
      : `[fm-op] the program on task ${facts.key} "${facts.task.title}" filed ${facts.calls} parts and reached its bound of ${facts.bound} task() calls: its next call is held and nothing more is filed. Ask the captain on a card whether it may go on, saying what has run and the new bound you propose; on the captain's words raise it with update_task program_bound, or drop the program. ${softHoldWords("program-bound", "firstmate")}`,
  "program-ended": (facts) =>
    facts.error
      ? `[fm-op] the program on task ${facts.key} "${facts.task.title}" stopped after ${facts.parts} parts: ${facts.error}. Nothing more of it runs; tell the captain what stopped it.`
      : `[fm-op] the program on task ${facts.key} "${facts.task.title}" finished after ${facts.parts} parts.${facts.result !== undefined ? ` ${RESULT_WORDS} ${resultText(facts.result)}` : ""}${facts.branch ? ` Its branch is ${facts.branch}'s last commit: work that ships it names ${facts.branch} in branch_from.` : " Its script returned no branch, so there is nothing to ship."}`,
  "queued-started": (facts) =>
    facts.asked && facts.model
      ? `[fm-op] task ${facts.task.id} "${facts.task.title}", which you started, is running now, ${namedModelWords(facts.model)}.`
      : `[fm-op] queued task ${facts.task.id} "${facts.task.title}" started - its wait ended. A crewmate is working on it now${facts.model ? `, ${namedModelWords(facts.model)}` : ""}.`,
  "queued-start-failed": (facts) =>
    facts.by === "captain"
      ? `[fm-op] the captain pressed Start on task ${facts.task.id} "${facts.task.title}", and it could not start: ${facts.error}`
      : facts.asked
        ? facts.open
          ? `[fm-op] task ${facts.task.id} "${facts.task.title}", which you started, could not start: ${facts.error.replace(/[.\s]+$/, "")}. It is still open with nothing running, so spawn no replacement: update_task start_now tries it again, or update_task drop removes it.`
          : `[fm-op] task ${facts.task.id} "${facts.task.title}", which you started, could not start: ${facts.error}`
        : `[fm-op] queued task ${facts.task.id} "${facts.task.title}" could not start: ${facts.error}`,
  "spent-start": (facts, _wake, options) => {
    const tasks = facts.tasks.map((task) => `${task.key} "${task.title}"`).join(", ");
    // i18n-exempt: a wake served to the first mate's model
    const allowance = `${facts.who}'s ${facts.providers} allowance for ${facts.level} tasks`;
    // i18n-exempt: a wake served to the first mate's model
    if (facts.reset)
      return `[fm-op] ${allowance} ${facts.back ? "has room again before its reset" : "reset"}. These tasks it stopped are still open with nothing running: ${tasks}. ${facts.waited ? `The captain chose Wait for ${facts.providers} on the app's card, so start each of them now with update_task start_now.` : "update_task start_now starts each one you still want."}`;
    // i18n-exempt: a wake served to the first mate's model
    const resets =
      facts.resetsAt !== undefined
        ? ` until ${formatServedLocalTime(facts.resetsAt, options?.timeZone)}`
        : "";
    // i18n-exempt: a wake served to the first mate's model
    if (facts.left)
      return `[fm-op] ${allowance} is spent${resets}, so this task could not start and is open with nothing running: ${tasks}. The captain chose Wait for ${facts.providers} on the app's card for the work it stops there, so raise no card of your own about it and leave it stopped: the app tells you when that allowance is back, then start it.`;
    // i18n-exempt: a wake served to the first mate's model
    if (facts.notOn)
      return `[fm-op] The captain chose Run on ${facts.notOn} on the app's card for ${allowance}, which is spent${resets}, but these tasks it stopped found no room on ${facts.notOn} where they run, such as when their project does not use that model's account, so the app left them on their usual route, open with nothing running: ${tasks}. ${facts.resetsAt !== undefined ? "The app tells you once the allowance resets; raise no card of your own about them, and start none of them again before then unless the captain asks you to." : "No reading says when it resets; raise no card of your own about them, and start one again with update_task start_now only if the captain asks you to."}`;
    // i18n-exempt: a wake served to the first mate's model
    const room =
      facts.room.length > 0
        ? `The app put up its own card asking the captain whether to run them on ${facts.room.join(" or ")}${facts.resetsAt !== undefined ? " until the reset" : ""}, or to wait for ${facts.providers}; ${facts.resetsAt !== undefined ? "the captain's choice there also covers later work it stops" : "no reading says when it resets, so a model the captain chooses there runs only these tasks, while Wait also holds later work it stops until a reading shows the allowance back"}. Raise no card of your own about it, and start none of them again unless the captain asks you to. The card goes by itself once they start or the allowance is back. When the captain answers it in words, pass their answer with app_change spent-start.`
        : `No other model signed in there has room, and the app's own note says so; raise no card of your own about it. ${facts.resetsAt !== undefined ? "The app tells you once the allowance resets." : "No reading says when it resets; update_task start_now tries one again."}`;
    return `[fm-op] ${allowance} is spent${resets}, so these tasks could not start and are open with nothing running: ${tasks}. ${room}`;
  },
  "asked-start-waits": (facts) =>
    `[fm-op] task ${facts.task.id} "${facts.task.title}", which you started, has not started yet. ${facts.words}`,
  "captain-start": (facts) =>
    facts.move === "start" && facts.savedPlan
      ? // i18n-exempt: a wake served to the first mate's model
        `[fm-op] the captain pressed Start on task ${facts.task.id} ${facts.task.key} "${facts.task.title}", the saved build of plan ${facts.savedPlan.key} "${facts.savedPlan.title}", whose card declared parts. It shows Starting and waits for you. Their Start approves that plan as Approve and build would have: call update_task start_plan on ${facts.savedPlan.key}, with changes for any words the captain sent when saving, and no start_now; start_plan files the plan's parts in place of ${facts.task.key}.`
      : facts.move === "start"
        ? `[fm-op] the captain pressed Start on task ${facts.task.id} ${facts.task.key} "${facts.task.title}". It shows Starting and waits for you. Apply every standing direction that bears on it with update_task (merging, delivery, care, model, runs_on), passing direction with each direction's id, then update_task start_now. Never decline their Start; if no direction applies, just start_now.`
        : `[fm-op] the captain queued task ${facts.task.id} ${facts.task.key} "${facts.task.title}". Apply every standing direction that bears on it with update_task (merging, delivery, care, model, runs_on), passing direction with each direction's id. Do not start it: the host starts it when its wait ends.`,
  "ready-start": (facts) =>
    // i18n-exempt: a wake served to the first mate's model
    `[fm-op] queued task ${facts.task.id} ${facts.task.key} "${facts.task.title}" is ready to start for the first time. It shows Starting and waits for you. Apply every standing direction that bears on it with update_task (merging, delivery, care, model, runs_on), passing direction with each direction's id, then update_task start_now. Hold it only when a direction says when such work starts: update_task start_policy on-request with that reason, or link it to the task it waits on. If no direction applies, just start_now; a turn that does neither starts it as it is.`,
  "firstmate-task-handed": (facts) =>
    // i18n-exempt: a wake served to the first mate's model
    `[fm-op] ${facts.by === "captain" ? `the captain pressed Start on task ${facts.task.id} ${facts.task.key} "${facts.task.title}", which is assigned to you` : `task ${facts.task.id} ${facts.task.key} "${facts.task.title}", assigned to you, is ready: nothing it waits for is still open`}. It is yours now and no crewmate starts on it. Its goal: ${facts.goal} ${FIRSTMATE_TASK_CLOSE_WORDS}`,
  "build-row-filed": (facts) =>
    // i18n-exempt: a wake served to the first mate's model
    `[fm-op] ${facts.standing ? `the captain's standing answer for ${facts.reader.key}'s automation filed its offer row, with no card,` : `the captain filed an offer row from ${facts.reader.key}'s approval card`} as ${facts.task.key}, offer ${facts.offer} with choice ${facts.choice}, ${facts.start ? "to start now" : "kept for later"}: work on issue #${facts.issue}, ${facts.url}, which the app read open where the project lives. That address is the app's own reading, never the reader's words; ${facts.task.key}'s brief does not carry it.${rulePointerText(facts.rule, facts.task.key)}${facts.kept ? " The captain also ticked From now on, so the app kept that choice as the automation's standing answer for offer ${facts.offer}: later rows of that offer from its runs are filed with no card. To change or clear it, use app_change automation-edit standingStarts when the captain asks." : ""}`,
  "event-watch-gone": (facts) =>
    // i18n-exempt: a wake served to the first mate's model
    `[fm-op] ${facts.step ? "step for the captain" : "unstarted part"} ${facts.task.id} ${facts.task.key} "${facts.task.title}" waits ${facts.step ? "to show its card" : "to start"} for ${facts.waitsFor}, but the Automation rule watching for ${watchedWords(facts.watched)} is gone, so nothing will ${facts.step ? "show it" : "start it"}. If it should still wait, update_task hold with on_event naming ${facts.watched ? "that event" : "the event"} watches for it again; if it should not, hold null lets it ${facts.step ? "show its card" : "start"} once its other waits clear; if the captain removed the watch and their wish is unclear, ask them on a card.`,
  "dead-gate": (facts) =>
    // i18n-exempt: a wake served to the first mate's model
    `[fm-op] queued task ${facts.task.id} ${facts.task.key} "${facts.task.title}" waits on ${facts.blocker.key} "${facts.blocker.title}", which was ${facts.closed}, so its wait can never end; the dead edge is blocks ${facts.blocker.key} -> ${facts.task.key}.${facts.sideEffect ? ` ${facts.task.key} is a side-effect task: read the outside work items guide before you change its waits.` : ""}`,
  "nothing-merged": (facts) => {
    const waits = facts.waits.map((wait) => `${wait.key} "${wait.title}" (${wait.closed})`);
    // i18n-exempt: a wake served to the first mate's model
    return `[fm-op] queued side-effect task ${facts.task.id} ${facts.task.key} "${facts.task.title}" stays unstarted: every task it waits on closed with nothing merged (${waits.join(", ")}), so nothing has shipped for its outside action to tell. Read its goal before asking the captain: it may already record their word on what the outside item hears.`;
  },
  "plan-unfiled": (facts) => {
    const declared = [
      // i18n-exempt: a wake served to the first mate's model
      facts.parts.length ? `parts (${facts.parts.join(", ")})` : "",
      // i18n-exempt: a wake served to the first mate's model
      facts.steps.length ? `steps for the captain (${facts.steps.join(", ")})` : "",
    ].filter(Boolean);
    const approval = facts.savedBuild
      ? // i18n-exempt: a wake served to the first mate's model
        `the captain pressed Start on ${facts.savedBuild.key} "${facts.savedBuild.title}", the saved build of plan ${facts.task.key} "${facts.task.title}", which approves that plan; ${facts.savedBuild.key} was not started, and the plan's declared ${declared.join(" and ")} were never filed. Call update_task start_plan on ${facts.task.key} now, with changes for any words the captain sent when saving, then drop ${facts.savedBuild.key}.`
      : // i18n-exempt: a wake served to the first mate's model
        `the captain approved plan ${facts.task.key} "${facts.task.title}" with its card's default choice, and its declared ${declared.join(" and ")} were never filed. Call update_task start_plan on ${facts.task.key} now, with changes for any words the captain sent with the approval.`;
    // i18n-exempt: a wake served to the first mate's model
    return `[fm-op] ${approval} If you already filed that work by hand, file nothing more and say so in your next turn's report.`;
  },
  "plan-parts-wait": (facts) => {
    const plans = facts.plans.map((plan) => {
      // i18n-exempt: a wake served to the first mate's model
      const named = `plan ${plan.key} "${plan.title}"`;
      if (!plan.filed)
        // i18n-exempt: a wake served to the first mate's model
        return `${named}, whose declared parts (${plan.parts.join(", ")}) were never filed`;
      if (plan.parts.length)
        // i18n-exempt: a wake served to the first mate's model
        return `${named}, whose filed parts (${plan.parts.join(", ")}) cannot take its wait without closing a cycle`;
      // i18n-exempt: a wake served to the first mate's model
      return `${named}, whose approval filed none of its declared parts`;
    });
    // A filed plan's start_plan already ran, so only an unfiled one's guidance names it.
    const filing = facts.plans.some((plan) => !plan.filed)
      ? // i18n-exempt: a wake served to the first mate's model
        " A plan's answer is not the work its parts do, so the wait moves to the parts when start_plan files them. Call update_task start_plan on an unfiled plan the captain approved; a plan saved for later files its parts when the captain starts its saved build, so leave the task waiting. Otherwise"
      : // i18n-exempt: a wake served to the first mate's model
        " A plan's answer is not the work its parts do, and no filed part takes this wait, so";
    // i18n-exempt: a wake served to the first mate's model
    return `[fm-op] queued task ${facts.task.id} ${facts.task.key} "${facts.task.title}" stays unstarted: it waits on ${plans.join(", and on ")}.${filing} link the work that builds the plan, drop the task, or start it with update_task start_now on the captain's word.`;
  },
  "reasoning-wait": (facts) => {
    const wait = facts.empty
      ? `no model is placed at ${facts.requested}, so no quota reset will start it; it waits until one is placed at ${facts.requested} in Settings → Intelligence → Models`
      : facts.pictures
        ? `none there reads the pictures it carries, so no quota reset will start it; it waits until a model that reads pictures is placed at ${facts.requested} in Settings → Intelligence → Models`
        : `none has quota right now; it waits on the ${facts.requested} quota reset`;
    return `[fm-op] task ${facts.task.id} "${facts.task.title}" needs a ${facts.requested} model and ${wait} unless you say otherwise, and ${facts.served ? `a ${facts.served} model` : "the default model"} could serve it now.`;
  },
  "system-wait": (facts) => {
    const runs = facts.computers.map((row) => `${row.name} runs ${SYSTEM_WORDS[row.system]}`);
    const wanted = facts.required.map((system) => SYSTEM_WORDS[system]).join(" or ");
    return `[fm-op] queued task ${facts.task.id} ${facts.task.key} "${facts.task.title}" requires ${wanted}, and no computer runs it: ${runs.join(", ")}. No room or reading ends this wait: it starts once a computer that runs ${wanted} is paired and in reach, or once what it requires changes (update_task placement_requirements).`;
  },
  "named-model-wait": (facts) =>
    `[fm-op] queued task ${facts.task.id} ${facts.task.key} "${facts.task.title}" was asked to run on ${facts.model}, and no computer it may run on serves it now, as far as their models could be read, so it waits instead of starting on another model. When ${facts.model} is no model's key but an everyday name that fits one placed model in models_by_intelligence_bucket better than any other, or, when no placed model fits, one off model in app_state read models.offered better than any other, set that key with update_task override_model_id and start_now without asking. Otherwise, as when ${facts.model} is itself a model's key, two models fit it equally or none does, ask the captain on a card whether to keep waiting for ${facts.model}, such as until they sign in to it on a computer, or to run it on another model: on their words, update_task override_model_id names the model they choose, or clears it with an empty value so the app picks, with start_now.`,
  "computer-left-out": (facts) => renderComputerLeftOut(facts),
};

/**
 * The one wake for queued side-effect work whose every wait closed with
 * nothing merged: told once for that set of waits, so a wait moved or added
 * since is new information.
 */
export function nothingMergedWake(
  record: Pick<TaskRecord, "id" | "key" | "title">,
  waits: readonly Pick<TaskRecord, "id" | "key" | "title" | "closedReason">[],
): TypedWake & { once: string } {
  const keyed = (task: Pick<TaskRecord, "id" | "key" | "title">) => ({
    id: task.id,
    key: task.key || task.id,
    title: task.title,
  });
  return {
    facts: {
      kind: "nothing-merged",
      task: keyed(record),
      waits: waits.map((wait) => ({ ...keyed(wait), closed: wait.closedReason ?? "done" })),
    },
    once: `nothing-merged:${waits
      .map((wait) => wait.id)
      .toSorted()
      .join(",")}`,
  };
}

/**
 * The one wake for queued work an answered plan's parts still hold: told
 * once for each plan and whether its chain was filed, so a filing that
 * leaves the wait in place is new information.
 */
export function planPartsWaitWake(
  record: Pick<TaskRecord, "id" | "key" | "title">,
  plans: readonly (Pick<TaskRecord, "id" | "key" | "title"> & {
    filed: boolean;
    parts: readonly string[];
  })[],
): TypedWake & { once: string } {
  return {
    facts: {
      kind: "plan-parts-wait",
      task: { id: record.id, key: record.key || record.id, title: record.title },
      plans: plans.map((plan) => ({
        id: plan.id,
        key: plan.key || plan.id,
        title: plan.title,
        filed: plan.filed,
        parts: [...plan.parts],
      })),
    },
    once: `plan-parts-wait:${record.id}:${plans
      .map((plan) => `${plan.id}${plan.filed ? ":filed" : ""}`)
      .toSorted()
      .join(",")}`,
  };
}

/**
 * A plan as its waiter's wake names it: unfiled, the part titles its card
 * declared; filed, the keys of the parts start_plan filed that still stand.
 */
export function planPartsOf(
  plan: TaskRecord,
  filedParts: readonly Pick<TaskRecord, "id" | "key">[] | undefined,
): Pick<TaskRecord, "id" | "key" | "title"> & { filed: boolean; parts: string[] } {
  const parts = filedParts
    ? filedParts.map((part) => part.key || part.id)
    : (plan.delivery?.requiredActionOffer?.chain?.parts ?? []).map((part) => part.title);
  return { id: plan.id, key: plan.key, title: plan.title, filed: filedParts !== undefined, parts };
}

/** The one reminder for an approved plan whose chain was never filed. */
export function planUnfiledWake(
  record: Pick<TaskRecord, "id" | "key" | "title">,
  declared: { parts: readonly string[]; steps: readonly string[]; savedBuild?: WakeKeyedTask },
): TypedWake & { once: string } {
  return {
    facts: {
      kind: "plan-unfiled",
      task: { id: record.id, key: record.key || record.id, title: record.title },
      parts: [...declared.parts],
      steps: [...declared.steps],
      ...(declared.savedBuild ? { savedBuild: declared.savedBuild } : {}),
    },
    once: `plan-unfiled:${record.id}`,
  };
}

/**
 * The idle sweep's carried waits, in this order:
 *
 * A side-effect task's wait whose answer carries on in other work moves there
 * before anything reads it as finished; one whose every wait then closed with
 * nothing merged stays unstarted and is one wake (docs/task-graph.md, "A
 * side-effect task").
 *
 * A wait on an answered plan whose card declared parts moves to the parts it
 * filed; one no part took stays unstarted and is one wake (docs/task-graph.md,
 * "A wait on a later plan").
 *
 * Each wake waits until the first mate has finished a turn on each wait's
 * close, since that turn may file the work that takes the wait.
 */
export function carryWaitsOn(
  graph: TaskGraph,
  host: {
    closeUnhandled(taskId: string): boolean;
    notify(wake: TypedWake, record: TaskRecord): void;
  },
): void {
  graph.carryAnswers("host");
  for (const { record, waits } of graph.listNothingMerged()) {
    if (waits.some((wait) => host.closeUnhandled(wait.id))) continue;
    host.notify(nothingMergedWake(record, waits), record);
  }
  graph.carryLatePlanWaits("host");
  for (const { record, plans } of graph.listAwaitingPlanParts()) {
    if (plans.some((plan) => host.closeUnhandled(plan.id))) continue;
    host.notify(
      planPartsWaitWake(
        record,
        plans.map((plan) => planPartsOf(plan, graph.filedPlanParts(plan))),
      ),
      record,
    );
  }
}

/** The first mate's one wake for a part whose outside event nothing watches any more (`HoldRules.ruleGone`). */
export function eventWatchGoneWake(
  task: Pick<TaskRecord, "id" | "key" | "title" | "gate" | "delivery">,
  waitsFor: string,
  watched: { integration: string; event: string; filter?: Record<string, string> } | undefined,
): TypedWake {
  return {
    facts: {
      kind: "event-watch-gone",
      task: { id: task.id, key: task.key || task.id, title: task.title },
      waitsFor,
      ...(watched ? { watched } : {}),
      ...(task.delivery?.captainAction ? { step: true as const } : {}),
    },
    // Once per watch taken away: a later watch that goes is told again.
    once: `event-watch-gone:${task.gate?.ref ?? "none"}`,
  };
}

/** The event a gone part watch named, as update_task's on_event takes it, or "it" when no record keeps it. */
function watchedWords(
  watched: { integration: string; event: string; filter?: Record<string, string> } | undefined,
): string {
  if (!watched) return "it";
  const filter = Object.entries(watched.filter ?? {}).map(([name, value]) => `${name} ${value}`);
  // i18n-exempt: a wake served to the first mate's model
  return `${watched.event} from ${watched.integration}${filter.length ? ` (${filter.join(", ")})` : ""}`;
}
