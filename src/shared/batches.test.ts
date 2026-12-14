import { describe, expect, it } from "vitest";
import {
  controlsOf,
  holdFactsOf,
  holdSentence,
  holdState,
  leftOutNext as panelLeftOutNext,
  shortCheckName,
} from "../../resources/runbooks/batches/panel/words";
import {
  type BatchHoldFacts,
  batchAnswerSchema,
  batchHoldFactsOf,
  batchHoldState,
  batchRepairOf,
  creditable,
  crewHolds,
  keepsCommits,
  type LeftOutFacts,
  leftOutNext,
  type MergeWays,
  mergeWayFor,
  type OpenBatch,
  waitsByItself,
} from "./batches";
import type { PanelBatchRepo, PanelTaskRow } from "./personal/contracts";
import { ownsBatches, type RepoView } from "./repos";

// Intent: the captain's approved plan for batches of their own, piece 1: a batch merges
// keeping one commit per change, by a rebase merge where the project allows it and a
// merge commit otherwise; a project that allows only squash merges is not offered them.

const EVERY_WAY: MergeWays = { squash: true, rebase: true, merge: true };

describe("the merge a batch takes, from what the project's host allows", () => {
  it("keeps one commit per change by a rebase merge where the project allows it", () => {
    expect(mergeWayFor(EVERY_WAY, 2)).toBe("rebase");
    expect(mergeWayFor({ squash: false, rebase: true, merge: false }, 3)).toBe("rebase");
  });

  it("takes a merge commit where rebase merges are turned off", () => {
    expect(mergeWayFor({ squash: true, rebase: false, merge: true }, 2)).toBe("merge");
  });

  it("finds no merge for several changes where only squash merges are allowed", () => {
    const squashOnly = { squash: true, rebase: false, merge: false };
    expect(mergeWayFor(squashOnly, 2)).toBeUndefined();
    expect(keepsCommits(squashOnly)).toBe(false);
    expect(keepsCommits(EVERY_WAY)).toBe(true);
    expect(keepsCommits({ squash: false, rebase: false, merge: true })).toBe(true);
  });

  // Intent: INF-7343's approved plan, the captain's pick "Keep the batch's commit as written,
  // for every one-change batch": a squash lets the host pick the commit's author.
  it("keeps a batch of one's commit as written, squashing only where nothing else is allowed", () => {
    expect(mergeWayFor(EVERY_WAY, 1)).toBe("rebase");
    expect(mergeWayFor({ squash: true, rebase: false, merge: true }, 1)).toBe("merge");
    expect(mergeWayFor({ squash: true, rebase: false, merge: false }, 1)).toBe("squash");
  });

  // Intent: the plan for outside pull requests joining the merge batch: only a merge commit
  // keeps a contributor's own commits, so the host reads their pull request merged.
  it("merges a batch holding an outside pull request with a merge commit, a batch of one too", () => {
    expect(mergeWayFor(EVERY_WAY, 1, true)).toBe("merge");
    expect(mergeWayFor(EVERY_WAY, 3, true)).toBe("merge");
    expect(mergeWayFor({ squash: true, rebase: true, merge: false }, 2, true)).toBeUndefined();
  });
});

describe("a by-hand answer to a held batch", () => {
  const head = "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0";

  it("sends several changes back, each with its own reason", () => {
    const answer = batchAnswerSchema.parse({
      action: "send-back",
      head,
      changes: [
        { taskId: "t-parser", reason: "Its new parser fails the date tests the batch ran." },
        { taskId: "t-export", reason: " The export reads a column the parser renamed. " },
      ],
    });
    expect(answer).toMatchObject({
      changes: [
        { taskId: "t-parser" },
        { taskId: "t-export", reason: "The export reads a column the parser renamed." },
      ],
    });
  });

  it("refuses a send-back that names no change or gives no reason", () => {
    expect(batchAnswerSchema.safeParse({ action: "send-back", head, changes: [] }).success).toBe(
      false,
    );
    expect(
      batchAnswerSchema.safeParse({
        action: "send-back",
        head,
        changes: [{ taskId: "t-parser", reason: "   " }],
      }).success,
    ).toBe(false);
  });
});

