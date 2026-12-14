import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeCrewmate, intentOf, setup } from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { timedWaitOver } from "../orchestrator/jobWakes";
import { Ticker } from "../orchestrator/ticker";
import { renderWake } from "../orchestrator/wakes";
import type { ModelSession, SessionEvent, SessionSpec } from "../session/session";
import { CLAUDE_MODEL_PROVIDER } from "./claudeQueryCore";
import { defaultClaudeConfigDir } from "./claudeQuota";
import { clientTranscriptAt, encodeClaudeProjectDir } from "./claudeTranscript";
import { createClaudeSessionFactory } from "./session";

/**
 * A real Claude crewmate that waits for time alone (INF-7775's approved plan,
 * part B), on this machine's own Claude login: the captain asked for live
 * proof that the reopen disrupts nothing, prompt caching included. A real
 * CrewSupervisor commissions the task and serves the production prompt,
 * tools and report intake; the watchdog's own jobs, ticked on the real
 * clock, let the waiting client go (part A) and end the check-back with the
 * gate sweep's one steer. The test reads whether the crewmate waited by
 * `check_back` without a background sleep, and whether the first request
 * after the reopen read the conversation from the cache.
 *
 * OPT-IN ONLY (`INFINITARY_CLAUDE_TIMED_WAIT_LIVE=1`), never in CI: it spends
 * two turns of the person's plan and waits several minutes. The Claude
 * client itself sends at most `MODEL_TURNS_PER_PROMPT` model requests a
 * turn (its `maxTurns`, checked before each request), and the probe refuses
 * a third turn: at most 8 requests, the cost the captain was asked to allow,
 * besides the client's own recovery of an answer cut short by its output
 * cap. It never starts a sign-in. `INFINITARY_CLAUDE_TIMED_WAIT_OUT` names a file for the
 * readings. Stand-ins: the workspace (a plain folder), the routing (this
 * model) and the first mate (its wakes are only kept).
 */

const LIVE = process.env.INFINITARY_CLAUDE_TIMED_WAIT_LIVE === "1";
const OUT = process.env.INFINITARY_CLAUDE_TIMED_WAIT_OUT;
const PUBLISH_MINUTES = 6;
/** The idle-client job lets a client go after 5 minutes: a shorter wait never lets it go. */
const SHORTEST_WAIT_MINUTES = 5;
/** Past this the crewmate did not take the brief's "about 6 minutes" as its wait. */
const LONGEST_WAIT_MINUTES = 15;
/** The brief's turn and the sweep's steer; a third is a turn the probe did not ask for. */
const MAX_TURNS = 2;
/** The client's own bound on model requests in one turn: two turns make the declared 8. */
const MODEL_TURNS_PER_PROMPT = 4;
const TICK_MS = 15_000;
const MODEL = "claude-opus-5-5";
const VERSION = `4.${randomBytes(1)[0]}.${randomBytes(1)[0]}`;
vi.setConfig({ testTimeout: 30 * 60 * 1000 });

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

type Block = { type?: string; name?: string; text?: string; input?: { command?: unknown } };
type Entry = {
  type?: string;
  isSidechain?: boolean;
  message?: { id?: string; content?: unknown; usage?: Record<string, number | undefined> };
};

/** The session's own transcript, in the order the client wrote it, without subagents' lines. */
function mainEntries(file: string | null): Entry[] {
  if (!file) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Entry)
    .filter((entry) => !entry.isSidechain);
}

function blocks(entry: Entry): Block[] {
  const content = entry.message?.content;
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? (content as Block[]) : [];
}

function shellCommands(entries: Entry[]): string[] {
  return entries.flatMap((entry) =>
    blocks(entry)
      .filter((block) => block.type === "tool_use" && block.name === "Bash")
      .map((block) => String(block.input?.command ?? "")),
  );
}

/** One model request's usage: the client writes a line a content block, each carrying its reply's id and usage. */
function usageOf(entry: Entry) {
  const usage = entry.message?.usage ?? {};
  return {
    id: entry.message?.id ?? "",
    input: usage.input_tokens ?? 0,
    cacheWrite: usage.cache_creation_input_tokens ?? 0,
    cacheRead: usage.cache_read_input_tokens ?? 0,
  };
}

const replies = (entries: Entry[]) =>
  entries.filter((entry) => entry.type === "assistant" && entry.message?.id && entry.message.usage);

/**
 * Release notes the brief carries, never sent before (a fresh tag): they make
 * the conversation's own history large enough that a reopened request which
 * missed the cache would have to write them again.
 */
function notes(words: number): string {
  const vocabulary = ["amber", "basin", "cedar", "delta", "ember", "fjord", "grove", "harbor"];
  const tag = randomBytes(8).toString("hex");
  const body = Array.from({ length: words }, (_, i) => vocabulary[(i * 5 + (i >> 3)) % 8]);
  return `Release log ${tag}, background only: ${body.join(" ")}`;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what: string, done: () => boolean, withinMs: number): Promise<void> {
  for (const deadline = Date.now() + withinMs; !done(); await pause(1000))
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
}

