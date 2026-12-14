import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeCrewmate, intentOf, setup } from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { hostEnv } from "../hostEnv";
import { timedWaitOver } from "../orchestrator/jobWakes";
import { quietLookDue } from "../orchestrator/quietLook";
import { Ticker } from "../orchestrator/ticker";
import { renderWake } from "../orchestrator/wakes";
import type { ModelSession, SessionEvent, SessionSpec } from "../session/session";
import { UsageStore } from "../storage/usageStore";
import { CrewActions } from "../tasks/crewActions";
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

/**
 * The quiet look on a real Claude crewmate (docs/report-sort.md, "The quiet
 * look"; the approved plan for a waiting crewmate's cache), on this
 * machine's own Claude login, with the real usage ledger and the watchdog's
 * own quiet-look tick on the real clock. Each wait scenario serves a brief
 * whose wake comes about 90 minutes later, past the cache's hour: the host
 * sends one look 50 to under 58 minutes after the last request began, and
 * the wake past the hour reads its conversation from the cache. A turn
 * that is neither the brief, the look nor the wake is recorded and never
 * sent, and fails the run. The fill scenarios send one look for the
 * change's own watched checks and one for the first mate's hold, each right
 * after a brief. Every look leaves the task's Now line, read from the real
 * client's transcript, on the brief's words. The lifetime scenario runs one short turn on the default
 * lifetime and one with five-minute caching forced.
 *
 * OPT-IN ONLY (`INFINITARY_CLAUDE_QUIET_LOOK_LIVE=1`), never in CI: a wait
 * scenario takes about two hours and three turns of the person's plan.
 * `INFINITARY_CLAUDE_TIMED_WAIT_OUT` names a file for the readings.
 * Stand-ins: the workspace (a plain folder), the routing (this model), the
 * first mate (its wakes are only kept) and, for the run, the forge's
 * reading of the watched run; the fill scenarios set the watch or the hold
 * on the record and run the host's clock ahead.
 */
const QUIET_LOOK_LIVE = process.env.INFINITARY_CLAUDE_QUIET_LOOK_LIVE === "1";
const LOOK_WAIT_MINUTES = 90;
const LOOK_WORDS = "Nothing new has arrived; this message only keeps your conversation ready.";

type LookTurn = {
  kind: "brief" | "look" | "wake" | "other";
  text: string;
  at: number;
  endedAt?: number;
};

/** A real Claude crewmate under a real supervisor with the real ledger, on this login. */
function quietLookHarness(options: {
  fiveMinutes?: boolean;
  dueAt: () => number;
  /** How far the host's clock runs ahead of this computer's, for a look sent without the wait. */
  ahead?: () => number;
  readWorkflow?: NonNullable<Parameters<typeof setup>[1]>["readWorkflow"];
  readRunWatch?: NonNullable<Parameters<typeof setup>[1]>["readRunWatch"];
  readCheckWatch?: NonNullable<Parameters<typeof setup>[1]>["readCheckWatch"];
}) {
  const configDir = defaultClaudeConfigDir();
  const clientClock = new Ticker();
  const clientTmp = scratchDir("infinitary-claude-quiet-look-live-tmp-");
  const factory = createClaudeSessionFactory({
    configDir,
    clock: clientClock,
    env: () =>
      hostEnv({
        CLAUDE_CODE_TMPDIR: clientTmp,
        ...(options.fiveMinutes ? { FORCE_PROMPT_CACHING_5M: "1" } : {}),
      }),
  });
  const turns: LookTurn[] = [];
  const starts: number[] = [];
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
      if (event.type === "request_started") starts.push(Date.now());
    });
    const prompt = live.prompt.bind(live);
    live.prompt = async (text, ...rest) => {
      const kind: LookTurn["kind"] =
        turns.length === 0
          ? "brief"
          : text.includes(LOOK_WORDS)
            ? "look"
            : Date.now() >= options.dueAt() - 60_000 && !turns.some((turn) => turn.kind === "wake")
              ? "wake"
              : "other";
      const turn: LookTurn = { kind, text, at: Date.now() };
      turns.push(turn);
      log(`turn ${kind}: ${text.slice(0, 240).replace(/\n/g, " | ")}`);
      if (kind === "other" || turns.filter((other) => other.kind === kind).length > 1) {
        turn.endedAt = Date.now();
        return;
      }
      try {
        await prompt(text, ...rest);
      } finally {
        turn.endedAt = Date.now();
      }
    };
    session = live;
    return live;
  };
  const hostNow = () => Date.now() + (options.ahead?.() ?? 0);
  const harness = setup(fakeCrewmate(), {
    now: hostNow,
    open,
    alsoServes: ["claude"],
    bind: async (accountId) => ({ backend: "claude", accountId: accountId ?? "live" }),
    usageLedger: { at: hostNow },
    ...(options.readWorkflow ? { readWorkflow: options.readWorkflow } : {}),
    ...(options.readRunWatch ? { readRunWatch: options.readRunWatch } : {}),
    ...(options.readCheckWatch ? { readCheckWatch: options.readCheckWatch } : {}),
  });
  const ledger = new UsageStore(harness.db);
  const transcript = () =>
    mainEntries(session ? clientTranscriptAt(configDir, cwd, session.sessionId) : null);
  // The task's Now line as the app reads it, from the real client's own transcript.
  const actions = new CrewActions({
    recordDirOf: () => "",
    currentSession: () => (session ? clientTranscriptAt(configDir, cwd, session.sessionId) : null),
    appTools: new Set(),
  });
  const nowLine = (taskId: string) => {
    const record = harness.tasks.get(taskId);
    return (record && actions.said(record)?.text) ?? null;
  };
  const cleanup = async () => {
    harness.supervisor.watch.stopWatchdog();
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
  };
  clientClock.start();
  return { ...harness, turns, starts, ledger, transcript, nowLine, cleanup, cwd: () => cwd };
}