describe("which batched projects get batches of the person's own", () => {
  const github: RepoView["host"] = { kind: "github", name: "github.com" };

  it("is every batched project on a host that takes batch pull requests", () => {
    expect(ownsBatches("queue-pr", { host: github })).toBe(true);
    expect(ownsBatches("queue-pr", { host: { kind: "gitlab", name: "gitlab.com" } })).toBe(true);
  });

  it("is never a direct or local project, nor a host with no pull requests to batch", () => {
    expect(ownsBatches("direct-pr", { host: github })).toBe(false);
    expect(ownsBatches("local-only", { host: github })).toBe(false);
    expect(ownsBatches("queue-pr", { host: { kind: "git", name: "git.example.com" } })).toBe(false);
  });
});

// Intent: the captain's ask that the Batches panel and Settings show a held batch's actual
// state "and don't mislead users into thinking they have to answer the hold": each hold says
// who has its next step, and only the captain's and no one's ask anything of the captain.
describe("who has a held batch's next step", () => {
  const working = { status: "active", activity: "running", waiting: false, waitingCardId: null };
  const facts = (over: Partial<BatchHoldFacts>): BatchHoldFacts => ({
    reason: "checks",
    checks: ["Integration tests (Linux; group 2/2)"],
    repair: { own: false, fixing: false },
    awaitsFix: false,
    passed: null,
    checksRun: false,
    fixJoins: false,
    reviewing: false,
    task: working,
    ...over,
  });

  it("names the crew while a repair works, the captain while it waits on their card, and no one without one", () => {
    expect(batchHoldState(facts({}))).toBe("repairing");
    expect(batchHoldState(facts({ repair: { own: true, fixing: false } }))).toBe("own");
    expect(batchHoldState(facts({ repair: { own: false, fixing: true } }))).toBe("fixing");
    expect(batchHoldState(facts({ awaitsFix: true }))).toBe("sent-back");
    expect(batchHoldState(facts({ passed: ["Integration tests (Linux; group 2/2)"] }))).toBe(
      "passed",
    );
    expect(
      batchHoldState(
        facts({ task: { ...working, waitingCardId: "c-1", waitingCardMerges: true } }),
      ),
    ).toBe("approve");
    expect(batchHoldState(facts({ task: { ...working, waitingCardId: "c-1" } }))).toBe("card");
    expect(batchHoldState(facts({ reason: "merge-way" }))).toBe("setting");
    expect(batchHoldState(facts({ reason: "rules" }))).toBe("rule");
    expect(batchHoldState(facts({ repair: null }))).toBe("none");
    // A repair whose task closed while the batch still holds leaves no one on it.
    expect(batchHoldState(facts({ task: { ...working, status: "done" } }))).toBe("none");
    // Before the board is read, the app cannot say the recorded repair stopped.
    expect(batchHoldState(facts({ task: null }))).toBe("repairing");
  });

  // Intent: INF-9564's approved part 2, from batch #611: a held batch reads as the crew's only
  // while something moves it, and a rerun declaration that misses a check the hold names now
  // is no pass; otherwise it reads stalled, which draws as no one.
  it("reads stalled when an idle repair waits on nothing and nothing else moves the batch", () => {
    const idle = { status: "active", activity: "idle", waiting: false, waitingCardId: null };
    expect(batchHoldState(facts({ task: idle }))).toBe("stalled");
    // The second declaration on batch #611 named only the Mac check while the hold named Linux.
    expect(
      batchHoldState(facts({ task: idle, passed: ["Desktop journeys (Mac; group 2/2)"] })),
    ).toBe("stalled");
    expect(batchHoldState(facts({ task: { ...idle, waiting: true } }))).toBe("repairing");
    expect(batchHoldState(facts({ task: idle, checksRun: true }))).toBe("repairing");
    expect(batchHoldState(facts({ task: idle, fixJoins: true }))).toBe("repairing");
    // An open review, or repair assessment, of the repair moves it: the repair waits on it.
    expect(batchHoldState(facts({ task: idle, reviewing: true }))).toBe("repairing");
    expect(batchHoldState(facts({ task: { ...idle, activity: "interrupted" } }))).toBe("stalled");
    expect(crewHolds("stalled")).toBe(false);
  });

  it("counts only waits that end by themselves as the repair waiting", () => {
    expect(waitsByItself([{ kind: "run" }])).toBe(true);
    expect(waitsByItself([{ kind: "checks" }])).toBe(true);
    expect(waitsByItself([{ kind: "job" }])).toBe(true);
    expect(waitsByItself([{ kind: "decision" }, { kind: "backlog" }])).toBe(false);
    expect(waitsByItself(undefined)).toBe(false);
  });

  it("asks nothing of the captain only while the crew has it", () => {
    const crew = ["repairing", "own", "fixing", "sent-back", "passed"] as const;
    const others = ["approve", "card", "setting", "rule", "none", "stalled"] as const;
    for (const state of crew) expect(crewHolds(state)).toBe(true);
    for (const state of others) expect(crewHolds(state)).toBe(false);
  });

  // Intent: INF-9564 approved plan part 1: a failed check shows the part after its last " / ",
  // and a passed rerun names how many other checks are still running or the app's next look.
  it("shows a check's job name after the last ' / ' and words a passed rerun by running checks", () => {
    expect(shortCheckName("Batch checks / Integration tests (Linux; group 2/2)")).toBe(
      "Integration tests (Linux; group 2/2)",
    );
    expect(shortCheckName("CI / Batch / Unit tests")).toBe("Unit tests");
    expect(shortCheckName("unit-tests")).toBe("unit-tests");
    const open = {
      number: 31,
      url: null,
      since: 0,
      members: [],
      hold: { reason: "checks" as const, at: 0, checks: ["CI / unit"], detail: null },
      queued: false,
      stale: false,
      fixKeys: [],
      checks: { head: "a".repeat(40), at: 0, passed: 73, failed: 1, running: 5, failedNames: [] },
      repair: null,
      awaitsFix: false,
      passed: true,
      passedChecks: ["CI / unit"],
      fixJoins: false,
      checkingFix: null,
    };
    expect(holdSentence(open, "passed")).toContain("other 5 checks finish");
    expect(holdSentence({ ...open, checks: { ...open.checks, running: 0 } }, "passed")).toContain(
      "app’s next look",
    );
  });

  // Formal verification, bounded check (INF-9564's approved part 2), over every combination of
  // the facts the rule reads, in both copies of the rule. The two rules, as the plan words them:
  // 1. A held batch reads as the crew's only while its repair is working or waiting, a check
  //    still runs, or a declared fix is still to join - or a rerun declaration names every
  //    check the hold names now.
  // 2. A held batch reads as passed on a rerun only when the declaration names every check
  //    the hold names now.
  it("holds both rules in every case, the same in the Batches panel's copy", () => {
    const names = ["linux", "mac"];
    const subsets: string[][] = [[], ["linux"], ["mac"], ["linux", "mac"]];
    const tasks: BatchHoldFacts["task"][] = [null];
    for (const status of ["open", "active", "done", "dropped"])
      for (const activity of [null, "starting", "running", "idle", "interrupted"])
        for (const waiting of [false, true])
          for (const waitingCardId of [null, "c-1"])
            for (const merges of [false, true])
              tasks.push({
                status,
                activity,
                waiting,
                waitingCardId,
                ...(merges ? { waitingCardMerges: true } : {}),
              });
    const repairs = [
      null,
      { own: false, fixing: false },
      { own: true, fixing: false },
      { own: false, fixing: true },
      { own: true, fixing: true },
    ];
    let cases = 0;
    for (const reason of ["checks", "merge-way", "rules"] as const)
      for (const checks of subsets)
        for (const passed of [null, ...subsets])
          for (const repair of repairs)
            for (const awaitsFix of [false, true])
              for (const checksRun of [false, true])
                for (const fixJoins of [false, true])
                  for (const reviewing of [false, true])
                    for (const task of tasks) {
                      const each: BatchHoldFacts = {
                        reason,
                        checks,
                        repair,
                        awaitsFix,
                        passed,
                        checksRun,
                        fixJoins,
                        reviewing,
                        task,
                      };
                      const state = batchHoldState(each);
                      cases++;
                      const covered =
                        passed !== null &&
                        names.every((name) => !checks.includes(name) || passed.includes(name));
                      const open =
                        repair !== null && task?.status !== "done" && task?.status !== "dropped";
                      const asks = task?.waitingCardId != null;
                      const works =
                        task === null ||
                        task.waiting ||
                        (task.status === "active" &&
                          (task.activity === "running" || task.activity === "starting"));
                      const moving = works || checksRun || fixJoins || reviewing;
                      const held = reason === "checks";
                      // Rule 1.
                      expect(crewHolds(state), JSON.stringify(each)).toBe(
                        held && (covered || (open && !asks && moving)),
                      );
                      // Rule 2.
                      expect(state === "passed", JSON.stringify(each)).toBe(held && covered);
                      // What is left of a recorded repair with nothing moving the batch reads stalled.
                      expect(state === "stalled", JSON.stringify(each)).toBe(
                        held && !covered && open && !asks && !moving,
                      );
                      expect(holdState(each), JSON.stringify(each)).toBe(state);
                    }
    expect(cases).toBe(3 * 4 * 5 * 5 * 2 * 2 * 2 * 2 * 161);
  });

  // Intent: INF-9564's approved part 2: the app never reads a repair as stopped before it has
  // read the board and the checks, and both surfaces read the same facts of `batches.list`.
  it("reads the rule's facts from batches.list and the board the same way in both copies", () => {
    const listed = {
      repair: { taskId: "t-repair", key: "INF-611", title: "Repair", own: false, fixing: false },
      awaitsFix: false,
      passed: false,
      checks: { head: "a".repeat(40), at: 0, passed: 70, failed: 1, running: 0, failedNames: [] },
      checkingFix: null,
    };
    const hold = { reason: "checks" as const, checks: ["linux"] };
    const row = (over: Partial<PanelTaskRow>): PanelTaskRow =>
      ({
        id: "t-repair",
        key: "INF-611",
        title: "Repair",
        status: "active",
        activity: "idle",
        waitingCardId: null,
        ...over,
      }) as PanelTaskRow;
    const underReview = { taskId: "t-review", key: "INF-700", title: "Review the repair" };
    const opens = [
      listed,
      { ...listed, checks: null },
      { ...listed, checks: { ...listed.checks, running: 2 } },
      { ...listed, passed: true },
      { ...listed, passed: true, passedChecks: ["mac"] },
      { ...listed, fixJoins: true },
      // The declared fix's early run passed: it no longer moves the batch.
      { ...listed, checkingFix: { taskId: "t-fix", key: "INF-612", title: "Fix" } },
      { ...listed, repair: { ...listed.repair, review: null } },
      { ...listed, repair: { ...listed.repair, review: underReview } },
      { ...listed, repair: null },
    ];
    const boards: (PanelTaskRow[] | null)[] = [null, []];
    for (const kind of [
      "dependency",
      "checks",
      "run",
      "job",
      "allowance",
      "start",
      "decision",
      "backlog",
    ])
      boards.push([row({ waits: [{ kind }] as PanelTaskRow["waits"] })]);
    for (const status of ["active", "open", "done"] as const)
      for (const activity of [null, "running", "idle"] as const)
        for (const waitingCardId of [null, "c-1"])
          boards.push([row({ status, activity, waitingCardId, waitingCardMerges: true })]);
    // The repair idle beside its review in every state the board can show it.
    for (const status of ["active", "open", "done"] as const)
      for (const activity of [null, "starting", "running", "idle", "interrupted"] as const)
        for (const waitingCardId of [null, "c-review"])
          boards.push([row({}), row({ id: "t-review", status, activity, waitingCardId })]);
    // The idle review beside it waiting on each kind of wait.
    for (const kind of [
      "dependency",
      "checks",
      "run",
      "job",
      "allowance",
      "start",
      "decision",
      "backlog",
    ])
      boards.push([row({}), row({ id: "t-review", waits: [{ kind }] as PanelTaskRow["waits"] })]);
    for (const open of opens)
      for (const rows of boards) {
        const shared = batchHoldFactsOf(open, hold, rows);
        const panel = holdFactsOf(
          { ...open, hold: { ...hold, at: 0, detail: null } } as unknown as Parameters<
            typeof holdFactsOf
          >[0],
          { ...hold, at: 0, detail: null },
          rows,
        );
        expect(panel, JSON.stringify({ open, rows })).toEqual(shared);
      }
    // Checks not read yet are unknown, never none running; a reading with none running is none.
    expect(batchHoldFactsOf({ ...listed, checks: null }, hold, []).checksRun).toBe(true);
    expect(batchHoldFactsOf(listed, hold, []).checksRun).toBe(false);
    // A declaration from an older home names no checks: it answers the hold's.
    expect(batchHoldFactsOf({ ...listed, passed: true }, hold, []).passed).toEqual(["linux"]);
    // Before the board is read the repair's task is unknown; once read, an unlisted one closed.
    expect(batchHoldFactsOf(listed, hold, null).task).toBeNull();
    expect(batchHoldFactsOf(listed, hold, []).task?.status).toBe("done");
    // The repair's review moves it only while at work or with a card up; an idle review kept
    // for proof, or one the board no longer lists, moves nothing.
    const reviewed = { ...listed, repair: { ...listed.repair, review: underReview } };
    const beside = (over: Partial<PanelTaskRow>) =>
      batchHoldFactsOf(reviewed, hold, [row({}), row({ id: "t-review", ...over })]).reviewing;
    expect(beside({ activity: "running" })).toBe(true);
    expect(beside({ activity: "starting" })).toBe(true);
    expect(beside({ activity: "idle", waitingCardId: "c-review" })).toBe(true);
    expect(beside({ activity: "idle" })).toBe(false);
    // A review waiting on something that ends by itself, such as its model's allowance reset,
    // is waiting, not stopped; one waiting on the captain's decision or Start is not.
    expect(
      beside({ waits: [{ id: "w", kind: "allowance", label: "reset" }] as PanelTaskRow["waits"] }),
    ).toBe(true);
    expect(
      beside({ waits: [{ id: "w", kind: "decision", label: "answer" }] as PanelTaskRow["waits"] }),
    ).toBe(false);
    expect(beside({ status: "open", activity: null })).toBe(false);
    expect(batchHoldFactsOf(reviewed, hold, [row({})]).reviewing).toBe(false);
  });

  it("finds the repair: the recorded task, or a held batch of one's own change", () => {
    const member = {
      taskId: "t-parser",
      branch: "inf/parser",
      head: "4444444444444444444444444444444444444444",
      title: "fix(parser): read dates with a time zone",
      body: "",
      at: 1_000,
      commit: "5555555555555555555555555555555555555555",
    };
    const head = "1111111111111111111111111111111111111111";
    const one: OpenBatch = {
      branch: "infinitary-batch/7c41",
      base: "0000000000000000000000000000000000000000",
      head,
      since: 1_000,
      members: [member],
      hold: { reason: "checks", head, checks: ["lint"], at: 2_000 },
    };
    expect(batchRepairOf(one, undefined)).toEqual({ taskId: "t-parser", own: true, fixing: false });
    expect(batchRepairOf({ ...one, repair: "t-repair" }, ["t-repair"])).toEqual({
      taskId: "t-repair",
      own: false,
      fixing: true,
    });
    // A batch of several names no repair until one is recorded, and a rule's hold none of its own.
    expect(
      batchRepairOf({ ...one, members: [member, { ...member, taskId: "t-export" }] }, undefined),
    ).toBeUndefined();
    expect(
      batchRepairOf({ ...one, hold: { reason: "rules", head, checks: [], at: 2_000 } }, undefined),
    ).toBeUndefined();
    const { hold: _hold, ...checking } = one;
    expect(batchRepairOf({ ...checking, repair: "t-repair" }, undefined)).toBeUndefined();
  });
});

