import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  api,
  computerAccount,
  feed,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  said,
  world,
} from "../../../tests/helpers/placedWorld";
import { CONTRACT_CHANGES, changesWithout } from "../connection/contractChanges";
import { seedTask } from "../tasks/seedTask";
import { git } from "../workspace/git";

/**
 * Every order a computer refuses as behind waits for its update, as a turn
 * it refuses does (docs/helper.md, "Waiting for its update"): a start's
 * working copy, a start's conversation, an underway task's reopen and a
 * move's reopen each keep the task open, say once in the feed that it waits
 * for Infinitary on that computer to be updated, bring back that computer's
 * one Update card, and carry on by themselves once it lists the change.
 */

// Integration budget (docs/test-cohorts.md): real git on both sides.
vi.setConfig({ testTimeout: 20_000 });
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

const WAITS =
  "website waits for Infinitary on Mac mini to be updated. It carries on once Mac mini is.";

/**
 * The browser layer's word that a task's next conversation there must open
 * fresh (`PlacedBrowserSink.legacyRefreshRequired`), which only a computer
 * listing `fresh-open` can do; a stand-in for a revoked legacy browser grant.
 */
function freshOpenNeeded() {
  const on = { device: undefined as string | undefined };
  const sink = () => ({
    heardFact: () => {},
    heardFrame: () => {},
    heardEvent: () => {},
    legacyRefreshRequired: (deviceId: string) =>
      deviceId === on.device ? "legacy-revocation" : undefined,
    legacyRefreshed: () => {
      on.device = undefined;
    },
  });
  return { on, sink };
}

function failedAnywhere(home: ReturnType<Awaited<ReturnType<typeof world>>["home"]>, id: string) {
  return (
    home.tasks.timeline(id).some((event) => event.kind === "failed") ||
    home.tasks.get(id)?.startNotice != null
  );
}

