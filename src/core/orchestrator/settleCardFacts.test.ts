import {
  type Card,
  RISK_DIMENSIONS,
  type RiskDeclaration,
  SETTLE_FACT_VALUE_CLASS,
  splitSettleFacts,
  type TaskFactsPart,
} from "@shared/cards";
import type { ChangePresentation } from "@shared/changePresentation";
import { checkSnapshotState, checkSnapshotSummary } from "@shared/checkSnapshot";
import {
  checksDuration,
  checksFinishedAgo,
  checksRestWords,
  checksSpanOf,
  checksSpanWords,
} from "@shared/checksSpan";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { wordSaidBody } from "@shared/i18n/said";
import type { ProjectSettingChange } from "@shared/projectFiles";
import { BATCH_CHECK_WORDS, CHECK_WORDS, REVIEW_WORDS, RUN_WATCH_WORDS } from "@shared/vocabulary";
import { describe, expect, it } from "vitest";
import {
  SHORT_VALIDATION_MANIFEST,
  SHORT_VALIDATION_SECTION,
  screenReaderLookup,
  writeShortValidationRunbook,
} from "../../../tests/helpers/cardSectionRunbook";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { WorkflowJobLine } from "../forge";
import { readCardSections } from "../runbooks/cardSections";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { CardService } from "./cardService";
import { CHECK_VERDICT_WORDS } from "./checkVerdicts";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { RUN_WATCH_TICK_MS, type RunReading, RunWatcher } from "./runWatch";
import {
  emittedSettleFacts,
  heldLine,
  type MergeBehind,
  SettleFacts,
  settleCardFacts,
  settleFactsTargetOf,
} from "./settleCardFacts";
import { filledSections } from "./storySections";

/**
 * INF-3220: a merge card's Checks state read passed while the crewmate held
 * the card for a requested phone check, which waited 87 minutes for a free
 * phone Mac; nothing on the card showed that wait. The captain picked the
 * fix "Show watched requested checks on the card's checks line": each
 * requested run the app watches for the version on offer gets its own state
 * beside the pull request's checks, saying whether it is queued or running
 * and for how long.
 *
 * The readings are that phone run's own, as GitHub listed its jobs: the
 * request check finished at 7:25 PM, both device jobs then waited for a
 * phone Mac, and the iPhone job started at 8:52 PM.
 */
const HEAD = "5b69b7e32257d7e49adb27d02ea21019ca45d3f4";
const EARLIER = "9c551a6d0b2f4e1a8c3d5b7e9f1a2c4e6b8d0f13";
const RUN = 42_556_230_196;
const PAGE = `https://github.com/infinitary-labs/infinitary/actions/runs/${RUN}`;

function phoneRun(head: string, iPhone: string): RunReading {
  const job = (id: number, name: string, status: string, conclusion: string | null) =>
    ({ id, name, status, conclusion, failedAt: null }) satisfies WorkflowJobLine;
  return {
    run: {
      id: RUN,
      name: "phone",
      headSha: head,
      branch: "fm/task-3572be25",
      attempt: 1,
      status: "in_progress",
      conclusion: null,
      url: PAGE,
      startedAt: Date.parse("2026-11-09T03:24:27Z"),
    },
    list: {
      jobs: [
        job(128_962_436_071, "Manual request · Check phone check request", "completed", "success"),
        job(128_962_437_534, "Manual request · Export phone pictures", "completed", "skipped"),
        job(128_962_790_003, "Manual request · Phone checks (iPad)", "queued", null),
        job(128_962_790_073, "Manual request · Phone checks (iPhone)", iPhone, null),
      ],
      total: 4,
      complete: true,
    },
  };
}

describe("a merge card's requested runs (INF-3220)", () => {
  it("shows a watched run at the version on offer as queued, then running, each with how long", async () => {
    const queuedAt = Date.parse("2026-11-09T03:25:45Z");
    const iPhoneStarted = Date.parse("2026-11-09T04:52:30Z");
    let now = queuedAt;
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => now });
    seedTask(tasks, { id: "t1", title: "Show the card's pictures", status: "completed" });
    seedDelivery(tasks, "t1", {
      mode: "direct-pr",
      prNumber: 412,
      headSha: HEAD,
      ci: "green",
      ciAt: queuedAt,
      runWatches: [
        { runId: RUN, name: "phone", attempt: 1, since: queuedAt, nextAt: queuedAt },
        // A run for the version the pull request held before, still watched.
        {
          runId: 42_550_288_172,
          name: "journeys",
          attempt: 1,
          since: queuedAt - 30 * 60_000,
          nextAt: queuedAt + 24 * 60 * 60_000,
          reading: {
            head: EARLIER,
            url: "https://github.com/infinitary-labs/infinitary/actions/runs/42550288172",
            state: "running",
            since: queuedAt - 30 * 60_000,
            at: queuedAt - 60_000,
          },
        },
      ],
    });
    let reading = phoneRun(HEAD, "queued");
    const watcher = new RunWatcher({
      tasks,
      inbox: { woken: () => false },
      read: async () => reading,
      steer: async () => undefined,
    });
    const facts = new SettleFacts(
      {
        tasks,
        repos: { get: () => undefined },
      } as unknown as CrewSupervisorOptions,
      { now: () => now, taskDelivery: () => "direct-pr", reviewOpen: () => false },
    );
    const cells = () =>
      [
        ...(facts.strip("t1") ?? "").matchAll(
          /<span class="inf-foot-state" data-fact="run"[^>]*>.*?<span class="inf-foot-k">(.*?)<\/span> <span class="[^"]*">(.*?)<\/span><\/span>/g,
        ),
      ].map(([, label, value]) => ({ label, words: value?.replace(/<[^>]*>/g, "") }));

    await watcher.poll(now);
    // Read every minute while the device jobs wait: the wait keeps its start.
    for (now += RUN_WATCH_TICK_MS; now < iPhoneStarted; now += RUN_WATCH_TICK_MS)
      await watcher.poll(now);
    expect(cells()).toEqual([
      {
        label: "phone",
        words: `${RUN_WATCH_WORDS.queued} for ${checksDuration(now - queuedAt)}`,
      },
    ]);
    expect(facts.strip("t1")).toContain(`<a href="${PAGE}">`);
    expect(facts.strip("t1")).toContain(`class="${SETTLE_FACT_VALUE_CLASS}"`);

    reading = phoneRun(HEAD, "in_progress");
    const started = now;
    await watcher.poll(now);
    now += 5 * RUN_WATCH_TICK_MS;
    expect(cells()).toEqual([
      {
        label: "phone",
        words: `${RUN_WATCH_WORDS.running} for ${checksDuration(now - started)}`,
      },
    ]);

    // A newer version on offer: the run read at the earlier one leaves the strip.
    seedDelivery(tasks, "t1", { headSha: "0d4e2b6f8a1c3e5d7b9f2a4c6e8d0b1f3a5c7e9d" });
    expect(cells()).toEqual([]);
  });
});

