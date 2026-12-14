import { describe, expect, it } from "vitest";
import type { ModelChoice } from "./modelChoice";
import { modelNames } from "./modelDisplayName";
import { browserDriverOf, canOpenAgain, type TaskBrowserStop } from "./taskBrowser";
import { TASK_FACTS, taskFactsOf } from "./taskFacts";
import type { TaskActivityRow, TaskDetail } from "./tasks";
import { REVIEW_EARLIER_WORDS, REVIEW_WORDS } from "./vocabulary";

const now = new Date("2026-10-02T18:00:00Z").getTime();
function row(kind: TaskActivityRow["kind"], text: string, at: number): TaskActivityRow {
  return { id: at, at, kind, text };
}
function detail(patch: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: "t1",
    key: "SCR-3",
    projectId: "p1",
    parentId: null,
    kind: "work",
    title: "Speed up the first paint",
    goal: null,
    priority: 2,
    status: "active",
    activity: "idle",
    workPosture: { state: "idle", reason: "checks" },
    closedReason: null,
    startPolicy: "when-ready",
    flags: { blocked: false, held: false, needsYou: false, ready: false },
    blockedBy: [],
    blocks: [],
    children: { total: 0, closed: 0 },
    assignee: "crewmate 3",
    model: "openrouter/google/gemini-3-pro-image",
    tier: "medium",
    repo: null,
    delivery: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: now - 600_000,
    updatedAt: now,
    startedAt: now - 500_000,
    closedAt: null,
    intent: null,
    rigor: "standard",
    deliverable: "change",
    basis: null,
    skippedPlanBecause: null,
    brief: "",
    outcome: null,
    modelLabel: "Nano Banana Pro",
    reasoning: { level: "off" },
    modelReason: { rule: "R4", asked: "medium", served: "medium", basis: "SCR-1" },
    events: [],
    activityLog: [
      row("dispatched", "crewmate 3 started on Nano Banana Pro.", now - 500_000),
      row("progress", "Measured the paint at 410 ms", now - 300_000),
      row("pr_opened", "Opened pull request #612.", now - 120_000),
    ],
    plan: null,
    closing: null,
    problem: null,
    asks: [],
    ...patch,
  } as TaskDetail;
}
const names = modelNames([
  { provider: "openrouter", id: "google/gemini-3-pro-image", label: "Google: Nano Banana Pro" },
]);

