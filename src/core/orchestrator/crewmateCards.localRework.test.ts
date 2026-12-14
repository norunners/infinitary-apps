/**
 * A local-only project's merge card under a captain's reply asking for
 * rework (outside issue #483, reproduced by INF-11740): the crewmate
 * commits the rework in its working copy, where nothing is ever pushed, and
 * ends its turn to wait for its review and revised story. The card must
 * not come back, or stay, with Merge on the version the reply asked to
 * change (docs/card-threads.md, "A reworked merge card"; docs/delivery-rigor.md,
 * "A card behind its change").
 *
 * Real git: the task's working copy is a real checkout, so the commit the
 * app reads after the turn is a real commit. The story steps and the
 * story's card body are stand-ins, as in crewmateCards.reworkHold.test.ts.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Card, isReadyDecision, mergeEffectOf } from "@shared/cards";
import type { ChangePresentation } from "@shared/changePresentation";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import {
  askedOn,
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  METER_RISK,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { removeOnceGitEnds } from "../../../tests/helpers/trackedGit";
import { presentationCardBody, presentationContentHash } from "../forge";
import type { TaskRecord } from "../storage/taskRecords";
import type { WatchedReading } from "./checkWatch";
import { JOB_BOUND_MS } from "./idleLadder";
import type { MergeCardWalk } from "./mergeCardSteps";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
vi.mock("../workspace/gitProcess", async (importOriginal) =>
  (await import("../../../tests/helpers/trackedGit")).trackedGitProcess(importOriginal),
);

fakeCrewTimersEachTest();

const TITLE = "The meter reads true";
const REWORK =
  "This needs substantial rework: split the reader and the display, then show me again.";

const merges = (card: Card | undefined) =>
  (card?.actions ?? []).filter((action) => mergeEffectOf(action) !== undefined);
const text = (html: string | undefined) =>
  (html ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * A local-only task whose crewmate committed version A in its working copy,
 * saved its story there and showed the merge card for it.
 */
