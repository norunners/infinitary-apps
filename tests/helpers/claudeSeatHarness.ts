import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { type ResolveClaudeSettings, resolveSettings } from "../../src/core/claude/claudeAccess";
import type { ClaudeRateLimit } from "../../src/core/claude/claudeEvents";
import { locateClaudeTranscript } from "../../src/core/claude/claudeTranscript";
import { createClaudeSessionFactory } from "../../src/core/claude/session";
import { TICK_PERIOD_MS } from "../../src/core/orchestrator/ticker";
import { appPathsFor } from "../../src/core/paths";
import type { ModelSession, SessionFactory } from "../../src/core/session/session";
import { SessionRecordStore } from "../../src/core/storage/sessionRecordStore";
import { sdkBundledClaudeClient, writeMockClaudeClient } from "../e2e/mockClaudeClient";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  type StubRequest,
  writeAnthropicToolUse,
} from "./anthropicDialect";
import { entriesOf } from "./claudeQueue";
import { scratchDir } from "./scratchDirs";
import type { ScriptedArgs, ScriptedCall } from "./scriptedCalls";
import { type SeatTestSpec, seatSpec } from "./seatSession";

/**
 * The Claude seat's hermetic harness (W1 S6), shared by the seat's
 * integration test and the recording of the Claude-served replay fixture
 * (W1 S11): the SDK's own co-released client, boxed by the e2e stub
 * (`tests/e2e/mockClaudeClient.ts` turn mode: a throwaway config dir, a
 * dummy subscription token, a Keychain shim), pointed at a local stub of the
 * Anthropic API whose answers each caller scripts. No credential is read, no
 * sign-in starts, nothing is billed, and nothing reaches the network.
 */

export function answerTool<N extends ScriptedCall["name"]>(
  request: StubRequest,
  res: ServerResponse,
  name: N,
  args: ScriptedArgs<N>,
): void {
  beginAnthropicStream(res, 42, request.n);
  writeAnthropicToolUse(res, 0, {
    id: `toolu_${request.n}`,
    name: `mcp__infinitary__${name}`,
    args,
  });
  finishAnthropicStream(res, "tool_use", 7);
}

export function answersTool(request: StubRequest): boolean {
  const last = [...(request.body.messages ?? [])].reverse().find((m) => m.role === "user");
  return JSON.stringify(last?.content ?? "").includes('"tool_result"');
}

export function afterLastToolCall(request: StubRequest): string {
  const messages = request.body.messages ?? [];
  const at = messages
    .map((m) => JSON.stringify(m.content))
    .findLastIndex((c) => c.includes('"tool_use"'));
  return JSON.stringify(messages.slice(at + 1));
}

const READ_EVERY_MS = 25;

/**
 * Resolves once the client's own transcript of a session carries a line the
 * predicate accepts: an order the client itself writes, never a clock.
 *
 * The client makes its project folder and transcript only when it first
 * writes, after the wait began, and then writes in bursts. So the wait reads
 * the transcript where `locateClaudeTranscript` finds it, again every few
 * milliseconds, until the line is there. A watch on the folders lost lines
 * both ways: one recursive watch on `projects` read a new transcript before
 * watching it on Linux under Node 24.21 (INF-802), and on macOS a folder's
 * watch goes live only a moment after it returns, so on a busy Mac the
 * client's first write landed before it and woke nothing (INF-857).
 */
export function clientRecords(
  b: Pick<ClaudeSeatBox, "configDir" | "cwd"> & Partial<Pick<ClaudeSeatBox, "onCleanup">>,
  sessionId: string,
  match: (entry: Record<string, unknown>) => boolean,
): Promise<void> {
  return clientTranscript(b, sessionId, (entries) => entries.some(match));
}

/** As `clientRecords`, for a fact about the transcript's entries taken together. */
export function clientTranscript(
  b: Pick<ClaudeSeatBox, "configDir" | "cwd"> & Partial<Pick<ClaudeSeatBox, "onCleanup">>,
  sessionId: string,
  holds: (entries: Record<string, unknown>[]) => boolean,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined;
    let done = false;
    const stop = () => {
      done = true;
      clearTimeout(timer);
    };
    const found = () => {
      const file = locateClaudeTranscript({ configDir: b.configDir, cwd: b.cwd, sessionId });
      if (!file) return false;
      return holds(entriesOf(readFileSync(file, "utf8")));
    };
    const look = () => {
      if (done) return;
      try {
        if (!found()) {
          timer = setTimeout(look, READ_EVERY_MS);
          return;
        }
      } catch (error) {
        stop();
        // A transcript that went missing means the box's home is gone: its
        // test has ended, and so has the wait.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") reject(error);
        return;
      }
      stop();
      resolve();
    };
    b.onCleanup?.(stop);
    look();
  });
}