// Intent: INF-7728's approved plan, the captain's ask that each left-out row's label say "what
// are we doing about each of these rows": one rule names the next step and who has it, in the
// plan's order, and the Batches panel keeps an equal copy.
describe("what happens next to a change left out of its batch", () => {
  const idle = { status: "active", activity: "idle", waitingCardId: null };
  // A change whose task the board no longer lists: it closed, so nothing owns it.
  const none: LeftOutFacts = {
    rejoins: false,
    review: false,
    ahead: false,
    alone: false,
    task: null,
  };

  it("names the captain's card, a carried approval, the crew, a change ahead, a lone merge or no one", () => {
    // The four rows of the captain's screenshot: two merge cards up, an open review, and an
    // approval carried to a rebuilt version whose checks run.
    const mergeCard = { ...idle, waitingCardId: "card-merge", waitingCardMerges: true };
    expect(leftOutNext({ ...none, task: mergeCard })).toBe("merge");
    expect(leftOutNext({ ...none, task: idle, review: true })).toBe("review");
    expect(leftOutNext({ ...none, task: idle, rejoins: true })).toBe("rejoins");
    expect(leftOutNext({ ...none, task: { ...idle, waitingCardId: "card-ask" } })).toBe("answer");
    expect(leftOutNext({ ...none, task: { ...idle, activity: "running" } })).toBe("rebuilding");
    expect(leftOutNext({ ...none, task: { ...idle, activity: "starting" } })).toBe("rebuilding");
    expect(leftOutNext({ ...none, task: idle, ahead: true })).toBe("after");
    expect(leftOutNext({ ...none, task: idle, alone: true })).toBe("alone");
    expect(leftOutNext(none)).toBe("none");
    // Before the board lists its task, the entry's own facts still say its next step.
    expect(leftOutNext({ ...none, task: null, review: true })).toBe("review");
  });

  // Intent: the captain's report of a left-out row reading "no one on it" while its own
  // crewmate sat idle and the app watched the journey and phone runs on its new version:
  // a crewmate that still has the change is named with what it does, and no one only once
  // its task closed.
  it("names the crewmate while its task is open, and no one only once its task closed", () => {
    expect(leftOutNext({ ...none, task: { ...idle, checks: true } })).toBe("checks");
    expect(leftOutNext({ ...none, task: idle })).toBe("idle");
    expect(leftOutNext({ ...none, task: { ...idle, activity: "interrupted" } })).toBe("idle");
    expect(leftOutNext({ ...none, task: { ...idle, status: "done", activity: null } })).toBe(
      "none",
    );
    expect(leftOutNext({ ...none, task: { ...idle, status: "dropped", activity: null } })).toBe(
      "none",
    );
    // A watch only counts while its task is underway, as the board lists it.
    expect(
      leftOutNext({ ...none, task: { ...idle, status: "done", activity: null, checks: true } }),
    ).toBe("none");
  });

  it("takes the first that holds: the card, a carried approval, the crew, a change ahead, then alone", () => {
    const every: LeftOutFacts = {
      rejoins: true,
      review: true,
      ahead: true,
      alone: true,
      task: {
        status: "active",
        activity: "running",
        waitingCardId: "card-merge",
        waitingCardMerges: true,
      },
    };
    expect(leftOutNext(every)).toBe("merge");
    // An open review never holds the merge of an approval carried to a newer version.
    expect(leftOutNext({ ...every, task: { ...idle, activity: "running" } })).toBe("rejoins");
    expect(leftOutNext({ ...every, rejoins: false, task: { ...idle, activity: "running" } })).toBe(
      "rebuilding",
    );
    expect(leftOutNext({ ...every, rejoins: false, task: idle })).toBe("review");
    const watched = { ...idle, checks: true };
    expect(leftOutNext({ ...every, rejoins: false, task: watched })).toBe("review");
    expect(leftOutNext({ ...every, rejoins: false, review: false, task: watched })).toBe("checks");
    expect(leftOutNext({ ...every, rejoins: false, review: false, task: idle })).toBe("after");
    expect(leftOutNext({ ...every, rejoins: false, review: false, ahead: false, task: idle })).toBe(
      "alone",
    );
  });

  it("is the same rule in the Batches panel, which keeps its own copy", () => {
    const tasks: LeftOutFacts["task"][] = [
      null,
      idle,
      { ...idle, activity: "running" },
      { ...idle, activity: "starting" },
      { status: "open", activity: null, waitingCardId: null },
      { status: "done", activity: null, waitingCardId: null },
      { status: "dropped", activity: null, waitingCardId: null, checks: true },
      { ...idle, checks: true },
      { ...idle, activity: "running", checks: true },
      { ...idle, activity: "interrupted" },
      { ...idle, waitingCardId: "card-ask" },
      { ...idle, waitingCardId: "card-merge", waitingCardMerges: true },
    ];
    for (const rejoins of [false, true])
      for (const review of [false, true])
        for (const ahead of [false, true])
          for (const alone of [false, true])
            for (const task of tasks) {
              const each = { rejoins, review, ahead, alone, task };
              expect(panelLeftOutNext(each)).toBe(leftOutNext(each));
            }
  });
});