async function shownAtA() {
  const crewmate = fakeCrewmate();
  let story: ChangePresentation | undefined;
  const completionPresentation = vi.fn(async (_taskId: string, revision: number) => {
    if (!story) throw new Error("No story yet");
    return {
      title: story.title,
      body: presentationCardBody(story),
      riskDeclaration: story.risk,
      requiredActions: story.requiredActions,
      pictures: story.pictures,
      revision,
    };
  });
  let next: MergeCardWalk | undefined;
  // The check watch reads a local change in its working copy, never where a
  // project lives: a read of a host here is a defect.
  const hostReads: string[] = [];
  const h = setup(crewmate, {
    realWorkspace: true,
    completionPresentation,
    prepareChange: async () => "Prepared presentation 1.",
    openChange: async () => "Opened the change.",
    checkChange: async () => "Checks passed.",
    mergeCardSteps: vi.fn(async () => structuredClone(next as MergeCardWalk)),
    readCheckWatch: async (taskId): Promise<WatchedReading> => {
      hostReads.push(taskId);
      return { kind: "failed", transient: true, problem: "A local project has no host." };
    },
  });
  const project = gitRepo("meter");
  const { repo } = await h.repos.setup({ kind: "adopt", path: project.dir, name: "meter" });
  h.repos.configure(repo.id, { delivery: "local-only", rigor: "quick" });
  const { taskId, started } = await h.supervisor.intake.commission({
    title: "Share the meter fix",
    intent: intentOf("share the meter fix"),
    repoId: repo.id,
  });
  await started;
  await tick();
  vi.spyOn(h.supervisor.facts, "taskAutonomy").mockReturnValue(false);
  const worktree = h.tasks.get(taskId)?.worktreeDir;
  if (!worktree) throw new Error("no working copy");
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-C", worktree, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
      { encoding: "utf8" },
    ).trim();
  const commit = (file: string, body: string, message: string) => {
    writeFileSync(join(worktree, file), body);
    git("add", file);
    git("commit", "--quiet", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const A = commit("meter.ts", "export const meter = 1;\n", "fix: read the meter");
  /** prepare_change's save of a local story at `head` (changePresentations.ts). */
  const save = (revision: number, head: string) => {
    const saved: ChangePresentation = {
      version: 1,
      taskId,
      revision,
      destination: { kind: "local", project: repo.id },
      title: TITLE,
      base: A,
      head,
      why: ["The meter read high."],
      whatChanged: ["The meter reads the true value."],
      before: ["The meter read high."],
      after: [revision === 1 ? "The meter reads true." : "The meter reads true at night too."],
      views: [],
      noPicture: "This changes a reading, not a view.",
      verification: ["The meter test passed."],
      risk: METER_RISK,
      requiredActions: [],
      unfinished: [],
      projectText: "",
      assets: [],
      pictures: [],
    };
    story = saved;
    h.tasks.delivery.updateChangePresentation(taskId, (current) => ({
      ...(current ?? {}),
      revisions: [...(current?.revisions ?? []), saved],
      receipts: current?.receipts ?? [],
      completion: { revision, head, contentHash: presentationContentHash(saved) },
    }));
  };
  /** show_merge_card at the newest story, answering the captain's message when given. */
  const show = async (revision: number, head: string, answers?: number) => {
    next = { did: ["Prepared the committed story."], ready: { revision, title: TITLE, head } };
    const call = h.specs[0]?.onShowMergeCard;
    if (!call) throw new Error("show_merge_card is not served");
    await call({
      card: {
        id: "merge-meter",
        ...(answers === undefined
          ? {}
          : { reply: "Here is the reworked meter.", answersMessage: answers }),
      },
    });
    await tick();
  };
  save(1, A);
  await show(1, A);
  await endTurn(crewmate, taskId);
  await tick();
  const card = h.cards().find((entry) => entry.title === TITLE) as Card;
  expect(merges(card)).toHaveLength(1);
  const onStage = () => h.cards().find((entry) => entry.id === card.id);
  return {
    h,
    crewmate,
    project,
    taskId,
    cardId: card.id,
    A,
    commit,
    save,
    show,
    hostReads,
    onStage,
    held: () => h.supervisor.cards.get(card.id)?.awaiting === "close-out",
    tip: () => (h.tasks.get(taskId) as TaskRecord).delivery?.localTip?.head,
    reply: async () => {
      h.supervisor.cardActions.replyToCard(card.id, REWORK);
      await tick();
    },
    answer: async (words: string, interim: boolean) => {
      await h.specs[0]?.onReply?.({
        cardId: card.id,
        text: words,
        ...(interim ? { interim: true } : { answersMessage: askedOn(h.supervisor, card.id) }),
      });
      await tick();
    },
    /**
     * The read after the crewmate's turn has come back from git, and the
     * held card is rechecked against it: the shared tick starts that read
     * when no held card started it at the turn's end, and it runs a real git
     * process, which no fake timer moves (mergeCard.unpushed.test.ts waits
     * the same way).
     */
    settled: async () => {
      await h.supervisor.watch.pollCheckWatches(Date.now());
      await vi.waitFor(() =>
        expect(h.supervisor.watch.afterTurnReadOwed(h.tasks.get(taskId) as TaskRecord)).toBe(false),
      );
      h.supervisor.cards.recheckHeld();
      await tick();
    },
    /** The shared tick a minute on: watches read, held cards rechecked. */
    minute: async () => {
      await vi.advanceTimersByTimeAsync(60_000);
      await h.supervisor.watch.pollCheckWatches(Date.now());
      await tick();
    },
    returned: () =>
      h.tasks
        .timeline(taskId)
        .filter(
          (event) => event.kind === "card_raised" && event.ref === card.id && event.data?.returned,
        ),
  };
}

describe("a local-only merge card under a rework reply (#483)", () => {
  // Variant A of INF-11740's lab: the crewmate answers in the thread, as
  // 0.8.13's idle nudge asked. The card came back at the turn's end with
  // Merge on its old version, a ready decision under Waiting on you.
  it("stays away after the rework commit until its revised card shows", async () => {
    const at = await shownAtA();
    await at.reply();
    await at.answer("On it: splitting the reader from the display, then a new story.", false);
    const B = at.commit("display.ts", "export const display = 1;\n", "refactor: split the display");
    await endTurn(at.crewmate, at.taskId);
    await at.settled();
    expect(at.tip()).toBe(B);
    expect(at.held()).toBe(true);
    // Opened half way, the card offers no Merge on the earlier commit and
    // says why in local words; the captain has no decision to make on it.
    const halfWay = at.onStage();
    expect(merges(halfWay)).toEqual([]);
    expect(text(halfWay?.body)).toContain(m.mergeHeldCommitted());
    expect(text(halfWay?.body)).not.toContain(m.mergeHeldPushed());
    expect(isReadyDecision(halfWay as Card)).toBe(false);
    at.h.supervisor.cards.setMinimized(at.cardId, true);
    await tick();
    expect(isReadyDecision(at.onStage() as Card)).toBe(false);
    at.h.supervisor.cards.setMinimized(at.cardId, false);
    await tick();
    // The app tells the crewmate its card fell behind; that turn ends with
    // the review still pending, and the card stays away.
    await endTurn(at.crewmate, at.taskId);
    await at.settled();
    await at.minute();
    expect(at.held()).toBe(true);
    expect(at.returned()).toEqual([]);
    // The review passes: the crewmate saves the revised story at B and
    // shows the card again, and the card returns once, at B, with Merge.
    at.save(2, B);
    await at.show(2, B);
    await endTurn(at.crewmate, at.taskId);
    await at.settled();
    expect(at.held()).toBe(false);
    const back = at.onStage();
    expect(merges(back)).toHaveLength(1);
    expect(text(back?.body)).toContain("The meter reads true at night too.");
    expect(text(back?.body)).not.toContain(m.mergeHeldCommitted());
    expect(at.returned().map((event) => event.data?.heldFor)).toEqual(["tip"]);
    expect(at.hostReads).toEqual([]);
    await removeOnceGitEnds(at.project.dir);
  });

  // Variant B: the crewmate posts only an interim line, as INF-8216 tells
  // it to from v0.8.14 on. The card stays on the stage under its thread,
  // and kept the old Merge until the revised story, then said a newer
  // version was pushed, though nothing is pushed on a local project.
  it("takes Merge off from the rework commit on, in local words, under an interim line", async () => {
    const at = await shownAtA();
    await at.reply();
    await at.answer("Reworking now; the revised card follows once it is reviewed.", true);
    const B = at.commit("display.ts", "export const display = 1;\n", "refactor: split the display");
    await endTurn(at.crewmate, at.taskId);
    await at.settled();
    expect(at.tip()).toBe(B);
    const behind = at.onStage();
    expect(merges(behind)).toEqual([]);
    expect(text(behind?.body)).toContain(m.mergeHeldCommitted());
    expect(text(behind?.body)).not.toContain(m.mergeHeldPushed());
    // In the turn the app's word that its card fell behind started, the
    // crewmate shows its revised card at B, answering the captain.
    at.save(2, B);
    await at.show(2, B, askedOn(at.h.supervisor, at.cardId));
    await endTurn(at.crewmate, at.taskId);
    await at.settled();
    expect(at.held()).toBe(false);
    const back = at.onStage();
    expect(merges(back)).toHaveLength(1);
    expect(text(back?.body)).toContain("The meter reads true at night too.");
    expect(at.hostReads).toEqual([]);
    await removeOnceGitEnds(at.project.dir);
  });

  it("returns at the hold's bound with Merge still off when the revised card never comes", async () => {
    const at = await shownAtA();
    await at.reply();
    await at.answer("On it.", false);
    at.commit("display.ts", "export const display = 1;\n", "refactor: split the display");
    await endTurn(at.crewmate, at.taskId);
    await at.settled();
    expect(at.tip()).not.toBe(at.A);
    expect(at.held()).toBe(true);
    await endTurn(at.crewmate, at.taskId);
    await at.settled();
    expect(at.held()).toBe(true);
    vi.setSystemTime(Date.now() + JOB_BOUND_MS);
    at.h.supervisor.cards.recheckHeld();
    await tick();
    expect(at.held()).toBe(false);
    expect(at.returned().map((event) => event.data?.heldFor)).toEqual(["tip"]);
    const back = at.onStage();
    expect(merges(back)).toEqual([]);
    expect(text(back?.body)).toContain(m.mergeHeldCommitted());
    await removeOnceGitEnds(at.project.dir);
  });

  // A bounded check of the rule behind Merge on a local-only card: Merge
  // is off exactly when a commit other than the card's was read since the
  // card offered its version, or the newest story is at another commit, and
  // the reason names a commit, never a push. Every reading below, under
  // the story at the card's version and then at a newer one.
  it("offers no Merge exactly when a newer commit was read or saved since its offer", async () => {
    const at = await shownAtA();
    const card = at.h.supervisor.cards.get(at.cardId) as Card;
    const offered = (at.h.tasks.get(at.taskId) as TaskRecord).delivery?.completionOffers?.find(
      (offer) => offer.cardId === card.id && offer.offerId === card.offerId,
    );
    if (!offered) throw new Error("the card offered nothing");
    const B = at.commit("display.ts", "export const display = 1;\n", "refactor: split the display");
    const C = at.commit("reader.ts", "export const reader = 1;\n", "refactor: split the reader");
    const readings = [
      undefined,
      ...[at.A, B, C].flatMap((head) =>
        [offered.at - 1, offered.at, offered.at + 1].map((when) => ({ head, at: when })),
      ),
    ];
    let cases = 0;
    const wrong: string[] = [];
    for (const story of [at.A, B]) {
      if (story === B) at.save(2, B);
      for (const reading of readings) {
        at.h.tasks.delivery.recordChangeEvidence(at.taskId, { localTip: reading });
        const behind = at.h.supervisor.cardActions.merges.mergeBehind(card);
        const newer =
          reading !== undefined && reading.at >= offered.at && reading.head !== at.A
            ? reading.head
            : story !== at.A
              ? story
              : undefined;
        const label = `story at ${story.slice(0, 7)}, reading ${reading ? `${reading.head.slice(0, 7)} at offer${reading.at - offered.at >= 0 ? "+" : ""}${reading.at - offered.at}` : "none"}`;
        const got = behind?.why === "committed" ? behind.current : behind?.why;
        if (got !== newer) wrong.push(`${label}: ${got}, expected ${newer}`);
        cases += 1;
      }
    }
    expect(wrong).toEqual([]);
    expect(cases).toBe(2 * readings.length);
    await removeOnceGitEnds(at.project.dir);
  });

  it("returns at the turn's end with Merge on after a reply that committed nothing", async () => {
    const at = await shownAtA();
    await at.reply();
    await at.answer("It already reads true at night; the night test covers it.", false);
    await endTurn(at.crewmate, at.taskId);
    await at.settled();
    expect(at.tip()).toBe(at.A);
    expect(at.h.supervisor.cards.get(at.cardId)?.awaiting).toBeUndefined();
    const back = at.onStage();
    expect(merges(back)).toHaveLength(1);
    expect(back?.awaiting).toBeUndefined();
    expect(isReadyDecision(back as Card)).toBe(true);
    await removeOnceGitEnds(at.project.dir);
  });
});
