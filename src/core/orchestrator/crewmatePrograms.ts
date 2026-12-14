import type { StartProgramInput } from "../session/tools";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskGraphRefusal } from "../tasks/taskGraph";
import { RUN_NOTE_KEY } from "../tasks/taskOrigin";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/** The built-in runbook whose switch serves programs, to the crewmate as to the first mate. */
export const PROGRAMS_RUNBOOK_ID = "programs";

/**
 * A crewmate starts the programs its task needs (INF-3022's plan, the
 * captain's Approve and build; docs/programs.md, "Starting a program"): the
 * only way a program starts. The program is filed through the same intake
 * the host has always checked programs with, found on the crewmate's task
 * as a follow-up is, never its child, and the crewmate's task always waits
 * on it until it closes, start and merge alike (the captain's answer
 * "always-wait"; INF-3167): its close steers the crewmate once. The
 * crewmate may also stop a program it started, or raise its bound on the
 * captain's words delivered into its turn (`CrewSteer.carriesCaptainWords`).
 */
export class CrewmatePrograms {
  constructor(private readonly core: CrewCore) {}

  /**
   * Whether this task's crewmate may start a program: it is not a program's
   * part, the app has a program process, and `programsWithheld` names no
   * reason. A task with no project starts one too, its parts in working
   * copies of the default workspace (INF-8592 finding 3). Elsewhere the tool
   * is not served at all.
   */
  servedTo(taskId: string): boolean {
    const record = this.core.options.tasks.get(taskId);
    if (!record || !this.core.options.programProcess || record.shape?.program_part) return false;
    return programsWithheld(this.core.options, record) === undefined;
  }

  /** start_program: a new program, or with `program` a change to one this task started. */
  start(task: TaskRuntime, input: StartProgramInput): string {
    try {
      return input.program !== undefined ? this.change(task, input) : this.file(task, input);
    } catch (caught) {
      if (caught instanceof TaskGraphRefusal) return caught.message;
      throw caught;
    }
  }

  private file(task: TaskRuntime, input: StartProgramInput): string {
    const tasks = this.core.options.tasks;
    const origin = tasks.get(task.id);
    if (!origin) throw new Error(`Task ${task.id} no longer exists.`);
    // A title past its room is refused by intake.plan, never cut here.
    const title = input.title?.trim() ?? "";
    const goal = input.goal?.trim() ?? "";
    if (!title || !goal)
      return "Nothing was filed. Give the program a title and a goal, one sentence saying what it finds or does.";
    if (input.stop)
      return "Nothing was filed. stop needs program, the key of a program you started.";
    const program = this.core.intake.plan(
      {
        title,
        ...(input.shortTitle !== undefined ? { shortTitle: input.shortTitle } : {}),
        intent: { goal, userWords: origin.intent?.userWords ?? "" },
        ...(origin.repoId ? { repoId: origin.repoId } : {}),
        startPolicy: "when-ready",
        blockedBy: [],
        shape: {
          program: {
            script: input.script as string,
            bound: input.bound as number,
            ...(input.args !== undefined ? { args: input.args } : {}),
          },
          // The captain's premium consent on this task is the program's (INF-3022, answer "inherit").
          ...(origin.shape?.premium_ask ? { premium_ask: true } : {}),
        },
      },
      // Found on the task, which waits on it, in the program's own commit (INF-3046).
      (filed) => {
        tasks.graph.link(filed.id, origin.id, "discovered-from", "crewmate");
        tasks.graph.linkWaits(origin.id, [filed.id], "crewmate");
        // The automation run the task's work came from reaches its program too.
        const run = tasks.capture.automationRun(origin.id);
        tasks.note(filed.id, `started while working on "${origin.title}" (${keyOf(origin)})`, {
          news: true,
          ...(run ? { data: { [RUN_NOTE_KEY]: run } } : {}),
          actor: "crewmate",
          feed: false,
          about: [origin.id],
        });
      },
    );
    task.filedThisTurn.push({ key: keyOf(program), title, blocks: false, program: true });
    // The sweep starts it now, as it starts any when-ready task whose gates are clear.
    this.core.intake.graphChanged();
    return `Started program ${keyOf(program)} "${title}", found on your task, which now waits on it until it ends. End your turn: its end steers you once, and then read its result with tasks key ${keyOf(program)}. If it reaches its bound you hear that instead.`;
  }

  private change(task: TaskRuntime, input: StartProgramInput): string {
    const tasks = this.core.options.tasks;
    const program = tasks.resolve(input.program?.trim() ?? "");
    const origin = program ? tasks.crewFilingOrigin(program.id) : undefined;
    if (!program?.shape?.program || origin?.id !== task.id)
      return `Nothing was changed. "${input.program}" is no program your task started; search with tasks.`;
    if (TaskService.isClosed(program)) return `${keyOf(program)} has already ended.`;
    if (input.stop)
      return this.core.intake.dropTask(program.id, {
        reason: "stopped by the crewmate that started it",
        confirm: true,
        actor: "crewmate",
      });
    if (input.bound === undefined)
      return "Nothing was changed. Give program with a larger bound, or with stop true.";
    if (!Number.isInteger(input.bound) || input.bound <= program.shape.program.bound)
      return `Nothing was changed. The bound is ${program.shape.program.bound}; give a larger whole number.`;
    // A bound is raised only on the captain's words, as update_task
    // program_bound is on the first mate's turn: a steer of his, or the
    // first mate's on his turn, delivered into this turn.
    if (!this.core.steer.carriesCaptainWords(task))
      return "Nothing was changed. A bound is raised only on the captain's words: ask the captain on a card first, and raise it in the turn his answer starts.";
    tasks.updateFields(program.id, { programBound: input.bound }, "crewmate");
    return `${keyOf(program)}'s bound is now ${input.bound}; its held call is filed.`;
  }
}

/**
 * Why a task's crewmate is served no start_program where a person could
 * expect one, said in its brief (INF-8592 finding 3): the personal
 * workspace's tasks build in one shared folder, so parts would edit the same
 * files at once; or the captain switched the Programs runbook off.
 */
export function programsWithheld(
  options: Pick<CrewSupervisorOptions, "repos" | "runbooks">,
  record: Pick<TaskRecord, "repoId">,
): "personal" | "off" | undefined {
  if (record.repoId && options.repos.get(record.repoId)?.kind === "personal") return "personal";
  // Asked for every crew brief and session, so from the last walk.
  const books = options.runbooks?.list({ kept: true });
  if (books?.find((book) => book.id === PROGRAMS_RUNBOOK_ID)?.enabled === false) return "off";
  return undefined;
}

function keyOf(record: Pick<TaskRecord, "key" | "id">): string {
  return record.key || record.id;
}