/** The client queued this text: the order that proves a steer is in its hands. */
export function enqueued(text: string): (entry: Record<string, unknown>) => boolean {
  return (entry) =>
    entry.type === "queue-operation" && entry.operation === "enqueue" && entry.content === text;
}

export type ClaudeSeatBox = {
  home: string;
  cwd: string;
  configDir: string;
  env: NodeJS.ProcessEnv;
  store: SessionRecordStore;
  logs: string[];
  /** Claude's session factory over the box, as the agent holds it. */
  sessions: SessionFactory;
  /** Opens the seat preset through it, its record in the box's store. */
  factory: (spec: SeatTestSpec) => Promise<ModelSession>;
  readings: ClaudeRateLimit[];
  /** Each account a session reported running without permission bypass (`onBypassWithheld`). */
  withheld: string[];
  stub: string;
  /** Release a tool gate or watcher even when its test fails before releasing it. */
  onCleanup: (release: () => void) => void;
  /** Drain a raw protocol consumer before the box's directories can be removed. */
  drained: (work: Promise<void>) => void;
};

/** Every box's writers, until `seatBoxesFlushed` stops them and sees their stamps land. */
const boxedCleanups: (() => Promise<void>)[] = [];

/**
 * Stops all boxed clients (including ones a failed test stranded), drains
 * their consumers, then flushes sidecars and removes scratch homes and clients.
 */
export async function seatBoxesFlushed(): Promise<void> {
  await Promise.all(boxedCleanups.splice(0).map((cleanup) => cleanup()));
}

/** A Claude Code policy tier, in the settings reader's own shape. */
type Settings = NonNullable<Parameters<ResolveClaudeSettings>[0]["serverManagedSettings"]>;

/**
 * The SDK's own client started with a Claude Code policy tier through its
 * own `--managed-settings` flag, the way an administrator's managed settings
 * reach it.
 */
export function claudePolicyClient(policy: Settings): string {
  const path = join(scratchDir("infinitary-claude-policy-client-"), "claude");
  writeFileSync(
    path,
    `#!/bin/sh\nexec '${sdkBundledClaudeClient()}' --managed-settings '${JSON.stringify(policy)}' "$@"\n`,
  );
  chmodSync(path, 0o755);
  return path;
}

/**
 * The SDK's own client as a Claude organization's sign-in runs it: one that
 * applies the organization's server-managed policy from its own copy,
 * `remote-settings.json` in its configuration folder, at start.
 * `_CLAUDE_CODE_ASSUME_FIRST_PARTY_BASE_URL` has it take the local stub for
 * Anthropic's own address, which such a sign-in needs, and every outside
 * address goes to a closed local port, so its own fetch of the policy fails
 * and it keeps its copy (INF-12340's reproduction of #877). It also keeps a
 * copy of the limits its organization puts on the client's features
 * (`policy-limits.json`), none, as such a sign-in does after its first
 * start; without one the client waits up to 5 s for them at every start
 * (read from the SDK's 2.1.234 client). With `saves`, it
 * saves that policy as its copy as it starts, after the app's read, as its
 * first fetch does.
 */
export function claudeOrganizationClient(saves?: Settings): string {
  const path = join(scratchDir("infinitary-claude-organization-client-"), "claude");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      "export _CLAUDE_CODE_ASSUME_FIRST_PARTY_BASE_URL=1",
      "export HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 NO_PROXY=127.0.0.1,localhost",
      `printf '%s' '{"restrictions":{}}' > "$CLAUDE_CONFIG_DIR/policy-limits.json"`,
      ...(saves
        ? [`printf '%s' '${JSON.stringify(saves)}' > "$CLAUDE_CONFIG_DIR/remote-settings.json"`]
        : []),
      `exec '${sdkBundledClaudeClient()}' "$@"`,
      "",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return path;
}

