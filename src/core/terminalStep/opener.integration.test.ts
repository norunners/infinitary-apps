import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { runInTerminal } from "./opener";

// The #399 plan's opener (docs/required-actions.md, "Opening it"): the
// wrapper goes into a fresh private folder, the system's opener gets its
// path, the result comes back from the folder, and the folder is removed
// once the result is read. A stand-in opener plays the person's terminal: it
// runs the wrapper under /bin/sh with what the person typed.

function opener(answer: string | undefined): { program: string; record: string } {
  const root = scratchDir("infinitary-terminal-opener-");
  const record = join(root, "opened");
  const program = join(root, "open");
  const typed = answer === undefined ? "/dev/null" : join(root, "typed");
  if (answer !== undefined) writeFileSync(typed, answer);
  writeFileSync(
    program,
    `#!/bin/sh\nprintf '%s' "$1" > '${record}'\n( SHELL=/bin/sh /bin/sh "$1" < '${typed}' > /dev/null 2>&1 & )\n`,
    { mode: 0o700 },
  );
  return { program, record };
}

/**
 * A stand-in terminal whose input stays open after `typed`, so the wrapper
 * waits as it would in a window, until the test ends its process.
 */
function heldOpener(typed: string): { program: string; record: string } {
  const root = scratchDir("infinitary-terminal-opener-");
  const record = join(root, "opened");
  const program = join(root, "open");
  writeFileSync(
    program,
    `#!/bin/sh\nprintf '%s' "$1" > '${record}'\n( { printf '${typed}'; sleep 5; } | SHELL=/bin/sh /bin/sh "$1" > /dev/null 2>&1 & )\n`,
    { mode: 0o700 },
  );
  return { program, record };
}

/**
 * Ends the wrapper's process with no word of its own, once `mark` is in its
 * folder, and gives back the process group the opener started it in.
 */
async function killWrapper(record: string, mark: "pid" | "running"): Promise<number> {
  for (;;) {
    const wrapper = existsSync(record) ? readFileSync(record, "utf8") : undefined;
    if (wrapper && existsSync(join(dirname(wrapper), mark))) {
      const pid = Number(readFileSync(join(dirname(wrapper), "pid"), "utf8"));
      const group = Number(
        execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" }),
      );
      process.kill(pid, "SIGKILL");
      return group;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * Ends what the killed wrapper left running - the command and the `tee`
 * holding its output file - and waits until none is left. The opener starts
 * the terminal detached, so this group is never the test runner's own.
 */
async function endGroup(group: number): Promise<void> {
  const own = Number(
    execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }),
  );
  expect(group).not.toBe(own);
  try {
    process.kill(-group, "SIGKILL");
  } catch {
    return;
  }
  for (;;) {
    try {
      process.kill(-group, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const RUN = {
  runId: "run-1",
  task: "task-1",
  generation: 2,
  title: "Rebuild this Mac's system",
  command: "printf 'switched\\n'; exit 3",
};

describe.skipIf(process.platform === "win32")("opening a step in a terminal", () => {
  it("hears the exit status and output, then removes the private folder", async () => {
    const { program, record } = opener("\n");
    const result = await runInTerminal(RUN, {
      platform: process.platform,
      standIn: program,
      pollMs: 50,
    });
    expect(result).toEqual({ status: "ran", exit: 3, output: "switched" });
    const wrapper = readFileSync(record, "utf8");
    expect(wrapper).toMatch(/infinitary-step-[^/]+\/step\.command$/);
    expect(existsSync(dirname(wrapper))).toBe(false);
  });

  it("hears that nothing ran when the terminal closed before Return", async () => {
    const { program } = opener(undefined);
    expect(
      await runInTerminal(RUN, { platform: process.platform, standIn: program, pollMs: 50 }),
    ).toEqual({
      status: "not-run",
      reason: "closed",
    });
  });

  it("says no terminal opened when the opener fails", async () => {
    expect(
      await runInTerminal(RUN, {
        platform: process.platform,
        standIn: "/usr/bin/false",
        pollMs: 50,
      }),
    ).toEqual({
      status: "no-terminal",
    });
  });

  // Review finding F3: a terminal that ends with no word of its own, such as a
  // killed one, must not leave the step waiting a day for a result.
  it("hears that nothing ran when the terminal ended before Return with no word", async () => {
    const { program, record } = heldOpener("");
    const result = runInTerminal(RUN, { platform: process.platform, standIn: program, pollMs: 50 });
    const group = await killWrapper(record, "pid");
    expect(await result).toEqual({ status: "not-run", reason: "closed" });
    await endGroup(group);
  });

  it("calls the outcome unknown when the terminal ended while the command ran", async () => {
    const { program, record } = heldOpener("\\n");
    const result = runInTerminal(
      { ...RUN, command: "sleep 3" },
      { platform: process.platform, standIn: program, pollMs: 50 },
    );
    const group = await killWrapper(record, "running");
    expect(await result).toEqual({ status: "unknown" });
    await endGroup(group);
  });
});