/**
 * INF-3709: the captain said of the merge card's foot, eleven equal cells
 * beside the buttons, that it threw too much information at the reader with
 * no arrangement, and approved the plan's status line with the answers
 * "check counts: on rest" and "layout: status line". These tests hold what
 * that plan promises of the strip's own markup: one state per fact, sorted
 * by how much it needs the captain; the counts, duration and read times on
 * rest; and every state with words on rest reached with Tab.
 *
 * The record is the phone run's own pull request once its checks passed: the
 * three skipped jobs and the one passing check GitHub listed, the phone run
 * still waiting for a phone Mac, and an independent review that came back
 * with findings.
 */
describe("a merge card's status line (INF-3709)", () => {
  const startedAt = Date.parse("2026-11-09T03:11:20Z");
  const finishedAt = Date.parse("2026-11-09T03:18:52Z");
  const readAt = Date.parse("2026-11-09T03:25:45Z");
  const now = readAt + 4 * 60_000;
  const checks = {
    headSha: HEAD,
    absenceDeclared: false,
    items: [
      { name: "journey-repeats", state: "skipped" as const },
      { name: "phone-affected", state: "skipped" as const },
      { name: "replay-gate", state: "skipped" as const },
      { name: "typecheck-lint-build", state: "success" as const, startedAt, finishedAt },
    ],
  };
  const strip = (review: Parameters<typeof seedDelivery>[2] = {}) => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => now });
    seedTask(tasks, { id: "t1", title: "Show the card's pictures", status: "completed" });
    seedDelivery(tasks, "t1", {
      mode: "direct-pr",
      prNumber: 412,
      headSha: HEAD,
      ci: "green",
      ciAt: readAt,
      ciStartedAt: startedAt,
      ciFinishedAt: finishedAt,
      checks,
      runWatches: [
        {
          runId: RUN,
          name: "phone",
          attempt: 1,
          since: readAt,
          nextAt: now + RUN_WATCH_TICK_MS,
          reading: { head: HEAD, url: PAGE, state: "queued", since: readAt, at: now - 60_000 },
        },
      ],
      reviewVerdict: "findings",
      reviewSha: HEAD,
      reviewRisk: "medium",
      reviewRiskNote: "one production line moves.",
      ...review,
    });
    const facts = new SettleFacts(
      { tasks, repos: { get: () => undefined } } as unknown as CrewSupervisorOptions,
      { now: () => now, taskDelivery: () => "direct-pr", reviewOpen: () => false },
    );
    return facts.strip("t1") ?? "";
  };
  /** Each state of the line in the order drawn: its fact, level, opening tag and words. */
  const states = (html: string) =>
    [
      ...html.matchAll(
        /(<span class="inf-foot-state[^"]*" data-fact="(\w+)" data-level="(\w+)"[^>]*>)<svg.*?<\/svg>(.*?)<\/span><\/span>/g,
      ),
    ].map(([, tag, fact, level, words]) => ({
      fact,
      level,
      tag: tag ?? "",
      words: (words ?? "").replace(/<[^>]*>/g, ""),
    }));

  it("draws one state per fact, the one that needs the captain first and the passed one last", () => {
    const line = states(strip());
    // The record holds them checks, run, review: the line sorts them.
    expect(line.map(({ fact, level }) => `${fact} ${level}`)).toEqual([
      "review warn",
      "run waiting",
      "checks ok",
    ]);
    expect(line.map(({ words }) => words)).toEqual([
      `Review ${REVIEW_WORDS.findings}`,
      `phone ${RUN_WATCH_WORDS.queued} for ${checksDuration(now - readAt)}`,
      `Checks ${checkSnapshotState(checks)} · ${checksFinishedAgo(finishedAt, now)}`,
    ]);
    // The reference follows the states, on the same line.
    const html = strip();
    expect(html.indexOf('class="inf-foot-ref"')).toBeGreaterThan(
      html.lastIndexOf('class="inf-foot-state'),
    );
    expect(html.match(/<p class="inf-foot-line">/g)).toHaveLength(1);
  });

  it("keeps the counts, how long the checks took and when they were read for rest", () => {
    const span = checksSpanOf({
      ci: "green",
      checks,
      headSha: HEAD,
      ciStartedAt: startedAt,
      ciFinishedAt: finishedAt,
    });
    if (!span) throw new Error("the passed checks have a span");
    const rest = checksRestWords(
      span,
      readAt,
      checksSpanWords(checkSnapshotSummary(checks).words, span, now),
    );
    expect(rest).toContain(checksDuration(finishedAt - startedAt));
    const html = strip();
    const state = states(html).find(({ fact }) => fact === "checks");
    expect(state?.tag).toContain(`title="${rest}"`);
    // In the open the state says one word and its age, never the counts.
    expect(state?.words).not.toContain("skipped");
    // The same words stand on the line a keyboard's focus shows under the states.
    expect(html).toContain(
      `<span class="inf-foot-rest" data-rest="checks" aria-hidden="true">${rest}</span>`,
    );
  });

  // INF-6536 finding 3: a pass a takeover carries from the task that earned
  // it names that task on the merge card.
  it("names the task that earned a carried pass", () => {
    const line = states(
      strip({
        reviewVerdict: "pass",
        reviewFrom: {
          taskId: "t0",
          key: "INF-6468",
          title: "Show the card's pictures",
          proof: false,
        },
      }),
    );
    expect(line.find(({ fact }) => fact === "review")).toMatchObject({
      level: "ok",
      words: "Review passed in INF-6468",
    });
  });

  it("makes each state with words on rest a Tab stop, by itself or through its link", () => {
    const line = states(strip());
    const tag = (fact: string) => line.find((state) => state.fact === fact)?.tag ?? "";
    expect(tag("checks")).toContain('tabindex="0"');
    expect(tag("review")).toContain('tabindex="0"');
    // The run's words are a link to its page, which is the Tab stop.
    expect(tag("run")).not.toContain("tabindex");
    expect(strip()).toContain(`<a href="${PAGE}">${RUN_WATCH_WORDS.queued} for`);
  });
});

