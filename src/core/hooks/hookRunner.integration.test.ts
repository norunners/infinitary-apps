import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HookRun } from "@shared/hooks";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { afterCall, beforeCall, type CrewHooks } from "./hookStep";

/**
 * docs/hooks.md, "Answers" and "Where it runs": a hook whose program cannot
 * be found or started stops the call before it and fails its result after
 * it, on every system, while any other non-zero exit but 2 lets the call go
 * on. Each hook runs through the real system shell: sh on a Mac or Linux,
 * and on Windows cmd.exe, which answers a missing program with exit 1, the
 * code a hook's own failure gives. The Windows cases run in the Windows
 * check's build job (.github/workflows/windows.yml).
 */

const windows = process.platform === "win32";
const work = scratchDir("inf-hook-runner-");
const unique = randomUUID().slice(0, 8);

function crew(command: string, event: HookRun["event"], organization: boolean): CrewHooks {
  const hook: HookRun = {
    id: "hook",
    name: organization ? "Your organization: guard" : "Claude Code user settings: guard",
    ...(organization ? { organization: true as const } : {}),
    event,
    matcher: "Bash",
    timeout: 30,
    parts: [command],
    files: [],
  };
  return {
    runs: () => [hook],
    context: { copies: undefined, owner: "task-1" },
    sessionId: () => "s",
  };
}

const CALL = { command: "npm test" };

const before = (command: string, organization = false) =>
  beforeCall(crew(command, "PreToolUse", organization), "claude", work, "Bash", CALL);

const after = (command: string, organization = false) =>
  afterCall(crew(command, "PostToolUse", organization), "claude", work, "Bash", CALL, {
    stdout: "ok",
  });

/** The answer before and after a call for a hook whose program cannot be found or started. */
async function expectStopped(command: string, organization: boolean, words: string) {
  const pre = await before(command, organization);
  expect(pre.stop).toMatchObject({ answer: "deny" });
  expect(pre.stop?.words).toContain("it could not start");
  expect(pre.stop?.words).toContain(words);
  const post = await after(command, organization);
  expect(post.fail?.words).toContain("it could not start");
  expect(post.fail?.words).toContain(words);
}

/** A hook that ran: its exit lets the call go on, and its words reach the crewmate. */
async function expectWent(command: string, words?: string) {
  const pre = await before(command);
  expect(pre.stop).toBeUndefined();
  if (words) expect(pre.notes.join("\n")).toContain(words);
  const post = await after(command);
  expect(post.fail).toBeUndefined();
}

describe.runIf(windows)("a hook on Windows, under cmd.exe", () => {
  const absent = `C:\\Program Files\\Infinitary hook test ${unique}\\command-guard.exe`;
  const warn = join(work, "warn.cmd");
  const deny = join(work, "deny.cmd");
  writeFileSync(warn, "@echo off\r\necho this repository builds with make 1>&2\r\nexit /b 1\r\n");
  writeFileSync(deny, "@echo off\r\necho no bulk deletes 1>&2\r\nexit /b 2\r\n");

  it("stops the call when an organization's program is not installed", async () => {
    await expectStopped(`"${absent}" --check`, true, `${absent} was not found`);
  });

  it("stops the call when a program named by its name is on no search path", async () => {
    const name = `infinitary-missing-guard-${unique}`;
    await expectStopped(`${name} --check`, false, `${name} was not found`);
  });

  it("stops the call when a folder holds no such program", async () => {
    const program = join(work, "missing-guard.exe");
    await expectStopped(`"${program}"`, false, `${program} was not found`);
  });

  it("stops the call when the line's last command names a program not installed", async () => {
    await expectStopped(`echo checking & "${absent}"`, true, `${absent} was not found`);
  });

  it("lets the call go on when a hook's own program exits 1, with its words", async () => {
    await expectWent(`"${warn}"`, "this repository builds with make");
  });

  it("lets the call go on for exit 3 from cmd.exe's own command", async () => {
    await expectWent("exit 3");
  });

  it("lets the call go on when a later command answers, as sh does", async () => {
    await expectWent(`"${absent}" & exit 0`);
  });

  it("runs a program found on the search path", async () => {
    await expectWent("whoami");
  });

  it("still stops the call on exit 2", async () => {
    const pre = await before(`"${deny}"`);
    expect(pre.stop).toMatchObject({ answer: "deny" });
    expect(pre.stop?.words).toContain("no bulk deletes");
  });
});

describe.skipIf(windows)("a hook under sh", () => {
  const absent = `/nonexistent-${unique}/command-guard`;
  const unrunnable = join(work, "guard.sh");
  writeFileSync(unrunnable, "#!/bin/sh\nexit 0\n", { mode: 0o600 });

  it("stops the call when an organization's program is not installed", async () => {
    await expectStopped(`${absent} --check`, true, absent);
  });

  it("stops the call when a program named by its name is on no search path", async () => {
    const name = `infinitary-missing-guard-${unique}`;
    await expectStopped(`${name} --check`, false, name);
  });

  it("stops the call when its program cannot be run", async () => {
    await expectStopped(`'${unrunnable}'`, false, unrunnable);
  });

  it("stops the call when the line's last command names a program not installed", async () => {
    await expectStopped(`echo checking; ${absent}`, true, absent);
  });

  it("lets the call go on when a hook exits 1, with its words", async () => {
    await expectWent(
      `cat >/dev/null; echo "this repository builds with make" >&2; exit 1`,
      "this repository builds with make",
    );
  });

  it("lets the call go on for exit 3", async () => {
    await expectWent("exit 3");
  });

  it("lets the call go on when a later command answers", async () => {
    await expectWent(`${absent}; exit 0`);
  });

  it("still stops the call on exit 2", async () => {
    const pre = await before(`echo "no bulk deletes" >&2; exit 2`);
    expect(pre.stop).toMatchObject({ answer: "deny" });
    expect(pre.stop?.words).toContain("no bulk deletes");
  });
});
