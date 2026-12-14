import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { appPathsFor } from "../paths";
import { LOCAL_MACHINE_ID, type ModelSession, type SessionEvent } from "../session/session";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import { CLAUDE_MODEL_PROVIDER } from "./claudeQueryCore";
import { defaultClaudeConfigDir } from "./claudeQuota";
import { createClaudeSessionFactory } from "./session";

/**
 * A crewmate's Claude client let go while it waits and reattached at its
 * next message, on this machine's own Claude login (docs/claude-client.md,
 * "A waiting client lets go"): the captain asked for live proof that the
 * reopen disrupts nothing, prompt caching included, before the change is
 * done. It runs the production factory unchanged - the installed client,
 * the default login, the crewmates' model, a crewmate's own prompt and
 * tools with callbacks that only answer - against Anthropic.
 *
 * OPT-IN ONLY (`INFINITARY_CLAUDE_REATTACH_LIVE=1`), never in CI: it spends
 * about a dozen turns of the person's plan and waits past the 5-minute
 * let-go. It never starts a sign-in. `INFINITARY_CLAUDE_REATTACH_OUT` names
 * a file for the readings. The hermetic twin is
 * `claudeIdleReattach.integration.test.ts`.
 */

const LIVE = process.env.INFINITARY_CLAUDE_REATTACH_LIVE === "1";
const OUT = process.env.INFINITARY_CLAUDE_REATTACH_OUT;
/** Past the app's 5-minute let-go, well inside the client's one-hour cache marks. */
const WAIT_MS = 6 * 60 * 1000;
const MODEL = "claude-opus-5-5";
const CODE_WORD = "TEAL-HINGE";
vi.setConfig({ testTimeout: 20 * 60 * 1000 });

type Usage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };

function log(line: string): void {
  console.log(`[live] ${line}`);
  if (OUT) writeFileSync(OUT, `${line}\n`, { flag: "a" });
}

/** The Claude client processes this test process started, with their resident memory. */
function clientProcesses(): { pid: number; rssKiB: number }[] {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((cells) => cells.length >= 4)
    .map(([pid, ppid, rss, ...comm]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      rssKiB: Number(rss),
      comm: comm.join(" "),
    }));
  const mine = new Set([process.pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of rows)
      if (mine.has(row.ppid) && !mine.has(row.pid)) {
        mine.add(row.pid);
        grew = true;
      }
  }
  return rows
    .filter((row) => mine.has(row.pid) && row.pid !== process.pid && /claude/i.test(row.comm))
    .map(({ pid, rssKiB }) => ({ pid, rssKiB }));
}

/** Runs one prompt and returns what the session said during it. */
async function turn(session: ModelSession, events: SessionEvent[], text: string) {
  const from = events.length;
  const started = Date.now();
  await session.prompt(text);
  const mine = events.slice(from);
  const failed = mine.filter((event) => event.type === "turn_failed");
  expect(failed).toEqual([]);
  const usage = mine.findLast((event) => event.type === "turn_end") as
    | { usage?: Usage }
    | undefined;
  const said = mine
    .filter((event) => event.type === "assistant_delta")
    .map((event) => (event as { text: string }).text)
    .join("");
  const tools = mine
    .filter((event) => event.type === "tool_end")
    .map((event) => event as { toolName: string; isError: boolean });
  const requests = mine.filter((event) => event.type === "request_started").length;
  return { usage: usage?.usage ?? {}, said, tools, requests, ms: Date.now() - started };
}

/**
 * A turn whose usage is one request's: no tool ran and the client made one
 * model request, so its counters can be compared with another such turn's.
 */
async function textTurn(session: ModelSession, events: SessionEvent[], text: string) {
  const result = await turn(session, events, text);
  expect(result.tools).toEqual([]);
  expect(result.requests).toBe(1);
  return result;
}