// Intent: INF-8759's approved plan, piece 1: "The strip adds one Review
// line. It names who the review waits on, or who asked for changes, or says
// no one is asked yet." It is drawn as Approval, beside the crew's own
// Review state, so the two never share a label.
describe("a merge card's Approval state (INF-8759)", () => {
  const now = Date.parse("2026-11-30T18:00:00Z");
  const strip = (pullReview: Parameters<typeof seedDelivery>[2]["pullReview"]) => {
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true, now: () => now });
    seedTask(tasks, { id: "t1", title: "Show the card's pictures", status: "completed" });
    seedDelivery(tasks, "t1", {
      mode: "direct-pr",
      prNumber: 412,
      headSha: HEAD,
      ci: "green",
      ciAt: now,
      ...(pullReview ? { pullReview } : {}),
    });
    const facts = new SettleFacts(
      { tasks, repos: { get: () => undefined } } as unknown as CrewSupervisorOptions,
      { now: () => now, taskDelivery: () => "direct-pr", reviewOpen: () => false },
    );
    const html = facts.strip("t1") ?? "";
    // The state's own markup runs to the next state, its rest line or the line's end.
    const state = html
      .split(/(?=<span class="inf-foot-(?:state|rest)|<\/p>)/)
      .find((part) => part.includes('data-fact="approval"'));
    if (!state) return undefined;
    return {
      level: state.match(/data-level="(\w+)"/)?.[1],
      words: state
        .replace(/<svg.*?<\/svg>/, "")
        .replace(/<[^>]*>/g, "")
        .trim(),
    };
  };
  const at = { number: 412, head: HEAD, at: now - 60_000 };

  it("names the code owners it waits on", () => {
    expect(
      strip({
        state: "required",
        waitsOn: [{ name: "octo/web-owners", team: true, codeOwner: true }],
        ...at,
      }),
    ).toEqual({ level: "waiting", words: "Approval waits on @octo/web-owners (code owners)" });
  });

  // INF-8780 review, f4: a code owner is marked whoever else the review waits on.
  it("marks the code owners among other reviewers", () => {
    expect(
      strip({
        state: "required",
        waitsOn: [{ name: "alice" }, { name: "octo/web-owners", team: true, codeOwner: true }],
        ...at,
      }),
    ).toEqual({
      level: "waiting",
      words: "Approval waits on @alice, @octo/web-owners (code owners: @octo/web-owners)",
    });
  });

  it("names who asked for changes", () => {
    expect(strip({ state: "changes-requested", changesBy: [{ name: "bob" }], ...at })).toEqual({
      level: "warn",
      words: "Approval changes requested by @bob",
    });
  });

  it("says no one is asked yet when the host names no one", () => {
    expect(strip({ state: "required", ...at })).toEqual({
      level: "waiting",
      words: "Approval required, no one is asked yet",
    });
  });

  // INF-8780 f1, the captain's answer: a sign-in GitHub lets skip the review
  // reads that it may merge without it, since its button merges at once.
  it("says when the sign-in may merge without the review", () => {
    expect(
      strip({ state: "required", waitsOn: [{ name: "alice" }], signInMaySkip: true, ...at }),
    ).toEqual({
      level: "waiting",
      words: "Approval waits on @alice; your sign-in may merge without it",
    });
  });

  it("shows nothing once approved, or for a review of an earlier version", () => {
    expect(strip({ state: "approved", ...at })).toBeUndefined();
    expect(
      strip({ state: "required", waitsOn: [{ name: "alice" }], ...at, head: EARLIER }),
    ).toBeUndefined();
    expect(strip(undefined)).toBeUndefined();
  });
});

// INF-8759 piece 2: before the click, the strip's Pull request line reads
// "#42 · draft · your click marks it ready" (the captain's answer on the
// review of INF-8763: no claim that it is unseen), and the Approval line
// "names who the click asks, or says no one would be asked automatically".
describe("a merge card's review draft (INF-8759 piece 2)", () => {
  const now = Date.parse("2026-11-30T18:00:00Z");
  const at = { number: 412, head: HEAD, at: now - 60_000 };
  const line = (delivery: {
    reviewDraft?: { number: number; draft: boolean };
    pullReview?: Parameters<typeof seedDelivery>[2]["pullReview"];
  }) => {
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true, now: () => now });
    seedTask(tasks, { id: "t1", title: "Show the card's pictures", status: "completed" });
    seedDelivery(tasks, "t1", {
      mode: "direct-pr",
      prNumber: 412,
      headSha: HEAD,
      ci: "green",
      ciAt: now,
      ...delivery,
    });
    const facts = new SettleFacts(
      { tasks, repos: { get: () => undefined } } as unknown as CrewSupervisorOptions,
      { now: () => now, taskDelivery: () => "direct-pr", reviewOpen: () => false },
    );
    const html = facts.strip("t1") ?? "";
    const words = (fact: string) =>
      html
        .split(/(?=<span class="inf-foot-(?:state|rest)|<span data-fact=|<\/p>)/)
        .find((part) => part.includes(`data-fact="${fact}"`))
        ?.replace(/<svg.*?<\/svg>/, "")
        .replace(/<[^>]*>/g, "")
        .trim();
    return { change: words("change"), approval: words("approval") };
  };
  const draft = { number: 412, draft: true };

  it("says the click marks the draft ready and names who it asks, code owners marked", () => {
    expect(
      line({
        reviewDraft: draft,
        pullReview: {
          state: "required",
          asks: [{ name: "alice" }, { name: "acme/web-owners", team: true, codeOwner: true }],
          ...at,
        },
      }),
    ).toEqual({
      change: "#412 · draft · your click marks it ready",
      approval:
        "Approval your click asks @alice and @acme/web-owners (code owners: @acme/web-owners), then merges once they approve",
    });
  });

  it("says no one would be asked automatically, and never reads an unknown as no one", () => {
    expect(
      line({ reviewDraft: draft, pullReview: { state: "none", asks: [], ...at } }).approval,
    ).toBe("Approval no one would be asked automatically; name a reviewer in a reply");
    expect(line({ reviewDraft: draft, pullReview: { state: "unknown", ...at } }).approval).toBe(
      "Approval your click sends it for review, then merges once approved",
    );
    expect(line({ reviewDraft: draft }).approval).toBe(
      "Approval your click sends it for review, then merges once approved",
    );
  });

  // Review finding eligibility-is-not-notification: who a draft's rules let
  // approve is not who the click asks.
  it("names who may approve, never as asked, when the host requests no one on ready", () => {
    expect(
      line({
        reviewDraft: draft,
        pullReview: {
          state: "unknown",
          asks: [{ name: "alice", codeOwner: true }, { name: "bob" }],
          asksEligible: true,
          ...at,
        },
      }).approval,
    ).toBe(
      "Approval your click sends it for review; its rules let @alice and @bob approve, then it merges once approved",
    );
  });

  // INF-8780, the captain's answer: such a sign-in "still merges at once".
  it("says a sign-in that may skip the review merges at once", () => {
    expect(
      line({
        reviewDraft: draft,
        pullReview: { state: "required", asks: [{ name: "alice" }], signInMaySkip: true, ...at },
      }).approval,
    ).toBe(
      "Approval your click marks it ready and merges at once; your sign-in may merge without a review",
    );
  });

  it("drops the draft words once it is ready, and for another pull request's draft", () => {
    expect(line({ reviewDraft: { number: 412, draft: false } })).toEqual({
      change: "#412",
      approval: undefined,
    });
    expect(line({ reviewDraft: { number: 7, draft: true } }).change).toBe("#412");
  });
});

