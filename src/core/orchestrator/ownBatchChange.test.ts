import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BATCH_STATUS_WORDS } from "@shared/batches";
import type { ChangePresentation } from "@shared/changePresentation";
import { softHoldWords } from "@shared/holds";
import type { HostedPresentationDestination } from "@shared/presentationDestination";
import type { CheckedOut as CheckedOutReading } from "@shared/workCopies";
import { describe, expect, it, type MockInstance, vi } from "vitest";
import {
  BATCH_BASE,
  type BatchHostForge,
  METER_DESTINATION,
} from "../../../tests/helpers/batchHost";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import {
  BRANCH,
  HEAD,
  home,
  keptMerge,
  REPO,
  STORY,
  TASK,
} from "../../../tests/helpers/ownBatchChangeHome";
import { insertTask } from "../../../tests/helpers/prCiHarness";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { BATCH_WORDS } from "../batches/batches";
import { LEFT_OUT_WORDS } from "../batches/combine";
import { BATCH_CHECK, BATCH_WAITING_WORDS, presentationCommitMessage } from "../forge";
import { InboxStore } from "../storage/inboxStore";
import type { MergeAuthorization } from "../storage/taskRecords";
import { BATCH_MERGE_WORDS } from "./changeMerge";
import { BATCH_OPEN_WORDS } from "./changePublication";
import { PROJECT_ABSENCE_WORDS } from "./checkChangeTool";
import { CheckWatcher } from "./checkWatch";
import { MERGE_CARD_WORDS } from "./mergeCardSteps";
import type { TypedWake } from "./wakes";

// Intent: the captain's approved plan for batches of their own, piece 1: "each change is a
// pushed branch with its saved story and no pull request of its own. The merge click, or
// autonomy, keeps the approval at that version and puts the change in line", its checks
// are read on its pushed branch (the captain's answer own_check), and a repair answers a
// held batch by a typed declaration: send changes back, each with a reason, or declare
// its own change the fix.
//
// The change delivery is wired as the app wires it over a fresh database; the stand-in is
// the host, which holds the pushed branch, its checks and the batch's pull request, with
// the combine and the push writing to it in place of git (`combine.test.ts` owns git).

// One case reads a repair with real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * A real project folder for a repair's git facts: main, the change the captain approved
 * on its branch, main moved on with another file, and the repair - the same change on
 * the newer main.
 */
function repairedProject() {
  const { dir } = gitRepo("meter");
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
      { encoding: "utf8" },
    ).trim();
  git("checkout", "-q", "-b", BRANCH);
  writeFileSync(join(dir, "parser.ts"), "export const zone = true;\n");
  git("add", "parser.ts");
  git("commit", "-q", "-m", STORY.title);
  const approved = git("rev-parse", "HEAD");
  git("checkout", "-q", "main");
  writeFileSync(join(dir, "export.ts"), "export const csv = true;\n");
  git("add", "export.ts");
  git("commit", "-q", "-m", "feat(export): add a CSV export");
  const base = git("rev-parse", "HEAD");
  git("checkout", "-q", BRANCH);
  git("rebase", "-q", "main");
  return { dir, approved, base, repaired: git("rev-parse", "HEAD") };
}

const QUESTION = "card-question";

/** What the project's line and open batch carry, as `[task, version]`, once a pass ran. */
async function carried(at: ReturnType<typeof home>): Promise<string[][]> {
  await at.pass();
  return [...at.line(), ...(at.open()?.members ?? [])].map((change) => [
    change.taskId,
    change.head,
  ]);
}

/** The crewmate's question about the task, as its card goes up on the stack. */
function askZone(kept: ReturnType<typeof keptMerge>): void {
  kept.stack.put({
    id: QUESTION,
    taskId: TASK,
    author: "crewmate",
    priority: 1,
    title: "Which zone reads first?",
    meta: TASK,
    body: "<p>Which zone reads first?</p>",
    actions: [
      { id: "local", label: "The local zone", default: true },
      { id: "utc", label: "UTC" },
    ],
    status: "ready",
    createdAt: 1_200,
  });
}

