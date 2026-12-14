import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  fakeQueuedSteerCrewmate,
  intentOf,
  reportTurn,
  setup,
  tick,
  typedReview,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { pngImage } from "../../../tests/helpers/images";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { condenseActivity } from "../tasks/recordActivity";
import { SUPERVISOR_STEER } from "./crewRuntime";
import { REVIEW_HANDOFF_NEXT, REVIEW_NEW_HEAD_NEXT } from "./reportWakes";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// The outside request #357: a change went round review and repair again
// after its project's instructions said to pause, and its author asked for
// a stop with a visible reason and a record of who resumed it. INF-10347's
// approved plan, part crew-stop: a crewmate's or a reviewer's report may
// declare a stop, and the change then waits in the backlog until a
// recorded start.
const F1 = {
  id: "F1",
  severity: "warning" as const,
  file: "src/core/orchestrator/batchRepair.ts",
  line: 214,
  text: "The held batch's coordination with the other repair belongs to the first mate, not this change.",
  action: "auto-fix" as const,
};
const STOP = {
  why: "CONTRIBUTING.md says a change to the release workflow waits for a maintainer before another review round",
  until: "a maintainer replies on the release workflow change",
};

type Event = "call" | "builderStop" | "busyStop" | "reverdict" | "reviewerStop" | "start";

/**
 * A Careful builder whose open review returned F1 at its committed head. A builder that queues
 * steers for its next turn keeps a handoff that arrives mid-turn on its lane, where a stop in that
 * turn must hold it.
 */