// Intent: INF-5097 piece 1: the merge card's Batch check says how many times the
// change was sent back from its batches, with each reason and the checks that never
// ran there in its details.
describe("a merge card's batch check for a change sent back before (INF-5097)", () => {
  const now = Date.parse("2026-11-19T09:00:00Z");
  const strip = () => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => now });
    seedTask(tasks, { id: "t1", title: "Read dates with a time zone", status: "completed" });
    seedDelivery(tasks, "t1", {
      mode: "queue-pr",
      headSha: HEAD,
      ci: "green",
      ciAt: now,
      checks: {
        headSha: HEAD,
        absenceDeclared: false,
        items: [{ name: "typecheck-lint-build", state: "success" as const }],
      },
      queueStatus: {
        head: HEAD,
        sentBack: [
          {
            head: EARLIER,
            reason: "Its date test fails on the batch's version.",
            at: now - 3_600_000,
            notRun: ["journeys", "browser-tests"],
            change: "#31",
            link: "https://github.com/acme/meter/pull/31",
          },
          {
            head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
            reason: "Its repair still fails the leap-year <date> test.",
            at: now - 600_000,
            notRun: [],
            change: "#33",
          },
          // A batch whose checks were read only in part: which never ran is not known.
          {
            head: "9e1b5d3f7a2c8e4b0d6a1f9c3e7b5d2a8f4c0e6b",
            reason: "Its repair breaks the export of dates.",
            at: now - 300_000,
            change: "#35",
          },
        ],
      },
    });
    const facts = new SettleFacts(
      { tasks, repos: { get: () => undefined } } as unknown as CrewSupervisorOptions,
      { now: () => now, taskDelivery: () => "queue-pr", reviewOpen: () => false },
    );
    return facts.strip("t1") ?? "";
  };

  it("says how many times on the status line and each reason with its never-run checks in its details", () => {
    const html = strip();
    expect(html).toMatch(
      new RegExp(`data-fact="batch" data-level="warn"[^>]*>.*?${BATCH_CHECK_WORDS.sentBack(3)}`),
    );
    expect(html).toContain(
      `<details class="inf-foot-why" data-history="batch"><summary>${BATCH_CHECK_WORDS.sentBackSummary(3)}</summary><ul>` +
        `<li><a href="https://github.com/acme/meter/pull/31">#31</a>: Its date test fails on the batch's version. ${BATCH_CHECK_WORDS.neverRan(["journeys", "browser-tests"])}</li>` +
        "<li>#33: Its repair still fails the leap-year &lt;date&gt; test.</li>" +
        `<li>#35: Its repair breaks the export of dates. ${BATCH_CHECK_WORDS.neverRanUnknown}</li></ul></details>`,
    );
  });
});

// Intent: a Review finding card asks the captain about the work itself, so its
// strip shows none of the checks, their causes or the review's own state, which
// stay on the builder's merge card. The readings are a real review's: four
// checks failed at the reviewed version, three diagnosed as caused by the
// change and one as broken on main too, beside the review's findings.
describe("a Review finding card's strip", () => {
  const now = Date.parse("2026-11-21T20:34:00Z");
  const failedAt = now - 26 * 3_600_000;
  const failed = [
    "Manual request · Selected app journeys (Mac)",
    "Branch push · Code, build, affected tests and critical path (Linux)",
    "Manual request · Install and run the Windows app (fresh Windows 11)",
    "Manual request · Selected journeys (Linux; part 3/5)",
  ];
  const reading = () => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => now });
    seedTask(tasks, {
      id: "builder",
      title: "Make the address the default way to add a computer",
      status: "completed",
    });
    seedDelivery(tasks, "builder", {
      mode: "queue-pr",
      changeLabel: "inf/ssh-address-default-add-computer",
      headSha: HEAD,
      ci: "red",
      ciAt: failedAt,
      ciFinishedAt: failedAt,
      checks: {
        headSha: HEAD,
        absenceDeclared: false,
        items: failed.map((name) => ({ name, state: "failure" as const })),
      },
      ciRepair: {
        failures: [{ headSha: HEAD, checks: failed }],
        diagnoses: failed.map((check, index) => ({
          headSha: HEAD,
          check,
          classification: index === 1 ? ("baseline-blocked" as const) : ("own-regression" as const),
          evidence: "The failed step names an assertion this change added.",
          at: failedAt,
        })),
        repairs: [],
      },
      changeLines: { base: EARLIER, head: HEAD, added: 6673, deleted: 558, at: now },
      reviewVerdict: "findings",
      reviewSha: HEAD,
      reviewRisk: "medium",
    });
    const facts = new SettleFacts(
      { tasks, repos: { get: () => undefined } } as unknown as CrewSupervisorOptions,
      { now: () => now, taskDelivery: () => "queue-pr", reviewOpen: () => false },
    );
    return {
      facts: (part: TaskFactsPart) => facts.strip("builder", part),
      othersOpen: () => true,
      followups: () => undefined,
    };
  };
  const finding = {
    title: "Review of the address change: notices during a folder move or a second launch",
    body: "<p>If two launches are refused at once, should the second show its own question?</p>",
    reviewTaskId: "review",
    actions: [
      { id: "send", label: "Send choices", default: true },
      { id: "not-now", label: "Not now", declines: true as const },
    ],
  };
  const states = ["checks", "run", "batch", "review", "override"];
  const factsOf = (body: string) =>
    [...body.matchAll(/data-fact="(\w+)"/g)].map(([, fact]) => fact ?? "");

  it("names the change it asks about and none of its checks, which its merge card keeps", () => {
    const read = reading();
    const card = emittedSettleFacts(finding, read).body;
    expect(factsOf(card)).toEqual(["project", "change", "lines"]);
    expect(card).not.toContain("inf-foot-needs");
    for (const verdict of Object.values(CHECK_VERDICT_WORDS)) expect(card).not.toContain(verdict);

    const merge = emittedSettleFacts(
      {
        ...finding,
        title: "The address is the default way to add a computer",
        reviewTaskId: undefined,
        actions: [{ id: "merge", label: "Merge", effect: { kind: "merge", after: "close" } }],
      },
      read,
    ).body;
    expect(factsOf(merge).filter((fact) => states.includes(fact))).toEqual(["checks", "review"]);
    expect(merge.split(CHECK_VERDICT_WORDS["own-regression"])).toHaveLength(4);
    expect(merge).toContain(CHECK_VERDICT_WORDS["baseline-blocked"]);
  });

  it("drops the checks from a card that went up with the whole strip on its next refresh", () => {
    const read = reading();
    const shown: Card = {
      ...finding,
      id: "card-review-1",
      taskId: "review",
      author: "crewmate",
      meta: "crewmate",
      priority: 40,
      status: "ready",
      createdAt: now - 60_000,
      body: `${finding.body}${read.facts("whole")}`,
    };
    expect(factsOf(shown.body)).toContain("checks");
    const refreshed = settleCardFacts(shown, read).body;
    expect(factsOf(refreshed)).toEqual(["project", "change", "lines"]);
    expect(refreshed).toBe(`${finding.body}${read.facts("reference")}`);
  });
});