describe("an order a computer refuses until it is updated", () => {
  // The goal's "preparing a working copy": a project whose new work starts
  // from its working branch needs `working-branch-prepare` there.
  it("waits for that computer's update when it refuses a start's working copy, and starts by itself once it is", async () => {
    const project = await gitProject();
    await git(project.home, ["push", "--quiet", "origin", "HEAD:staging"]);
    const at = await world(() => project.forge(Buffer.alloc(0)), {
      changes: changesWithout("working-branch-prepare"),
      workingBranch: () => "staging",
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Made the footer blue." }]);
    const requests = api.requests.length;
    seedTask(home.tasks, {
      id: "t-copy",
      title: "website",
      prompt: "Fix the footer.",
      status: "queued",
      deviceId: at.deviceId,
      repoId: repo.id,
    });

    await home.supervisor.starts.dispatchQueuedTask("t-copy");
    await expect.poll(() => feed(home)).toContain(WAITS);
    expect(home.tasks.get("t-copy")).toMatchObject({ status: "open", deviceId: at.deviceId });
    expect(home.updateCards).toEqual([at.deviceId]);
    expect(failedAnywhere(home, "t-copy")).toBe(false);
    // A sweep while it waits starts nothing and says nothing more.
    await home.supervisor.starts.dispatchQueuedTask("t-copy");
    expect(home.tasks.get("t-copy")?.status).toBe("open");
    expect(feed(home).filter((line) => line === WAITS)).toHaveLength(1);
    expect(api.requests.length).toBe(requests);

    await at.restartComputer({ changes: CONTRACT_CHANGES.names });
    await expect.poll(() => home.tasks.get("t-copy")?.outcome).toBe("Made the footer blue.");
    expect(said(api.requests.at(-1))).toContain("Fix the footer.");
    expect(home.updateCards).toEqual([at.deviceId]);
    expect(failedAnywhere(home, "t-copy")).toBe(false);
  });

  // The goal's "opening a conversation", at a start.
  it("waits for that computer's update when it refuses a start's conversation, and starts by itself once it is", async () => {
    const project = await gitProject();
    const fresh = freshOpenNeeded();
    const at = await world(() => project.forge(Buffer.alloc(0)), {
      changes: changesWithout("fresh-open"),
      browsers: fresh.sink,
    });
    fresh.on.device = at.deviceId;
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Made the footer blue." }]);
    const requests = api.requests.length;
    seedTask(home.tasks, {
      id: "t-open",
      title: "website",
      prompt: "Fix the footer.",
      status: "queued",
      deviceId: at.deviceId,
      repoId: repo.id,
    });

    await home.supervisor.starts.dispatchQueuedTask("t-open");
    await expect.poll(() => feed(home)).toContain(WAITS);
    expect(home.tasks.get("t-open")).toMatchObject({ status: "open", deviceId: at.deviceId });
    expect(home.updateCards).toEqual([at.deviceId]);
    expect(failedAnywhere(home, "t-open")).toBe(false);
    expect(api.requests.length).toBe(requests);

    await at.restartComputer({ changes: CONTRACT_CHANGES.names });
    await expect.poll(() => home.tasks.get("t-open")?.outcome).toBe("Made the footer blue.");
    expect(feed(home).filter((line) => line === WAITS)).toHaveLength(1);
    expect(home.updateCards).toEqual([at.deviceId]);
    expect(failedAnywhere(home, "t-open")).toBe(false);
  });

  // The goal's "opening a conversation" for a task already underway, whose
  // conversation this Mac no longer holds after its own restart.
  it("holds an underway task's words when its computer refuses to reopen its conversation, and delivers them once it is updated", async () => {
    const project = await gitProject();
    const fresh = freshOpenNeeded();
    const at = await world(() => project.forge(Buffer.alloc(0)), { browsers: fresh.sink });
    const { repo } = await adoptHere(at.home().repos, project.home);
    model([{ text: "Started the footer." }, { text: "Made the footer blue." }]);
    const requests = api.requests.length;
    await at.start("t-reopen", "Fix the footer.", repo.id);
    await expect.poll(() => at.home().tasks.get("t-reopen")?.outcome).toBe("Started the footer.");

    await at.restartComputer({ changes: changesWithout("fresh-open") });
    await at.restartHome();
    fresh.on.device = at.deviceId;
    const home = at.home();
    await at.inReach("t-reopen");
    await home.supervisor.steer.steerCrewmate("t-reopen", "Make it blue.");
    await expect.poll(() => feed(home)).toContain(WAITS);
    await expect
      .poll(() => home.supervisor.facts.laneHold("t-reopen"))
      .toEqual({
        kind: "update",
      });
    expect(home.tasks.get("t-reopen")).toMatchObject({ status: "active" });
    expect(home.updateCards).toEqual([at.deviceId]);
    expect(api.requests.length - requests).toBe(1);
    // The words wait unspent: no attempt is counted against them.
    expect(home.inbox.allFor("t-reopen").map((row) => row.attempts)).toEqual([0]);

    await at.restartComputer({ changes: CONTRACT_CHANGES.names });
    await expect.poll(() => home.tasks.get("t-reopen")?.outcome).toBe("Made the footer blue.");
    expect(said(api.requests.at(-1))).toContain("Make it blue.");
    expect(feed(home).filter((line) => line === WAITS)).toHaveLength(1);
    expect(home.tasks.timeline("t-reopen").some((event) => event.kind === "failed")).toBe(false);
    expect(home.inbox.allFor("t-reopen")).toEqual([]);
  });

  // The goal's "a move": the task moves to the computer, whose reopen of its
  // conversation there is refused until it is updated.
  it("waits for that computer's update when it refuses a moved task's conversation, and reopens it there once it is", async () => {
    const project = await gitProject();
    const fresh = freshOpenNeeded();
    // Signed in there to the account that serves the task's model, so it can take it.
    const at = await world(() => project.forge(Buffer.from("")), {
      runsHere: true,
      signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
      served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
      browsers: fresh.sink,
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started on the footer." }, { text: "Made the footer blue." }]);
    await at.start("t-move", "Make the footer blue.", repo.id);
    await expect.poll(() => home.tasks.get("t-move")?.activity).toBe("idle");
    const settled = async () => {
      await expect
        .poll(() => home.tasks.get("t-move")?.shape?.computer_move, { timeout: 15_000 })
        .toBeUndefined();
    };
    expect(
      await home.supervisor.moves.requestComputerMove("t-move", RUNS_ON_THIS_MAC, "captain"),
    ).toMatchObject({ ok: true });
    await settled();

    await at.restartComputer({ changes: changesWithout("fresh-open") });
    await at.inReach("t-move");
    fresh.on.device = at.deviceId;
    expect(
      await home.supervisor.moves.requestComputerMove("t-move", at.deviceId, "captain"),
    ).toMatchObject({ ok: true });
    await expect.poll(() => feed(home), { timeout: 10_000 }).toContain(WAITS);
    expect(home.tasks.get("t-move")).toMatchObject({ status: "active", deviceId: at.deviceId });
    expect(home.updateCards).toEqual([at.deviceId]);
    expect(home.tasks.get("t-move")?.shape?.computer_move?.problem).toBeUndefined();
    // The shared tick leaves the move waiting, and says nothing more.
    await home.supervisor.moves.driveComputerMoves();
    expect(feed(home).filter((line) => line === WAITS)).toHaveLength(1);
    expect(feed(home).some((line) => line.includes("could not reopen"))).toBe(false);

    await at.restartComputer({ changes: CONTRACT_CHANGES.names });
    await at.inReach("t-move");
    await home.supervisor.moves.driveComputerMoves();
    await settled();
    expect(home.tasks.get("t-move")?.deviceId).toBe(at.deviceId);
    await home.supervisor.steer.steerCrewmate("t-move", "Make it blue.");
    await expect.poll(() => home.tasks.get("t-move")?.outcome).toBe("Made the footer blue.");
    expect(said(api.requests.at(-1))).toContain("Make it blue.");
    expect(feed(home).filter((line) => line === WAITS)).toHaveLength(1);
    expect(home.tasks.timeline("t-move").some((event) => event.kind === "failed")).toBe(false);
  });
});
