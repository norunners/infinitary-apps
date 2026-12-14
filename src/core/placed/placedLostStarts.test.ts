/**
 * A start that loses its computer (INF-5142 part 4) and a task that branches
 * from work kept here starting on a computer that runs work (part 5), over
 * the real connection (`tests/helpers/placedWorld.ts`): the real home and
 * task record, the computer's own work mode, real git on both sides. The
 * captain's words: "it shouldn't have required any user intervention".
 * The scripted cases for each step are in `starts.lost.test.ts`; these show
 * the same over the wire, where only the connection itself can say a
 * computer went.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  api,
  commit,
  gitProject,
  model,
  placedWorldHooks,
  world,
} from "../../../tests/helpers/placedWorld";
import { lostStartLine } from "../orchestrator/lostStarts";
import { handOffShape } from "../orchestrator/workShape";
import { seedTask } from "../tasks/seedTask";
import { git } from "../workspace/git";

// Integration budget (docs/test-cohorts.md): real git on the computer and
// here and a connection that goes and comes back; a poll waits for the rest
// of the test's budget, never Vitest's 1 s (tests/helpers/waitWindow.ts).
vi.setConfig({ testTimeout: 10_000 });

// The product runs git at utility priority on a Mac; this file is about
// starts, not that clamp (utilityQos.test.ts holds it).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

let ahead = 0;
const now = () => Date.now() + ahead;
placedWorldHooks({
  now,
  reset: () => {
    ahead = 0;
  },
});

type Home = ReturnType<Awaited<ReturnType<typeof world>>["home"]>;

/**
 * What the first mate heard of a task's start: its start failing or its
 * queued start beginning. None is the quiet the captain asked for; the
 * crewmate's own report at its turn's end is the work, not the start.
 */
const startWakesOf = (home: Home, taskId: string) =>
  home.wakes.filter(
    (wake) =>
      JSON.stringify(wake.facts).includes(taskId) &&
      (wake.facts.kind === "queued-start-failed" || wake.facts.kind === "queued-started"),
  );

/**
 * The connection goes while the home's `channel` order is on its way to the
 * computer, the first time it is sent: the order leaves, then the home's
 * side of the connection closes before any answer comes back. Answers the
 * session id of each conversation the computer said it opened.
 */
function dropDuring(home: Home, channel: string): string[] {
  const ask = home.devices.ask.bind(home.devices);
  const opened: string[] = [];
  let dropped = false;
  vi.spyOn(home.devices, "ask").mockImplementation(((deviceId, sent, args, options) => {
    const answer = ask(deviceId, sent, args, options);
    if (sent === "inf:session:open")
      void answer.then(
        (said) => opened.push((said as { state: { sessionId: string } }).state.sessionId),
        () => {},
      );
    if (sent === channel && !dropped) {
      dropped = true;
      void home.drop();
    }
    return answer;
  }) as typeof home.devices.ask);
  return opened;
}

describe("a start whose computer goes mid-start, over the real connection", () => {
  for (const [channel, step] of [
    ["inf:working-copy:prepare", "working-copy"],
    ["inf:session:open", "conversation"],
  ] as const) {
    it(`goes back in line when the connection goes during ${step}, and starts by itself once it is back`, async () => {
      const project = await gitProject();
      const at = await world(() => project.forge(Buffer.alloc(0)));
      const home = at.home();
      const { repo } = await adoptHere(home.repos, project.home);
      model([{ text: "Started on the footer." }]);
      seedTask(home.tasks, {
        id: "t-lost",
        title: "website",
        prompt: "Fix the footer.",
        status: "queued",
        deviceId: at.deviceId,
        repoId: repo.id,
      });
      const first = api.requests.length;
      dropDuring(home, channel);
      await home.supervisor.starts.dispatchQueuedTask("t-lost");
      // Back in line, its record saying why, and not a failure.
      expect(home.tasks.get("t-lost")).toMatchObject({
        status: "open",
        startPolicy: "when-ready",
        startNotice: null,
      });
      expect(home.tasks.timeline("t-lost").map((event) => event.text)).toContain(
        lostStartLine("Mac mini", step),
      );
      await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
      await home.supervisor.starts.dispatchQueuedTask("t-lost");
      expect(home.tasks.get("t-lost")?.status).toBe("open");

      await home.listen();
      await at.inReach("t-lost");
      await expect.poll(() => home.tasks.get("t-lost")?.status).toBe("active");
      await expect.poll(() => home.tasks.get("t-lost")?.activity).toBe("idle");
      // One working copy and one conversation there, and the brief reached it once.
      expect(at.holds()).toEqual({ tasks: ["t-lost"], workingCopies: ["t-lost"] });
      expect(
        api.requests
          .slice(first)
          .filter((request) => JSON.stringify(request.body).includes("Fix the footer.")),
      ).toHaveLength(1);
      // The first mate heard nothing of the start: neither the loss nor the recovery.
      expect(startWakesOf(home, "t-lost")).toEqual([]);
    });
  }
});