// Intent: the captain's pick on INF-8206's review, "Keep the held card's line current; test
// what you see": a merge card held for unpushed commits kept saying they must be pushed after
// the push landed, while it waited to be shown again at the pushed version.
describe("a held merge card's line", () => {
  const merge = {
    id: "merge",
    label: "Merge",
    effect: { kind: "merge" as const, after: "close" as const },
  };
  const why = "<p>Edit command moves into the three-dot menu.</p>";
  const held = {
    id: "merge-edit-in-menu",
    title: "Edit command sits in the three-dot menu",
    body: `${heldLine("unpushed", [merge])}${why}`,
    actions: [{ id: "not-now", label: "Not now", declines: true as const }],
  } as Card;
  const settled = (behind: MergeBehind | null, card: Card = held) =>
    settleCardFacts(card, {
      facts: () => undefined,
      othersOpen: () => false,
      behind: () => behind,
    });

  it("says a newer version was pushed once the push lands, keeping the Merge it holds", () => {
    const card = settled({ why: "pushed", shown: EARLIER, current: HEAD });
    expect(card.body).toContain(m.mergeHeldPushed());
    expect(card.body).not.toContain(m.mergeHeldUnpushed());
    expect(card.body).toContain(why);
    expect(card.actions).toEqual(held.actions);
    expect(settled(null, card).actions).toEqual([merge, ...held.actions]);
  });
});

/**
 * INF-8259's approved plan, the captain's answer: a section may add a state
 * to the merge card's foot, its runbook giving the words in each language.
 * The state counts the list its runbook names in the offered change's
 * story, and shows nothing for a section without a foot or a story written
 * for another version.
 */
describe("a merge card's section state", () => {
  const lookup = screenReaderLookup();
  const pages = [
    { page: "Sign in", result: "passed" },
    { page: "Settings", result: "passed" },
  ];
  const story = (head: string, sections: Parameters<typeof filledSections>[0]) =>
    ({
      version: 2,
      taskId: "t1",
      revision: 1,
      title: "fix: name the sign in button",
      base: EARLIER,
      head,
      destination: { kind: "branch", origin: "https://github.com/example-studio/sign-in" },
      why: ["A screen reader read the sign in button only as button."],
      whatChanged: ["The sign in button has a name."],
      before: ["The screen reader said button."],
      after: ["It says Sign in, button."],
      views: [],
      noPicture: "Nothing on screen changed.",
      checked: [],
      cardSections: filledSections(sections, lookup),
      verification: [],
      risk: Object.fromEntries(
        RISK_DIMENSIONS.map((dimension) => [dimension, { level: "low", why: "One label" }]),
      ) as RiskDeclaration,
      requiredActions: [],
      unfinished: [],
      projectText: "",
      pictures: [],
      assets: [],
    }) as ChangePresentation;
  const strip = (saved: ChangePresentation, runbooks?: CrewSupervisorOptions["runbooks"]) => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => 0 });
    seedTask(tasks, { id: "t1", title: "Name the sign in button", status: "completed" });
    seedDelivery(tasks, "t1", { mode: "local-only", headSha: HEAD });
    tasks.delivery.updateChangePresentation("t1", () => ({ revisions: [saved], receipts: [] }));
    const facts = new SettleFacts(
      { tasks, repos: { get: () => undefined }, runbooks } as unknown as CrewSupervisorOptions,
      { now: () => 0, taskDelivery: () => "local-only", reviewOpen: () => false },
    );
    return facts.strip("t1") ?? "";
  };
  const section = (body: string) =>
    body.match(
      /<span class="inf-foot-state[^"]*" data-fact="section".*?class="inf-foot-v">.*?<\/span><\/span>/,
    )?.[0];

  it("counts the list its runbook names, worded in the window's language", () => {
    const state = section(strip(story(HEAD, [{ id: "screen-reader", data: { pages } }]))) ?? "";
    expect(state).toContain('data-section="screen-reader"');
    expect(inLanguage("en", () => wordSaidBody(state).body)).toContain(">Screen reader<");
    expect(inLanguage("en", () => wordSaidBody(state).body)).toContain(">2 pages<");
    expect(inLanguage("de", () => wordSaidBody(state).body)).toContain(">Bildschirmleser<");
    expect(inLanguage("de", () => wordSaidBody(state).body)).toContain(">2 Seiten<");
    // A language the runbook does not word falls back to its English.
    expect(inLanguage("fr", () => wordSaidBody(state).body)).toContain(">2 pages<");
  });

  it("counts the record for a runbook that redraws Live validation with a foot (the captain's choice on the review)", () => {
    const counted = {
      ...SHORT_VALIDATION_MANIFEST,
      cardSections: [
        {
          ...SHORT_VALIDATION_SECTION,
          foot: { label: "footLabel", value: "footRows", count: "rows" },
        },
      ],
    };
    const root = writeShortValidationRunbook({
      "runbook.json": JSON.stringify(counted),
      "messages/en.json": JSON.stringify({
        footLabel: "Live",
        footRows: { plural: "count", one: "{count} scenario", other: "{count} scenarios" },
      }),
    });
    const [redrawn] = readCardSections(root, counted);
    const runbooks = {
      cardSection: (id: string) => (id === "live-validation" ? redrawn : undefined),
    } as unknown as CrewSupervisorOptions["runbooks"];
    const validated = {
      ...story(HEAD, []),
      liveValidation: {
        label: "Demonstrated for this version",
        reason: "Every required scenario passed live on this version.",
        revision: 1,
        rows: [
          {
            id: "sign-in",
            action: "Sign in with a screen reader on",
            result: "Passed live",
            reason: "The reader said Sign in, button.",
            evidence: [],
          },
          {
            id: "settings",
            action: "Open settings with a screen reader on",
            result: "Passed live",
            reason: "The reader named every row.",
            evidence: [],
          },
        ],
      },
    } as ChangePresentation;
    const state = section(strip(validated, runbooks)) ?? "";
    expect(state).toContain('data-section="live-validation"');
    expect(inLanguage("en", () => wordSaidBody(state).body)).toContain(">Live<");
    expect(inLanguage("en", () => wordSaidBody(state).body)).toContain(">2 scenarios<");
    // The app's own Live validation declares no foot.
    expect(section(strip(validated))).toBeUndefined();
  });

  it("shows nothing for the crewmate's own section, or a story written for another version", () => {
    const own = {
      title: "Load test",
      place: "checked" as const,
      card: "<p>Held 200 sign ins a second.</p>",
      text: ["Held 200 sign ins a second."],
    };
    expect(section(strip(story(HEAD, [own])))).toBeUndefined();
    expect(
      section(strip(story(EARLIER, [{ id: "screen-reader", data: { pages } }]))),
    ).toBeUndefined();
  });
});

