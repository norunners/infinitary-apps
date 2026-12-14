import { hostPlatform } from "../platform";
import { windowsJobs } from "./windowsProcesses";

/**
 * Signal zero observes existence only. It never kills, pauses or changes scheduling.
 * Windows has no process groups: there the group is the job the app made, and
 * it exists while a program is in it.
 */
export function loadGroupExists(group: number): boolean {
  if (hostPlatform() === "win32") return windowsJobs.exists(group);
  try {
    process.kill(-group, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/** The Windows jobs a heavy run's group is (`WindowsJobs`). */
export type LoadJobs = {
  lead: (pid: number, started: string) => string | undefined;
  adopt: (pid: number, started: string) => boolean;
  /** Ends the programs in the job kept under `pid`: all but its leader, or every one. */
  stop?: (pid: number, leaderToo: boolean) => boolean;
};

/**
 * A cancel's signal to a run's whole group. Windows has no signals: a
 * termination ends every program in the run's job but its leader, the
 * wrapper. A running run's wrapper then exits with the status its program
 * ended with; a waiting one asks the line again and ends on the cancel's
 * refusal, or with the status of the request it was making. Git Bash
 * started that wrapper from a stand-in program outside the job, which reports
 * a wrapper ended from outside as exiting 0, so the outer wrapper could not
 * say the run was cancelled. A kill ends the whole job, wrapper included.
 */
export function stopLoadGroup(
  jobs: LoadJobs | undefined,
): (group: number, signal: "SIGTERM" | "SIGKILL") => void {
  return (group, signal) => {
    if (hostPlatform() === "win32") {
      jobs?.stop?.(group, signal === "SIGKILL");
      return;
    }
    try {
      process.kill(-group, signal);
    } catch (error) {
      // The group ended between the identity check and the signal.
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  };
}