async function reviewedBuilder(builder = fakeCrewmate()) {
  const repo = gitRepo();
  const reviewer = fakeCrewmate();
  const env = setup(builder, {
    routedModel: { provider: "openai-codex", id: "gpt-5.5" },
    crewmates: [reviewer],
  });
  const { supervisor, tasks, repos, workspace, specs } = env;
  const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
  repos.configure(view.id, { delivery: "direct-pr" });
  const { taskId } = await supervisor.intake.commission({
    title: "Keep a held batch's fixes in one repair set",
    intent: intentOf("Repair the held batch"),
    repoId: view.id,
    shape: { rigor_ask: "reviewed" },
  });
  await tick();
  await reportTurn(builder, taskId, "The repair set is committed.");
  const head = execFileSync("git", ["-C", repo.dir, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  vi.mocked(workspace.branchHead).mockResolvedValue(head);
  const { taskId: reviewId } = await supervisor.intake.commission({
    title: "Review",
    intent: intentOf("Repair the held batch"),
    shape: { review_of: taskId },
  });
  await tick();
  // A handoff counts wherever a prompt or steer carries it: a backlog turn's prompt leads with
  // its own line and carries the lane's rows after it.
  const handoffs = (crew: ReturnType<typeof fakeCrewmate>, stage: string) =>
    [...crew.promptCalls, ...vi.mocked(crew.steer).mock.calls.map(([text]) => text)].filter(
      (text) => text.includes("Host handoff from") && text.includes(stage),
    );
  const fixes = () => handoffs(builder, "Auto-fix findings");
  let inTurn = false;
  const verdict = async (text: string, stop?: typeof STOP) => {
    const delivered = fixes().length;
    await specs[1]?.onReport?.(text, undefined, {
      validation: typedReview(tasks, reviewId, { code: "findings", findings: [F1] }),
      ...(stop ? { stop } : {}),
    });
    await reportTurn(reviewer, reviewId, text);
    await tick();
    // A fix handoff the builder hears starts its turn.
    if (fixes().length > delivered) inTurn = true;
  };
  await verdict("F1 needs a hand-over.");
  /** A builder turn on the first mate's words, which reach it in the backlog too. */
  const builderTurn = async () => {
    if (inTurn) return;
    const turns = builder.promptCalls.length;
    await supervisor.steer.steerCrewmate(taskId, "Say where F1 stands.");
    await vi.waitFor(() => expect(builder.promptCalls).toHaveLength(turns + 1));
    inTurn = true;
  };
  const builderReports = async (text: string, stop?: typeof STOP) => {
    await builderTurn();
    await specs[0]?.onReport?.(text, undefined, stop ? { stop } : undefined);
    await reportTurn(builder, taskId, text);
    inTurn = false;
    await tick();
  };
  return {
    ...env,
    repo,
    taskId,
    reviewId,
    builder,
    reviewer,
    head,
    inBacklog: () => tasks.get(taskId)?.backlogSince != null,
    rereads: () => handoffs(reviewer, REVIEW_HANDOFF_NEXT.reread),
    choices: () => handoffs(builder, "The captain chose"),
    fixes,
    builderTurn,
    builderReports,
    verdict,
    /** The captain's Start, the recorded start; the builder hears what waited in a turn. */
    start: async () => {
      const turns = builder.promptCalls.length;
      await supervisor.starts.startQueuedNow(taskId, { audience: "captain" });
      await vi.waitFor(() => expect(builder.promptCalls.length).toBeGreaterThan(turns));
      inTurn = true;
    },
  };
}

describe("a stop the crew declared holds the review relay (#357)", () => {
  // The builder stops in a turn of its own: the host's handoffs that arrive
  // while that turn still runs wait on its lane with the rest.
  it("keeps a host handoff that arrives during the stopping turn", async () => {
    const env = await reviewedBuilder();
    try {
      await env.specs[0]?.onReport?.("Stopping for the maintainer.", undefined, { stop: STOP });
      expect(env.inBacklog()).toBe(true);
      const steers = vi.mocked(env.builder.steer).mock.calls.length;
      const delivery = await env.supervisor.steer.steerInternal(
        env.taskId,
        "Host handoff from the review: a check finished.",
        SUPERVISOR_STEER,
      );
      expect(delivery).toBe("recorded-held");
      expect(vi.mocked(env.builder.steer).mock.calls).toHaveLength(steers);
    } finally {
      env.repo.dispose();
    }
  });

  // A fix handoff queued in the turn that then stops waits on the lane: the stop clears what
  // earlier sends let through, a turn on the first mate's words does not carry it, and the
  // recorded start does.
  it("holds a fix handoff queued before the stop past a message, until the start", async () => {
    const env = await reviewedBuilder(fakeQueuedSteerCrewmate());
    try {
      await env.builderReports("F1 is answered; nothing to commit.");
      await env.builderTurn();
      const fixes = env.fixes().length;
      await env.verdict("F1 still stands.");
      await env.builderReports("The maintainer decides first.", STOP);
      expect(env.inBacklog()).toBe(true);
      expect(env.fixes()).toHaveLength(fixes);
      await env.builderReports("F1 waits for the maintainer.");
      expect(env.fixes()).toHaveLength(fixes);
      await env.start();
      await vi.waitFor(() => expect(env.fixes()).toHaveLength(fixes + 1));
    } finally {
      env.repo.dispose();
    }
  });

  // The captain's choice on the reviewer's card is a review handoff too: it waits for the start
  // plain or wrapped with the pictures it carries, past a turn on the first mate's words.
  it("holds the captain's choice on the reviewer's card, pictures and all, until the start", async () => {
    const env = await reviewedBuilder(fakeQueuedSteerCrewmate());
    try {
      await env.builderReports("F1 is answered; nothing to commit.");
      await env.builderReports("The maintainer decides first.", STOP);
      const review = env.tasks.get(env.reviewId);
      const choice = (card: string, label: string) => ({
        facts: {
          kind: "review-handoff" as const,
          from: review?.key || env.reviewId,
          head: review?.delivery?.headSha ?? "the reviewed version",
          stage: "decision" as const,
          excerpt: `The captain chose "${label}" on "F1 needs a hand-over".`,
        },
        once: `review-decision:${card}:`,
      });
      const send = (card: string, label: string, images = {}) =>
        env.supervisor.steer.steerCrewmate(env.taskId, choice(card, label), "captain", {
          via: "card",
          cardId: card,
          ...images,
        });
      expect(await send("card-plain", "Keep the batch together")).toBe("recorded-held");
      expect(await send("card-pictured", "Split the batch", { images: [pngImage, pngImage] })).toBe(
        "recorded-held",
      );
      await env.builderReports("F1 waits for the maintainer.");
      expect(env.choices()).toEqual([]);
      await env.start();
      await vi.waitFor(() =>
        expect(env.choices().join("\n")).toContain('The captain chose "Split the batch"'),
      );
      expect(env.choices().join("\n")).toContain('The captain chose "Keep the batch together"');
    } finally {
      env.repo.dispose();
    }
  });

  // Under a kept merge approval the captain's choice carries a guidance mark: the marked row stays
  // held through a turn on the first mate's words, and reaches the builder at the start.
  it("holds the captain's marked choice past the first mate's message until the start", async () => {
    const env = await reviewedBuilder(fakeQueuedSteerCrewmate());
    try {
      await env.builderReports("F1 is answered; nothing to commit.");
      await env.builderReports("The maintainer decides first.", STOP);
      const review = env.tasks.get(env.reviewId);
      const head = review?.delivery?.headSha ?? "the reviewed version";
      seedDelivery(env.tasks, env.taskId, {
        mergeAuthorization: standingApproval({ approvedHead: head }),
      });
      const sent = await env.supervisor.steer.steerCrewmate(
        env.taskId,
        {
          facts: {
            kind: "review-handoff",
            from: review?.key || env.reviewId,
            head,
            stage: "decision",
            excerpt: 'The captain chose "Keep the batch together" on "F1 needs a hand-over".',
          },
          once: "review-decision:card-marked:",
        },
        "captain",
        { via: "card", cardId: "card-marked" },
      );
      expect(sent).toBe("recorded-held");
      expect(env.inbox.allFor(env.taskId).map((row) => row.facts?.kind)).toContain(
        "kept-merge-guidance",
      );
      await env.builderReports("F1 waits for the maintainer.");
      expect(env.choices()).toEqual([]);
      await env.start();
      await vi.waitFor(() =>
        expect(env.choices().join("\n")).toContain('The captain chose "Keep the batch together"'),
      );
    } finally {
      env.repo.dispose();
    }
  });

  // A stopped builder's report wakes the first mate saying the host returned nothing to its
  // reviewer, never to steer the reviewer with it.
  it("tells the first mate a stopped change's report went to no review", async () => {
    const env = await reviewedBuilder();
    try {
      await env.builderReports("The maintainer decides first.", STOP);
      await env.builderTurn();
      const ask = "The maintainer has not replied; please ask them on the change.";
      const before = env.ops.length;
      await env.specs[0]?.onReport?.(ask, undefined, { needsFirstmate: ask });
      await reportTurn(env.builder, env.taskId, ask);
      await tick();
      expect(env.ops.slice(before)).toContainEqual(
        expect.stringContaining(REVIEW_NEW_HEAD_NEXT.backlog),
      );
      // One naming a check-back still went to no review because the change
      // waits, not because the builder's next report hands a version over.
      await env.builderTurn();
      const later = "Asked again; checking back for their reply.";
      const after = env.ops.length;
      await env.specs[0]?.onReport?.(later, undefined, {
        needsFirstmate: later,
        checkBack: { minutes: 30, waitingFor: "the maintainer's reply" },
      });
      await reportTurn(env.builder, env.taskId, later);
      await tick();
      const woke = env.ops.slice(after).filter((line) => line.includes(later));
      expect(woke.length).toBeGreaterThan(0);
      for (const line of woke) {
        expect(line).toContain(REVIEW_NEW_HEAD_NEXT.backlog);
        expect(line).not.toContain(REVIEW_NEW_HEAD_NEXT.held);
      }
    } finally {
      env.repo.dispose();
    }
  });

  // A stop is the report's own move, whatever validation record it carries beside it.
  it("applies a stop sent beside a validation plan", async () => {
    const env = await reviewedBuilder();
    try {
      await env.builderTurn();
      await env.specs[0]?.onReport?.("The plan holds; the maintainer decides first.", undefined, {
        stop: STOP,
        validation: {
          kind: "plan",
          previousRevision: 0,
          reason: "The release workflow's runner is checked on a branch run.",
          scenarios: [
            {
              id: "runner-pinned",
              source: "Repair the held batch",
              importance: "required",
              action: "Run the release workflow on a branch.",
              expected: "The run uses the pinned runner.",
              adverse: "An unpinned runner would pass the same run.",
              environment: "The project's own CI",
              signal: "The run's log names the pinned runner.",
              boundary: "The project's CI runners",
            },
          ],
        },
      });
      expect(env.inBacklog()).toBe(true);
    } finally {
      env.repo.dispose();
    }
  });

  // The stop's who and why are on the task's line, and a reviewer's stop
  // names the review on the change it reads.
  it("records who stopped the change and why, and a reviewer's stop moves the change it reads", async () => {
    const env = await reviewedBuilder();
    try {
      await env.builderReports("F1 is answered; nothing to commit.");
      expect(env.rereads()).toHaveLength(1);
      await env.verdict("The release workflow waits for a maintainer.", STOP);
      expect(env.inBacklog()).toBe(true);
      const review = env.tasks.get(env.reviewId);
      const builder = env.tasks.get(env.taskId);
      expect(builder && env.tasks.starts.crewStopOf(builder)).toEqual({
        by: "review",
        review: review?.key || env.reviewId,
        ...STOP,
      });
      expect(env.tasks.get(env.reviewId)?.backlogSince ?? null).toBeNull();
      // The change's Activity says the stopped verdict's findings wait, never that they were sent
      // (the plan's relay-lines part: the record says what each review handoff sent).
      const handoffLines = condenseActivity(env.tasks.timeline(env.taskId), (model) => model)
        .filter((row) => row.kind === "steered" && row.said?.m?.startsWith("recordHandoff"))
        .map((row) => row.text);
      expect(handoffLines).toEqual([
        `Review round 1 at ${env.head.slice(0, 7)} found 1 thing to fix; the app sent it to the crewmate.`,
        `The app held a review handoff at ${env.head.slice(0, 7)} until the crewmate could take it.`,
      ]);
    } finally {
      env.repo.dispose();
    }
  });

  // Rule: while a stopped change waits in the backlog, the app returns none
  // of its versions to review and delivers no review handoff to it until a
  // recorded start. Bounded: every sequence of up to four events over a
  // builder report, the builder's stop, the reviewer's findings verdict, the
  // reviewer's verdict that also stops, a findings verdict queued in a builder turn that then
  // stops, and the captain's Start, each from a
  // fresh review at an unchanged version. A verdict needs the reviewer
  // reading a returned report; a Start needs the change in the backlog.
  const EVENTS: Event[] = ["call", "builderStop", "busyStop", "reverdict", "reviewerStop", "start"];
  type Model = { backlog: boolean; reading: boolean; spent: boolean };
  const step = (model: Model, event: Event): Model | undefined => {
    if (event === "start") return model.backlog ? { ...model, backlog: false } : undefined;
    if (event === "busyStop")
      return model.reading ? { backlog: true, reading: false, spent: false } : undefined;
    if (event === "reverdict" || event === "reviewerStop") {
      if (!model.reading) return undefined;
      return { backlog: model.backlog || event === "reviewerStop", reading: false, spent: false };
    }
    // A report: the stop applies before the turn's end returns anything.
    const backlog = model.backlog || event === "builderStop";
    const returned = !backlog && !model.spent;
    return { backlog, reading: model.reading || returned, spent: model.spent || returned };
  };
  const sequences = (length: number): Event[][] =>
    length === 0
      ? [[]]
      : sequences(length - 1).flatMap((rest) => EVENTS.map((event) => [...rest, event]));
  const valid = (sequence: Event[]) => {
    let model: Model | undefined = { backlog: false, reading: false, spent: false };
    for (const event of sequence) {
      model = model && step(model, event);
      if (!model) return false;
    }
    // Only sequences where a stop happens test the rule.
    return sequence.some((event) => event.endsWith("Stop"));
  };
  const cases = [1, 2, 3, 4].flatMap((length) => sequences(length)).filter(valid);

  it(`returns nothing to review and hands nothing to the change while it waits (${cases.length} sequences)`, async () => {
    for (const sequence of cases) {
      const env = await reviewedBuilder(fakeQueuedSteerCrewmate());
      try {
        let model: Model = { backlog: false, reading: false, spent: false };
        for (const [index, event] of sequence.entries()) {
          const label = `${sequence.join(",")} @${index}`;
          const rereads = env.rereads().length;
          const fixes = env.fixes().length;
          if (event === "call") await env.builderReports(`call ${index}: no new commit for F1.`);
          if (event === "builderStop")
            await env.builderReports(`stop ${index}: the maintainer decides first.`, STOP);
          if (event === "busyStop") {
            await env.builderTurn();
            await env.verdict(`F1 still stands ${index}.`);
            await env.builderReports(`stop ${index}: the maintainer decides first.`, STOP);
          }
          if (event === "reverdict") await env.verdict(`F1 still stands ${index}.`);
          if (event === "reviewerStop") await env.verdict(`stop ${index}: maintainer first.`, STOP);
          if (event === "start") await env.start();
          model = step(model, event) as Model;
          expect(env.inBacklog(), label).toBe(model.backlog);
          if (model.backlog) {
            expect(env.rereads(), label).toHaveLength(rereads);
            expect(env.fixes(), label).toHaveLength(fixes);
          }
        }
      } finally {
        env.repo.dispose();
      }
    }
  }, 240_000);
});