// INF-8221's approved plan, the project-file-rules part: the merge card's
// host strip says what merging does to the repository's own rules, one
// sentence each, from the paths the change touches under `.infinitary/`.
describe("a merge card's project files line", () => {
  const now = Date.parse("2026-12-01T20:00:00Z");
  const strip = (
    projectFiles: { path: string; change: "add" | "edit" | "remove" }[],
    head = HEAD,
    projectSettings?: ProjectSettingChange[],
  ) => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => now });
    seedTask(tasks, {
      id: "t1",
      title: "Reword the intake rule",
      status: "completed",
      repoId: "repo-harbour",
    });
    seedDelivery(tasks, "t1", {
      mode: "queue-pr",
      headSha: HEAD,
      changeLines: {
        head,
        base: EARLIER,
        added: 4,
        deleted: 1,
        at: now,
        projectFiles,
        ...(projectSettings ? { projectSettings } : {}),
      },
    });
    const facts = new SettleFacts(
      {
        tasks,
        repos: { get: () => undefined },
        fileRules: () => [
          {
            name: "Outside intake",
            source: { repoId: "repo-harbour", key: "outside-intake", commit: HEAD },
          },
        ],
      } as unknown as CrewSupervisorOptions,
      { now: () => now, taskDelivery: () => "queue-pr", reviewOpen: () => false },
    );
    const html = facts.strip("t1") ?? "";
    const line = html.match(/<div class="inf-foot-files" data-project-files>(.*?)<\/div>/)?.[1];
    return line === undefined
      ? undefined
      : [...line.matchAll(/<p [^>]*>([^<]*)<\/p>/g)].map((each) => each[1]);
  };

  it("names each rule by its name, the settings and any other file the change reaches", () => {
    expect(
      strip([
        { path: ".infinitary/rules/outside-intake.md", change: "edit" },
        { path: ".infinitary/rules/triage.json", change: "add" },
        { path: ".infinitary/rules/triage.md", change: "add" },
        { path: ".infinitary/settings.json", change: "edit" },
        { path: ".infinitary/notes.txt", change: "add" },
      ]),
    ).toEqual([
      "Merging changes the Outside intake rule's prompt.",
      "Merging adds the triage rule, turned off.",
      "Merging changes the project's settings file.",
      "Merging changes .infinitary/notes.txt, which the app does not read.",
    ]);
  });

  // The plan's project-file-settings part: the merge card line names what
  // merging does to each setting the repository's settings file sets.
  it("names what merging does to each setting the settings file sets", () => {
    expect(
      strip([{ path: ".infinitary/settings.json", change: "edit" }], HEAD, [
        { key: "rigor", change: "set", to: "reviewed" },
        { key: "requireChecks", change: "set", to: false },
        { key: "scope", change: "remove" },
      ]),
    ).toEqual([
      "Merging sets this repository's rigor to Careful.",
      "Merging stops requiring pull request checks for this repository.",
      "Merging returns this repository's scope to the one saved in the app.",
    ]);
  });

  it("shows no line for a change outside the folder, or one read at another version", () => {
    expect(strip([])).toBeUndefined();
    expect(
      strip([{ path: ".infinitary/rules/outside-intake.md", change: "edit" }], EARLIER),
    ).toBeUndefined();
  });
});

