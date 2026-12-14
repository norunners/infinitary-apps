import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mockModelsJson } from "../../tests/e2e/mockModels";
import {
  type MockProviderServer,
  type Scenario,
  startMockProvider,
} from "../../tests/e2e/mockProvider";
import { sinceLastUser } from "../../tests/e2e/providerRequest";
import {
  AT_FIRST_LAUNCH,
  fakeHost,
  serveConnection,
  waitFor,
} from "../../tests/helpers/bootedCore";
import { connectClient } from "../../tests/helpers/connectionClient";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import type { startConnection } from "./connection/connection";
import { claimLink } from "./devices/dial";
import { type Core, startCore } from "./index";
import { noticeCardId } from "./orchestrator/answerDelivery";
import { FIRSTMATE_FAILURE_CARD_ID } from "./orchestrator/hostCards";
import { FEEDBACK_REQUEST_NOTE } from "./orchestrator/wakes";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { FEEDBACK_FROM_APP_VIA } from "./storage/askStore";
import type { TaskRecord } from "./storage/taskRecordTypes";
import { seedTask } from "./tasks/seedTask";

/**
 * Intent: the approved /feedback plan's intake - a message that starts with
 * /feedback, typed in the main message box or a task's crewmate tab, on the
 * desktop or a paired phone, reaches the first mate as a feedback request,
 * never the task's crewmate. And the captain's approved part
 * feedback-when-stuck of INF-11615's plan: "When the first mate's latest
 * turn failed, or its last answer is missing and the app shows 'Your first
 * mate may have missed your message', a /feedback message starts the
 * feedback task from the app ... with the words verbatim and where they were
 * typed ... A healthy first mate still handles /feedback. Every message box
 * and the phone take the same path." The whole core over its real
 * connection; the first mate's model is the stand-in, which answers each
 * message with a note (healthy), one message in words alone (its answer
 * missing), or refuses every request (its turn failed).
 */

/** A message the stand-in first mate answers only in cut words, its retry too. */
const CUT_MARKER = "what is the status of the offline reviews";

const answersInCutWords: Scenario = Object.assign(
  () =>
    ({ body, isFirstmate, wantsStream }: Parameters<ReturnType<Scenario>>[0]) => {
      if (!isFirstmate || !wantsStream) return undefined;
      const { user } = sinceLastUser(body);
      return user.includes(CUT_MARKER) ? { text: "The next step is" } : undefined;
    },
  { answersFirst: true as const },
);

/** A message the stand-in first mate answers by starting work, a few seconds late. */
const SLOW_MARKER = "survey the harbour once the tide turns";
const SLOW_TASK_TITLE = "Survey the harbour";

const startsWorkLate: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (!isFirstmate || !wantsStream) return undefined;
    const { user, results } = sinceLastUser(body);
    if (!user.includes(SLOW_MARKER)) return undefined;
    if (results.length > 0) return { text: "Started the survey." };
    return {
      calls: [
        {
          name: "spawn_crewmate",
          args: { title: SLOW_TASK_TITLE, goal: "Survey the harbour.", user_words: SLOW_MARKER },
        },
      ],
      afterMs: 3_000,
    };
  };

/** A healthy first mate: every other message gets a note, so none ends unanswered. */
const answersWithANote: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (!isFirstmate || !wantsStream) return undefined;
    const { results } = sinceLastUser(body);
    if (results.length > 0) return { text: "Noted." };
    return {
      calls: [{ name: "emit_card", args: { title: "Noted", body: "<p>Noted.</p>" } }],
    };
  };

