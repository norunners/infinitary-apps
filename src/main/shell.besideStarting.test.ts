import { describe, expect, it } from "vitest";
import { besideShell, commandRun, JOINED } from "../../tests/helpers/besideShell";
import { stopEachTest } from "../../tests/helpers/shellStandIns";

/**
 * The window that starts the command as it opens and does not wait for the
 * service manager's answer (docs/run.md, "The window starts it"), against the
 * stand-ins in `tests/helpers/besideShell.ts`.
 */

stopEachTest();

/** A start the service manager has not answered yet, answered when the test says. */
function pendingStart() {
  let answer: (started: boolean) => void = () => {};
  const starting = new Promise<boolean>((resolve) => {
    answer = resolve;
  });
  return { starting, answer };
}

// The approved plan's window-first part: the window paints its first frame without waiting for
// the background start, and connects when the run answers.
describe("the window that starts the command as it opens", () => {
  it("draws while the start is unanswered and joins the run it started once that one welcomes it", async () => {
    const command = commandRun();
    const start = pendingStart();
    const at = besideShell(command.doorDir, {
      records: { running: false, run: null, lastStop: null },
      startedAt: Date.now(),
      starts: true,
      starting: start.starting,
      readyMs: 60_000,
    });
    await at.shell.start();
    const sent = at.shell.dispatch("inf:converse", ["Fix the login page"]);
    start.answer(true);
    at.command.records = { running: true, run: JOINED, lastStop: null };
    await command.open().settled();
    expect(await sent).toEqual({ run: "inf:converse" });
    expect(command.asked("inf:converse")).toEqual([["Fix the login page"]]);
    expect(at.starter.stop).not.toHaveBeenCalled();
    expect(at.relaunch).not.toHaveBeenCalled();
    expect(at.startCore).not.toHaveBeenCalled();
  });

  // docs/run.md, "The window starts it": where the command cannot start, the window lets the
  // agent go and runs its first mate itself.
  it("lets the agent go and starts again with its own first mate when the command could not start", async () => {
    const command = commandRun();
    const start = pendingStart();
    const at = besideShell(command.doorDir, {
      records: { running: false, run: null, lastStop: null },
      startedAt: Date.now(),
      starts: true,
      starting: start.starting,
      readyMs: 60_000,
    });
    await at.shell.start();
    expect(at.relaunch).not.toHaveBeenCalled();
    start.answer(false);
    await expect.poll(() => at.relaunch.mock.calls).toEqual([[{ startHere: true }]]);
    expect(at.starter.stop.mock.calls).toEqual([[{ forget: false }]]);
    expect(at.startCore).not.toHaveBeenCalled();
  });
});