// Issue #619: each merge card's fact strip draws from its own offer target
// (PR number, destination branch, head, or merge review id), reading link,
// checks, and review from that PR's ChangeRecord when non-current and omitting
// line counts rather than showing another PR's.
describe("SettleFacts.strip per-target facts (issue #619)", () => {
  const HEAD_7 = "1111111111111111111111111111111111111117";
  const HEAD_8 = "2222222222222222222222222222222222222228";
  const NOW = Date.parse("2026-12-06T04:00:00Z");

  function setupRepoAndTasks() {
    const db = openInMemoryDatabase();
    seedProject(db, {
      id: "repo-pr",
      path: "/tmp/meter",
      name: "meter-app",
      setupKind: "clone",
      origin: "https://github.com/o/r.git",
      runsOn: null,
      delivery: "direct-pr",
    });
    const repo = { id: "repo-pr", name: "meter-app", origin: "https://github.com/o/r.git" };
    const tasks = new TaskService({ db, strict: true, now: () => NOW });
    const facts = new SettleFacts(
      {
        tasks,
        repos: { get: (id: string) => (id === "repo-pr" ? repo : undefined) },
      } as unknown as CrewSupervisorOptions,
      { now: () => NOW, taskDelivery: () => "direct-pr", reviewOpen: () => false },
    );
    return { db, tasks, facts };
  }

  function snapshotFor(prNumber: number, headSha: string, ci: "green" | "red" | "pending") {
    const state = ci === "green" ? "success" : ci === "red" ? "failure" : "pending";
    return {
      headSha,
      prNumber,
      items: [{ name: `check-pr-${prNumber}`, state: state as "success" | "failure" | "pending" }],
      complete: true,
      absenceDeclared: false,
    };
  }

  it("reads link, checks, and review from a non-current PR's ChangeRecord and omits line counts", () => {
    const { tasks, facts } = setupRepoAndTasks();
    seedTask(tasks, {
      id: "t1",
      title: "Fix meter and label",
      status: "idle",
      repoId: "repo-pr",
      branch: "inf/meter-7",
    });
    // Record PR #7 while current so ChangeStore keeps its ChangeRecord.
    seedDelivery(tasks, "t1", {
      mode: "direct-pr",
      prNumber: 7,
      prUrl: "https://github.com/o/r/pull/7",
      changeLabel: "#7",
      headSha: HEAD_7,
      ci: "green",
      ciAt: NOW,
      checks: snapshotFor(7, HEAD_7, "green"),
      reviewVerdict: "pass",
      reviewSha: HEAD_7,
      changeLines: { base: EARLIER, head: HEAD_7, added: 12, deleted: 3, at: NOW },
    });
    // PR #8 becomes current with red checks, findings review, and different line counts.
    const rev8 = {
      id: "rev-8",
      kind: "github" as const,
      host: "github.com",
      owner: "o",
      name: "r",
      number: 8,
      headSha: HEAD_8,
      base: "main",
      branch: "inf/label-8",
      method: "squash" as const,
      title: "fix: label",
      at: NOW,
    };
    seedDelivery(tasks, "t1", {
      mode: "direct-pr",
      prNumber: 8,
      prUrl: "https://github.com/o/r/pull/8",
      changeLabel: "#8",
      headSha: HEAD_8,
      ci: "red",
      ciAt: NOW,
      checks: snapshotFor(8, HEAD_8, "red"),
      reviewVerdict: "findings",
      reviewSha: HEAD_8,
      changeLines: { base: EARLIER, head: HEAD_8, added: 240, deleted: 98, at: NOW },
      checkTarget: rev8,
      mergeReviews: [rev8],
    });

    const strip7 =
      facts.strip("t1", "whole", {
        prNumber: 7,
        repoId: "repo-pr",
        branch: "inf/meter-7",
        headSha: HEAD_7,
      }) ?? "";
    expect(strip7).toContain('href="https://github.com/o/r/pull/7"');
    expect(strip7).toContain(CHECK_WORDS.green);
    expect(strip7).toContain(REVIEW_WORDS.pass);
    expect(strip7).not.toContain("pull/8");
    expect(strip7).not.toContain('data-fact="lines"');
    expect(strip7).not.toContain("+240");

    // Extract target from a card whose merge action names only a review id.
    const reviewTarget = settleFactsTargetOf(
      {
        actions: [
          {
            id: "merge",
            label: "Merge",
            default: true,
            effect: { kind: "merge", review: "rev-8", after: "continue" },
          },
        ],
      },
      tasks.get("t1"),
    );
    expect(reviewTarget).toEqual({
      prNumber: 8,
      branch: "inf/label-8",
      headSha: HEAD_8,
      reviewId: "rev-8",
      prUrl: "https://github.com/o/r/pull/8",
    });

    const strip8 = facts.strip("t1", "whole", reviewTarget) ?? "";
    expect(strip8).toContain('href="https://github.com/o/r/pull/8"');
    expect(strip8).toContain(CHECK_WORDS.red);
    expect(strip8).toContain(REVIEW_WORDS.findings);
    expect(strip8).toContain('data-fact="lines"');
    expect(strip8).toContain("+240");
  });

  // Bounded formal verification check (method: bounded):
  // Rule: For any task holding two pull requests and open merge cards targeting
  // different pull requests, each merge card's fact strip displays only its own
  // target pull request's link, checks, and review and never another pull
  // request's link, checks, review, or line counts, regardless of which pull
  // request is current or what order cards are refreshed.
  it("bounded check: every combination of current PR, checks, review verdicts, and refresh order keeps each card's strip isolated", () => {
    const { db, tasks, facts } = setupRepoAndTasks();
    const cardStore = new CardStore(db);
    const cards = new CardService({
      now: () => NOW,
      tasks,
      cardStore,
      syncCaptainGate: () => {},
      closeAnsweredTask: () => false,
      settleFacts: (taskId, part, target) => facts.strip(taskId, part, target),
      followupNotice: () => undefined,
      broadcastCrewCounts: () => {},
      broadcastEvent: () => {},
      broadcastCards: () => {},
      broadcastThread: () => {},
    });

    const ciStates = ["green", "red", "pending"] as const;
    const reviewVerdicts = ["pass", "findings", "blocked", undefined] as const;
    const currentChoices = [7, 8] as const;
    const orders = ["7-then-8", "8-then-7"] as const;

    let cases = 0;
    for (const currentPr of currentChoices) {
      for (const ci7 of ciStates) {
        for (const ci8 of ciStates) {
          for (const rev7 of reviewVerdicts) {
            for (const rev8 of reviewVerdicts) {
              for (const order of orders) {
                cases++;
                const taskId = `fv-${cases}`;
                const rev8Obj = {
                  id: `rev-8-${cases}`,
                  kind: "github" as const,
                  host: "github.com",
                  owner: "o",
                  name: "r",
                  number: 8,
                  headSha: HEAD_8,
                  base: "main",
                  branch: "inf/label-8",
                  method: "squash" as const,
                  title: "fix: label",
                  at: NOW,
                };
                seedTask(tasks, {
                  id: taskId,
                  title: "Bounded check",
                  status: "idle",
                  repoId: "repo-pr",
                  branch: "inf/meter-7",
                });
                const seed7 = () =>
                  seedDelivery(tasks, taskId, {
                    mode: "direct-pr",
                    prNumber: 7,
                    prUrl: "https://github.com/o/r/pull/7",
                    changeLabel: "#7",
                    headSha: HEAD_7,
                    ci: ci7,
                    ciAt: NOW,
                    checks: snapshotFor(7, HEAD_7, ci7),
                    reviewVerdict: rev7,
                    reviewSha: rev7 ? HEAD_7 : undefined,
                    changeLines: { base: EARLIER, head: HEAD_7, added: 12, deleted: 3, at: NOW },
                    checkTarget: undefined,
                    mergeReviews: [rev8Obj],
                  });
                const seed8 = () =>
                  seedDelivery(tasks, taskId, {
                    mode: "direct-pr",
                    prNumber: 8,
                    prUrl: "https://github.com/o/r/pull/8",
                    changeLabel: "#8",
                    headSha: HEAD_8,
                    ci: ci8,
                    ciAt: NOW,
                    checks: snapshotFor(8, HEAD_8, ci8),
                    reviewVerdict: rev8,
                    reviewSha: rev8 ? HEAD_8 : undefined,
                    changeLines: { base: EARLIER, head: HEAD_8, added: 240, deleted: 98, at: NOW },
                    checkTarget: rev8Obj,
                    mergeReviews: [rev8Obj],
                  });

                // Seed the non-current PR first so its ChangeRecord is saved, then the current PR.
                if (currentPr === 8) {
                  seed7();
                  seed8();
                } else {
                  seed8();
                  seed7();
                }

                const emit7 = () =>
                  cards.emitCrewmateCard(
                    taskId,
                    {
                      id: `pr7-${cases}`,
                      title: "PR 7",
                      body: "<p>PR 7</p>",
                      actions: [
                        {
                          id: "merge",
                          label: "Merge",
                          default: true,
                          effect: { kind: "merge", after: "continue" },
                        },
                      ],
                    },
                    "Bounded check",
                    "model",
                  );
                const emit8 = () =>
                  cards.emitCrewmateCard(
                    taskId,
                    {
                      id: `pr8-${cases}`,
                      title: "PR 8",
                      body: "<p>PR 8</p>",
                      actions: [
                        {
                          id: "merge",
                          label: "Merge",
                          default: true,
                          effect: { kind: "merge", review: rev8Obj.id, after: "continue" },
                        },
                      ],
                    },
                    "Bounded check",
                    "model",
                  );
                const [id7, id8] =
                  order === "7-then-8" ? [emit7(), emit8()] : [emit8(), emit7()].reverse();
                cards.closeOut({ kind: "crewmate", taskId }, "report");
                const offer7 = cards.get(id7 as string)?.offerId ?? "";
                const offer8 = cards.get(id8 as string)?.offerId ?? "";
                seedDelivery(tasks, taskId, {
                  completionOffers: [
                    {
                      cardId: id7 as string,
                      offerId: offer7,
                      headSha: HEAD_7,
                      shownFor: 7,
                      prNumber: 7,
                      at: NOW,
                      destination: {
                        repoId: "repo-pr",
                        origin: "https://github.com/o/r.git",
                        branch: "inf/meter-7",
                      },
                    },
                    {
                      cardId: id8 as string,
                      offerId: offer8,
                      headSha: HEAD_8,
                      shownFor: 8,
                      prNumber: 8,
                      at: NOW,
                      destination: {
                        repoId: "repo-pr",
                        origin: "https://github.com/o/r.git",
                        branch: "inf/label-8",
                      },
                    },
                  ],
                });
                cards.refreshSettleFacts([taskId]);

                const strip7 = splitSettleFacts(cards.get(id7 as string)?.body ?? "")?.facts ?? "";
                const strip8 = splitSettleFacts(cards.get(id8 as string)?.body ?? "")?.facts ?? "";

                expect(strip7).toContain('href="https://github.com/o/r/pull/7"');
                expect(strip7).not.toContain("pull/8");
                expect(strip7).toContain(CHECK_WORDS[ci7]);
                if (rev7) expect(strip7).toContain(`data-fact="review"`);
                else expect(strip7).not.toContain(`data-fact="review"`);
                if (rev7) expect(strip7).toContain(REVIEW_WORDS[rev7]);
                if (currentPr === 7) expect(strip7).toContain("+12");
                else {
                  expect(strip7).not.toContain('data-fact="lines"');
                  expect(strip7).not.toContain("+240");
                }

                expect(strip8).toContain('href="https://github.com/o/r/pull/8"');
                expect(strip8).not.toContain("pull/7");
                expect(strip8).toContain(CHECK_WORDS[ci8]);
                if (rev8) expect(strip8).toContain(`data-fact="review"`);
                else expect(strip8).not.toContain(`data-fact="review"`);
                if (rev8) expect(strip8).toContain(REVIEW_WORDS[rev8]);
                if (currentPr === 8) expect(strip8).toContain("+240");
                else {
                  expect(strip8).not.toContain('data-fact="lines"');
                  expect(strip8).not.toContain("+12");
                }

                // Close cards so the stack stays O(1) across the 576 bounded cases.
                cards.close(id7 as string, { kind: "crewmate", taskId }, "superseded");
                cards.close(id8 as string, { kind: "crewmate", taskId }, "superseded");
              }
            }
          }
        }
      }
    }
    expect(cases).toBe(576);
    cards.dispose();
  });
});