describe("the shared task facts", () => {
  it("shows actual check failures without a separate readiness fact (INF-1555 F12)", () => {
    const facts = taskFactsOf(
      detail({
        delivery: {
          mode: "direct-pr",
          ci: "red",
          ciAt: 100,
          headSha: "pr604-version",
          checks: {
            headSha: "pr604-version",
            absenceDeclared: false,
            items: [
              { name: "unit-tests", state: "failure" },
              { name: "affected-journeys", state: "pending" },
            ],
          },
        },
      }),
      names,
    );
    expect(facts.delivery?.checks).toMatchObject({ dot: "failed", words: "1 failed · 1 running" });
    expect(facts.delivery).not.toHaveProperty("crewVerdict");
  });

  it("does not show an older check reading as current (INF-1555 F1/F12)", () => {
    const facts = taskFactsOf(
      detail({
        delivery: {
          mode: "direct-pr",
          ci: "green",
          ciAt: 100,
          headSha: "new-version",
          ciStartedAt: Date.UTC(2026, 9, 27, 5, 57),
          ciFinishedAt: Date.UTC(2026, 9, 27, 5, 59),
          checks: {
            headSha: "earlier-version",
            absenceDeclared: false,
            items: [{ name: "unit-tests", state: "success" }],
          },
        },
      }),
      names,
    );
    expect(facts.delivery?.checks).toMatchObject({
      dot: "idle",
      words: "not read for this version",
      // The preview's one state says it too, never the older version's passed (INF-2538).
      state: "not read for this version",
      span: null,
    });
    expect(facts.delivery).not.toHaveProperty("crewVerdict");
  });

  // INF-1555 F14: a refused list is unknown, with its actual reason, not an endlessly running or passing reading.
  it("shows a known unreadable-list reason with a warning even when the observed check passed", () => {
    const problem =
      "GitHub could not provide all check runs: Resource not accessible by integration";
    const facts = taskFactsOf(
      detail({
        delivery: {
          mode: "direct-pr",
          headSha: "pr604-version",
          ci: "pending",
          ciAt: 100,
          checks: {
            headSha: "pr604-version",
            complete: false,
            problem,
            absenceDeclared: false,
            items: [{ name: "unit-tests", state: "success" }],
          },
        },
      }),
      names,
    );
    expect(facts.delivery?.checks?.dot).toBe("warn");
    expect(facts.delivery?.checks?.words).toContain("cannot read all checks");
    expect(facts.delivery?.checks?.words).toContain(problem);
    expect(facts.delivery?.checks?.words).not.toBe("passed");
    expect(facts.delivery).not.toHaveProperty("crewVerdict");
  });

  it("keeps one order, the fact strip's cells as the merge card names them, then why that model", () => {
    expect(TASK_FACTS).toEqual([
      "status",
      "task",
      "now",
      "plan",
      "model",
      "intelligence",
      "reasoning",
      "change",
      "checks",
      "priority",
      "review",
      "reason",
      "why",
      "browser",
    ]);
  });

  it("reads the newest activity of any kind as Now, the model through the one lookup, and its readout", () => {
    const facts = taskFactsOf(
      detail({
        delivery: {
          mode: "direct-pr",
          prNumber: 612,
          changeLabel: "#612",
          prUrl: "https://github.com/demo/repo/pull/612",
          ci: "pending",
          ciAt: now - 60_000,
          ciStartedAt: now - 15 * 60_000,
        },
      }),
      names,
    );
    expect(facts).toEqual({
      key: "SCR-3",
      status: { mark: "idle", word: "Idle", reason: "Waiting for checks" },
      title: "Speed up the first paint",
      // Not the crewmate's own newest words: the opened pull request is newer.
      now: { text: "Opened pull request #612.", at: now - 120_000 },
      plan: null,
      model: "Nano Banana Pro",
      tier: "medium",
      reasoning: { level: "off" },
      // INF-1714, the captain's ruling: why the model moves under the record's
      // Why this model, and only a lower reasoning stays in the footnote.
      reason: null,
      why: {
        line: "Building from the plan in SCR-1",
        unrecorded: true,
        choice: null,
        label: "Building from the plan in SCR-1.",
        kind: { used: true, word: "Build", note: "From the plan in SCR-1" },
        level: {
          used: true,
          asked: "medium",
          served: "medium",
          note: "This kind of work asks for Normal",
        },
        model: { note: null },
        comparison: null,
      },
      delivery: {
        change: {
          noun: "Pull request",
          label: "#612",
          url: "https://github.com/demo/repo/pull/612",
        },
        // The merge card's words and dot for the same reading.
        // How long they have run counts from the host's start, not the reading (INF-587).
        checks: {
          dot: "running",
          words: "running",
          state: "running",
          at: now - 60_000,
          span: { startedAt: now - 15 * 60_000, finishedAt: null, joint: "for" },
        },
        review: null,
      },
      browser: null,
      priority: null,
    });
  });

  // The captain's approved plan for showing priority: the crew summary names
  // a priority other than normal as the record does.
  it("names an urgent, high or low priority in the record's words, and none at normal", () => {
    expect(taskFactsOf(detail({ priority: 0 }), names).priority).toBe("Urgent");
    expect(taskFactsOf(detail({ priority: 1 }), names).priority).toBe("High");
    expect(taskFactsOf(detail({ priority: 3 }), names).priority).toBe("Low");
    expect(taskFactsOf(detail({ priority: 2 }), names).priority).toBeNull();
  });

  it("keeps the words of Now that name its pull request, so a surface that takes clicks links them", () => {
    const change = { url: "https://github.com/demo/repo/pull/612", from: 7, to: 24 };
    const facts = taskFactsOf(
      detail({
        activityLog: [{ ...row("pr_opened", "Opened pull request #612.", now), change }],
      }),
      names,
    );
    expect(facts.now).toEqual({ text: "Opened pull request #612.", at: now, change });
    expect(facts.now?.text.slice(change.from, change.to)).toBe("pull request #612");
  });

  it("holds Now open until the record answers, and has none for a record with no row", () => {
    const { activityLog: _, ...board } = detail();
    expect(taskFactsOf(board, names).now).toBeUndefined();
    expect(taskFactsOf(detail({ activityLog: [] }), names).now).toBeNull();
  });

  // INF-554's audit and the plan approved as INF-557: Now is the crewmate's own
  // newest doing, never a message the app sent it, "compacted" or the start
  // line once it acted. The rows and words are the audit's own sample pairs.
  describe("Now reads the crewmate's own newest doing (INF-557)", () => {
    const brief = row(
      "progress",
      "Brief: steady two unit cases that fail only under CI load.",
      now - 3_600_000,
    );
    const sent = row(
      "steered",
      "[job] background job e5ff5145 finished: \"python3 - <<'PY' import urllib.request\" exited 0 after 2s.",
      now - 900_000,
    );

    it("reads its newest action over a message it was sent and a compaction", () => {
      const facts = taskFactsOf(
        detail({
          activityLog: [
            { ...brief, actions: [{ at: now - 3_000_000, text: "Read src/shared/taskFacts.ts" }] },
            {
              ...sent,
              actions: [
                { at: now - 30_000, text: "Run both whole test files locally after the fix" },
              ],
            },
            row("compacted", "compacted", now - 20_000),
          ],
        }),
        names,
      );
      expect(facts.now).toEqual({
        text: "Run both whole test files locally after the fix",
        at: now - 30_000,
      });
    });

    it("reads the sentence it last wrote when that is newer than its actions", () => {
      const facts = taskFactsOf(
        detail({
          activityLog: [
            { ...brief, actions: [{ at: now - 60_000, text: "Ran pnpm typecheck" }] },
            sent,
          ],
          said: { at: now - 10_000, text: "Both cases pass under load now; next the local gate." },
        }),
        names,
      );
      expect(facts.now).toEqual({
        text: "Both cases pass under load now; next the local gate.",
        at: now - 10_000,
      });
    });

    it("keeps its own last doing at its true age when it did nothing since a message", () => {
      const facts = taskFactsOf(
        detail({
          activityLog: [brief, { ...sent, at: now - 5_000 }],
          said: { at: now - 4_000_000, text: "Reading the test rulings first." },
        }),
        names,
      );
      expect(facts.now).toEqual({ text: brief.text, at: brief.at });
    });

    it("keeps the start line until its first action, past a message sent before it", () => {
      const start = row("dispatched", "crewmate 58 started on claude-opus-5-5.", now - 60_000);
      const steer = row("steered", "Carry on from where you stopped.", now - 30_000);
      expect(taskFactsOf(detail({ activityLog: [start, steer] }), names).now).toEqual({
        text: start.text,
        at: start.at,
      });
      const acted = taskFactsOf(
        detail({
          activityLog: [
            start,
            { ...steer, actions: [{ at: now - 20_000, text: "Read docs/testing.md" }] },
          ],
        }),
        names,
      );
      expect(acted.now).toEqual({ text: "Read docs/testing.md", at: now - 20_000 });
    });

    it("never reads a row another task wrote", () => {
      const other = {
        ...row("merged", "INF-531, which this task waits for, merged pull request #160.", now),
        from: { id: "t9", key: "INF-531" },
      };
      expect(taskFactsOf(detail({ activityLog: [brief, other] }), names).now).toEqual({
        text: brief.text,
        at: brief.at,
      });
    });
  });

  it("carries the plan the record read, held open until it answers (FI3-734)", () => {
    const { activityLog: _, plan: __, ...board } = detail();
    expect(taskFactsOf(board, names).plan).toBeUndefined();
    const plan = {
      at: now - 300_000,
      items: [
        {
          label: "Measure the paint",
          short: "Measure",
          state: "done" as const,
          since: now - 400_000,
        },
        {
          label: "Cut the first request",
          short: "Cut",
          state: "current" as const,
          since: now - 300_000,
        },
      ],
    };
    expect(taskFactsOf(detail({ plan }), names).plan).toEqual(plan);
  });

  it("has no readout before assignment, and names an unknown model by its bare id", () => {
    const unassigned = taskFactsOf(detail({ model: null }), names);
    expect(unassigned).toMatchObject({ model: null, tier: null, reasoning: null, reason: null });
    expect(taskFactsOf(detail({ model: "fm-mock/mock-1" }), names).model).toBe("mock-1");
  });

  // INF-1714, the captain's pick A: the record's Why this model says what
  // decided between models, from the comparison saved with the choice.
  it("explains a band choice under Why this model, and a named model by its reason alone", () => {
    const choice: ModelChoice = {
      decidedBy: "band",
      floorPercent: 10,
      candidates: [
        {
          model: "openrouter/google/gemini-3-pro-image",
          picked: true,
          band: "conserve",
          percentRemaining: 20,
        },
        { model: "fm-mock/mock-1", picked: false, band: "near_floor", percentRemaining: 4 },
      ],
    };
    const why = taskFactsOf(detail({ modelChoice: choice }), names).why;
    const choiceLine =
      "Nano Banana Pro had more allowance to spare than mock-1, which had 10% or less left.";
    // INF-11730, the captain's drawing A: kind, then difficulty, then the
    // model, the sentences kept as the drawing's accessible name.
    expect(why).toEqual({
      line: "Building from the plan in SCR-1",
      unrecorded: false,
      choice: choiceLine,
      label: `Building from the plan in SCR-1. ${choiceLine}`,
      kind: { used: true, word: "Build", note: "From the plan in SCR-1" },
      level: {
        used: true,
        asked: "medium",
        served: "medium",
        note: "This kind of work asks for Normal",
      },
      model: { note: "More allowance to spare than mock-1" },
      comparison: {
        floorPercent: 10,
        candidates: [
          {
            model: "openrouter/google/gemini-3-pro-image",
            picked: true,
            band: "conserve",
            percentRemaining: 20,
            name: "Nano Banana Pro",
            note: null,
            dimmed: false,
          },
          {
            model: "fm-mock/mock-1",
            picked: false,
            band: "near_floor",
            percentRemaining: 4,
            name: "mock-1",
            note: null,
            dimmed: false,
          },
        ],
        dropped: [],
        unplaced: null,
      },
    });
    const named = taskFactsOf(
      detail({
        modelReason: { rule: "R0", asked: "medium", served: "medium", named: true },
        modelChoice: { decidedBy: "named", floorPercent: 10, candidates: [] },
      }),
      names,
    ).why;
    expect(named).toEqual({
      line: "You asked for this model",
      unrecorded: false,
      choice: null,
      label: "You asked for this model.",
      kind: { used: false },
      level: { used: false },
      model: { note: "You named this model" },
      comparison: null,
    });
  });

  it("names a branch on a plain Git host, and the checks before any change", () => {
    expect(
      taskFactsOf(
        detail({ delivery: { mode: "direct-pr", changeLabel: "fm/task-ab12", ci: "green" } }),
        names,
      ).delivery,
    ).toEqual({
      change: { noun: "Branch", label: "fm/task-ab12", url: null },
      checks: { dot: "ok", words: "passed", state: "passed", at: null, span: null },
      review: null,
    });
    expect(
      taskFactsOf(detail({ delivery: { mode: "direct-pr", ci: "red", ciAt: now } }), names)
        .delivery,
    ).toEqual({
      change: null,
      checks: { dot: "failed", words: "failed", state: "failed", at: now, span: null },
      review: null,
    });
    // A change no reading has reached yet.
    expect(
      taskFactsOf(detail({ delivery: { mode: "direct-pr", prNumber: 7 } }), names).delivery?.checks,
    ).toEqual({ dot: "idle", words: "not read yet", state: "not read yet", at: null, span: null });
    // Nothing proposed and nothing read: no line at all.
    expect(taskFactsOf(detail({ delivery: { mode: "local-only" } }), names).delivery).toBeNull();
    expect(
      taskFactsOf(detail({ delivery: { mode: "direct-pr", ci: "no-pr" } }), names).delivery,
    ).toBeNull();
  });

  // INF-2528, the captain's direction B: the hover preview says the checks
  // as one state with its time; the counts and a refusal's reason stay in
  // `words`, the task card's.
  it("says a read version's checks as one state beside its counts", () => {
    const read = (items: { name: string; state: string }[], problem?: string) =>
      taskFactsOf(
        detail({
          delivery: {
            mode: "direct-pr",
            prNumber: 813,
            ci: "pending",
            headSha: "abc",
            checks: { headSha: "abc", at: 1, items, ...(problem ? { problem } : {}) },
          } as never,
        }),
        names,
      ).delivery?.checks;
    expect(
      read([
        { name: "lint", state: "skipped" },
        { name: "unit", state: "success" },
        { name: "phone", state: "pending" },
      ]),
    ).toMatchObject({
      dot: "running",
      words: "1 skipped · 1 passed · 1 running",
      state: "running",
    });
    expect(
      read([
        { name: "unit", state: "success" },
        { name: "phone", state: "timed_out" },
      ]),
    ).toMatchObject({ dot: "failed", state: "failed" });
    expect(
      read([
        { name: "lint", state: "skipped" },
        { name: "unit", state: "success" },
      ]),
    ).toMatchObject({ dot: "ok", state: "passed" });
    const refused = read([{ name: "unit", state: "success" }], "GitHub refused the log read");
    expect(refused).toMatchObject({ dot: "warn", state: "cannot read all checks" });
    expect(refused?.words).toContain("GitHub refused the log read");
    expect(refused?.state).not.toContain("GitHub refused");
  });

  // INF-11418 fix 2: two approved changes read "1 running" for hours while
  // only the app's own batch check (infinitary/queue) waited in line. The
  // reading is a pushed branch's whose own checks passed, as theirs were.
  it("says a change waiting for its batch waits, never that a check runs", () => {
    const started = Date.parse("2026-12-09T22:41:00Z");
    const facts = taskFactsOf(
      detail({
        delivery: {
          mode: "queue-pr",
          changeLabel: "inf/keep-the-batch-in-line",
          ci: "pending",
          ciAt: Date.parse("2026-12-10T02:00:00Z"),
          ciStartedAt: started,
          headSha: "b1c4e2a",
          checks: {
            headSha: "b1c4e2a",
            absenceDeclared: false,
            items: [
              { name: "check", state: "success" },
              { name: "affected-journeys", state: "success" },
              { name: "infinitary/queue", state: "pending" },
            ],
          },
        },
      } as never),
      names,
    );
    expect(facts.delivery?.checks).toMatchObject({
      dot: "idle",
      words: "waiting for its batch · 2 passed",
      state: "waiting for its batch",
      span: null,
    });
  });

  it("still says a change's own check runs beside its batch wait", () => {
    const facts = taskFactsOf(
      detail({
        delivery: {
          mode: "queue-pr",
          changeLabel: "inf/keep-the-batch-in-line",
          ci: "pending",
          headSha: "b1c4e2a",
          checks: {
            headSha: "b1c4e2a",
            absenceDeclared: false,
            items: [
              { name: "check", state: "success" },
              { name: "affected-journeys", state: "pending" },
              { name: "infinitary/queue", state: "pending" },
            ],
          },
        },
      } as never),
      names,
    );
    expect(facts.delivery?.checks).toMatchObject({
      dot: "running",
      words: "waiting for its batch · 1 passed · 1 running",
      state: "running",
    });
  });

  it("keeps a review's verdict beside the checks, and only it once the task has closed", () => {
    const delivery = {
      mode: "direct-pr" as const,
      prNumber: 84,
      ci: "red" as const,
      reviewVerdict: "findings" as const,
      reviewRisk: "high" as const,
    };
    expect(taskFactsOf(detail({ delivery }), names).delivery).toEqual({
      change: { noun: "Pull request", label: "#84", url: null },
      checks: { dot: "failed", words: "failed", state: "failed", at: null, span: null },
      review: { dot: "warn", words: "findings · risk high" },
    });
    // A closed task names its change once, on its closing line.
    expect(
      taskFactsOf(detail({ status: "done", closedReason: "merged", delivery }), names).delivery,
    ).toEqual({
      change: null,
      checks: null,
      review: { dot: "warn", words: "findings · risk high" },
    });
  });

  // INF-6536 finding 3: a pass a takeover carries names the task that earned it.
  it("names the task that earned a carried pass", () => {
    const delivery = {
      mode: "queue-pr" as const,
      reviewVerdict: "pass" as const,
      reviewSha: "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a098",
      reviewRisk: "low" as const,
      reviewFrom: { taskId: "t0", key: "INF-6468", title: "Sort the Now panel", proof: true },
    };
    expect(taskFactsOf(detail({ delivery }), names).delivery?.review).toEqual({
      dot: "ok",
      words: "passed in INF-6468 4f1c2b9 · risk low",
    });
  });

  // INF-3141 (the captain's direction 1): a screen that shows a review as
  // passed shows the version it read, and flags a pass that the home says
  // does not cover the version on offer.
  it("names the version a pass read, and reads one that does not cover the version on offer as earlier", () => {
    const delivery = {
      mode: "direct-pr" as const,
      prNumber: 84,
      headSha: "fedcba9876543210fedcba9876543210fedcba98",
      reviewVerdict: "pass" as const,
      reviewSha: "0123456789abcdef0123456789abcdef01234567",
      reviewRisk: "low" as const,
    };
    expect(
      taskFactsOf(detail({ delivery: { ...delivery, reviewCovers: true } }), names).delivery
        ?.review,
    ).toEqual({ dot: "ok", words: `${REVIEW_WORDS.pass} 0123456 · risk low` });
    expect(
      taskFactsOf(detail({ delivery: { ...delivery, reviewCovers: false } }), names).delivery
        ?.review,
    ).toEqual({ dot: "warn", words: `${REVIEW_EARLIER_WORDS} 0123456 · risk low` });
  });

  it("reads the task's own browser: the crewmate drives while its turn runs, then nobody does", () => {
    const open = {
      state: "open" as const,
      site: "localhost:5173",
      url: "http://localhost:5173/signup",
      title: "Sign up",
      did: 'clicked "Send"',
    };
    expect(taskFactsOf(detail(), names).browser).toBeNull();
    expect(
      taskFactsOf(
        detail({
          browser: open,
          activity: "running",
          workPosture: { state: "active", reason: "turn" },
        }),
        names,
      ).browser,
    ).toEqual({ site: "localhost:5173", words: "the crewmate is driving", driver: "crewmate" });
    // Background work or a wait on the checks is not a turn: nobody uses the page.
    for (const workPosture of [
      { state: "active", reason: "job" },
      { state: "idle", reason: "checks" },
      { state: "idle", reason: "captain" },
    ] as const) {
      expect(taskFactsOf(detail({ browser: open, workPosture }), names).browser).toEqual({
        site: "localhost:5173",
        words: "nobody is driving",
        driver: "nobody",
      });
    }
    // A record read without a posture falls back to the activity.
    expect(browserDriverOf({ activity: "starting", workPosture: undefined })).toBe("crewmate");
    expect(browserDriverOf({ activity: "idle", workPosture: undefined })).toBe("nobody");
  });

  it('says when the browser is in the captain\'s hands, whatever the turn (docs/task-browser.md, "Taking control")', () => {
    const open = {
      state: "open" as const,
      site: "aurora.example",
      url: "http://aurora.example/signin",
      title: "Sign in",
    };
    const turn = {
      activity: "running" as const,
      workPosture: { state: "active" as const, reason: "turn" as const },
    };
    const line = (control: "waiting" | "taking" | "captain") =>
      taskFactsOf(detail({ browser: { ...open, control }, ...turn }), names).browser;
    expect(line("waiting")).toEqual({
      site: "aurora.example",
      words: "paused for your help",
      driver: "waiting",
    });
    expect(line("taking")).toEqual({
      site: "aurora.example",
      words: "you are taking control",
      driver: "taking",
    });
    expect(line("captain")).toEqual({
      site: "aurora.example",
      words: "you have control",
      driver: "captain",
    });
  });

  it("says what stopped the task's browser, and offers Open again until the task closes", () => {
    const stopped = (why: TaskBrowserStop) => ({
      state: "stopped" as const,
      site: "localhost:5173",
      url: "http://localhost:5173/",
      stopped: why,
      at: now,
    });
    expect(taskFactsOf(detail({ browser: stopped("captain") }), names).browser).toEqual({
      site: "localhost:5173",
      words: "you stopped it",
    });
    expect(taskFactsOf(detail({ browser: stopped("idle") }), names).browser?.words).toBe(
      "stopped after 30 minutes unused",
    );
    expect(canOpenAgain(stopped("crewmate"))).toBe(true);
    expect(canOpenAgain(stopped("task-closed"))).toBe(false);
  });
});
