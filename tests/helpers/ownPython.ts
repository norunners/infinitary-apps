import { execFileSync } from "node:child_process";
import { symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { scratchDir } from "./scratchDirs";

/**
 * `path` with the test process's own python3 first on it, for a child the
 * test starts with a home folder of its own, such as a scratch HOME.
 *
 * A version manager's python3 (asdf's, mise's or pyenv's shim) finds the
 * interpreter it starts from the home folder, so a child given a scratch HOME
 * finds none: asdf 0.20 exits 126 and prints nothing, and a step that reads
 * python3's output through `$(...)` goes on as if it had printed nothing
 * (#1150). So this process asks its own python3, under its own HOME, which
 * interpreter it runs, and links that interpreter as `python3` in a folder of
 * its own. A plain python3 names itself, so where python3 is no shim, CI
 * included, children run the interpreter they ran before.
 *
 * `env` is where python3 is looked up and started: this process's own
 * environment, unless a test stands in for it.
 */
export function pathWithOwnPython(
  path: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const interpreter = execFileSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], {
    env,
    encoding: "utf8",
  }).trim();
  const folder = scratchDir("infinitary-own-python-");
  symlinkSync(interpreter, join(folder, "python3"));
  return path ? `${folder}${delimiter}${path}` : folder;
}