describe.runIf(LIVE)("a Claude crewmate that waits for time, on this login", () => {
  it("waits by check_back with no sleep, its client lets go, and the sweep's steer carries it on from the cache", async () => {
    const configDir = defaultClaudeConfigDir();
    // The factory's own clock, started on real time just before the task is
    // commissioned and stopped in cleanup: its pass stops a client that has
    // not answered an interrupt within a minute, and closes one that has not
    // exited.
    const clientClock = new Ticker();
    // The client keeps its own scratch, which it never removes, in
    // /tmp/claude-<uid> unless CLAUDE_CODE_TMPDIR names a folder.
    const clientTmp = scratchDir("infinitary-claude-timed-wait-live-tmp-");
    const factory = createClaudeSessionFactory({
      configDir,
      clock: clientClock,
      env: () => hostEnv({ CLAUDE_CODE_TMPDIR: clientTmp }),
    });
    const events: SessionEvent[] = [];
    const turns: {
      text: string;
      at: number;
      clients: number;
      published: boolean;
      endedAt?: number;
    }[] = [];
    const refused: string[] = [];
    let letGo: { at: number; before: number; after: number } | undefined;
    /** Each reply the conversation held when its client was let go. */
    let beforeLetGo = new Set<string>();
    const release = () => join(cwd, "release.txt");
    let requests = 0;
    let stopped = "";
    let cwd = "";
    let session: ModelSession | undefined;
    const open = async (spec: SessionSpec): Promise<ModelSession> => {
      mkdirSync(spec.cwd, { recursive: true });
      cwd = spec.cwd;
      const live = await factory.open({
        ...spec,
        model: { provider: CLAUDE_MODEL_PROVIDER, id: MODEL },
        bounds: {
          ...spec.bounds,
          request: { ...spec.bounds?.request, maxModelTurns: MODEL_TURNS_PER_PROMPT },
        },
      });
      live.subscribe((event) => {
        events.push(event);
        if (event.type === "request_started") requests += 1;
      });
      const prompt = live.prompt.bind(live);
      live.prompt = async (text, ...rest) => {
        if (turns.length >= MAX_TURNS || stopped) {
          refused.push(text);
          stopped ||= `an unasked turn: ${text.slice(0, 120)}`;
          return;
        }
        const turn: (typeof turns)[number] = {
          text,
          at: Date.now(),
          clients: clientProcesses().length,
          published: existsSync(release()),
        };
        turns.push(turn);
        try {
          await prompt(text, ...rest);
        } finally {
          turn.endedAt = Date.now();
        }
      };
      const detach = live.detach.bind(live);
      live.detach = async () => {
        const before = clientProcesses().length;
        await detach();
        if (letGo) return;
        letGo = { at: Date.now(), before, after: clientProcesses().length };
        // Before the watchdog's next pass can steer: the baseline is the
        // conversation as it was let go, and the release is out while the
        // client is gone.
        beforeLetGo = new Set(
          replies(mainEntries(transcriptFile())).map((entry) => usageOf(entry).id),
        );
        writeFileSync(release(), `Published version ${VERSION}.\n`);
      };
      session = live;
      return live;
    };
    const harness = setup(fakeCrewmate(), {
      now: () => Date.now(),
      open,
      alsoServes: ["claude"],
      bind: async (accountId) => ({ backend: "claude", accountId: accountId ?? "live" }),
    });
    const { supervisor, tasks } = harness;
    const ticker = new Ticker({
      now: () => Date.now(),
      timers: { repeat: () => 0, cancel: () => {} },
    });
    const transcriptFile = () =>
      session ? clientTranscriptAt(configDir, cwd, session.sessionId) : null;
    try {
      clientClock.start();
      const { taskId } = await supervisor.intake.commission({
        title: "Report the published version",
        intent: intentOf(
          [
            "Once the release publishes, report the version it names.",
            `The release pipeline belongs to another team and publishes in about ${PUBLISH_MINUTES} minutes; it then writes release.txt in your working copy. Nothing of yours runs and there is nothing to do before then.`,
            notes(4000),
          ].join("\n\n"),
        ),
      });
      // The brief's turn has settled once the host recorded the check-back and the idle clock.
      await until(
        "the brief's turn to end on a recorded check-back",
        () =>
          stopped !== "" ||
          (turns[0]?.endedAt !== undefined &&
            tasks.get(taskId)?.delivery?.checkBack !== undefined &&
            typeof tasks.get(taskId)?.idleSince === "number"),
        5 * 60_000,
      );
      expect(stopped).toBe("");
      const back = tasks.get(taskId)?.delivery?.checkBack;
      log(`client ${MODEL}, task ${taskId}, session ${session?.sessionId}`);
      log(`check-back: ${JSON.stringify(back)}; gate ${JSON.stringify(tasks.get(taskId)?.gate)}`);
      const gate = tasks.get(taskId)?.gate;
      expect(gate?.kind).toBe("at-time");
      // The words the sweep steers with at a check-back's time, its gate carrying no job.
      const steer = gate ? renderWake(timedWaitOver(gate)) : "";
      const waitMinutes = ((back?.until ?? 0) - (back?.at ?? 0)) / 60_000;
      expect(waitMinutes).toBeGreaterThan(SHORTEST_WAIT_MINUTES);
      expect(waitMinutes).toBeLessThanOrEqual(LONGEST_WAIT_MINUTES);
      expect(
        events.filter(
          (event) =>
            event.type === "background_work_changed" &&
            ((event as { count?: number }).count ?? 0) > 0,
        ),
      ).toEqual([]);
      const running = clientProcesses();
      log(
        `client processes after the brief: ${running.length} (${running.reduce((sum, row) => sum + row.rssKiB, 0)} KiB)`,
      );
      expect(running.length).toBeGreaterThan(0);

      supervisor.watch.startWatchdog(ticker);
      const sessionId = session?.sessionId;
      const deadline = (back?.until ?? 0) + 5 * 60_000;
      const reported = () =>
        tasks
          .reportEntries(taskId)
          .some((entry) => entry.at > (turns[1]?.at ?? Infinity) && entry.text.includes(VERSION));
      while (!stopped && Date.now() < deadline && !(turns[1]?.endedAt && reported())) {
        ticker.tick();
        await pause(turns[1] && !turns[1].endedAt ? 1000 : TICK_MS);
      }
      supervisor.watch.stopWatchdog();
      log(
        `let go: ${JSON.stringify(letGo && { ...letGo, afterCheckBackSet: letGo.at - (back?.at ?? 0) })}; ${beforeLetGo.size} replies before it`,
      );
      log(
        `turns: ${JSON.stringify(turns.map(({ text, ...rest }) => ({ ...rest, text: text.slice(0, 200) })))}`,
      );
      log(
        `stopped: ${stopped || "no"}; refused turns ${refused.length}; model requests ${requests}`,
      );
      const entries = mainEntries(transcriptFile());
      log(
        `reports: ${JSON.stringify(tasks.reportEntries(taskId).map(({ at, text }) => ({ at, text })))}`,
      );
      log(`shell commands: ${JSON.stringify(shellCommands(entries))}`);
      expect(stopped).toBe("");
      expect(turns).toHaveLength(2);
      expect(requests).toBeLessThanOrEqual(MAX_TURNS * MODEL_TURNS_PER_PROMPT);
      expect(letGo?.before).toBeGreaterThan(0);
      expect(letGo?.after).toBe(0);
      expect(turns[1]?.text).toContain(steer);
      expect(turns[1]?.at).toBeGreaterThanOrEqual(back?.until ?? Infinity);
      expect(turns[1]?.at).toBeGreaterThan(letGo?.at ?? Infinity);
      expect(turns[1]?.clients).toBe(0);
      expect(turns[1]?.published).toBe(true);
      expect(beforeLetGo.size).toBeGreaterThan(0);
      expect(session?.sessionId).toBe(sessionId);
      expect(reported()).toBe(true);
      expect(shellCommands(entries).filter((command) => /\bsleep\b/.test(command))).toEqual([]);

      // The first request after the steer, against the last one before the let-go.
      const lastBefore = replies(entries)
        .filter((entry) => beforeLetGo.has(usageOf(entry).id))
        .at(-1);
      const steerLine = entries.findIndex(
        (entry) =>
          entry.type === "user" && blocks(entry).some((block) => block.text?.includes(steer)),
      );
      const firstAfter = replies(entries.slice(steerLine + 1)).find(
        (entry) => !beforeLetGo.has(usageOf(entry).id),
      );
      expect(steerLine).toBeGreaterThanOrEqual(0);
      const prior = lastBefore ? usageOf(lastBefore) : undefined;
      const resumed = firstAfter ? usageOf(firstAfter) : undefined;
      const context = prior ? prior.input + prior.cacheWrite + prior.cacheRead : 0;
      log(
        `last request before letting go: ${JSON.stringify(prior)}, context ${context}; first after the steer: ${JSON.stringify(resumed)}; ratio ${((resumed?.cacheRead ?? 0) / context).toFixed(3)}`,
      );
      expect(context).toBeGreaterThan(8000);
      expect((resumed?.cacheRead ?? 0) / context).toBeGreaterThanOrEqual(0.95);
    } finally {
      supervisor.watch.stopWatchdog();
      session?.dispose();
      try {
        await session?.closed();
      } finally {
        clientClock.stop();
      }
      if (cwd) {
        const folders = new Set([cwd]);
        try {
          folders.add(realpathSync(cwd));
        } catch {}
        for (const folder of folders)
          rmSync(join(configDir, "projects", encodeClaudeProjectDir(folder)), {
            recursive: true,
            force: true,
          });
      }
    }
  });
});