/** Everything one request sent, cached or not. */
function context(usage: Usage): number {
  return (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
}

/**
 * About `tokens` tokens no request has sent before: a fresh tag, then
 * common words, each one token with its space.
 */
function filler(tokens: number): string {
  const words = ["amber", "basin", "cedar", "delta", "ember", "fjord", "grove", "harbor"];
  const tag = randomBytes(8).toString("hex");
  const body = Array.from({ length: tokens }, (_, i) => words[(i * 5 + (i >> 3)) % 8]);
  return `Filler ${tag}, only to pad this request; ignore it: ${body.join(" ")}`;
}

function cached({ usage, requests }: { usage: Usage; requests: number }): string {
  return `requests ${requests}, input ${usage.input ?? 0}, cache read ${usage.cacheRead ?? 0}, cache write ${usage.cacheWrite ?? 0}, output ${usage.output ?? 0}`;
}

describe.runIf(LIVE)("a crewmate's Claude client let go while it waits, on this login", () => {
  it("reattaches with its conversation, cache, files, folder and background work intact", async () => {
    const home = scratchDir("infinitary-claude-reattach-live-");
    const folder = join(home, "worktree");
    mkdirSync(folder, { recursive: true });
    const cwd = realpathSync(folder);
    writeFileSync(join(cwd, "notes.txt"), "hatch: port\nrivets: 40\n");
    const configDir = defaultClaudeConfigDir();
    const stores: SessionRecordStore[] = [];
    const factory = createClaudeSessionFactory({
      configDir,
      records: (dir) => {
        const store = new SessionRecordStore(dir);
        stores.push(store);
        return store;
      },
      clock: { now: () => Date.now(), register: () => () => {} },
      // The client keeps its own scratch, which it never removes, in
      // /tmp/claude-<uid> unless CLAUDE_CODE_TMPDIR names a folder.
      env: () => hostEnv({ CLAUDE_CODE_TMPDIR: join(home, "claude-code-tmp") }),
    });
    const crewmate = (folder: string) =>
      crewmateSessionSpec(
        appPathsFor(scratchDir("infinitary-claude-reattach-live-app-")),
        {
          ...crewmateToolDelegate(),
          machineId: LOCAL_MACHINE_ID,
          cwd: folder,
          model: { provider: CLAUDE_MODEL_PROVIDER, id: MODEL },
        },
        { backend: "claude", accountId: "live" },
      );
    const spec = crewmate(cwd);
    /** How many entries the app's copy of the session's record holds. */
    const recorded = (id: string) =>
      stores.reduce((most, store) => Math.max(most, store.entries(id).length), 0);
    const session = await factory.open(spec);
    const events: SessionEvent[] = [];
    session.subscribe((event) => events.push(event));
    const control = { session: undefined as ModelSession | undefined };
    try {
      log(`client ${MODEL}, session ${session.sessionId}`);
      const setUp = await turn(
        session,
        events,
        `Remember the code word ${CODE_WORD}. Read notes.txt with your Read tool, then run \`mkdir -p sub && cd sub && pwd\` in your shell. Answer with one line.`,
      );
      expect(setUp.tools.map((tool) => tool.toolName)).toEqual(
        expect.arrayContaining(["Read", "Bash"]),
      );

      const background = await turn(
        session,
        events,
        "Start `sleep 20` as a background command (run_in_background), then answer with the word started.",
      );
      expect(background.tools.some((tool) => tool.toolName === "Bash")).toBe(true);
      const backgroundCounts = events
        .filter((event) => event.type === "background_work_changed")
        .map((event) => (event as { count?: number }).count);
      log(`background work counts the client reported: ${JSON.stringify(backgroundCounts)}`);
      expect(backgroundCounts.some((count) => (count ?? 0) > 0)).toBe(true);
      await expect
        .poll(
          () =>
            (
              events.findLast((event) => event.type === "background_work_changed") as
                | { count?: number }
                | undefined
            )?.count,
          { timeout: 90_000, interval: 1_000 },
        )
        .toBe(0);
      // The finished command can wake the client for a turn of its own; the
      // measured turn starts after it, so its usage is its own request's.
      const open = (type: string) => events.filter((event) => event.type === type).length;
      await expect
        .poll(() => open("continuation_started") - open("continuation_ended"), {
          timeout: 120_000,
          interval: 1_000,
        })
        .toBe(0);

      const kept = await textTurn(session, events, "Answer with exactly: ready.");
      log(`kept client, text-only turn (${kept.ms} ms): ${cached(kept)}`);

      const before = clientProcesses();
      log(
        `client processes before letting go: ${before.length}, ${before.reduce((sum, row) => sum + row.rssKiB, 0)} KiB resident`,
      );
      const sessionId = session.sessionId;
      await session.detach();
      const copiedAtLetGo = recorded(sessionId);
      const after = clientProcesses();
      log(
        `client processes after letting go: ${after.length}, ${after.reduce((sum, row) => sum + row.rssKiB, 0)} KiB resident`,
      );
      expect(before.length).toBeGreaterThan(0);
      expect(after).toEqual([]);

      log(`waiting ${WAIT_MS / 60_000} minutes`);
      await new Promise((resolve) => setTimeout(resolve, WAIT_MS));

      const reattached = await textTurn(
        session,
        events,
        "What is the code word I gave you? Answer with the word alone.",
      );
      log(
        `reattached client, text-only turn (${reattached.ms} ms): ${cached(reattached)}; said: ${reattached.said.trim()}`,
      );
      expect(session.sessionId).toBe(sessionId);
      expect(reattached.said).toContain(CODE_WORD);
      // Everything the kept request sent, cached or not, is the history the
      // reattached request must read back from the cache; what it writes is
      // only the newest exchange.
      const keptContext = context(kept.usage);
      expect(reattached.usage.cacheRead ?? 0).toBeGreaterThanOrEqual(keptContext * 0.95);
      expect((reattached.usage.cacheWrite ?? 0) + (reattached.usage.input ?? 0)).toBeLessThan(
        keptContext * 0.1,
      );
      log(
        `app's record copy: ${copiedAtLetGo} entries at the let-go, ${recorded(sessionId)} after the reattached turn`,
      );
      expect(recorded(sessionId)).toBeGreaterThan(copiedAtLetGo);

      const where = await turn(
        session,
        events,
        "Run `pwd > where.txt` in your shell, then answer with the word done.",
      );
      expect(where.tools.some((tool) => tool.toolName === "Bash")).toBe(true);
      log(`where.txt in sub: ${existsSync(join(cwd, "sub", "where.txt"))}`);
      expect(readFileSync(join(cwd, "sub", "where.txt"), "utf8").trim()).toBe(join(cwd, "sub"));

      // The next prompt after the restore: the shell must still be in the
      // subfolder, not reset to the working copy.
      const edit = await turn(
        session,
        events,
        `First run \`pwd > again.txt\` in your shell. Then, without reading it again, use your Edit tool to change "rivets: 40" to "rivets: 41" in ${join(cwd, "notes.txt")}. Answer with the word edited.`,
      );
      log(`again.txt in sub: ${existsSync(join(cwd, "sub", "again.txt"))}`);
      expect(readFileSync(join(cwd, "sub", "again.txt"), "utf8").trim()).toBe(join(cwd, "sub"));
      log(`edit turn tools: ${JSON.stringify(edit.tools)}`);
      expect(edit.tools.map((tool) => tool.toolName)).not.toContain("Read");
      expect(edit.tools).toContainEqual(
        expect.objectContaining({ toolName: "Edit", isError: false }),
      );
      expect(readFileSync(join(cwd, "notes.txt"), "utf8")).toContain("rivets: 41");

      // The control opens once the reattached client is gone: a crewmate
      // starting over in another working copy, its first message padded
      // with words never sent before to at least the reattached request's
      // size. A request that size which nothing cached writes most of it;
      // the reattached one read it back instead.
      session.dispose();
      await session.closed();
      const elsewhere = join(home, "elsewhere");
      mkdirSync(elsewhere, { recursive: true });
      control.session = await factory.open(crewmate(realpathSync(elsewhere)));
      const controlEvents: SessionEvent[] = [];
      control.session.subscribe((event) => controlEvents.push(event));
      const fresh = await textTurn(
        control.session,
        controlEvents,
        `${filler(keptContext)}\n\nAnswer with exactly: ready.`,
      );
      log(`fresh conversation, first text-only turn (control): ${cached(fresh)}`);
      expect(control.session.sessionId).not.toBe(sessionId);
      const freshContext = context(fresh.usage);
      expect(freshContext).toBeGreaterThanOrEqual(context(reattached.usage) * 0.9);
      // The filler alone is at least half of it, and only the client's shared
      // opening (its tools, at most) can come from the cache.
      expect(fresh.usage.cacheWrite ?? 0).toBeGreaterThan(freshContext * 0.4);
      expect(fresh.usage.cacheRead ?? 0).toBeLessThan(freshContext * 0.6);
    } finally {
      session.dispose();
      await session.closed();
      control.session?.dispose();
      await control.session?.closed();
      // The client keeps each conversation's transcript under the login's
      // projects folder, named for the working copy: only this run's goes.
      const projects = join(configDir, "projects");
      const token = basename(home);
      for (const name of existsSync(projects) ? readdirSync(projects) : [])
        if (name.includes(token)) rmSync(join(projects, name), { recursive: true, force: true });
    }
  });
});