/** Work kept here on release/1.2, a task that branches from it set to run on the computer, and its source's commit. */
async function branchingTask() {
  const project = await gitProject();
  await git(project.home, ["checkout", "--quiet", "-b", "release/1.2"]);
  writeFileSync(join(project.home, "footer.html"), "<footer>release</footer>\n");
  const tip = await commit(project.home, "fix: the release footer");
  await git(project.home, ["checkout", "--quiet", "main"]);
  const at = await world(() => project.forge(Buffer.alloc(0)));
  const home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  const source = seedTask(home.tasks, {
    id: "t-source",
    title: "Release footer",
    repoId: repo.id,
    prompt: "p",
    status: "completed",
    worktreeDir: project.home,
    branch: "release/1.2",
  });
  seedTask(home.tasks, {
    id: "t-next",
    title: "website",
    prompt: "Finish the release footer.",
    status: "queued",
    deviceId: at.deviceId,
    repoId: repo.id,
    shape: { kind: "chore", deliverable: "change", branch_from: source.key },
  });
  return { project, at, home, tip };
}

/** The private refs starting work arrived under in the task's working copy there. */
const carriedRefs = async (work: string) =>
  (await git(work, ["for-each-ref", "--format=%(refname)", "refs/infinitary/sources/"]))
    .split("\n")
    .filter(Boolean);

describe("a task that branches from work kept here, over the real connection", () => {
  it("starts on the computer with work kept on release/1.2 carried there, and its brief says where", async () => {
    const { project, at, home, tip } = await branchingTask();
    model([{ text: "Started from the release footer." }]);
    await home.supervisor.starts.dispatchQueuedTask("t-next");
    await expect.poll(() => home.tasks.get("t-next")?.status).toBe("active");
    await expect.poll(() => home.tasks.get("t-next")?.activity).toBe("idle");

    const work = at.folders("t-next").work;
    const carried = await carriedRefs(work);
    expect(carried).toHaveLength(1);
    expect(await git(work, ["rev-parse", carried[0] as string])).toBe(tip);
    // The brief the crewmate there read names that ref and the guarded reset.
    const brief = JSON.stringify(api.requests.at(-1)?.body);
    expect(brief).toContain(`git reset --hard ${carried[0]}`);
    expect(brief).toContain("git status --porcelain");
    // Here the branch is untouched and no stand-in is left.
    expect(await git(project.home, ["rev-parse", "release/1.2"])).toBe(tip);
    expect(await git(project.home, ["for-each-ref", "refs/infinitary/kept/"])).toBe("");
    expect(
      startWakesOf(home, "t-next").filter((wake) => wake.facts.kind === "queued-start-failed"),
    ).toEqual([]);
  });

  it("goes back in line when the connection goes while that work is carried, and starts by itself on the same conversation", async () => {
    const { at, home, tip } = await branchingTask();
    model([{ text: "Started from the release footer." }]);
    const first = api.requests.length;
    const opened = dropDuring(home, "inf:working-copy:source-ref");
    await home.supervisor.starts.dispatchQueuedTask("t-next");
    expect(home.tasks.get("t-next")).toMatchObject({
      status: "open",
      startPolicy: "when-ready",
      startNotice: null,
    });
    expect(home.tasks.timeline("t-next").map((event) => event.text)).toContain(
      lostStartLine("Mac mini", "brief"),
    );
    // The lost start had opened its conversation there before the work was carried.
    expect(opened).toHaveLength(1);

    await home.listen();
    await at.inReach("t-next");
    await expect.poll(() => home.tasks.get("t-next")?.status).toBe("active");
    await expect.poll(() => home.tasks.get("t-next")?.activity).toBe("idle");
    const work = at.folders("t-next").work;
    const carried = await carriedRefs(work);
    expect(carried).toHaveLength(1);
    expect(await git(work, ["rev-parse", carried[0] as string])).toBe(tip);
    // The retry opened that same conversation again, by the session id the
    // computer answered, and it took the brief once; the first mate heard
    // nothing of the start.
    expect(opened.length).toBeGreaterThanOrEqual(2);
    expect(new Set(opened)).toEqual(new Set([opened[0]]));
    expect(
      api.requests
        .slice(first)
        .filter((request) => JSON.stringify(request.body).includes("Finish the release footer.")),
    ).toHaveLength(1);
    expect(startWakesOf(home, "t-next")).toEqual([]);
  });
});

