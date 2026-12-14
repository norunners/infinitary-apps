import { rmSync } from "node:fs";
import type * as GitProcess from "../../src/core/workspace/gitProcess";

/**
 * `src/core/workspace/gitProcess.ts` that keeps each git process the host
 * starts until it ends, for the `vi.mock` of a test file that removes its
 * project folder while the app it drove still runs:
 *
 * ```ts
 * vi.mock("../workspace/gitProcess", async (importOriginal) =>
 *   (await import("../../../tests/helpers/trackedGit")).trackedGitProcess(importOriginal),
 * );
 * ```
 *
 * The app goes on reading git after a test's last step: a merge card's
 * strip counts the change's lines (`changeLines`), which writes a temporary
 * index into the project's git directory. A removal beside that write lists
 * the directory before the index appears and then fails to remove the
 * directory with ENOTEMPTY, so the folder goes only through
 * `removeOnceGitEnds`.
 */
export async function trackedGitProcess(
  importOriginal: <T>() => Promise<T>,
): Promise<typeof GitProcess> {
  const real = await importOriginal<typeof GitProcess>();
  tracked = true;
  return {
    ...real,
    runGitProcess: (...args) => {
      const run = real.runGitProcess(...args);
      const ended: Promise<void> = run.then(
        () => {
          running.delete(ended);
        },
        () => {
          running.delete(ended);
        },
      );
      running.add(ended);
      return run;
    },
  };
}

/** The end of each git process the host started that has not ended. */
const running = new Set<Promise<void>>();
let tracked = false;

/**
 * Removes a project folder at a moment no git process the host started
 * still runs. The check and the removal run in one synchronous step, so no
 * git starts between them, and a git that starts later finds no folder to
 * write into.
 */
export async function removeOnceGitEnds(dir: string): Promise<void> {
  if (!tracked) {
    throw new Error(
      "removeOnceGitEnds waits on the host's git processes: mock ../workspace/gitProcess with trackedGitProcess in this test file.",
    );
  }
  while (running.size > 0) await Promise.allSettled([...running]);
  rmSync(dir, { recursive: true, force: true });
}
