import { appToolWordsFor } from "../axi/appToolSwitch";
import { withAppToolWords } from "../axi/appToolWords";
import { contractChange } from "../connection/contractChanges";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/** A computer that runs work serves a crewmate its app tools as task commands (`app-tool-commands.md`). */
const APP_TOOL_COMMANDS_OPEN = contractChange("app-tool-commands");

type Reach = Pick<CrewSupervisorOptions, "appToolCommands" | "taskCommands" | "machines">;

/**
 * Whether a crewmate is served its bridged app tools as task commands: its
 * runtime's switch is on and its shell is granted them, here by this Mac's
 * task channel or there by a computer that lists the change and supports
 * task commands independently of its browser. An unsafe data reader has no shell.
 */
export function servesAppCommands(reach: Reach, backend: string, crewmate: CrewmateSpec): boolean {
  if (crewmate.fenced || reach.appToolCommands?.(backend) !== true) return false;
  if (crewmate.machineId === LOCAL_MACHINE_ID)
    return reach.taskCommands?.grantAppTools !== undefined;
  const machines = reach.machines;
  return (
    machines?.keepsTaskCommands?.(crewmate.machineId) === true &&
    machines.listsChange?.(crewmate.machineId, APP_TOOL_COMMANDS_OPEN) === true
  );
}

/**
 * Opens a crewmate's conversation with everything served from its opening on
 * - the prompt, its runbooks and tools, and later its wakes - naming the
 * app's tools in the words its runtime's switch chose (docs/axi-commands.md,
 * "The switch"); the task's runtime keeps that choice for its later turns.
 */
export function openInWords<T>(
  reach: Reach,
  task: TaskRuntime,
  backend: string,
  crewmate: CrewmateSpec,
  open: (crewmate: CrewmateSpec) => Promise<T>,
): Promise<T> {
  const commands = servesAppCommands(reach, backend, crewmate);
  task.appToolWords = appToolWordsFor(commands);
  return withAppToolWords(task.appToolWords, () =>
    open(commands ? { ...crewmate, appCommands: true } : crewmate),
  );
}