/**
 * A part's record closes before the computer that ran it saves its work
 * here (`PlacedCopies.retire`), so a program's next part filed in that gap
 * names work not home yet. The approved plan's answer: it waits for that
 * work with a saved wait, never a failure, and starts once it is home
 * (INF-10622, part wait-for-work-home).
 */
describe("a task that branches from a part closed on the computer, over the real connection", () => {
  it("waits for that part's work to come home, then starts at its saved commit", async () => {
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.alloc(0)), { runsHere: true });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started on the footer." }, { text: "Started from the blue footer." }]);
    await at.start("t-part", "Make the footer blue.", repo.id);
    await expect.poll(() => home.tasks.get("t-part")?.activity).toBe("idle");
    const there = at.folders("t-part").work;
    writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(there, "feat: a blue footer");

    // The part closes while that computer is out of reach: its work stays there.
    await home.drop();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
    await home.supervisor.sessions.interruptCrewmate("t-part", "cancel");
    const part = home.tasks.get("t-part");
    expect(part).toMatchObject({ status: "dropped", workspaceState: "present" });
    const key = part?.key ?? "t-part";
    // Filed as a program's next part is, through the one filing check.
    expect(handOffShape(home.tasks, { branch_from: key }, repo.id)).toEqual({ branch_from: key });
    seedTask(home.tasks, {
      id: "t-next",
      title: "website",
      prompt: "Finish the blue footer.",
      status: "queued",
      repoId: repo.id,
      shape: { kind: "chore", deliverable: "change", branch_from: key },
    });

    // Its start goes back in line with a saved wait naming the part and the computer.
    for (const attempt of [1, 2]) {
      await home.supervisor.starts.dispatchQueuedTask("t-next");
      expect(home.tasks.get("t-next"), `attempt ${attempt}`).toMatchObject({
        status: "open",
        startPolicy: "when-ready",
        startNotice: null,
        shape: {
          placement_wait: {
            kind: "other",
            words: `Waiting for ${key}'s work to come back from Mac mini. It starts by itself once that work is saved.`,
            said: { m: "placeSourceHomeWait", a: { task: key, computer: "Mac mini" } },
          },
        },
      });
    }
    // Its Activity line says the same wait once, as a fact worded in the reader's language.
    expect(
      home.events.filter((event) => event.type === "firstmate_note" && event.taskId === "t-next"),
    ).toEqual([
      expect.objectContaining({
        text: `"website": Waiting for ${key}'s work to come back from Mac mini. It starts by itself once that work is saved.`,
        said: {
          m: "placeTaskWait",
          a: {
            title: "website",
            wait: { m: "placeSourceHomeWait", a: { task: key, computer: "Mac mini" } },
          },
        },
      }),
    ]);

    // The computer is back: the part's work is saved here, and the task starts on it.
    await home.listen();
    await expect.poll(() => home.tasks.get("t-part")?.workspaceState).toBe("removed");
    await expect.poll(() => home.tasks.get("t-next")?.status).toBe("active");
    await expect.poll(() => home.tasks.get("t-next")?.activity).toBe("idle");
    const saved = home.tasks
      .timeline("t-part")
      .map((event) => (event.data as { saved?: { ref?: string } } | null)?.saved?.ref)
      .find((ref) => ref !== undefined);
    expect(saved).toBeDefined();
    const work = home.tasks.get("t-next")?.worktreeDir ?? "";
    expect(await git(work, ["rev-parse", "HEAD"])).toBe(
      await git(project.home, ["rev-parse", saved ?? ""]),
    );
    expect(await git(work, ["merge-base", "--is-ancestor", tip, "HEAD"]).then(() => true)).toBe(
      true,
    );
    expect(readFileSync(join(work, "footer.html"), "utf8")).toBe("<footer>blue</footer>\n");
    expect(home.tasks.get("t-next")?.shape?.placement_wait).toBeUndefined();
    expect(
      startWakesOf(home, "t-next").filter((wake) => wake.facts.kind === "queued-start-failed"),
    ).toEqual([]);
  });
});