// INF-10718 finding 5: a change that regenerated tables read as +602,375
// lines; the Lines cell counts generated files apart and still names them.
describe("a merge card's Lines cell", () => {
  const now = Date.parse("2026-12-08T20:00:00Z");
  const linesCell = (generated?: { added: number; deleted: number }) => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => now });
    seedTask(tasks, { id: "t1", title: "Greet in French", status: "completed" });
    seedDelivery(tasks, "t1", {
      mode: "queue-pr",
      headSha: HEAD,
      changeLines: {
        head: HEAD,
        base: EARLIER,
        added: 1530,
        deleted: 214,
        ...(generated ? { generated } : {}),
        at: now,
      },
    });
    const facts = new SettleFacts(
      { tasks, repos: { get: () => undefined } } as unknown as CrewSupervisorOptions,
      { now: () => now, taskDelivery: () => "queue-pr", reviewOpen: () => false },
    );
    const cell = (facts.strip("t1") ?? "").match(
      /<span data-fact="lines"(?: title="([^"]*)")?>(.*?<\/span>)<\/span>/,
    );
    return { open: cell?.[2]?.replace(/<[^>]*>/g, ""), rest: cell?.[1] };
  };

  it("names lines in generated files after the written ones", () => {
    expect(linesCell({ added: 602375, deleted: 2906 })).toEqual({
      open: "+1,530 −214 · +602,375 −2,906 generated",
      rest: "+1,530 added · −214 deleted · +602,375 added · −2,906 deleted in generated files",
    });
  });

  it("shows the written lines alone when no generated file changed", () => {
    expect(linesCell()).toEqual({ open: "+1,530 −214", rest: "+1,530 added · −214 deleted" });
  });
});
