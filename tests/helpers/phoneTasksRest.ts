import type { Core } from "@core/index";
import { seedTask } from "@core/tasks/seedTask";
import { taskGroupPutOffByYou, taskGroupWaitingOnOthers } from "@shared/i18n/messages.generated";
import { taskPriorityLevelWords } from "@shared/taskPriority";
import { clearPhoneCards } from "./phoneCrewCards";

/**
 * INF-7344's tasks-rest part: three started tasks in Working, one the crew can still move, one only someone outside
 * can move (a wait its crewmate declared outside) and one the captain put off until their word, through the same
 * report and card choice a crewmate and the captain make. Answers each task's id and the two sub-lines' words.
 */
export async function seedRestingTasks(core: Core) {
  await clearPhoneCards(core);
  const tasks = core.services.tasks;
  const counted = seedTask(tasks, {
    id: "tasks-rest-counted",
    title: "Map the harbour lights",
    status: "idle",
  });
  const others = seedTask(tasks, {
    id: "tasks-rest-others",
    title: "Confirm the caterer's quote",
    status: "idle",
  });
  const you = seedTask(tasks, {
    id: "tasks-rest-you",
    title: "Choose the logo later",
    status: "idle",
  });
  // One task at each priority a person sees, so the rows draw the high, low and urgent marks between status and key.
  tasks.updateFields(counted.id, { priority: 1 }, "host");
  tasks.updateFields(others.id, { priority: 3 }, "host");
  tasks.updateFields(you.id, { priority: 0 }, "host");
  tasks.turns.recordReport(others.id, {
    text: "Waiting for the caterer's quote.",
    summary: "Waiting for the caterer's quote.",
    declared: {
      workWait: {
        owner: "the caterer",
        end: "their quote arrives",
        observation: "The quote was asked for by email.",
        cheapestWay: "None; only the caterer can send it.",
        outside: true,
      },
    },
  });
  const supervisor = core.services.supervisor;
  const card = supervisor.cards.emitCrewmateCard(
    you.id,
    {
      id: "tasks-rest-logo",
      title: "Which logo should the harbour use?",
      body: "<p>Both fit the signs.</p>",
      actions: [
        { id: "first", label: "The first", default: true },
        { id: "later", label: "Not until I say", until: { kind: "word" } },
      ],
    },
    you.title,
  );
  supervisor.cards.closeOut({ kind: "crewmate", taskId: you.id }, "idle");
  supervisor.cardActions.act(card, "later");
  supervisor.cards.flushBroadcast();
  const board = await core.dispatch("inf:tasks:board", []);
  const postures = Object.fromEntries(
    board.tasks
      .filter((task) => task.id.startsWith("tasks-rest-"))
      .map((task) => [task.id, task.workPosture ?? null]),
  );
  return {
    counted: counted.id,
    others: others.id,
    you: you.id,
    words: {
      others: taskGroupWaitingOnOthers(),
      you: taskGroupPutOffByYou(),
      high: taskPriorityLevelWords("high"),
      low: taskPriorityLevelWords("low"),
      urgent: taskPriorityLevelWords("urgent"),
    },
    postures,
  };
}

/** One control request of this part, or undefined for one it does not own. */
export async function tasksRestCommand(core: Core, command: string): Promise<unknown> {
  return command === "tasks-rest-fixture" ? await seedRestingTasks(core) : undefined;
}