describe("a change of a project that gets batches of the person's own", () => {
  it("confirms its story on the pushed branch with open_change and opens no pull request of its own", async () => {
    const at = home();
    at.prepare();
    expect(await at.service.publication.open(TASK, { title: STORY.title, presentation: 1 })).toBe(
      BATCH_OPEN_WORDS.confirmed(BRANCH),
    );
    expect(at.forge.calls.filter((call) => call.startsWith("openChange"))).toEqual([]);
    expect(at.forge.batch).toBeUndefined();
    // There are no words around a story that has no pull request of its own.
    expect(
      await at.service.publication.open(TASK, {
        title: STORY.title,
        presentation: 1,
        around: { from: "", to: "Closes #412." },
      }),
    ).toBe(BATCH_OPEN_WORDS.around);
  });

  it("shows its merge card's story from the pushed branch, where no pull request of its own is open", async () => {
    const at = home();
    await at.confirmed();
    const shown = await at.service.publication.completionPresentation(TASK, 1);
    expect(shown).toMatchObject({ revision: 1, title: STORY.title });
    expect(at.forge.calls.filter((call) => call.startsWith("openChange"))).toEqual([]);

    // A story never confirmed on the pushed branch has no merge card to show.
    const unconfirmed = home();
    unconfirmed.prepare();
    await expect(unconfirmed.service.publication.completionPresentation(TASK, 1)).rejects.toThrow();
  });

  // INF-4153, found on INF-3799's branch: open_change's answer here tells the crewmate to
  // show the merge card, but show_merge_card's walk looked only for a pull request of the
  // change's own, so it confirmed the story and stopped at the pull request on every call.
  it("walks show_merge_card to its merge card from the pushed branch, and repeats nothing when called again", async () => {
    const at = home();
    // The working copy has the pushed version checked out; changePublication's tests own
    // reading it with git.
    vi.spyOn(at.service.publication, "presentationHead").mockResolvedValue(HEAD);
    at.prepare();
    expect(await at.service.mergeCard.walk(TASK)).toEqual({
      did: [MERGE_CARD_WORDS.batchConfirmed(BRANCH)],
      ready: { revision: 1, title: STORY.title, head: HEAD },
    });
    expect(at.forge.calls.filter((call) => call.startsWith("openChange"))).toEqual([]);
    expect(await at.service.mergeCard.walk(TASK)).toEqual({
      did: [],
      ready: { revision: 1, title: STORY.title, head: HEAD },
    });
    expect(await at.service.publication.completionPresentation(TASK, 1)).toMatchObject({
      revision: 1,
      title: STORY.title,
    });
  });

  it("refuses to confirm a story whose version is not the one pushed", async () => {
    const at = home();
    at.prepare();
    at.forge.pushed = "c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7";
    const said = await at.service.publication.open(TASK, { title: STORY.title, presentation: 1 });
    expect(said).toContain("The code changed after this story was prepared.");
    expect(said).not.toBe(BATCH_OPEN_WORDS.confirmed(BRANCH));
  });

  it("reads the checks the project runs on its pushed branch, by that branch's commit", async () => {
    const at = home();
    at.forge.states = ["success", "failure"];
    at.forge.names = ["build", "unit-tests"];
    const run = await at.service.checks.run(TASK, "crewmate");
    expect(run.recorded).toBe(true);
    expect(run.checked?.change).toEqual({
      branch: BRANCH,
      headSha: HEAD,
      url: await at.forge.branchPage(BRANCH),
    });
    expect(at.forge.calls).toContain(`checks ${HEAD}`);
    expect(at.service.checks.reading(TASK)?.overall).toBe("red");

    at.forge.states = ["success", "success"];
    await at.service.checks.run(TASK, "crewmate");
    expect(at.service.checks.reading(TASK)?.overall).toBe("green");
  });

  // Intent: INF-4196's approved plan - "a batched change's merge card links to its changes
  // on GitHub", the branch's compare page, which the card's strip and the Info tab's Branch
  // row read from the record; a change read before the page was kept gains it at its next
  // reading.
  it("keeps its pushed branch's compare page as the change's page, read once", async () => {
    const at = home();
    at.forge.states = ["success"];
    at.forge.names = ["build"];
    const page = await at.forge.branchPage(BRANCH);
    at.forge.calls.length = 0;
    await at.service.checks.run(TASK, "crewmate");
    expect(at.tasks.get(TASK)?.delivery).toMatchObject({ changeLabel: BRANCH, prUrl: page });
    expect(at.tasks.get(TASK)?.delivery?.prNumber).toBeUndefined();
    await at.service.checks.run(TASK, "crewmate");
    expect(at.forge.calls.filter((call) => call.startsWith("branchPage"))).toEqual([
      `branchPage ${BRANCH}`,
    ]);

    // A record from before the page was kept: the branch is known, the page is not.
    at.tasks.delivery.recordChangeEvidence(TASK, { prUrl: undefined });
    expect(at.tasks.get(TASK)?.delivery?.prUrl).toBeUndefined();
    await at.service.checks.run(TASK, "crewmate");
    expect(at.tasks.get(TASK)?.delivery).toMatchObject({ changeLabel: BRANCH, prUrl: page });
  });

  it("reads a branch nobody pushed as having no change yet", async () => {
    const at = home();
    at.forge.pushed = null;
    const run = await at.service.checks.run(TASK, "crewmate");
    expect(run.checked).toBeUndefined();
    expect(at.forge.calls.filter((call) => call.startsWith("checks"))).toEqual([]);
  });

  // Outside issue #355, INF-10303's plan spec 2: the words that led crewmates to declare their
  // pushed branch runs no checks now say that declaration covers the branch, and that the batch
  // pull request runs the project's pull request checks.
  it("tells its crewmate and the first mate, while no check has started on its pushed branch, that a declaration covers that branch and the batch pull request runs the project's checks", async () => {
    const at = home();
    at.forge.states = [];
    await at.confirmed();
    const said = await at.service.checkTool.checkForCrew(TASK, {});
    expect(said).toContain(
      "That declaration covers this branch only: its batch pull request runs the project's pull request checks and merges once they pass. Add project true only when the evidence shows the project's pull requests run no checks either",
    );
    expect(said).not.toContain("If this pull request runs no checks");
    // The first mate's reading of the same branch, as the merge's refusal serves it.
    const refused = await at.service.merges.merge(TASK, at.guard());
    expect(refused).toMatchObject({ ok: false, stop: "checks" });
    expect(refused.ok ? "" : refused.text).toContain(
      "That declaration covers this branch only: its batch pull request runs the project's pull request checks and merges once they pass. Only where the project's pull requests run no checks either do its batches merge with none",
    );
    expect(refused.ok ? "" : refused.text).not.toContain("If this pull request runs no checks");

    // Its watch ends with none started, and the wake says the same of the pushed branch.
    const steers: TypedWake[] = [];
    const watcher = new CheckWatcher({
      tasks: at.tasks,
      inbox: new InboxStore(at.db),
      runKept: () => {},
      read: (taskId) => at.service.checks.readWatched(taskId),
      steer: async (_taskId, wake) => {
        steers.push(wake);
      },
    });
    const since = at.tasks.get(TASK)?.delivery?.ciWatch?.since ?? 0;
    await watcher.poll(since + 2 * 60 * 60_000 + 60_000);
    expect(steers.map((wake) => wake.facts)).toEqual([
      expect.objectContaining({
        kind: "checks-settled",
        outcome: "timed-out",
        noneStarted: true,
        branch: true,
      }),
    ]);
  });

  it("takes a declaration that its pushed version runs no checks, at that exact version only", async () => {
    const at = home();
    at.forge.states = [];
    const absent = {
      evidence: "No workflow of the project runs on a pushed task branch.",
      localGate: "pnpm check:changed passed at this version.",
    };
    expect(
      await at.service.checkTool.checkForCrew(TASK, {
        absentChecks: { ...absent, headSha: "c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7" },
      }),
    ).toBe(
      `Absence declaration refused: it must name this task's pushed branch at its current version, ${HEAD}, with the workflow and changed-file evidence and the local gate run at that version.`,
    );
    expect(at.service.checks.declaredAbsent(TASK, HEAD)).toBe(false);

    const said = await at.service.checkTool.checkForCrew(TASK, {
      absentChecks: { ...absent, headSha: HEAD },
    });
    expect(said).toContain("Absence evidence stored for this version.");
    expect(at.service.checks.declaredAbsent(TASK, HEAD)).toBe(true);
    expect(at.service.checks.declaredAbsent(TASK, "c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7")).toBe(
      false,
    );
  });
});