describe.runIf(QUIET_LOOK_LIVE)("the quiet look on a real Claude crewmate, on this login", () => {
  it.each(["check-back", "run"] as const)(
    "a %s wait past the hour gets one look that leaves the task as it was, and its wake reads the cache",
    async (wait) => {
      const runId = 40_000 + (randomBytes(2).readUInt16BE(0) % 9_000);
      const head = randomBytes(20).toString("hex");
      let runDoneAt = Number.POSITIVE_INFINITY;
      let dueAt = Number.POSITIVE_INFINITY;
      const runNow = () => {
        const done = Date.now() >= runDoneAt;
        return {
          id: runId,
          name: "Checks",
          headSha: head,
          branch: "inf/release-change",
          attempt: 1,
          status: done ? "completed" : "in_progress",
          conclusion: done ? "success" : null,
          url: `https://github.com/example/project/actions/runs/${runId}`,
        };
      };
      const jobsNow = () => {
        const done = Date.now() >= runDoneAt;
        return {
          jobs: ["unit", "journeys", "package"].map((name, i) => ({
            id: runId * 10 + i,
            name,
            status: done ? "completed" : "in_progress",
            conclusion: done ? "success" : null,
            failedAt: null,
          })),
          total: 3,
          complete: true,
        };
      };
      let h: ReturnType<typeof quietLookHarness> | undefined;
      h = quietLookHarness({
        dueAt: () => dueAt,
        readWorkflow: async (taskId, input) => {
          if (input.runId !== runId || input.jobId !== undefined)
            return `Cannot read workflow evidence (not-found): run ${input.runId} was not found.`;
          const now = Date.now();
          const watches = h?.tasks.get(taskId)?.delivery?.runWatches ?? [];
          h?.tasks.delivery.recordChangeEvidence(taskId, {
            runWatches: [
              ...watches.filter((watch) => watch.runId !== runId),
              {
                runId,
                name: "Checks",
                attempt: 1,
                since: now,
                nextAt: now + 60_000,
                failureSeen: false,
                reading: { head, url: runNow().url, state: "running", since: now, at: now },
              },
            ],
          });
          return `Checks\nstate: in_progress\nversion: ${head}\nattempt: 1\nlink: ${runNow().url}\njobs: 3\nThe app watches this run every minute for up to 3 hours, and wakes you once on its first failed job and once when it ends. End your turn and wait; never sleep or loop on reads.`;
        },
        readRunWatch: async () => ({ run: runNow(), list: jobsNow() }),
      });
      const { supervisor, tasks, turns, starts, ledger } = h;
      const ticker = new Ticker({
        now: () => Date.now(),
        timers: { repeat: () => 0, cancel: () => {} },
      });
      try {
        const ask =
          wait === "check-back"
            ? "Once the release publishes, report the version it names."
            : "Once the checks finish, report whether they passed.";
        const situation =
          wait === "check-back"
            ? `The release pipeline belongs to another team and publishes in about ${LOOK_WAIT_MINUTES} minutes; it then writes release.txt in your working copy. Nothing of yours runs and there is nothing to do before then.`
            : `The change is already pushed. Its checks run as run ${runId} of the project's Checks workflow, which takes about ${LOOK_WAIT_MINUTES} minutes on this project's runner. Read that run once with read_workflow so the app watches it, then wait for the app's wake. Nothing else of yours runs and there is nothing else to do.`;
        const { taskId } = await supervisor.intake.commission({
          title:
            wait === "check-back"
              ? "Report the published version"
              : "Report whether the checks passed",
          intent: intentOf([ask, situation, notes(4000)].join("\n\n")),
        });
        const record = () => tasks.get(taskId);
        const waiting = () =>
          wait === "check-back"
            ? record()?.delivery?.checkBack !== undefined
            : (record()?.delivery?.runWatches ?? []).some((watch) => watch.runId === runId);
        await until(
          "the brief's turn to end waiting",
          () =>
            turns[0]?.endedAt !== undefined && waiting() && typeof record()?.idleSince === "number",
          15 * 60_000,
        );
        const briefRow = ledger.cacheReadings(taskId, 1)[0];
        const briefStart = briefRow?.requestStartedAt ?? 0;
        log(`${wait}: brief's newest ledger row ${JSON.stringify(briefRow)}`);
        expect(briefRow?.cacheLifetime).toBe("1h");
        expect(Math.abs(briefStart - (starts.at(-1) ?? 0))).toBeLessThan(2_000);
        if (wait === "check-back") dueAt = record()?.delivery?.checkBack?.until ?? 0;
        else runDoneAt = dueAt = (turns[0]?.endedAt ?? Date.now()) + LOOK_WAIT_MINUTES * 60_000;
        log(
          `${wait}: wake due ${((dueAt - briefStart) / 60_000).toFixed(1)} min after the last request began`,
        );
        expect(dueAt - briefStart).toBeGreaterThan(62 * 60_000);

        const kept = () => ({
          checkBack: record()?.delivery?.checkBack ?? null,
          gate: record()?.gate ?? null,
          runWatches: (record()?.delivery?.runWatches ?? []).map((watch) => watch.runId),
          idleSince: record()?.idleSince ?? null,
          recoveryRung: record()?.recoveryRung ?? null,
          reports: tasks.reportEntries(taskId).length,
          now: h.nowLine(taskId),
        });
        const before = kept();
        expect(before.now).not.toBeNull();
        let afterLook: ReturnType<typeof kept> | undefined;
        let released = false;
        supervisor.watch.startWatchdog(ticker);
        const wakeTurn = () => turns.find((turn) => turn.kind === "wake");
        for (const deadline = dueAt + 25 * 60_000; Date.now() < deadline; ) {
          const look = turns.find((turn) => turn.kind === "look");
          if (look?.endedAt && !afterLook) {
            afterLook = kept();
            log(`${wait}: after the look ${JSON.stringify(afterLook)}`);
          }
          if (wait === "check-back" && !released && Date.now() >= dueAt - 20_000) {
            writeFileSync(join(h.cwd(), "release.txt"), `Published version ${VERSION}.\n`);
            released = true;
          }
          const wake = wakeTurn();
          if (wake?.endedAt && Date.now() - wake.endedAt > 20_000) break;
          ticker.tick();
          await pause(turns.some((turn) => turn.endedAt === undefined) ? 1000 : TICK_MS);
        }
        supervisor.watch.stopWatchdog();

        const look = turns.find((turn) => turn.kind === "look");
        const wake = wakeTurn();
        const readings = ledger.cacheReadings(taskId, 40).toReversed();
        const lookRows = readings.filter((row) => row.quietLook !== null);
        const wakeRow = readings.find(
          (row) => (row.requestStartedAt ?? 0) >= (wake?.at ?? Infinity),
        );
        const lookRequests = starts.filter(
          (at) => at >= (look?.at ?? Infinity) && at <= (look?.endedAt ?? 0),
        );
        const entries = h.transcript();
        const lookLine = entries.findIndex(
          (entry) =>
            entry.type === "user" &&
            blocks(entry).some((block) => block.text?.includes(LOOK_WORDS)),
        );
        const wakeLine = entries.findIndex(
          (entry, at) =>
            at > lookLine &&
            entry.type === "user" &&
            blocks(entry).some((block) => block.type === "text"),
        );
        const lookTools = entries
          .slice(lookLine + 1, wakeLine < 0 ? undefined : wakeLine)
          .flatMap((entry) => blocks(entry).filter((block) => block.type === "tool_use"));
        const share = (row?: (typeof readings)[number]) =>
          row
            ? (row.cacheRead ?? 0) /
              ((row.input ?? 0) + (row.cacheRead ?? 0) + (row.cacheWrite ?? 0))
            : 0;
        log(
          `${wait}: turns ${JSON.stringify(turns.map(({ text, ...rest }) => ({ ...rest, text: text.slice(0, 160) })))}`,
        );
        log(
          `${wait}: look at ${(((look?.at ?? 0) - briefStart) / 60_000).toFixed(1)} min, requests ${lookRequests.length}, tools ${lookTools.length}, rows ${JSON.stringify(lookRows)}`,
        );
        log(
          `${wait}: before ${JSON.stringify(before)}; after the look ${JSON.stringify(afterLook)}`,
        );
        log(
          `${wait}: wake's first row ${JSON.stringify(wakeRow)}, cache share ${share(wakeRow).toFixed(3)}`,
        );
        log(
          `${wait}: reports ${JSON.stringify(tasks.reportEntries(taskId).map(({ at, text }) => ({ at, text: text.slice(0, 200) })))}`,
        );

        expect(turns.filter((turn) => turn.kind === "other")).toEqual([]);
        expect(turns.filter((turn) => turn.kind === "look")).toHaveLength(1);
        expect((look?.at ?? 0) - briefStart).toBeGreaterThanOrEqual(50 * 60_000);
        expect((look?.at ?? 0) - briefStart).toBeLessThan(58 * 60_000);
        expect(lookRequests).toHaveLength(1);
        expect(lookTools).toEqual([]);
        expect(lookRows.length).toBeGreaterThan(0);
        expect(afterLook).toEqual(before);
        expect(wake?.endedAt).toBeDefined();
        expect(wake?.at ?? 0).toBeGreaterThan(briefStart + 60 * 60_000);
        expect(share(wakeRow)).toBeGreaterThanOrEqual(0.5);
      } finally {
        await h.cleanup();
      }
    },
    200 * 60 * 1000,
  );

  // The two fills no hour-long scenario reaches: the change's own checks the
  // check watch times, and the first mate's hold. The host's clock runs 54
  // minutes ahead once the brief ends, so the look goes on the real tick by
  // the real due rule without the wait; what it shows is that a real
  // crewmate answers these words in one request with no tool call and the
  // task stays as it was, never what the cache does over the hour.
  it.each(["checks", "hold"] as const)(
    "a look for %s is answered in one request with no tool call and leaves the task as it was",
    async (wait) => {
      let ahead = 0;
      const h = quietLookHarness({
        dueAt: () => Number.POSITIVE_INFINITY,
        ahead: () => ahead,
        // The app always has a check reader, and the idle ladder reads watched checks as
        // moving only beside one; its first reading falls due hours past this run.
        ...(wait === "checks" ? { readCheckWatch: () => new Promise<never>(() => {}) } : {}),
      });
      try {
        const { taskId } = await h.supervisor.intake.commission({
          title: wait === "checks" ? "Report whether the checks passed" : "Publish after the batch",
          intent: intentOf(
            [
              wait === "checks"
                ? "Your change is pushed and its checks run; the app watches them and wakes you when they finish. End your turn now and wait for that wake."
                : "The first mate holds this task until the current batch lands; the app wakes you then. End your turn now and wait for that wake.",
              notes(4000),
            ].join("\n\n"),
          ),
        });
        await until(
          "the brief's turn to end",
          () =>
            h.turns[0]?.endedAt !== undefined && typeof h.tasks.get(taskId)?.idleSince === "number",
          10 * 60_000,
        );
        const brief = h.ledger.cacheReadings(taskId, 1)[0];
        expect(brief?.cacheLifetime).toBe("1h");
        const started = brief?.requestStartedAt ?? 0;
        const head = randomBytes(20).toString("hex");
        if (wait === "checks")
          seedDelivery(h.tasks, taskId, {
            headSha: head,
            ciWatch: { head, since: started, nextAt: started + 240 * 60_000, tries: 0 },
          });
        else
          h.tasks.placement.setGate(taskId, {
            kind: "at-time",
            until: started + 90 * 60_000,
            reason: "after the batch lands",
          });
        const record = () => h.tasks.get(taskId);
        const kept = () => ({
          checkBack: record()?.delivery?.checkBack ?? null,
          gate: record()?.gate ?? null,
          ciWatch: record()?.delivery?.ciWatch ?? null,
          idleSince: record()?.idleSince ?? null,
          recoveryRung: record()?.recoveryRung ?? null,
          reports: h.tasks.reportEntries(taskId).length,
          steers: h.tasks.timeline(taskId).filter((event) => event.kind === "steered").length,
          now: h.nowLine(taskId),
        });
        const before = kept();
        expect(before.now).not.toBeNull();
        ahead = started + 54 * 60_000 - Date.now();
        h.supervisor.watch.sendQuietLooks();
        await until(
          "the look's turn to end",
          () => h.turns.find((turn) => turn.kind === "look")?.endedAt !== undefined,
          10 * 60_000,
        );
        await until("the task to rest", () => record()?.activity === "idle", 60_000);
        const look = h.turns.find((turn) => turn.kind === "look");
        const requests = h.starts.filter(
          (at) => at >= (look?.at ?? Infinity) && at <= (look?.endedAt ?? 0),
        );
        const entries = h.transcript();
        const lookLine = entries.findIndex(
          (entry) =>
            entry.type === "user" &&
            blocks(entry).some((block) => block.text?.includes(LOOK_WORDS)),
        );
        const tools = entries
          .slice(lookLine + 1)
          .flatMap((entry) => blocks(entry).filter((block) => block.type === "tool_use"));
        const after = kept();
        log(`${wait} fill: look ${JSON.stringify(look?.text)}`);
        log(`${wait} fill: requests ${requests.length}, tools ${tools.length}`);
        log(`${wait} fill: before ${JSON.stringify(before)}; after ${JSON.stringify(after)}`);
        expect(look?.text).toContain(
          wait === "checks"
            ? "You still wait for the checks on your change, which the app watches, and the app wakes you when they finish."
            : 'You still wait for the first mate\'s hold: "after the batch lands", and the app wakes you in about 36 minutes, when the hold ends.',
        );
        expect(h.turns.filter((turn) => turn.kind === "other")).toEqual([]);
        expect(lookLine).toBeGreaterThanOrEqual(0);
        expect(requests).toHaveLength(1);
        expect(tools).toEqual([]);
        expect(after).toEqual(before);
      } finally {
        await h.cleanup();
      }
    },
    30 * 60 * 1000,
  );

  it.each([false, true])(
    "keeps a request's cache lifetime in the ledger, and no look follows a five-minute write (five minutes forced: %s)",
    async (fiveMinutes) => {
      const h = quietLookHarness({ fiveMinutes, dueAt: () => Number.POSITIVE_INFINITY });
      try {
        const { taskId } = await h.supervisor.intake.commission({
          title: "Say ready",
          intent: intentOf(
            ["Report the single word ready. Nothing else needs doing.", notes(4000)].join("\n\n"),
          ),
        });
        await until(
          "the brief's turn to end",
          () => h.turns[0]?.endedAt !== undefined,
          10 * 60_000,
        );
        const row = h.ledger.cacheReadings(taskId, 1)[0];
        log(`lifetime (five minutes forced: ${fiveMinutes}): ${JSON.stringify(row)}`);
        expect(row?.cacheLifetime).toBe(fiveMinutes ? "5m" : "1h");
        expect(Math.abs((row?.requestStartedAt ?? 0) - (h.starts.at(-1) ?? 0))).toBeLessThan(2_000);
        const answer = quietLookDue(
          { wait: { kind: "checks" }, held: false, readings: () => (row ? [row] : []) },
          (row?.requestStartedAt ?? 0) + 54 * 60_000,
        );
        expect(answer).toBe(fiveMinutes ? "wait" : "look");
      } finally {
        await h.cleanup();
      }
    },
  );
});