// Intent: the captain's answer to the review of the batch credit (INF-7363): a batch's commit
// passes over known AI model and bot addresses, so it credits people and never a model.
describe("who a batch's commit can credit", () => {
  it("passes over AI models and bots, and keeps people", () => {
    const passedOver = [
      "noreply@anthropic.com",
      "cursoragent@cursor.com",
      "41898282+github-actions[bot]@users.noreply.github.com",
      "49699333+dependabot[bot]@users.noreply.github.com",
      "198982749+Copilot@users.noreply.github.com",
    ];
    const kept = ["583231+octocat@users.noreply.github.com", "alice@meter.dev"];
    expect(passedOver.filter(creditable)).toEqual([]);
    expect(kept.filter(creditable)).toEqual(kept);
  });
});

// Intent: the approved plan's panel buttons for the captain's batch controls: Start now and Pause
// under the waiting row, or Start now and Resume while paused; Stop under a checking batch, never a
// held or merging one; Try again on a held batch; and no controls from a home before them.
describe("the controls the Batches panel offers", () => {
  const change = {
    taskId: "t-legend",
    key: "INF-12",
    title: "fix(chart): keep the legend inside the chart",
  };
  const waiting = { ...change, at: 1_000, afterKey: null, fix: false };
  const open = (
    over: Partial<NonNullable<PanelBatchRepo["open"]>> = {},
  ): PanelBatchRepo["open"] => ({
    number: 31,
    url: "https://github.com/acme/meter/pull/31",
    head: "9f1e2d3c4b5a69788796a5b4c3d2e1f0a9b8c7d6",
    since: 1_000,
    members: [change],
    hold: null,
    queued: false,
    stale: false,
    fixKeys: [],
    checks: null,
    repair: null,
    awaitsFix: false,
    passed: false,
    fixJoins: false,
    checkingFix: null,
    ...over,
  });
  const repo = (over: Partial<PanelBatchRepo>): PanelBatchRepo => ({
    repoId: "repo-meter",
    name: "meter",
    projectId: null,
    place: "GitHub",
    gap: 180,
    nextBatchAt: null,
    paused: null,
    line: [],
    open: null,
    leftOut: [],
    finished: [],
    ...over,
  });

  it("offers Start now and Pause for changes in line, and Start now and Resume while paused", () => {
    expect(controlsOf(repo({ line: [waiting] }))).toEqual(["start-now", "pause"]);
    expect(controlsOf(repo({ line: [waiting], paused: 5_000 }))).toEqual(["start-now", "resume"]);
    expect(controlsOf(repo({ paused: 5_000 }))).toEqual(["resume"]);
  });

  it("offers Stop on a batch whose checks run, and Try again, never Stop, on a held one", () => {
    expect(controlsOf(repo({ open: open(), line: [waiting] }))).toEqual(["pause", "stop"]);
    expect(
      controlsOf(
        repo({
          open: open({
            hold: { reason: "checks", at: 2_000, checks: ["unit-tests"], detail: null },
          }),
        }),
      ),
    ).toEqual(["try-again"]);
    expect(controlsOf(repo({ open: open({ queued: true }) }))).toEqual([]);
    expect(controlsOf(repo({ open: open({ number: null }) }))).toEqual([]);
  });

  it("offers nothing for a project read from a home before batch controls", () => {
    const { paused: _paused, ...older } = repo({ line: [waiting] });
    expect(controlsOf(older)).toEqual([]);
  });
});