/**
 * One throwaway HOME with the boxed client in it, and a seat factory over
 * it. The HOME doubles as the app's userData: the seat's record lands in
 * `appPathsFor(home).firstmateClaudeDir`. The boxed client is the SDK's own
 * unless `client` names another, such as the one the machine has installed.
 * A `policy` is the Claude Code policy both sides read: the client through
 * `claudePolicyClient`, and the app's settings reader as the organization's
 * server-managed settings, so the mode the session asks for follows it.
 */
export function claudeSeatBox(api: StubApi, client?: string, policy?: Settings): ClaudeSeatBox {
  if (policy && !client) client = claudePolicyClient(policy);
  const home = scratchDir("infinitary-claude-seat-home-");
  const stub = writeMockClaudeClient(home, {
    turns: {
      baseUrl: api.url,
      credential: "subscription",
      maxRetries: 0,
      ...(client ? { client } : {}),
    },
  });
  const cwd = join(home, "firstmate", "home");
  mkdirSync(cwd, { recursive: true });
  // What the app would read from the host, boxed: its HOME and the client.
  const env = { PATH: process.env.PATH ?? "", HOME: home, INFINITARY_CLAUDE_CLI: stub };
  const claudeDir = appPathsFor(home).firstmateClaudeDir;
  const store = new SessionRecordStore(claudeDir);
  const opened = new Set<ModelSession>();
  const opening = new Set<Promise<ModelSession>>();
  const upkeep = new Set<(now: number) => void>();
  const releases: (() => void)[] = [];
  const drains: Promise<void>[] = [];
  let cleaning = false;
  boxedCleanups.push(async () => {
    cleaning = true;
    for (const release of releases) release();
    await Promise.allSettled(opening);
    // Abort releases even an unanswered inference. The host clock's own
    // hygiene then stops any attachment still alive after its input ends.
    await Promise.all([...opened].map((session) => session.abort("The seat test has ended.")));
    for (const session of opened) session.dispose();
    for (const tick of upkeep) tick(Date.now() + TICK_PERIOD_MS);
    await Promise.all([...opened].map((session) => session.closed()));
    await Promise.all(drains);
    await store.flushed();
    rmSync(home, { recursive: true, force: true });
  });
  const readings: ClaudeRateLimit[] = [];
  const withheld: string[] = [];
  const logs: string[] = [];
  // The boxed client keeps its config (and so its transcripts) in HOME/.claude.
  const configDir = join(home, ".claude");
  const rawSessions = createClaudeSessionFactory({
    configDir,
    records: (recordDir) => {
      if (recordDir !== claudeDir) throw new Error(`the seat's record is not in ${recordDir}`);
      return store;
    },
    clock: {
      now: () => Date.now(),
      register: (_name, _period, tick) => {
        upkeep.add(tick);
        return () => upkeep.delete(tick);
      },
    },
    onRateLimit: (_accountId, reading) => readings.push(reading),
    onBypassWithheld: (accountId) => withheld.push(accountId),
    log: (line) => logs.push(line),
    env: () => env,
    ...(policy
      ? {
          resolveWorkSettings: (options) =>
            resolveSettings({ ...options, serverManagedSettings: policy }),
        }
      : {}),
  });
  const sessions: SessionFactory = {
    backend: rawSessions.backend,
    controlProfile: rawSessions.controlProfile,
    open: async (spec) => {
      if (cleaning) throw new Error("The Claude seat box has closed.");
      const pending = rawSessions.open(spec);
      opening.add(pending);
      let session: ModelSession;
      try {
        session = await pending;
      } finally {
        opening.delete(pending);
      }
      opened.add(session);
      if (cleaning) {
        session.dispose();
        await session.closed();
        throw new Error("The Claude seat box has closed.");
      }
      return session;
    },
  };
  const factory = (spec: SeatTestSpec) => sessions.open(seatSpec({ ...spec, claudeDir }));
  return {
    home,
    cwd,
    configDir,
    env,
    store,
    logs,
    sessions,
    factory,
    readings,
    withheld,
    stub,
    onCleanup: (release) => {
      if (cleaning) release();
      else releases.push(release);
    },
    drained: (work) => drains.push(work),
  };
}