describe("a /feedback message reaches the first mate from every message box", () => {
  let userDataDir: string;
  let core: Core;
  let mock: MockProviderServer;
  let connection: ReturnType<typeof startConnection>;
  let at: string;

  const offline = process.env.PI_OFFLINE;

  beforeAll(async () => {
    process.env.PI_OFFLINE = "1";
    userDataDir = scratchDir("infinitary-core-feedback-");
    mock = await startMockProvider({
      scenarios: [answersInCutWords, startsWorkLate, answersWithANote],
    });
    mkdirSync(join(userDataDir, "auth"), { recursive: true, mode: 0o700 });
    writeFileSync(join(userDataDir, "auth", "models.json"), mockModelsJson(mock.port));
    core = await startCore(fakeHost(userDataDir).host);
    ({ connection, at } = await serveConnection(core));
  }, 120_000);

  afterAll(async () => {
    await connection?.close();
    // A start the first mate asked for runs behind its answer and can still be making the task's
    // working copy here; the core's stop does not wait for it, so it would make the worktrees
    // folder again after the user data folder is removed.
    for (const task of core?.services.tasks.list() ?? [])
      await core.services.supervisor.starts.startingBehind(task.id);
    await core?.dispose();
    await catalogRefreshesSettled();
    await mock?.close();
    rmSync(userDataDir, { recursive: true, force: true });
    if (offline === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = offline;
  }, 30_000);

  /** The first mate's requests after `from` that carry `words`, once its turn has ended. */
  async function servedAfter(from: number, words: string): Promise<string[]> {
    let found: string[] = [];
    await waitFor(() => {
      found = mock
        .requestBodies()
        .slice(from)
        .filter((body) => body.includes(words));
      return found.length > 0 && !core.services.firstmate.isBusy();
    }, 60_000);
    return found;
  }

  // The note as served: the runbook guide names its marker too, so the whole line is read.
  const note = FEEDBACK_REQUEST_NOTE;

  it("serves an ordinary message without the feedback note, and a /feedback one with it", async () => {
    const plain = mock.requestBodies().length;
    await core.dispatch("inf:converse", ["the build looks slow today"]);
    const ordinary = await servedAfter(plain, "the build looks slow today");
    expect(ordinary.some((body) => body.includes(note))).toBe(false);

    const typed = "/Feedback the merge card never showed its checks";
    const before = mock.requestBodies().length;
    await core.dispatch("inf:converse", [typed]);
    const served = await servedAfter(before, typed);
    expect(served.some((body) => body.includes(note))).toBe(true);
    // A healthy first mate keeps /feedback: the app starts nothing itself.
    expect(
      core.services.tasks.list().filter((task) => task.title === m.feedbackTaskTitle()),
    ).toEqual([]);
  }, 120_000);

  it("sends a phone's /feedback in a task's crewmate tab to the first mate, not the crewmate", async () => {
    seedTask(core.services.tasks, {
      id: "feedback-intake-task",
      title: "Speed up the build",
      status: "completed",
    });
    const { link } = await core.dispatch("inf:devices:invite", [{ kind: "mac", at }]);
    await connection.settled();
    const grant = await claimLink(link, { ...AT_FIRST_LAUNCH, name: "iPhone" });
    const phone = await connectClient(grant, { system: { system: "ios" } });
    try {
      // An ordinary line to a closed task is refused: it would be the crewmate's.
      const refused = await phone.invoke("inf:task:steer", [
        "feedback-intake-task",
        "please try again",
      ]);
      expect(refused).not.toEqual({ ok: true });

      const typed = "/feedback the crewmate tab lost my words";
      const before = mock.requestBodies().length;
      expect(await phone.invoke("inf:task:steer", ["feedback-intake-task", typed])).toEqual({
        ok: true,
      });
      const served = await servedAfter(before, typed);
      expect(served.some((body) => body.includes(note))).toBe(true);
    } finally {
      await core.dispatch("inf:devices:remove", [grant.deviceId]);
      await phone.closed;
    }
  }, 120_000);

  const firstmateServed = (words: string) =>
    mock
      .requestBodies()
      .some((body) => body.includes(words) && body.includes(FEEDBACK_REQUEST_NOTE));

  /** The feedback task the app started for these exact words, once it exists. */
  async function startedFor(words: string): Promise<TaskRecord> {
    let found: TaskRecord | undefined;
    await waitFor(() => {
      found = core.services.tasks.list().find((task) => task.intent?.userWords === words);
      return found !== undefined;
    }, 30_000);
    if (!found) throw new Error(`No task for "${words}"`);
    return found;
  }

  function expectStartedByApp(task: TaskRecord, words: string, typedAt: string): void {
    expect(task.title).toBe(m.feedbackTaskTitle());
    expect(task.repoId).toBeNull();
    const constraints = (task.intent?.constraints ?? []).map((each) => each.text ?? "").join("\n");
    expect(constraints).toContain(typedAt);
    const [ask] = core.services.tasks.capture.asksFor(task.id);
    expect(ask?.attachedVia).toBe(FEEDBACK_FROM_APP_VIA);
    expect(ask?.delivery).toBe("covered");
    // The task is the message's own work whatever its start time, as a spawn is.
    expect(core.services.tasks.capture.askCoverage([ask?.id ?? ""]).acted.has(task.id)).toBe(true);
    // The first mate was never handed the words; the crewmate's brief carries them.
    expect(firstmateServed(words)).toBe(false);
  }

  it("starts the task once the newest message's answer went missing and its notice is up", async () => {
    const before = core.services.tasks.capture.latestAskId();
    await core.dispatch("inf:converse", [CUT_MARKER]);
    let askId: string | undefined;
    await waitFor(() => {
      askId = core.services.tasks.capture.latestAskId();
      return (
        askId !== before &&
        askId !== undefined &&
        core.services.supervisor.cards.get(noticeCardId(askId)) !== undefined
      );
    }, 90_000);

    const typed = "/feedback my first mate keeps cutting its answers after the first line";
    await core.dispatch("inf:converse", [typed]);
    const task = await startedFor(typed);
    expectStartedByApp(task, typed, "in the main message box");
    expect(task.intent?.constraints?.map((each) => each.text).join("\n")).toContain(
      "Your first mate may have missed your message",
    );
    expect(core.services.tasks.capture.lastTurn()?.reply?.text).toBe(`Started: ${task.title}`);

    // A reply under the notice itself takes the same path.
    const notice = noticeCardId(askId ?? "");
    const replied = "/feedback the missed-message card came back for every message";
    core.dispatch("inf:cards:reply", [notice, { text: replied }, undefined]);
    expectStartedByApp(
      await startedFor(replied),
      replied,
      `as a reply under the card "${m.cardAskNoticeTitle()}"`,
    );
  }, 180_000);

  it("starts the task while the first mate's latest turn failed, from a phone's crewmate tab too", async () => {
    mock.failFirstmate(true);
    try {
      await core.dispatch("inf:converse", ["are you there"]);
      await waitFor(
        () => core.services.supervisor.cards.get(FIRSTMATE_FAILURE_CARD_ID) !== undefined,
        60_000,
      );

      const typed = "/Feedback every message I send fails";
      await core.dispatch("inf:converse", [typed]);
      const task = await startedFor(typed);
      expectStartedByApp(task, typed, "in the main message box");
      expect(task.intent?.constraints?.map((each) => each.text).join("\n")).toContain(
        "latest turn had failed",
      );

      seedTask(core.services.tasks, {
        id: "feedback-stuck-task",
        title: "Tidy the release notes",
        status: "completed",
      });
      const { link } = await core.dispatch("inf:devices:invite", [{ kind: "mac", at }]);
      await connection.settled();
      const grant = await claimLink(link, { ...AT_FIRST_LAUNCH, name: "iPhone" });
      const phone = await connectClient(grant, { system: { system: "ios" } });
      try {
        const fromPhone = "/feedback the crewmate tab cannot reach anyone";
        expect(await phone.invoke("inf:task:steer", ["feedback-stuck-task", fromPhone])).toEqual({
          ok: true,
        });
        const key = core.services.tasks.get("feedback-stuck-task")?.key;
        const started = await startedFor(fromPhone);
        expectStartedByApp(started, fromPhone, `with task ${key} ("Tidy the release notes") open`);
        expect(started.intent?.constraints?.map((each) => each.text).join("\n")).toContain(
          "from a phone or iPad (iPhone)",
        );
      } finally {
        await core.dispatch("inf:devices:remove", [grant.deviceId]);
        await phone.closed;
      }
    } finally {
      mock.failFirstmate(false);
    }
  }, 180_000);

  // A turn already running keeps crediting its own message, not the /feedback the app took.
  it("leaves a running turn's work on that turn's message when the app takes a /feedback", async () => {
    mock.failFirstmate(true);
    try {
      await core.dispatch("inf:converse", ["anyone on deck"]);
      await waitFor(
        () => core.services.supervisor.cards.get(FIRSTMATE_FAILURE_CARD_ID) !== undefined,
        60_000,
      );
    } finally {
      mock.failFirstmate(false);
    }
    const from = mock.requestBodies().length;
    await core.dispatch("inf:converse", [SLOW_MARKER]);
    await waitFor(
      () =>
        mock
          .requestBodies()
          .slice(from)
          .some((body) => body.includes(SLOW_MARKER)),
      30_000,
    );
    const slow = core.services.tasks.capture.latestFirstmateAsk();
    expect(slow?.text).toBe(SLOW_MARKER);

    const typed = "/feedback a turn was still running";
    await core.dispatch("inf:converse", [typed]);
    await startedFor(typed);
    let spawned: TaskRecord | undefined;
    await waitFor(() => {
      spawned = core.services.tasks.list().find((task) => task.title === SLOW_TASK_TITLE);
      return spawned !== undefined && !core.services.firstmate.isBusy();
    }, 60_000);
    expect(core.services.tasks.capture.getAsk(slow?.id ?? "")?.taskId).toBe(spawned?.id);
  }, 180_000);

  // docs/feedback.md: turning the Feedback runbook off stops feedback tasks, the command stays.
  it("starts nothing while the Feedback runbook is off, and hands the words to the first mate", async () => {
    await core.dispatch("inf:settings:runbooks:set", ["feedback", false]);
    mock.failFirstmate(true);
    try {
      await core.dispatch("inf:converse", ["are you still there"]);
      await waitFor(
        () => core.services.supervisor.cards.get(FIRSTMATE_FAILURE_CARD_ID) !== undefined,
        60_000,
      );
      const typed = "/feedback with the runbook off";
      const from = mock.requestBodies().length;
      await core.dispatch("inf:converse", [typed]);
      expect(await servedAfter(from, typed)).not.toEqual([]);
      expect(core.services.tasks.list().filter((task) => task.intent?.userWords === typed)).toEqual(
        [],
      );
    } finally {
      mock.failFirstmate(false);
      await core.dispatch("inf:settings:runbooks:set", ["feedback", true]);
    }
  }, 180_000);
});