describe("the merge of a change that joins a batch", () => {
  it("joins only from its merge card: a merge with no kept approval says so and puts nothing in line", async () => {
    const at = home();
    await at.confirmed();
    expect(await at.service.merges.merge(TASK)).toEqual({
      ok: false,
      text: BATCH_MERGE_WORDS.needsCard,
      plain: "it joins its batch from its merge card",
    });
    expect(at.line()).toEqual([]);
    expect(at.open()).toBeUndefined();
  });

  // Intent: INF-6091's audit, finding 2, the captain's pick "Start a task now to build it":
  // on a batch project, the captain's words recorded as passing asking first approve the
  // version his merge card shows, instead of a refusal and a second merge card. The first
  // mate's merge runs through the real settle owners and card stack.
  describe("on the captain's words recorded as passing asking first", () => {
    const CARD = "card-merge-meter";
    /** The crewmate's merge card at `shown`, its offer kept, and the captain's recorded words. */
    const merging = async (shown = HEAD, words = true) => {
      const at = home();
      const kept = keptMerge(at);
      await at.confirmed();
      at.tasks.delivery.recordChangeEvidence(TASK, { headSha: HEAD });
      kept.stack.put({
        id: CARD,
        taskId: TASK,
        author: "crewmate",
        priority: 1,
        title: "The parser reads time zones",
        meta: TASK,
        body: "<p>The parser reads time zones.</p>",
        actions: [
          {
            id: "merge",
            label: "Merge in the next batch",
            default: true,
            effect: { kind: "merge", after: "close" },
          },
        ],
        status: "ready",
        createdAt: 1_000,
      });
      // The stack stamps the card's offer as it goes up.
      const offerId = kept.stack.get(CARD)?.offerId ?? "";
      at.tasks.delivery.recordPermissionRecords(TASK, {
        completionOffers: [
          {
            cardId: CARD,
            offerId,
            headSha: shown,
            presentationRevision: 1,
            destination: {
              repoId: REPO,
              origin: "https://github.com/acme/meter.git",
              branch: BRANCH,
            },
            at: 1_000,
          },
        ],
        ...(words
          ? {
              override: {
                words: "merge",
                holds: ["asks-first"],
                until: "version",
                head: HEAD,
                at: 1_100,
              },
            }
          : {}),
      });
      return { at, kept, offerId };
    };

    it("approves the version the merge card shows, puts it in line and takes the card down", async () => {
      const { at, kept, offerId } = await merging();
      expect(offerId).not.toBe("");
      const outcome = await kept.settle.settleTaskDetailed(TASK, "merge-pr");
      expect(outcome.ok).toBe(false);
      expect(outcome.text).toContain("Approved and in the batch being opened");
      expect(outcome.text).not.toContain(BATCH_MERGE_WORDS.needsCard);
      expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toMatchObject({
        status: "standing",
        issuer: "captain",
        approvedHead: HEAD,
        card: { id: CARD, offerId },
      });
      expect(kept.cards().map((card) => card.id)).not.toContain(CARD);
      await at.pass();
      expect(at.open()?.members.map((member) => [member.taskId, member.head])).toEqual([
        [TASK, HEAD],
      ]);
      expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([]);
    });

    it("approves nothing when the merge card shows another version, and the card stays up", async () => {
      const { at, kept } = await merging("c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7");
      const outcome = await kept.settle.settleTaskDetailed(TASK, "merge-pr");
      expect(outcome).toMatchObject({ ok: false, text: BATCH_MERGE_WORDS.needsCard });
      expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toBeUndefined();
      expect(kept.cards().map((card) => card.id)).toContain(CARD);
      await at.pass();
      expect(at.line()).toEqual([]);
      expect(at.open()).toBeUndefined();
    });

    // Intent: the captain's answer on the review, "Hold it until open questions are
    // answered or your words cover them": words that pass only asking first leave the
    // decisions hold standing, as on every other first mate merge.
    it("holds while a crewmate question is open, unless the words pass the decisions too", async () => {
      const { at, kept } = await merging();
      kept.stack.put({
        id: "card-question",
        taskId: TASK,
        author: "crewmate",
        priority: 1,
        title: "Which zone reads first?",
        meta: TASK,
        body: "<p>Which zone reads first?</p>",
        actions: [
          { id: "local", label: "The local zone", default: true },
          { id: "utc", label: "UTC" },
        ],
        status: "ready",
        createdAt: 1_200,
      });
      const held = await kept.settle.settleTaskDetailed(TASK, "merge-pr");
      expect(held.ok).toBe(false);
      expect(held.text).toContain('the open question "Which zone reads first?" needs an answer');
      expect(held.text).toContain(softHoldWords("decisions", "firstmate"));
      expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toBeUndefined();
      expect(kept.cards().map((card) => card.id)).toContain(CARD);
      expect(at.line()).toEqual([]);

      at.tasks.delivery.recordPermissionRecords(TASK, {
        override: {
          words: "merge, the zone question can wait",
          holds: ["asks-first", "decisions"],
          until: "version",
          head: HEAD,
          at: 1_300,
        },
      });
      const outcome = await kept.settle.settleTaskDetailed(TASK, "merge-pr");
      expect(outcome.text).toContain("Approved and in the batch being opened");
      expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toMatchObject({
        status: "standing",
        approvedHead: HEAD,
      });
    });

    it("approves nothing without the captain's recorded words: the merge is still his click", async () => {
      const { at, kept } = await merging(HEAD, false);
      const outcome = await kept.settle.settleTaskDetailed(TASK, "merge-pr");
      expect(outcome.refusal).toMatchObject({ refused: "autonomy-off" });
      expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toBeUndefined();
      expect(kept.cards().map((card) => card.id)).toContain(CARD);
      expect(at.line()).toEqual([]);
    });

    // Intent: the approval these words keep is not the captain's click, so a question
    // opened while its checks still ran holds it before it goes in line, as the decisions
    // hold holds the first mate's merge of a pull request of its own at its last look.
    it("holds the kept approval when a question opens while its checks run, until it is answered", async () => {
      const { at, kept } = await merging();
      at.forge.states = ["pending"];
      const waiting = await kept.settle.settleTaskDetailed(TASK, "merge-pr");
      expect(waiting.text).not.toContain("Approved and in ");
      expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toMatchObject({
        status: "standing",
        issuer: "captain",
        waiting: { on: "checks" },
      });
      expect(await carried(at)).toEqual([]);

      askZone(kept);
      at.forge.states = ["success"];
      await kept.runMergeAuthorization(TASK);
      expect(await carried(at)).toEqual([]);
      expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toMatchObject({
        status: "standing",
        waiting: { on: "refused", head: HEAD },
      });
      expect(
        at.tasks
          .timeline(TASK)
          .some((event) => event.text?.includes('the open question "Which zone reads first?"')),
      ).toBe(true);

      kept.stack.takeDown(QUESTION, "The zone order is settled.");
      await kept.runMergeAuthorization(TASK);
      expect(await carried(at)).toEqual([[TASK, HEAD]]);
    });
  });

  // Intent: a batched change approved by the app under autonomy, or by the first mate on
  // the captain's words, waits on an open crewmate question, a recorded captain wait, or a
  // captain, time or allowance gate on its task before it goes in line, as a merge of its
  // own pull request does. The captain's own click passes them.
  describe("at the last look before it goes in line", () => {
    type Hold = (at: ReturnType<typeof home>, kept: ReturnType<typeof keptMerge>) => () => void;
    /** A standing approval at HEAD: the app's under autonomy, or the captain's click. */
    const approved = (at: ReturnType<typeof home>, issuer: MergeAuthorization["issuer"]) =>
      at.tasks.delivery.recordPermissionRecords(TASK, {
        mergeAuthorization: {
          version: 1,
          id: "auth-1",
          generation: 1,
          issuer,
          at: 1,
          card: { id: `card-${TASK}-1`, offerId: "offer-1", actionId: "merge" },
          target: {
            repoId: REPO,
            host: "github.com",
            owner: "acme",
            name: "meter",
            branch: BRANCH,
            delivery: "direct-pr",
            method: "squash",
          },
          approvedHead: HEAD,
          lineage: [],
          proceedWithOpen: false,
          status: "standing",
        },
      });

    it.each<[string, Hold, string]>([
      [
        "a crewmate's open question",
        (_at, kept) => {
          askZone(kept);
          return () => kept.stack.takeDown(QUESTION, "The zone order is settled.");
        },
        'the open question "Which zone reads first?" needs an answer',
      ],
      [
        "a recorded wait on the captain",
        (at) => {
          at.tasks.turns.recordReport(TASK, {
            text: "Choose the zone order before merging.",
            declared: { wait: { reason: "Choose the zone order", cardId: "card-plan" } },
          });
          return () => at.tasks.turns.recordReport(TASK, { text: "The zone order is chosen." });
        },
        "the crewmate is waiting on the captain: Choose the zone order",
      ],
      [
        "a captain gate",
        (at) => {
          at.tasks.placement.setGate(TASK, { kind: "captain", ref: "card-plan" });
          return () => at.tasks.placement.setGate(TASK, null);
        },
        "the task is parked on the captain",
      ],
      [
        "an allowance gate",
        (at) => {
          at.tasks.placement.setGate(TASK, { kind: "quota-reset", ref: "bucket:high" });
          return () => at.tasks.placement.setGate(TASK, null);
        },
        "the task is waiting for your plan's allowance",
      ],
      [
        "a scheduled continuation",
        (at) => {
          at.tasks.placement.setGate(TASK, { kind: "at-time", until: 1_200_000 });
          return () => at.tasks.placement.setGate(TASK, null);
        },
        "the task is waiting for its scheduled continuation",
      ],
    ])(
      "holds the app's approval under autonomy while %s stands, and puts it in line once it is gone",
      async (_hold, hold, words) => {
        const at = home();
        const kept = keptMerge(at, { autonomy: true });
        await at.confirmed();
        approved(at, "autonomy");
        const release = hold(at, kept);

        await kept.runMergeAuthorization(TASK);
        expect(await carried(at)).toEqual([]);
        expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toMatchObject({
          status: "standing",
          waiting: { on: "refused", head: HEAD },
        });
        expect(at.tasks.timeline(TASK).some((event) => event.text?.includes(words))).toBe(true);

        release();
        await kept.runMergeAuthorization(TASK);
        expect(await carried(at)).toEqual([[TASK, HEAD]]);
      },
    );

    it("holds the app's approval that the first mate runs on the captain's words passing only asking first", async () => {
      const at = home();
      const kept = keptMerge(at, { autonomy: true });
      await at.confirmed();
      at.tasks.delivery.recordChangeEvidence(TASK, { headSha: HEAD });
      approved(at, "autonomy");
      at.tasks.delivery.recordPermissionRecords(TASK, {
        override: {
          words: "merge",
          holds: ["asks-first"],
          until: "version",
          head: HEAD,
          at: 1_100,
        },
      });
      askZone(kept);

      const held = await kept.settle.settleTaskDetailed(TASK, "merge-pr");
      expect(held.ok).toBe(false);
      expect(held.text).toContain('the open question "Which zone reads first?" needs an answer');
      expect(held.text).toContain(softHoldWords("decisions", "firstmate"));
      expect(await carried(at)).toEqual([]);
    });

    it("puts the captain's own click in line past an open question", async () => {
      const at = home();
      const kept = keptMerge(at);
      await at.confirmed();
      approved(at, "captain");
      askZone(kept);

      await kept.runMergeAuthorization(TASK);
      expect(await carried(at)).toEqual([[TASK, HEAD]]);
    });
  });

  // INF-6854's review: the approval answers the change's true place, the batch being opened
  // when no batch is open, and in line while another batch is.
  it("puts the approved version in line with its story's title and commit words, and sends no merge", async () => {
    const at = home();
    await at.confirmed();
    const outcome = await at.service.merges.merge(TASK, at.guard());
    expect(outcome).toEqual({
      ok: false,
      text: `Approved and in the batch being opened: ${BATCH_WAITING_WORDS.toLowerCase()}. The change merges with that batch once its checks pass, as one commit of its own.`,
      plain: BATCH_WAITING_WORDS.toLowerCase(),
      stop: "queue",
    });
    await at.pass();
    expect(at.open()?.members).toMatchObject([
      {
        taskId: TASK,
        branch: BRANCH,
        head: HEAD,
        title: STORY.title,
        body: presentationCommitMessage(STORY),
      },
    ]);
    expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([]);
    // The batch of one opened as this change's own pull request would read.
    expect(at.forge.batch).toMatchObject({ number: 31, title: STORY.title });
  });

  it("answers that the approved version is in line while another change's batch is open", async () => {
    const at = home();
    at.other("t-legend", "feat(panel): label the panel", "4".repeat(40));
    await at.pass();
    expect(at.open()?.members.map((member) => member.taskId)).toEqual(["t-legend"]);
    await at.confirmed();
    const outcome = await at.service.merges.merge(TASK, at.guard());
    expect(outcome).toEqual({
      ok: false,
      text: `Approved and in line: ${BATCH_WAITING_WORDS.toLowerCase()}. The change merges with this project's next batch, as one commit of its own.`,
      plain: BATCH_WAITING_WORDS.toLowerCase(),
      stop: "queue",
    });
  });

  // Intent: INF-6854's review: a part approved after the part it was built on merged still names
  // that part in line, so the combine carries only its own difference from the merged version.
  it("names the part it was built on in line even when that part merged before this approval", async () => {
    const at = home();
    const base = "ba5e0001";
    const baseHead = "3".repeat(40);
    insertTask(at.tasks, { id: base, repoId: REPO, branch: `fm/task-${base}` });
    seedDelivery(at.tasks, base, {
      mergeAuthorization: standingApproval({
        id: `approval-${base}`,
        status: "consumed",
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "acme",
          name: "meter",
          branch: `fm/task-${base}`,
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: baseHead,
      }),
    });
    at.tasks.close(base, { status: "done", reason: "merged", actor: "host" });
    at.tasks.placement.setBuiltOn(TASK, { task: base, branch: `fm/task-${base}`, head: baseHead });
    await at.confirmed();
    await at.service.merges.merge(TASK, at.guard());
    const record = at.batches.record(REPO);
    const queued = [...record.line, ...record.leftOut, ...(record.open?.members ?? [])].find(
      (entry) => entry.taskId === TASK,
    );
    expect(queued).toMatchObject({ after: base, base: `fm/task-${base}` });
  });

  // Intent: INF-7706's approved piece A: the kept merge's answer reads the change's true standing,
  // never "in line", as for a version a merged batch's rebuild still holds out.
  it("answers with the rebuild a merged batch still asks of this version rather than that it is in line", async () => {
    const at = home();
    const batchHead = "4".repeat(40);
    at.repos.recordBatch(REPO, {
      ...at.batches.record(REPO),
      rebuilds: [
        {
          taskId: TASK,
          head: HEAD,
          on: batchHead,
          branch: "infinitary-batch/5d6e7f80",
          members: [{ taskId: "aa11bb22", head: "1".repeat(40) }],
          at: 1,
          merged: true,
        },
      ],
    });
    await at.confirmed();
    const outcome = await at.service.merges.merge(TASK, at.guard());
    expect(outcome.text).not.toContain("Approved and in ");
    expect(outcome.text).toContain(LEFT_OUT_WORDS.batchMerged(batchHead));
    expect(outcome).toMatchObject({ ok: false, stop: "queue" });
  });

  it("keeps the order of the approvals in line when a later approval's merge run reaches the line first", async () => {
    // The plan: the app combines "the whole line at home, in approval order".
    // A merge run reads the branch, its checks and its story before it reaches
    // the line, so a change approved first can arrive there second.
    const at = home();
    await at.confirmed();
    // A batch being checked, so the approvals after it wait in line.
    at.other("aa11bb22", "fix(dates): keep the dates file", "1".repeat(40));
    await at.pass();
    at.other("cd34ef56", "fix(export): keep the export file", "2".repeat(40));
    await at.pass();
    const later = at.line()[0]?.at as number;
    await at.service.merges.merge(TASK, at.guard({ approvedAt: later - 1 }));
    expect(at.line().map((change) => change.taskId)).toEqual([TASK, "cd34ef56"]);
  });

  it("waits while its batch is checked, shows its place as the batch check, then merges with the batch and names its own commit", async () => {
    const at = home();
    await at.confirmed();
    const guard = at.guard();
    await at.service.merges.merge(TASK, guard);
    await at.pass();

    expect(await at.service.merges.merge(TASK, guard)).toEqual({
      ok: false,
      text: `Cannot merge yet - ${BATCH_WAITING_WORDS}: the change is in batch #31, whose checks have not passed yet.`,
      plain: BATCH_WAITING_WORDS.toLowerCase(),
      stop: "queue",
    });
    // Its own check reading carries its place in the batch, kept on the task for the merge card.
    await at.service.checks.run(TASK, "crewmate");
    expect(at.tasks.get(TASK)?.delivery?.queueStatus).toEqual({
      head: HEAD,
      kind: "in-batch",
      words: BATCH_STATUS_WORDS.batch,
      link: "https://github.com/acme/meter/pull/31",
    });
    expect(at.service.checks.reading(TASK)?.overall).toBe("pending");

    at.forge.atHead[at.forge.batchHead] = [{ name: "build", state: "success" }];
    (at.forge.batch as NonNullable<BatchHostForge["batch"]>).readiness = "clean";
    await at.pass();
    const commit = at.forge.batchHead;
    // A batch of one keeps the commit the batch wrote (INF-7343's plan, "Keep as written").
    expect(await at.service.merges.merge(TASK, guard)).toEqual({
      ok: true,
      text: "Merged with batch #31 on GitHub. https://github.com/acme/meter/pull/31",
      line: "Merged with batch #31 on GitHub",
      lineSaid: { m: "mergedWithBatchOn", a: { change: "#31", place: "GitHub" } },
      receipt: { head: HEAD, sha: commit },
    });
    expect(at.heard.settled).toEqual([[TASK]]);
  });

  // INF-2114, the captain's checked improvement: "A project with no checks is
  // a recorded fact". Its crewmate records it once from its own pushed
  // version, and a batch of the project reads every change in it as declared.
  it("records the project as running no checks from its pushed version's declaration", async () => {
    const at = home();
    at.forge.states = [];
    await at.confirmed();
    const said = await at.service.checkTool.checkForCrew(TASK, {
      absentChecks: {
        headSha: HEAD,
        evidence: "The default branch holds no workflow, and its rules require no checks.",
        localGate: "The project's own tests passed at this version.",
        project: true,
      },
    });
    expect(said).toContain(PROJECT_ABSENCE_WORDS.recorded);
    expect(at.repos.get(REPO)?.noChecks).toMatchObject({
      task: at.tasks.get(TASK)?.key,
      head: HEAD,
    });
    // A later version needs no declaration of its own.
    expect(at.service.checks.declaredAbsent(TASK, "c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7")).toBe(
      true,
    );
  });

  // INF-10303's plan for outside issue #355, the captain's record_race answer "Count it as no
  // checks only a minute after the batch's push": a batch pull request's runs register seconds
  // after it opens, so its empty reading waits a minute before it counts as no checks.
  it("merges a change of a project recorded as running no checks with its batch, where no check ran on either, a minute after the batch's push", async () => {
    const at = home();
    at.forge.states = [];
    at.repos.configure(REPO, { requireChecks: false });
    await at.confirmed();
    const guard = at.guard();
    // Its own reading, where no check ran, holds nothing: it goes in line.
    expect(await at.service.merges.merge(TASK, guard)).toMatchObject({ ok: false, stop: "queue" });
    await at.pass();
    (at.forge.batch as NonNullable<BatchHostForge["batch"]>).readiness = "clean";
    await at.pass();
    expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([]);
    at.advance(60_000);
    await at.pass();
    expect(await at.service.merges.merge(TASK, guard)).toMatchObject({
      ok: true,
      line: "Merged with batch #31 on GitHub",
    });
    expect(at.heard.settled).toEqual([[TASK]]);
  });

  // Outside issue #355, with the captain's batch_absence answer "Only the project's no-checks
  // record; a change's declaration covers its branch": a crewmate's declaration that its pushed
  // branch runs no checks turns its own merge card green, and its batch still waits for the
  // checks its pull request runs, since workflows that run only on pull requests run there.
  it("puts a change declared to run no checks on its pushed branch in line, and its batch waits for the checks its pull request runs", async () => {
    const at = home();
    at.forge.states = [];
    await at.confirmed();
    expect(
      await at.service.checkTool.checkForCrew(TASK, {
        absentChecks: {
          headSha: HEAD,
          evidence: "The project's lint workflow runs on pull requests and on pushes to main only.",
          localGate: "pnpm lint passed at this version.",
        },
      }),
    ).toContain("Absence evidence stored for this version.");
    const guard = at.guard();
    expect(await at.service.merges.merge(TASK, guard)).toMatchObject({ ok: false, stop: "queue" });
    await at.pass();
    (at.forge.batch as NonNullable<BatchHostForge["batch"]>).readiness = "clean";
    at.advance(2 * 60 * 60_000);
    await at.pass();
    expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([]);
    expect(at.open()?.hold).toBeUndefined();
    at.forge.report([{ name: "lint", state: "failure" }], "clean");
    await at.pass();
    expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([]);
    expect(at.open()?.hold).toMatchObject({ reason: "checks", checks: ["lint"] });
  });

  // INF-2114's review: a project whose workflows run only on pull requests
  // runs them on its batch's, which is the first check that runs there.
  it("ends the project's record when a check runs on its batch pull request, and the check holds the batch", async () => {
    const at = home();
    at.forge.states = [];
    at.repos.configure(REPO, { requireChecks: false });
    await at.confirmed();
    expect(await at.service.merges.merge(TASK, at.guard())).toMatchObject({
      ok: false,
      stop: "queue",
    });
    await at.pass();
    at.forge.report([{ name: "build", state: "pending" }], "clean");
    await at.pass();
    expect(at.repos.get(REPO)?.noChecks).toBeUndefined();
    expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([]);
  });

  it("puts nothing in line while the pushed branch's own checks have not passed", async () => {
    const at = home();
    await at.confirmed();
    at.forge.states = ["failure"];
    expect(await at.service.merges.merge(TASK, at.guard())).toMatchObject({
      ok: false,
      notGreen: true,
      stop: "checks",
      plain: "the checks failed",
    });
    at.forge.states = ["pending"];
    expect(await at.service.merges.merge(TASK, at.guard())).toMatchObject({
      ok: false,
      notGreen: true,
      stop: "checks",
    });
    expect(at.line()).toEqual([]);
    expect(at.open()).toBeUndefined();
  });

  it("puts nothing in line for a branch that moved past the approved version, a held approval or a withdrawn one", async () => {
    const at = home();
    await at.confirmed();
    expect(
      await at.service.merges.merge(
        TASK,
        at.guard({ held: () => "the captain's newer words wait for the crewmate's declaration" }),
      ),
    ).toEqual({
      ok: false,
      text: "Cannot merge yet: the captain's newer words wait for the crewmate's declaration.",
      stop: "guidance",
    });
    expect(
      await at.service.merges.merge(
        TASK,
        at.guard({ beforeDispatch: () => "The merge approval was withdrawn" }),
      ),
    ).toEqual({
      ok: false,
      text: "Cannot merge: The merge approval was withdrawn.",
      stop: "withdrawn",
    });
    at.forge.pushed = "c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7";
    expect(await at.service.merges.merge(TASK, at.guard())).toMatchObject({
      ok: false,
      plain: "it changed after the version you approved",
      stop: "moved",
    });
    expect(at.line()).toEqual([]);
    expect(at.open()).toBeUndefined();
  });

  it("refuses a version whose story was never confirmed on the pushed branch", async () => {
    const at = home();
    const outcome = await at.service.merges.merge(TASK, at.guard());
    expect(outcome.ok).toBe(false);
    expect(outcome.stop).not.toBe("queue");
    expect(at.line()).toEqual([]);
  });

  it("says why a change was left out of its batch", async () => {
    const at = home();
    await at.confirmed();
    at.conflicting.add(TASK);
    const guard = at.guard();
    await at.service.merges.merge(TASK, guard);
    await at.pass();
    expect(await at.service.merges.merge(TASK, guard)).toEqual({
      ok: false,
      text: `Cannot merge: the change was left out of its batch because ${LEFT_OUT_WORDS.conflict}.`,
      plain: LEFT_OUT_WORDS.conflict,
      stop: "conflict",
    });
  });

  // Intent: INF-4517's plan, piece 2 (the captain's "Approve and build"): a change left out
  // only for a clash with a change ahead says nothing can be done yet, and its kept merge
  // waits quietly as one in line does, waking no one to bring the branch up to date.
  it("says nothing can be done yet when the change was left out only for a clash with a change ahead", async () => {
    const at = home();
    await at.confirmed();
    at.conflicting.add(TASK);
    const guard = at.guard();
    await at.service.merges.merge(TASK, guard);
    await at.pass();
    // The combine found it clashes with an approved change ahead of it, not with the default branch.
    const reason = LEFT_OUT_WORDS.ahead("fix(parser): read dates with a time zone");
    const record = at.batches.record(REPO);
    at.repos.recordBatch(REPO, {
      ...record,
      leftOut: record.leftOut.map((entry) => ({ ...entry, reason, ahead: "t-parser" })),
    });
    expect(await at.service.merges.merge(TASK, guard)).toEqual({
      ok: false,
      text: `Cannot merge yet: the change was left out of its batch because ${reason}. Nothing can be done yet, since the branch work goes into does not hold that change; the merge goes on once that batch merges or that change leaves it.`,
      plain: reason,
      stop: "queue",
    });
  });

  // Intent: INF-6147's accepted plan, piece 1: a change left out for a clash while its batch
  // stays open had its crewmate told to rebuild on that batch's version, so its kept merge
  // waits quietly and names that version as the base to declare the repair on.
  it("names the open batch's version to rebuild on when the change's crewmate was told to", async () => {
    const at = home();
    await at.confirmed();
    at.conflicting.add(TASK);
    const guard = at.guard();
    await at.service.merges.merge(TASK, guard);
    await at.pass();
    const reason = LEFT_OUT_WORDS.ahead("fix(parser): read dates with a time zone");
    const record = at.batches.record(REPO);
    const on = "9".repeat(40);
    const branch = "infinitary-batch/5d1e";
    at.repos.recordBatch(REPO, {
      ...record,
      open: {
        branch,
        head: on,
        base: "8".repeat(40),
        members: [],
        since: 1,
      },
      leftOut: record.leftOut.map((entry) => ({
        ...entry,
        reason,
        ahead: "t-parser",
        rebuild: { head: on, branch },
      })),
    });
    expect(await at.service.merges.merge(TASK, guard)).toEqual({
      ok: false,
      text: `Cannot merge yet: the change was left out of its batch because ${reason}. Its crewmate was told to rebuild it on its batch's version ${on} (branch ${branch}) and declare that push with check_change conflictRepair, giving ${on} as newBase; the rebuilt version then goes in line right behind that batch's changes and first in the next batch.`,
      plain: reason,
      stop: "queue",
    });
  });

  it("reads its batch's failed checks as its own when it is the batch's only change", async () => {
    const at = home();
    await at.confirmed();
    const guard = at.guard();
    await at.service.merges.merge(TASK, guard);
    await at.pass();
    at.forge.atHead[at.forge.batchHead] = [{ name: "unit-tests", state: "failure" }];
    await at.pass();
    expect(await at.service.merges.merge(TASK, guard)).toEqual({
      ok: false,
      text: "Cannot merge yet - the checks of its batch, #31, failed: unit-tests. Its crewmate reads them there and repairs the change in a new version.",
      plain: "the checks of its batch failed",
      notGreen: true,
      stop: "checks",
    });
    await at.service.checks.run(TASK, "crewmate");
    expect(at.service.checks.reading(TASK)?.overall).toBe("red");
    expect(at.tasks.get(TASK)?.delivery?.queueStatus).toMatchObject({ kind: "failed" });
  });

  // Intent: INF-5097 piece 1 with the captain's answer Keep: a sent-back version keeps its
  // approval and waits, as a failed batch of one does, for a repair declared with
  // conflictRepair; its merge card's Batch check keeps how often and why it went back.
  it("waits on a repair when its batch sent it back, and keeps the send-back on its batch check", async () => {
    const at = home();
    await at.confirmed();
    const guard = at.guard();
    // This change and another approved one wait in line together, so their batch holds on a failure.
    at.batches.enqueue(REPO, {
      taskId: TASK,
      branch: BRANCH,
      head: HEAD,
      title: STORY.title,
      body: "",
      at: 1,
    });
    at.other(
      "parser01",
      "fix(parser): read dates with a time zone",
      "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    );
    await at.pass();
    expect(at.open()?.members.map((member) => member.taskId)).toEqual([TASK, "parser01"]);
    at.forge.atHead[at.forge.batchHead] = [
      { name: "unit-tests", state: "failure" },
      { name: "journeys", state: "cancelled" },
    ];
    await at.pass();
    const reason = "Its date test fails on the batch's version.";
    expect(
      await at.batches.answer(REPO, {
        action: "send-back",
        head: at.forge.batchHead,
        changes: [{ taskId: TASK, reason }],
      }),
    ).toBeUndefined();
    expect(await at.service.merges.merge(TASK, guard)).toEqual({
      ok: false,
      text: `Cannot merge yet - the change was sent back from its batch #31: ${reason} Its crewmate repairs it in a new version.`,
      plain: "it was sent back from its batch",
      notGreen: true,
      stop: "checks",
    });
    // The kept merge does not put the sent-back version in line again.
    await at.pass();
    expect(at.line().map((entry) => entry.taskId)).not.toContain(TASK);
    await at.service.checks.run(TASK, "crewmate");
    expect(at.tasks.get(TASK)?.delivery?.queueStatus).toMatchObject({
      kind: "failed",
      sentBack: [
        {
          head: HEAD,
          reason,
          notRun: ["journeys"],
          change: "#31",
          link: "https://github.com/acme/meter/pull/31",
        },
      ],
    });
  });

  it("leaves the line and the open batch when its approval is removed", async () => {
    const at = home();
    await at.confirmed();
    await at.service.merges.merge(TASK, at.guard());
    await at.pass();
    expect(at.open()?.members.map((member) => member.taskId)).toEqual([TASK]);
    await at.service.merges.removeQueuedApproval(TASK, {
      head: HEAD,
      target: { repoId: REPO, branch: BRANCH },
    } as Parameters<typeof at.service.merges.removeQueuedApproval>[1]);
    await at.pass();
    expect(at.open()).toBeUndefined();
    expect(at.batches.standing(REPO, TASK, HEAD)).toBeUndefined();
  });

  // The independent review's finding on this change, a bug being fixed, with the captain's
  // answer to it: a story revised at the approved version keeps its change in its batch.
  it("keeps its place in its batch when its story is revised at the approved version, and the batch takes the story's words", async () => {
    const at = home();
    await at.confirmed();
    const guard = at.guard();
    await at.service.merges.merge(TASK, guard);
    await at.pass();
    expect(at.forge.batch).toMatchObject({ number: 31, title: STORY.title, state: "open" });

    const revised: ChangePresentation = {
      ...STORY,
      revision: 2,
      whatChanged: ["A date keeps the time zone it was written with."],
    };
    at.tasks.delivery.updateChangePresentation(TASK, (kept) => ({
      ...(kept as NonNullable<typeof kept>),
      revisions: [STORY, revised],
    }));
    expect(await at.service.publication.open(TASK, { title: STORY.title, presentation: 2 })).toBe(
      BATCH_OPEN_WORDS.confirmed(BRANCH),
    );
    await at.pass();
    expect(at.open()?.members).toMatchObject([
      { taskId: TASK, head: HEAD, body: presentationCommitMessage(revised) },
    ]);
    expect(at.forge.calls.filter((call) => call.startsWith("openChange"))).toHaveLength(1);
    expect(at.forge.calls.filter((call) => call.startsWith("close"))).toEqual([]);
    expect(at.forge.batch).toMatchObject({ number: 31, state: "open" });
    expect(await at.service.merges.merge(TASK, guard)).toMatchObject({ stop: "queue" });
    expect(at.line()).toEqual([]);
  });

  // Intent: piece 1 of the captain's approved plan for smoother delivery: "in a batched
  // project, the app republishes the unchanged story itself after an accepted no-impact update
  // once checks pass, with no wake; a newer unpublished author revision still refuses".
  describe("brought up to date by a repair the app accepted under the captain's kept approval", () => {
    const REPAIRED = "e7f8091a2b3c4d5e6f708192a3b4c5d6e7f80912";
    /** The captain's merge approval at HEAD, as their click on the merge card records it. */
    const approvedAt = (
      at: ReturnType<typeof home>,
      lineage: MergeAuthorization["lineage"] = [],
      approvedHead = HEAD,
      /** The project's name where it lives when the captain clicked, and the approval's id. */
      where: { name: string; id: string } = { name: "meter", id: "auth-1" },
    ) =>
      at.tasks.delivery.recordPermissionRecords(TASK, {
        mergeAuthorization: {
          version: 1,
          id: where.id,
          generation: 1,
          issuer: "captain",
          at: 1,
          card: { id: `card-${TASK}-1`, offerId: "offer-1", actionId: "merge" },
          target: {
            repoId: REPO,
            host: "github.com",
            owner: "acme",
            name: where.name,
            branch: BRANCH,
            delivery: "direct-pr",
            method: "squash",
          },
          approvedHead,
          lineage,
          proceedWithOpen: false,
          status: "standing",
        },
      });
    /** The approval as the accepted repair leaves it: approved at HEAD, now covering REPAIRED. */
    const repaired = (at: ReturnType<typeof home>) => {
      at.forge.pushed = REPAIRED;
      approvedAt(at, [
        {
          fromHead: HEAD,
          toHead: REPAIRED,
          newBase: BATCH_BASE,
          impact: "none",
          changedPaths: [],
          evidence: "The same change on main's newer version.",
          validation: "The checks passed at the repaired version.",
          generation: 1,
          at: 2,
        },
      ]);
      return at.guard({ head: REPAIRED });
    };

    it("puts the repaired version in line with the story's words unchanged, the story confirmed again at that version", async () => {
      const at = home();
      await at.confirmed();
      const outcome = await at.service.merges.merge(TASK, repaired(at));
      expect(outcome).toMatchObject({ ok: false, stop: "queue" });
      expect(outcome.text).toMatch(/^Approved and in the batch being opened/);
      await at.pass();
      expect(at.open()?.members).toMatchObject([
        {
          taskId: TASK,
          head: REPAIRED,
          title: STORY.title,
          body: presentationCommitMessage(STORY),
        },
      ]);
      const ledger = at.tasks.delivery.changePresentation(TASK, BRANCH);
      expect(ledger?.revisions.at(-1)).toMatchObject({
        revision: 2,
        head: REPAIRED,
        whatChanged: STORY.whatChanged,
      });
      expect(ledger?.completion).toMatchObject({ revision: 2, head: REPAIRED, refreshOf: 1 });
    });

    // Intent: INF-6160's host fix - an approved change whose story was confirmed while
    // the project was private still carries that story once the project goes public,
    // with no new approval: confirmed again at the repaired version for the audience
    // read now, and shown on the batch's pull request at that audience.
    it("carries a story confirmed while the project was private once it went public", async () => {
      const at = home();
      const audience = vi.spyOn(at.forge.attachments, "destination") as MockInstance<
        () => Promise<HostedPresentationDestination>
      >;
      const privately: HostedPresentationDestination = {
        ...METER_DESTINATION,
        visibility: "private",
      };
      audience.mockResolvedValue(privately);
      at.prepare({ ...STORY, destination: privately });
      await at.service.publication.open(TASK, { title: STORY.title, presentation: 1 });
      audience.mockResolvedValue(METER_DESTINATION);

      const outcome = await at.service.merges.merge(TASK, repaired(at));
      expect(outcome).toMatchObject({ ok: false, stop: "queue" });
      const ledger = at.tasks.delivery.changePresentation(TASK, BRANCH);
      expect(ledger?.revisions.at(-1)).toMatchObject({
        revision: 2,
        head: REPAIRED,
        destination: METER_DESTINATION,
        whatChanged: STORY.whatChanged,
      });
      expect(ledger?.completion).toMatchObject({ revision: 2, head: REPAIRED, refreshOf: 1 });
      const { story, region } = await at.presentations.batchRegion(
        TASK,
        BRANCH,
        REPAIRED,
        at.forge,
      );
      expect(story.destination).toEqual(METER_DESTINATION);
      expect(region).not.toContain("infinitary-story");
      expect(region).toMatch(/Dates with a time zone are read as written/);

      // Any other change of the project still holds its story out of the batch.
      audience.mockResolvedValue({ ...METER_DESTINATION, projectId: 1422452336 });
      await expect(at.presentations.batchRegion(TASK, BRANCH, REPAIRED, at.forge)).rejects.toThrow(
        "The publication destination or audience changed.",
      );
    });

    // Intent: INF-5097 piece 1 with the captain's answer Keep: "a repair declared unchanged
    // rejoins after its proof", while the version sent back never rejoins. The crewmate
    // declares its repair with check_change conflictRepair, read with git in the project's
    // folder, and the app's kept merge - as the check watch runs it once checks settle -
    // puts the repaired version in line by itself, with no merge card and no new approval.
    it("puts a repair declared unchanged after a send-back in line by itself once its checks pass", async () => {
      const project = repairedProject();
      const at = home({ dir: project.dir, head: project.approved });
      const kept = keptMerge(at);
      await at.confirmed();
      approvedAt(at, [], project.approved);
      const approval = at.tasks.get(TASK)?.delivery?.mergeAuthorization;
      // The approved change and another wait in line together, so their batch holds on a failure.
      at.batches.enqueue(REPO, {
        taskId: TASK,
        branch: BRANCH,
        head: project.approved,
        title: STORY.title,
        body: "",
        at: 1,
      });
      at.other(
        "parser01",
        "fix(parser): read dates with a time zone",
        "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
      );
      await at.pass();
      expect(at.open()?.members.map((member) => member.taskId)).toEqual([TASK, "parser01"]);
      at.forge.atHead[at.forge.batchHead] = [{ name: "unit-tests", state: "failure" }];
      await at.pass();
      await at.batches.answer(REPO, {
        action: "send-back",
        head: at.forge.batchHead,
        changes: [{ taskId: TASK, reason: "Its date test fails on the batch's version." }],
      });
      // The parser's batch merges without it.
      at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
      await at.pass();
      expect(at.open()).toBeUndefined();
      await kept.runMergeAuthorization(TASK);
      expect(at.line()).toEqual([]);
      expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toMatchObject({
        id: approval?.id,
        status: "standing",
      });

      at.forge.pushed = project.repaired;
      at.forge.states = ["pending"];
      const answer = await at.service.checkTool.checkForCrew(TASK, {
        conflictRepair: {
          fromHead: project.approved,
          toHead: project.repaired,
          newBase: project.base,
          impact: "none",
          changedPaths: [],
          evidence: "The same parser change on the newer main.",
          validation: "Ran the parser's date tests and the checks that never ran in the batch.",
        },
      });
      expect(answer).not.toMatch(/refused/i);
      expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toMatchObject({
        id: approval?.id,
        status: "standing",
        approvedHead: project.approved,
        lineage: [{ fromHead: project.approved, toHead: project.repaired, impact: "none" }],
      });
      // The kept merge runs as the crewmate's turn ends: nothing goes in line before green.
      await kept.runMergeAuthorization(TASK);
      await at.pass();
      expect(at.line()).toEqual([]);
      expect(at.open()).toBeUndefined();

      // The checks pass, and the check watch runs the kept merge again: the repaired version
      // goes in line for the next batch on the same approval.
      at.forge.states = ["success"];
      await kept.runMergeAuthorization(TASK);
      await at.pass();
      expect(at.open()?.members.map((member) => [member.taskId, member.head])).toEqual([
        [TASK, project.repaired],
      ]);
      expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization).toMatchObject({
        id: approval?.id,
        status: "standing",
      });
      expect(kept.cards()).toEqual([]);
      expect(at.batches.standing(REPO, TASK, project.approved)).toMatchObject({
        state: "sent-back",
      });
    });

    // Intent: INF-5097 with the captain's answer on its review, "Keep the old block; require
    // a new version": a send-back made before the project moved to a new address still
    // stands at its version there. Fresh approval at the new address does not put the
    // sent-back version in line through the kept merge, and a new version approved there
    // does go in line.
    it("keeps a send-back made before the project moved: the same version approved again at the new address stays out, and a new version goes in line", async () => {
      const at = home();
      const kept = keptMerge(at);
      await at.confirmed();
      approvedAt(at);
      // The approved change and another wait in line together, so their batch holds on a failure.
      at.batches.enqueue(REPO, {
        taskId: TASK,
        branch: BRANCH,
        head: HEAD,
        title: STORY.title,
        body: "",
        at: 1,
      });
      at.other(
        "parser01",
        "fix(parser): read dates with a time zone",
        "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
      );
      await at.pass();
      at.forge.atHead[at.forge.batchHead] = [{ name: "unit-tests", state: "failure" }];
      await at.pass();
      const reason = "Its date test fails on the batch's version.";
      await at.batches.answer(REPO, {
        action: "send-back",
        head: at.forge.batchHead,
        changes: [{ taskId: TASK, reason }],
      });
      at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
      await at.pass();
      expect(at.open()).toBeUndefined();

      at.repos.configure(REPO, { origin: "https://github.com/acme/new-meter.git" });
      await at.pass();
      approvedAt(at, [], HEAD, { name: "new-meter", id: "auth-moved" });
      at.forge.states = ["success"];
      await kept.runMergeAuthorization(TASK);
      await at.pass();
      expect(at.line()).toEqual([]);
      expect(at.open()).toBeUndefined();
      expect(at.heard.addressMoved).toEqual([]);
      expect(at.batches.standing(REPO, TASK, HEAD)).toMatchObject({ state: "sent-back", reason });
      await at.service.checks.run(TASK, "crewmate");
      expect(at.tasks.get(TASK)?.delivery?.queueStatus).toMatchObject({
        kind: "failed",
        sentBack: [{ head: HEAD, reason }],
      });

      const REPAIR = "c3d4e5f60718293a4b5c6d7e8f9012345678a1b2";
      at.forge.pushed = REPAIR;
      at.prepare({ ...STORY, head: REPAIR });
      await at.service.publication.open(TASK, { title: STORY.title, presentation: 1 });
      approvedAt(at, [], REPAIR, { name: "new-meter", id: "auth-repair" });
      await kept.runMergeAuthorization(TASK);
      await at.pass();
      expect(at.open()?.members.map((member) => [member.taskId, member.head])).toEqual([
        [TASK, REPAIR],
      ]);
      expect(at.open()?.origin).toBe("https://github.com/acme/new-meter.git");
      expect(kept.cards()).toEqual([]);
    });

    it("still refuses where its author prepared a newer story that was never confirmed", async () => {
      const at = home();
      await at.confirmed();
      const newer: ChangePresentation = {
        ...STORY,
        revision: 2,
        head: REPAIRED,
        whatChanged: ["A date keeps the time zone it was written with."],
      };
      at.tasks.delivery.updateChangePresentation(TASK, (kept) => ({
        ...(kept as NonNullable<typeof kept>),
        revisions: [STORY, newer],
      }));
      const outcome = await at.service.merges.merge(TASK, repaired(at));
      expect(outcome.ok).toBe(false);
      expect(outcome.stop).not.toBe("queue");
      // The story hold: the newer story is its author's to confirm.
      expect(outcome.text).toContain(softHoldWords("story", "firstmate"));
      expect(at.line()).toEqual([]);
      expect(at.tasks.delivery.changePresentation(TASK, BRANCH)?.revisions.at(-1)).toEqual(newer);
    });
  });

  // Intent: the follow-up filed at this project's own switch from the team queue (INF-3773):
  // "a version still carrying the queue's waiting mark joins the person's own batch instead of
  // waiting forever". An earlier version of the app wrote that mark where the project lives, and
  // nothing answers it now.
  it("is not held by the waiting mark an earlier version's team queue left on its version", async () => {
    const at = home();
    await at.confirmed();
    at.forge.atHead[HEAD] = [
      { name: "linux-checks", state: "success" },
      { name: BATCH_CHECK, state: "pending", statusId: 41, detail: BATCH_WAITING_WORDS },
    ];

    await at.service.checks.run(TASK, "crewmate");
    expect(at.service.checks.reading(TASK)?.overall).toBe("green");
    // The captain's approval, kept from before the switch, runs again.
    expect(await at.service.merges.merge(TASK, at.guard({ unattended: true }))).toMatchObject({
      ok: false,
      stop: "queue",
    });
    await at.pass();
    expect(at.open()?.members).toMatchObject([{ taskId: TASK, head: HEAD }]);
  });
});