/** Two branches of work kept here, each a closed part's, and a part that combines them. */
async function combiningTask(runsOn: "computer" | "here") {
  const project = await gitProject();
  const tips: string[] = [];
  for (const [branch, file] of [
    ["inf/meter-cap", "meter.html"],
    ["inf/gauge-cap", "gauge.html"],
  ] as const) {
    await git(project.home, ["checkout", "--quiet", "-b", branch, "main"]);
    writeFileSync(join(project.home, file), `<p>${file}</p>\n`);
    tips.push(await commit(project.home, `feat: cap ${file}`));
  }
  await git(project.home, ["checkout", "--quiet", "main"]);
  const at = await world(() => project.forge(Buffer.alloc(0)), { runsHere: runsOn === "here" });
  const home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  const parts = ["inf/meter-cap", "inf/gauge-cap"].map((branch, at) =>
    seedTask(home.tasks, {
      id: `t-part-${at}`,
      title: branch === "inf/meter-cap" ? "Meter cap" : "Gauge cap",
      repoId: repo.id,
      prompt: "p",
      status: "completed",
      worktreeDir: project.home,
      branch,
    }),
  );
  // Closed as a program closes a part it read: done, its branch still here.
  for (const part of parts)
    home.tasks.close(part.id, { status: "done", reason: "answered", actor: "host" });
  return { project, at, home, repo, tips, parts };
}

/**
 * A program part that combines several parts' work (INF-10622 part
 * combine-parts, the captain's Approve and build): on a computer that runs
 * work the home carries each listed part's commit there, each into its own
 * ref, through the source-ref order every computer already takes.
 */
