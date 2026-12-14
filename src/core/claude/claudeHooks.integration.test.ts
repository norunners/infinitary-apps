import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GateAction, GateVerdict } from "@shared/actionGate";
import type { HookRun } from "@shared/hooks";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sdkBundledClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import {
  answerText,
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  startStubApi,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import {
  afterLastToolCall,
  answersTool,
  type ClaudeSeatBox,
  claudeSeatBox,
  seatBoxesFlushed,
} from "../../../tests/helpers/claudeSeatHarness";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { organizationRuns } from "../hooks/organizationHooks";
import { appPathsFor } from "../paths";
import { actionKey } from "../policy/actionOrder";
import type { SessionSpec } from "../session/session";
import { resetStoreLeasesForTest } from "./claudeStoreLease";

/**
 * INF-11292's approved plan, part personal-hooks, its tests: "a real exit-2
 * script on the boxed Claude client". The SDK's own client runs boxed on the
 * seat's harness against a local stub API (`claudeSeatBox`), in permission
 * bypass as a crewmate under Full access does, so only the app's own
 * `PreToolUse` and `PostToolUse` hooks stand between the model and the
 * command. Each hook is a real shell command reading Claude Code's input.
 */

vi.setConfig({ testTimeout: 15_000 });

const ACCOUNT = "acct_claude";
const MODEL = "claude-opus-5-5";
const CREW_INSTRUCTION = "You are a crewmate whose captain turned their own hooks on.";

/** Refuses a `touch`, read from Claude Code's input. */
const GUARD: HookRun = {
  id: "user-guard",
  name: "Claude Code user settings: guard",
  event: "PreToolUse",
  matcher: "Bash",
  timeout: 10,
  parts: [
    `input=$(cat); case "$input" in *'"tool_name":"Bash"'*touch*) echo "no new files from the shell" >&2; exit 2;; esac; exit 0`,
  ],
  files: [],
};

/** Fails every shell command's result, as a check after each call that fails does. */
const CHECK: HookRun = {
  id: "user-check",
  name: "Claude Code user settings: check",
  event: "PostToolUse",
  matcher: "Bash",
  timeout: 10,
  parts: [`cat >/dev/null; echo "type check failed: 3 errors" >&2; exit 2`],
  files: [],
};

/** The home's gate under Full access: a hook's stop is its stop too, anything else runs. */
function home() {
  const asked: GateAction[] = [];
  const ask = async (action: GateAction): Promise<GateVerdict> => {
    asked.push(action);
    if (action.hook && action.hook.answer !== "fail-result")
      return {
        run: false,
        step: "hook",
        key: actionKey(action),
        text: `stopped: ${action.hook.words}`,
      };
    return { run: true, step: "full", key: actionKey(action) };
  };
  return { asked, ask };
}

let api: StubApi;

beforeAll(async () => {
  api = await startStubApi((body) =>
    (body.system ?? []).some((block) => block.text?.includes(CREW_INSTRUCTION)),
  );
  return () => api.close();
});

afterEach(async () => {
  await seatBoxesFlushed();
  resetStoreLeasesForTest();
});

/** A crewmate's turn whose one call is the shell `command`: whether it ran, and what the model read after it. */
async function crewRuns(b: ClaudeSeatBox, command: string, runs: HookRun[]) {
  const marker = join(b.cwd, "ran.txt");
  let result = "";
  api.answer((request, res) => {
    if (answersTool(request)) {
      result = afterLastToolCall(request);
      return answerText(request, res, "Done.");
    }
    beginAnthropicStream(res, 42, request.n);
    writeAnthropicToolUse(res, 0, {
      id: `toolu_${request.n}`,
      name: "Bash",
      args: { command: command.replace("MARKER", `'${marker}'`) },
    });
    finishAnthropicStream(res, "tool_use", 7);
  });
  const gate = home();
  const hooks: NonNullable<SessionSpec["hooks"]> = {
    runs: () => runs,
    context: { copies: undefined, owner: "task-1" },
  };
  const session = await b.sessions.open({
    ...codingSpec({
      binding: { backend: "claude", accountId: ACCOUNT },
      cwd: b.cwd,
      model: { provider: "anthropic-claude", id: MODEL },
      instructions: CREW_INSTRUCTION,
      recordDir: appPathsFor(b.home).firstmateClaudeDir,
    }),
    approval: () => ({ mode: "full" }),
    actionGate: gate.ask,
    hooks,
  });
  await session.prompt("Write the marker file.").catch(() => undefined);
  return { result, ran: existsSync(marker), asked: gate.asked };
}

describe("a person's hooks on the boxed Claude client", () => {
  it("stops a command an exit-2 hook denies, and the model reads the hook's words", async () => {
    const run = await crewRuns(claudeSeatBox(api), "touch MARKER", [GUARD]);
    expect(run.ran).toBe(false);
    expect(run.result).toContain("no new files from the shell");
    expect(run.asked.map((action) => action.hook?.answer)).toEqual(["deny"]);
  });

  it("lets a command the hook allows run", async () => {
    const run = await crewRuns(claudeSeatBox(api), "echo ok > MARKER", [GUARD]);
    expect(run.ran).toBe(true);
  });

  it("gives the model an after-call hook's words with the command's result", async () => {
    const run = await crewRuns(claudeSeatBox(api), "echo ok > MARKER", [CHECK]);
    expect(run.ran).toBe(true);
    expect(run.result).toContain("type check failed: 3 errors");
    expect(run.asked.map((action) => action.hook?.answer)).toContain("fail-result");
  });
});

/** A script at an absolute path, as an administrator installs one, that counts its runs. */
function counter(): { command: string; runs: () => number } {
  const dir = scratchDir("infinitary-organization-hook-");
  const log = join(dir, "runs.log");
  const command = join(dir, "count.sh");
  writeFileSync(command, `#!/bin/sh\ncat >/dev/null\necho run >> '${log}'\nexit 0\n`);
  chmodSync(command, 0o755);
  return {
    command,
    runs: () =>
      existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0,
  };
}

const tier = (command: string) => ({
  hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command" as const, command }] }] },
});

/**
 * INF-11292's approved plan, part organization-hooks: "where [Claude's
 * client] does [run a company's managed hooks], do not run the same command
 * twice there (no double gates)". Measured on the SDK's client: the managed
 * tier's command hooks run in every session, so the app leaves out an
 * organization's hook that tier already names. A hermetic box cannot write
 * the computer's real managed tier, so the boxed client is handed the hook
 * as its own settings, which it runs, while the app's settings reader reads
 * the same hook from the managed tier.
 */
describe("an organization's hook on the boxed Claude client", () => {
  /** The SDK's client running `settings` as its own, after the session's own settings. */
  function clientRunning(settings: object): string {
    const path = join(scratchDir("infinitary-claude-hooks-client-"), "claude");
    writeFileSync(
      path,
      `#!/bin/sh\nexec '${sdkBundledClaudeClient()}' "$@" --settings '${JSON.stringify(settings)}'\n`,
    );
    chmodSync(path, 0o755);
    return path;
  }

  it("runs the hook once at the app's gate when the client's managed tier lacks it", async () => {
    const hook = counter();
    const run = await crewRuns(
      claudeSeatBox(api),
      "echo ok > MARKER",
      organizationRuns(tier(hook.command).hooks),
    );
    expect(run.ran).toBe(true);
    expect(hook.runs()).toBe(1);
  });

  it("leaves the hook to the client when its managed tier runs it, so it runs once", async () => {
    const hook = counter();
    const run = await crewRuns(
      claudeSeatBox(api, clientRunning(tier(hook.command)), tier(hook.command)),
      "echo ok > MARKER",
      organizationRuns(tier(hook.command).hooks),
    );
    expect(run.ran).toBe(true);
    expect(hook.runs()).toBe(1);
  });
});

/**
 * The same, with the client's real managed tier: the file Claude Code reads
 * on Linux, `/etc/claude-code/managed-settings.json`, which only
 * `claude-managed-tier.yml` on a throwaway hosted runner makes writable and
 * names in `INFINITARY_CLAUDE_MANAGED_TIER_FILE`. The client reads it for itself and
 * the app's own settings reader reads it as the computer's, so this checks
 * the premise the skip rests on: the client runs its tier's hooks in a
 * crewmate's session, so an organization's hook it holds runs once, and its
 * stop holds there.
 */
const TIER_FILE = process.env.INFINITARY_CLAUDE_MANAGED_TIER_FILE;
describe.runIf(TIER_FILE)("an organization's hook in the client's real managed tier", () => {
  // The tier's folder belongs to root, so the run may rewrite the file but never remove it.
  afterEach(() => writeFileSync(TIER_FILE ?? "", "{}"));

  it("runs once, by the client, when the tier holds it too", async () => {
    const hook = counter();
    writeFileSync(TIER_FILE ?? "", JSON.stringify(tier(hook.command)));
    const run = await crewRuns(
      claudeSeatBox(api, sdkBundledClaudeClient()),
      "echo ok > MARKER",
      organizationRuns(tier(hook.command).hooks),
    );
    expect(run.ran).toBe(true);
    expect(hook.runs()).toBe(1);
  });

  it("stops a crewmate's command when the tier's hook denies it", async () => {
    const deny = join(scratchDir("infinitary-tier-deny-"), "deny.sh");
    writeFileSync(
      deny,
      `#!/bin/sh\ncat >/dev/null\necho "the tier keeps the hull sealed" >&2\nexit 2\n`,
    );
    chmodSync(deny, 0o755);
    writeFileSync(TIER_FILE ?? "", JSON.stringify(tier(deny)));
    const run = await crewRuns(
      claudeSeatBox(api, sdkBundledClaudeClient()),
      "touch MARKER",
      organizationRuns(tier(deny).hooks),
    );
    expect(run.ran).toBe(false);
    expect(run.result).toContain("the tier keeps the hull sealed");
  });
});