// Intent: INF-7081's goal, a bug being fixed: "a batch-delivery task whose crewmate renamed
// and pushed its branch still joins its batch at the merge card, or is told to push under the
// task's branch, instead of opening a pull request of its own that merges alone". On INF-7042
// a crewmate on another computer ran git branch -m and pushed the new name; its merge card
// opened a pull request for it, and the captain's click merged it alone.
describe("a change whose crewmate renamed its task's branch", () => {
  const ID = "cd34ef56";
  const OWN = `fm/task-${ID}`;
  const RENAMED = "inf/split-core-connection-test";
  /** The story prepare_change saved for `branch`, the one the working copy had checked out. */
  const prepared = (at: ReturnType<typeof home>, taskId: string, branch: string, head = HEAD) =>
    at.tasks.delivery.updateChangePresentation(
      taskId,
      () => ({ revisions: [{ ...STORY, taskId, head }], receipts: [] }),
      branch,
    );
  /** The pull requests opened for the change's own branch, by either name; a batch's is not one. */
  const opened = (at: ReturnType<typeof home>) =>
    at.forge.calls.filter((call) =>
      [OWN, RENAMED].some((branch) => call.startsWith(`openChange ${branch} `)),
    );

  it("on another computer is told to push under the task's branch, and goes in line once it does", async () => {
    let there: CheckedOutReading = {
      branch: RENAMED,
      head: HEAD,
      dirty: false,
      renamedFrom: [OWN],
    };
    const at = home({ checkedOut: async () => there });
    insertTask(at.tasks, { id: ID, repoId: REPO, branch: OWN, deviceId: "mini" });
    prepared(at, ID, RENAMED);

    const refused = BATCH_OPEN_WORDS.renamed(OWN, RENAMED);
    expect(await at.service.mergeCard.walk(ID)).toEqual({
      did: [],
      stop: { step: "push", missing: refused, by: "crewmate" },
    });
    expect(await at.service.publication.open(ID, { title: STORY.title, presentation: 1 })).toBe(
      refused,
    );
    expect(opened(at)).toEqual([]);

    // The crewmate renames it back, pushes the task's branch and passes its story again there.
    there = { branch: OWN, head: HEAD, dirty: false };
    // The working copy there has the pushed version checked out; changePublication's tests own
    // reading it with git.
    vi.spyOn(at.service.publication, "presentationHead").mockResolvedValue(HEAD);
    prepared(at, ID, OWN);
    expect(await at.service.mergeCard.walk(ID)).toEqual({
      did: [MERGE_CARD_WORDS.batchConfirmed(OWN)],
      ready: { revision: 1, title: STORY.title, head: HEAD },
    });
    at.approvals.set(ID, HEAD);
    expect(
      await at.service.merges.merge(ID, {
        head: HEAD,
        unattended: false,
        beforeDispatch: () => undefined,
      }),
    ).toMatchObject({ ok: false, stop: "queue" });
    await at.pass();
    expect(at.open()?.members).toMatchObject([{ taskId: ID, branch: OWN, head: HEAD }]);
    expect(opened(at)).toEqual([]);
  });

  // The same reading must not take another branch for a rename, nor guess one from a computer
  // that sends no former names. Such a branch is refused all the same, named or not, since it
  // would open a pull request that merges alone: INF-10458 named a branch it made fresh with
  // open_change branch and opened a pull request of its own in a batching project (INF-11955,
  // the captain's "Start the fix now"). Only a stacked change's base opens one.
  it.each([
    ["renamed from another branch than the task's own", ["inf/draft"]],
    ["read by a computer that sends no former names", undefined],
  ])(
    "on another computer refuses a branch %s, named or not, and opens it only stacked",
    async (_case, former) => {
      const there: CheckedOutReading = {
        branch: RENAMED,
        head: HEAD,
        dirty: false,
        ...(former ? { renamedFrom: former } : {}),
      };
      const at = home({ checkedOut: async () => there });
      insertTask(at.tasks, { id: ID, repoId: REPO, branch: OWN, deviceId: "mini" });
      prepared(at, ID, RENAMED);
      const refused = BATCH_OPEN_WORDS.undeclared(OWN, RENAMED);
      expect(await at.service.mergeCard.walk(ID)).toEqual({
        did: [],
        stop: { step: "push", missing: refused, by: "crewmate" },
      });
      for (const named of [{}, { branch: RENAMED }, { branch: RENAMED, base: "main" }])
        expect(
          await at.service.publication.open(ID, { title: STORY.title, presentation: 1, ...named }),
        ).toBe(refused);
      expect(opened(at)).toEqual([]);
      await at.service.publication.open(ID, {
        title: STORY.title,
        presentation: 1,
        branch: RENAMED,
        base: "inf/parser-zones",
      });
      expect(opened(at)).toEqual([`openChange ${RENAMED} ${STORY.title}`]);
    },
  );

  it("on this Mac refuses a branch made fresh from main, named or not, as INF-10458's rebuild was", async () => {
    const { dir } = gitRepo("meter");
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
        { encoding: "utf8" },
      ).trim();
    git("checkout", "-q", "-b", OWN);
    writeFileSync(join(dir, "parser.ts"), "export const zone = 1;\n");
    git("add", "parser.ts");
    git("commit", "-q", "-m", STORY.title);
    // The rebuild: a new branch from main, not a rename, so its log records no rename.
    git("switch", "-q", "-c", RENAMED, "main");
    writeFileSync(join(dir, "parser.ts"), "export const zone = true;\n");
    git("add", "parser.ts");
    git("commit", "-q", "-m", STORY.title);
    const head = git("rev-parse", "HEAD");
    const at = home({ head });
    insertTask(at.tasks, { id: ID, repoId: REPO, branch: OWN, worktreeDir: dir });
    prepared(at, ID, RENAMED, head);

    const refused = BATCH_OPEN_WORDS.undeclared(OWN, RENAMED);
    expect(await at.service.mergeCard.walk(ID)).toEqual({
      did: [],
      stop: { step: "push", missing: refused, by: "crewmate" },
    });
    expect(
      await at.service.publication.open(ID, {
        title: STORY.title,
        presentation: 1,
        branch: RENAMED,
      }),
    ).toBe(refused);
    expect(opened(at)).toEqual([]);
    expect(at.tasks.get(ID)?.branch).toBe(OWN);
  });

  it("on this Mac reads the rename from the branch's own log and is told the same", async () => {
    const { dir } = gitRepo("meter");
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
        { encoding: "utf8" },
      ).trim();
    git("checkout", "-q", "-b", OWN);
    writeFileSync(join(dir, "parser.ts"), "export const zone = true;\n");
    git("add", "parser.ts");
    git("commit", "-q", "-m", STORY.title);
    git("branch", "-m", RENAMED);
    const head = git("rev-parse", "HEAD");
    const at = home({ head });
    insertTask(at.tasks, { id: ID, repoId: REPO, branch: OWN, worktreeDir: dir });
    prepared(at, ID, RENAMED, head);

    const refused = BATCH_OPEN_WORDS.renamed(OWN, RENAMED);
    expect(await at.service.mergeCard.walk(ID)).toEqual({
      did: [],
      stop: { step: "push", missing: refused, by: "crewmate" },
    });
    expect(await at.service.publication.open(ID, { title: STORY.title, presentation: 1 })).toBe(
      refused,
    );
    expect(opened(at)).toEqual([]);
  });
});

describe("the words a batch gives a task", () => {
  it("tells a left-out change's task what to do next in words that name no tool of one host", () => {
    expect(BATCH_WORDS.leftOut(LEFT_OUT_WORDS.moved)).toBe(
      "This change was left out of its batch because its pushed branch is no longer at the approved version, so the batch could not carry what was approved. Bring the branch up to date and show a new version; the other changes went on.",
    );
  });
});