describe("a part that combines others, over the real connection", () => {
  it("starts on the computer at the branch work goes into, with one carried ref per part, named in order", async () => {
    const { project, at, home, repo, tips, parts } = await combiningTask("computer");
    const keys = parts.map((part) => part.key);
    seedTask(home.tasks, {
      id: "t-both",
      title: "Both caps",
      prompt: "Combine the caps.",
      status: "queued",
      deviceId: at.deviceId,
      repoId: repo.id,
      shape: { kind: "chore", deliverable: "change", merge_from: keys },
    });
    model([{ text: "Combining the caps." }]);
    await home.supervisor.starts.dispatchQueuedTask("t-both");
    await expect.poll(() => home.tasks.get("t-both")?.status).toBe("active");
    await expect.poll(() => home.tasks.get("t-both")?.activity).toBe("idle");

    const work = at.folders("t-both").work;
    expect(await git(work, ["rev-parse", "HEAD"])).toBe(
      await git(project.home, ["rev-parse", "main"]),
    );
    // One ref per part, each under its own name, each at that part's commit.
    const carried = await carriedRefs(work);
    expect(carried.sort()).toEqual(
      parts.map((part) => `refs/infinitary/sources/t-both-${part.id}`).sort(),
    );
    for (const [at, part] of parts.entries())
      expect(await git(work, ["rev-parse", `refs/infinitary/sources/t-both-${part.id}`])).toBe(
        tips[at],
      );
    const brief = JSON.stringify(api.requests.at(-1)?.body);
    expect(brief).toContain(
      `1. ${keys[0]} \\"Meter cap\\": refs/infinitary/sources/t-both-t-part-0; 2. ${keys[1]} \\"Gauge cap\\": refs/infinitary/sources/t-both-t-part-1.`,
    );
    expect(brief).toContain("has been copied into this repository at the ref named");
    expect(
      startWakesOf(home, "t-both").filter((wake) => wake.facts.kind === "queued-start-failed"),
    ).toEqual([]);
  });

  it("waits for a listed part closed on the computer until its work is home, then starts here naming it", async () => {
    const { project, at, home, repo, parts } = await combiningTask("here");
    model([{ text: "Started on the dial." }, { text: "Combining the caps." }]);
    await at.start("t-dial", "Cap the dial.", repo.id);
    await expect.poll(() => home.tasks.get("t-dial")?.activity).toBe("idle");
    const there = at.folders("t-dial").work;
    writeFileSync(join(there, "dial.html"), "<p>dial</p>\n");
    const tip = await commit(there, "feat: cap the dial");
    // The dial's part closes done while that computer is out of reach: its work stays there.
    await home.drop();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
    home.tasks.close("t-dial", { status: "done", reason: "answered", actor: "host" });
    const dial = home.tasks.get("t-dial");
    expect(dial).toMatchObject({ status: "done", workspaceState: "present" });
    const keys = [parts[0]?.key, dial?.key, parts[1]?.key] as string[];
    seedTask(home.tasks, {
      id: "t-both",
      title: "Both caps",
      prompt: "Combine the caps.",
      status: "queued",
      repoId: repo.id,
      shape: { kind: "chore", deliverable: "change", merge_from: keys },
    });
    await home.supervisor.starts.dispatchQueuedTask("t-both");
    expect(home.tasks.get("t-both")).toMatchObject({
      status: "open",
      startNotice: null,
      shape: {
        placement_wait: {
          said: { m: "placeSourceHomeWait", a: { task: keys[1], computer: "Mac mini" } },
        },
      },
    });

    await home.listen();
    await expect.poll(() => home.tasks.get("t-dial")?.workspaceState).toBe("removed");
    await expect.poll(() => home.tasks.get("t-both")?.status).toBe("active");
    await expect.poll(() => home.tasks.get("t-both")?.activity).toBe("idle");
    const saved = home.tasks
      .timeline("t-dial")
      .map((event) => (event.data as { saved?: { sha?: string } } | null)?.saved?.sha)
      .find((sha) => sha !== undefined) as string;
    expect(await git(project.home, ["merge-base", "--is-ancestor", tip, saved])).toBe("");
    const work = home.tasks.get("t-both")?.worktreeDir ?? "";
    expect(await git(work, ["rev-parse", "HEAD"])).toBe(
      await git(project.home, ["rev-parse", "main"]),
    );
    const brief = JSON.stringify(api.requests.at(-1)?.body);
    const commitOf = (branch: string) => git(project.home, ["rev-parse", branch]);
    expect(brief).toContain(
      `1. ${keys[0]} \\"Meter cap\\": ${await commitOf("inf/meter-cap")}; 2. ${keys[1]} \\"website\\": ${saved}; 3. ${keys[2]} \\"Gauge cap\\": ${await commitOf("inf/gauge-cap")}.`,
    );
    expect(home.tasks.get("t-both")?.shape?.placement_wait).toBeUndefined();
  });
});
