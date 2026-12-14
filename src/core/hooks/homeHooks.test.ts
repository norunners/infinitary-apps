import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SavedHooks } from "@shared/hooks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ResolveClaudeSettings } from "../claude/claudeAccess";
import { HomeHooks, HooksRefused } from "./homeHooks";
import { afterCall, beforeCall, type CrewHooks } from "./hookStep";

/**
 * INF-11292's approved plan, part personal-hooks: "Only a kept copy of the
 * approved command and files runs; a changed source shows Changed and the
 * approved copy runs until turned on again", "nothing runs until Turn on",
 * and the wire's answers: "exit 2 or deny stops with no yes", "a hook that
 * cannot run or passes its limit stops the call", with tool names and
 * fields normalized per runtime and `cwd` and `CLAUDE_PROJECT_DIR` the
 * working copy. Each hook here is a real shell script, as a person writes
 * one for Claude Code.
 */

let root: string;
let home: string;
let work: string;
let saved: SavedHooks;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "inf-hooks-"));
  home = join(root, "home");
  work = join(root, "work");
  mkdirSync(join(home, ".claude", "hooks"), { recursive: true });
  mkdirSync(work, { recursive: true });
  saved = { enabled: false, approved: [], written: [] };
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A script under the stand-in home's `.claude/hooks`, executable as a person's hook is. */
function script(name: string, body: string): string {
  const path = join(home, ".claude", "hooks", name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

/** Claude Code's user settings, as its settings reader answers for the user tier. */
function userSettings(hooks: unknown): ResolveClaudeSettings {
  return async () => ({
    effective: {},
    provenance: {},
    sources: [
      {
        source: "user" as never,
        settings: { hooks } as never,
        path: join(home, ".claude", "settings.json"),
      },
    ],
  });
}

function store(hooks: unknown): HomeHooks {
  return new HomeHooks({
    saved: { get: () => saved, set: (next) => (saved = next) },
    copies: join(root, "userData", "hooks", "files"),
    home,
    projects: () => [],
    now: () => 1_000,
    resolve: userSettings(hooks),
  });
}

function crewHooks(hooks: HomeHooks): CrewHooks {
  return {
    runs: () => hooks.runsFor(null),
    context: { copies: hooks.copies(), owner: "task-1" },
    sessionId: () => "session-1",
  };
}

/** A bulk-delete guard as the issue describes it: it reads Claude Code's input and refuses `rm -rf`. */
const BULK_DELETE_GUARD = `input=$(cat)
case "$input" in
  *'"tool_name":"Bash"'*'rm -rf'*) echo "no bulk deletes" >&2; exit 2 ;;
esac
exit 0`;

async function turnOnFirst(hooks: HomeHooks): Promise<void> {
  await hooks.change({ kind: "enabled", enabled: true });
  const [row] = (await hooks.view()).rows;
  if (!row) throw new Error("no hook listed");
  await hooks.change({ kind: "on", id: row.hook.id, fingerprint: row.hook.fingerprint });
}

describe("a person's hook", () => {
  it("lists exactly what would run and runs nothing until Turn on", async () => {
    const guard = script("guard.sh", BULK_DELETE_GUARD);
    const hooks = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: `${guard} --strict` }] }],
      Stop: [{ hooks: [{ type: "command", command: "say done" }] }],
      PostToolUse: [{ matcher: "Edit", hooks: [{ type: "prompt", prompt: "check it" }] }],
    });
    await hooks.change({ kind: "enabled", enabled: true });
    const { rows } = await hooks.view();
    const pre = rows.find((row) => row.hook.event === "PreToolUse");
    expect(pre?.state).toBe("off");
    expect(pre?.hook).toMatchObject({
      source: "user",
      matcher: "Bash",
      command: `${guard} --strict`,
      timeout: 60,
      files: [{ path: guard, exec: true }],
    });
    expect(pre?.hook.files[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(rows.find((row) => row.hook.event === "Stop")?.hook.notRun).toBe("event");
    expect(rows.find((row) => row.hook.event === "PostToolUse")?.hook.notRun).toBe("type");
    // Listed, never turned on: the call goes on to the gate.
    const ran = await beforeCall(crewHooks(hooks), "pi", work, "bash", { command: "rm -rf build" });
    expect(ran.stop).toBeUndefined();
  });

  // Only what was shown runs: a command cut to fit, or a file too large to
  // keep a copy of, would run something other than the approved copy.
  it("lists a command too long to send, or one naming a file too large to keep, as not run", async () => {
    const large = script("large.sh", `# ${"x".repeat(1024 * 1024)}`);
    const hooks = store({
      PreToolUse: [
        { matcher: "Bash", hooks: [{ type: "command", command: large }] },
        { matcher: "Read", hooks: [{ type: "command", command: `echo ${"y".repeat(8192)}` }] },
      ],
    });
    await hooks.change({ kind: "enabled", enabled: true });
    const { rows } = await hooks.view();
    expect(rows.map((row) => row.hook.notRun)).toEqual(["large-file", "long-command"]);
    for (const row of rows)
      await expect(
        hooks.change({ kind: "on", id: row.hook.id, fingerprint: row.hook.fingerprint }),
      ).rejects.toBeInstanceOf(HooksRefused);
    expect(hooks.runsFor(null)).toEqual([]);
  });

  // Only kept copies run: a user hook naming a file from the project's
  // folder would run what the crewmate's working copy holds, which the
  // crewmate writes. Claude Code's own documented form is the case here.
  it("lists a user hook naming a project file as not run, since no copy of it can be kept", async () => {
    const hooks = store({
      PostToolUse: [
        {
          matcher: "Edit",
          hooks: [{ type: "command", command: `"$CLAUDE_PROJECT_DIR"/.claude/hooks/check.sh` }],
        },
        { matcher: "Write", hooks: [{ type: "command", command: "./scripts/lint.sh --fix" }] },
        { matcher: "Read", hooks: [{ type: "command", command: ".claude/hooks/guard.sh" }] },
        {
          matcher: "Grep",
          hooks: [{ type: "command", command: "cat >/dev/null && bash -e scripts/check.sh" }],
        },
        { matcher: "Bash", hooks: [{ type: "command", command: "npx eslint src/" }] },
        {
          matcher: "Glob",
          hooks: [{ type: "command", command: "bash -c 'cd src/ && make lint'" }],
        },
        {
          matcher: "WebFetch",
          hooks: [{ type: "command", command: "bash -lc 'cd src/ && make lint'" }],
        },
        { matcher: "LS", hooks: [{ type: "command", command: `node -e "require('./x')"` }] },
        { matcher: "Task", hooks: [{ type: "command", command: "pnpm lint &> logs/lint.txt" }] },
      ],
    });
    await hooks.change({ kind: "enabled", enabled: true });
    const { rows } = await hooks.view();
    expect(rows.map((row) => row.hook.notRun)).toEqual([
      "working-copy-file",
      "working-copy-file",
      "working-copy-file",
      "working-copy-file",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  // The approved plan: the list shows "each file it names with a
  // fingerprint and a way to read it".
  it("reads a listed hook's file as its source holds it, then as its kept copy once the source changed", async () => {
    const guard = script("guard.sh", BULK_DELETE_GUARD);
    const hooks = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: guard }] }],
    });
    await turnOnFirst(hooks);
    const [row] = (await hooks.view()).rows;
    const sha = row?.hook.files[0]?.sha256 ?? "";
    const id = row?.hook.id ?? "";
    expect(await hooks.file(id, sha)).toEqual({
      text: `#!/bin/sh\n${BULK_DELETE_GUARD}\n`,
      binary: false,
    });
    script("guard.sh", "exit 0");
    expect(await hooks.file(id, sha)).toEqual({
      text: `#!/bin/sh\n${BULK_DELETE_GUARD}\n`,
      binary: false,
    });
    expect(await hooks.file(id, "0".repeat(64))).toBeNull();
  });

  it("stops a Pi shell call it denies, reading Claude Code's names, and lets another through", async () => {
    const guard = script("guard.sh", BULK_DELETE_GUARD);
    const hooks = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: guard }] }],
    });
    await turnOnFirst(hooks);
    const stopped = await beforeCall(crewHooks(hooks), "pi", work, "bash", {
      command: "rm -rf build",
    });
    expect(stopped.stop?.answer).toBe("deny");
    expect(stopped.stop?.words).toContain("no bulk deletes");
    const passed = await beforeCall(crewHooks(hooks), "pi", work, "bash", { command: "ls" });
    expect(passed.stop).toBeUndefined();
    // Its matcher names Bash: a file read is not its call.
    const read = await beforeCall(crewHooks(hooks), "pi", work, "read", { path: "rm -rf" });
    expect(read.stop).toBeUndefined();
  });

  it("runs in the working copy with CLAUDE_PROJECT_DIR naming it", async () => {
    const where = script("where.sh", 'echo "$(pwd -P)|$CLAUDE_PROJECT_DIR" >&2; exit 2');
    const hooks = store({
      PreToolUse: [{ matcher: "", hooks: [{ type: "command", command: where }] }],
    });
    await turnOnFirst(hooks);
    const ran = await beforeCall(crewHooks(hooks), "claude", work, "Read", { file_path: "a" });
    const real = realpathSync(work);
    expect(ran.stop?.words).toContain(`${real}|${work}`);
  });

  it("holds a call its hook asks about, and stops a JSON deny", async () => {
    const ask = script(
      "ask.sh",
      `cat >/dev/null; echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"deploys need a person"}}'`,
    );
    const hooks = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: ask }] }],
    });
    await turnOnFirst(hooks);
    const asked = await beforeCall(crewHooks(hooks), "claude", work, "Bash", { command: "deploy" });
    expect(asked.stop).toMatchObject({ answer: "ask" });
    expect(asked.stop?.words).toContain("deploys need a person");

    const deny = script(
      "deny.sh",
      `cat >/dev/null; echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"no force pushes"}}'`,
    );
    const denying = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: deny }] }],
    });
    await turnOnFirst(denying);
    const denied = await beforeCall(crewHooks(denying), "claude", work, "Bash", {
      command: "git push --force",
    });
    expect(denied.stop?.answer).toBe("deny");
    expect(denied.stop?.words).toContain("no force pushes");
  });

  it("stops the call when its hook runs past its time limit", async () => {
    const slow = script("slow.sh", "sleep 5");
    const hooks = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: slow, timeout: 1 }] }],
    });
    await turnOnFirst(hooks);
    const started = Date.now();
    const ran = await beforeCall(crewHooks(hooks), "claude", work, "Bash", { command: "ls" });
    expect(ran.stop?.answer).toBe("deny");
    expect(ran.stop?.words).toContain("time limit");
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it("stops the call when its approved copy is not kept where it runs", async () => {
    const guard = script("guard.sh", "exit 0");
    const hooks = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: guard }] }],
    });
    await turnOnFirst(hooks);
    const elsewhere: CrewHooks = {
      ...crewHooks(hooks),
      context: { copies: join(root, "none"), owner: "t" },
    };
    const ran = await beforeCall(elsewhere, "claude", work, "Bash", { command: "ls" });
    expect(ran.stop?.answer).toBe("deny");
    expect(ran.stop?.words).toContain("guard.sh");
  });

  it("runs the approved copy after its source changed, and shows Changed until turned on again", async () => {
    const guard = script("guard.sh", BULK_DELETE_GUARD);
    const hooks = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: guard }] }],
    });
    await turnOnFirst(hooks);
    // The source now lets every call through.
    script("guard.sh", "exit 0");
    const [row] = (await hooks.view()).rows;
    expect(row?.state).toBe("changed");
    expect(row?.approved?.files[0]?.sha256).not.toBe(row?.hook.files[0]?.sha256);
    const kept = await beforeCall(crewHooks(hooks), "pi", work, "bash", {
      command: "rm -rf build",
    });
    expect(kept.stop?.answer).toBe("deny");
    // Turned on again as now shown, the new copy decides.
    if (!row) throw new Error("no row");
    await hooks.change({ kind: "on", id: row.hook.id, fingerprint: row.hook.fingerprint });
    expect((await hooks.view()).rows[0]?.state).toBe("on");
    const now = await beforeCall(crewHooks(hooks), "pi", work, "bash", { command: "rm -rf build" });
    expect(now.stop).toBeUndefined();
  });

  it("refuses a Turn on for a hook that changed since it was shown", async () => {
    const guard = script("guard.sh", "exit 0");
    const hooks = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: guard }] }],
    });
    await hooks.change({ kind: "enabled", enabled: true });
    const [row] = (await hooks.view()).rows;
    script("guard.sh", "exit 2");
    if (!row) throw new Error("no row");
    await expect(
      hooks.change({ kind: "on", id: row.hook.id, fingerprint: row.hook.fingerprint }),
    ).rejects.toBeInstanceOf(HooksRefused);
    expect(saved.approved).toEqual([]);
  });

  it("runs none while Hooks is off, and keeps what was turned on", async () => {
    const guard = script("guard.sh", BULK_DELETE_GUARD);
    const hooks = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: guard }] }],
    });
    await turnOnFirst(hooks);
    await hooks.change({ kind: "enabled", enabled: false });
    expect(hooks.runsFor(null)).toEqual([]);
    expect(hooks.setFiles()).toEqual([]);
    await hooks.change({ kind: "enabled", enabled: true });
    expect(hooks.runsFor(null)).toHaveLength(1);
    expect(hooks.setFiles().map((file) => file.path)).toEqual([
      `.infinitary-hooks/${saved.approved[0]?.files[0]?.sha256}/guard.sh`,
    ]);
  });

  it("fails a call's result after it ran when an after-call hook exits 2", async () => {
    const check = script(
      "check.sh",
      'cat >/dev/null; echo "type check failed: 3 errors" >&2; exit 2',
    );
    const hooks = store({
      PostToolUse: [{ matcher: "Edit|Write", hooks: [{ type: "command", command: check }] }],
    });
    await turnOnFirst(hooks);
    const after = await afterCall(
      crewHooks(hooks),
      "pi",
      work,
      "edit",
      { path: "a.ts", oldText: "a", newText: "b" },
      { content: [] },
    );
    expect(after.fail?.words).toContain("type check failed: 3 errors");
  });

  it("drops a turned-off hook's copy", async () => {
    const guard = script("guard.sh", "exit 0");
    const hooks = store({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: guard }] }],
    });
    await turnOnFirst(hooks);
    const sha = saved.approved[0]?.files[0]?.sha256 ?? "";
    expect(existsSync(join(hooks.copies(), sha, "guard.sh"))).toBe(true);
    await hooks.change({ kind: "off", id: saved.approved[0]?.id ?? "" });
    expect(existsSync(join(hooks.copies(), sha))).toBe(false);
  });
});
