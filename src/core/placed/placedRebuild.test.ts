import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChangePresentationDraft } from "@shared/changePresentation";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  api,
  commit,
  gitProject,
  model,
  placedWorldHooks,
  type Step,
  said,
  world,
} from "../../../tests/helpers/placedWorld";
import { BATCH_OPEN_WORDS } from "../orchestrator/changePublication";
import { git } from "../workspace/git";

// Intent: INF-11899's approved part I, an app change: "When a builder rebuilds a task on a
// new branch, make that branch the task's change", with "the old tip stays a named reference
// and is never deleted". INF-10458, the case it comes from, ran on a computer that runs work,
// and its review found the move left the repository's own record of the task's branch - the
// mark and the task's remote - on the old branch there, so the computer kept sending the old
// branch home. Here both sides are real: the home, the computer, and git on each.

// Integration budget (docs/test-cohorts.md, "Budgets"): real git on both sides, as
// placedWorkingCopies.test.ts, whose budget this takes.
vi.setConfig({ testTimeout: 25_000 });

// As placedWorkingCopies.test.ts: git here runs at this run's own priority, since this file
// is about a placed task's branch, not the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

/** The publication's story, describing the rebuilt branch's one committed file. */
function rebuiltStory(base: string, head: string): ChangePresentationDraft {
  return {
    title: "feat: a blue footer",
    publishable: true,
    base,
    head,
    why: ["The website needs the requested footer."],
    whatChanged: ["Added the blue footer file."],
    before: ["The project contained its README alone."],
    after: ["The committed project includes the footer file."],
    views: [],
    noPicture: "This fixture checks unserved branch content, not a running website.",
    checked: [{ check: "Commit", result: "Git recorded the footer on the rebuilt branch." }],
    verification: ["Committed footer.html on the rebuilt branch."],
    risk: Object.fromEntries(
      RISK_DIMENSIONS.map((dimension) => [
        dimension,
        { level: "low", why: "Disposable footer content only." },
      ]),
    ) as RiskDeclaration,
    requiredActions: [],
    unfinished: [],
  };
}

const REBUILT = "inf/footer-rebuilt";

describe("a placed task whose builder rebuilt its work on a new branch", () => {
  it("moves the computer's mark of the task's branch with it each time, brings the new branch home and keeps the old one there", async () => {
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.alloc(0)));
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    home.repos.configure(repo.id, { delivery: "direct-pr" });
    model([{ text: "Started on the footer." }]);
    await at.start("t-rb", "Make the footer blue.", repo.id);
    await expect.poll(() => home.tasks.get("t-rb")?.activity).toBe("idle");

    const work = at.folders("t-rb").work;
    const clone = await git(work, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const old = await git(work, ["branch", "--show-current"]);
    writeFileSync(join(work, "footer.html"), "<footer>red</footer>\n");
    const oldTip = await commit(work, "feat: a red footer");
    await git(work, ["switch", "--quiet", "-c", REBUILT, project.main]);
    writeFileSync(join(work, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(work, "feat: a blue footer");

    // A declaration is one turn of the builder's, the working copy as it left it.
    const declared = async (branch: string) => {
      model([
        {
          tools: [
            {
              name: "check_change",
              args: { rebuild: { branch, evidence: "Rebuilt the footer." } },
            },
          ],
        },
        { text: "Declared." },
      ]);
      const before = api.requests.length;
      await home.supervisor.steer.steerCrewmate("t-rb", `Declare the rebuild on ${branch}.`);
      await expect.poll(() => api.requests.length - before).toBe(2);
      await expect.poll(() => home.tasks.get("t-rb")?.activity).toBe("idle");
      return said(api.requests[before + 1]);
    };
    // The same move asked twice reaches the computer twice: the work went back to the old
    // branch between them, so an answer kept from the first would leave the mark there.
    expect(await declared(REBUILT)).toContain(
      `Moved this task's change from ${old} to ${REBUILT}.`,
    );
    await git(work, ["switch", "--quiet", old]);
    expect(await declared(old)).toContain(`Moved this task's change from ${REBUILT} to ${old}.`);
    expect(await git(clone, ["config", "--get", `branch.${old}.infinitaryTask`])).toBe("t-rb");
    await git(work, ["switch", "--quiet", REBUILT]);

    const steps: Step[] = [
      {
        tools: [
          {
            name: "check_change",
            args: { rebuild: { branch: REBUILT, evidence: "Rebuilt the footer on main." } },
          },
        ],
      },
      { tools: [{ name: "prepare_change", args: { story: rebuiltStory(project.main, tip) } }] },
      { tools: [{ name: "open_change", args: { title: "feat: a blue footer", presentation: 1 } }] },
      { text: "Moved and opened." },
    ];
    model(steps);
    const asked = api.requests.length;
    await home.supervisor.steer.steerCrewmate("t-rb", "Declare the rebuild and open the change.");
    await expect.poll(() => api.requests.length - asked).toBe(steps.length);
    await expect.poll(() => home.tasks.get("t-rb")?.activity).toBe("idle");

    expect(said(api.requests[asked + 1])).toContain(
      `Moved this task's change from ${old} to ${REBUILT}.`,
    );
    expect(home.tasks.get("t-rb")?.branch).toBe(REBUILT);
    // The computer's own record of the task's branch moved with the task's: what its
    // bundles home, moves, remade copies and close read as the task's branch.
    expect(await git(clone, ["config", "--get", `branch.${REBUILT}.infinitaryTask`])).toBe("t-rb");
    await expect(git(clone, ["config", "--get", `branch.${old}.infinitaryTask`])).rejects.toThrow();
    expect(said(api.requests[asked + 3])).toContain(`Opened the pushed branch ${REBUILT}`);
    // The rebuilt branch, not the old one, came home and went up under its own name.
    expect(await git(project.home, ["rev-parse", `refs/heads/${REBUILT}`])).toBe(tip);
    expect(await git(project.origin, ["rev-parse", `refs/heads/${REBUILT}`])).toBe(tip);

    // Closing the task removes its branch there, the rebuilt one; the old one stays, unmarked.
    await home.supervisor.sessions.interruptCrewmate("t-rb", "cancel");
    await expect.poll(() => home.tasks.get("t-rb")?.workspaceState).toBe("removed");
    await expect.poll(() => git(clone, ["branch", "--list", REBUILT])).toBe("");
    expect(await git(clone, ["rev-parse", `refs/heads/${old}`])).toBe(oldTip);
  });

  it("in a project that merges in batches, confirms its story on the rebuilt branch, brings it home and keeps it the task's when the task moves to this Mac", async () => {
    // INF-10458's own setup: a GitHub project whose approved changes merge in batches,
    // its task on a computer that runs work. Git reaches the GitHub address at the test's
    // own bare repository, through git's environment config, on both sides.
    const project = await gitProject();
    const address = "https://github.com/octo/website.git";
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", `url.${project.origin}.insteadOf`);
    vi.stubEnv("GIT_CONFIG_VALUE_0", address);
    await git(project.home, ["remote", "set-url", "origin", address]);
    const destination = async () => ({
      host: "github.com",
      projectId: 1,
      fullName: "octo/website",
      visibility: "private" as const,
    });
    const at = await world(
      () =>
        Object.assign(project.forge(Buffer.alloc(0)), {
          kind: "github" as const,
          host: "github.com",
          changeFor: async () => null,
          branchHead: (branch: string) =>
            git(project.origin, ["rev-parse", `refs/heads/${branch}`]),
          storyDestination: destination,
          attachments: {
            destination,
            upload: async () => {
              throw new Error("A story with no pictures uploads nothing.");
            },
          },
        }),
      {
        runsHere: true,
        signedInTo: [],
        forges: () => ({
          hosts: [{ host: "github.com", name: "GitHub" }],
          signIns: [{ host: "github.com", name: "GitHub", login: "octo", state: "ok", since: 1 }],
        }),
      },
    );
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    home.repos.configure(repo.id, { delivery: "queue-pr" });
    expect(home.repos.get(repo.id)?.host?.kind).toBe("github");
    model([{ text: "Started on the footer." }]);
    // The computer's own GitHub sign-in, as the home reads it before a GitHub task starts there.
    await home.signIns.refresh(at.deviceId);
    await at.start("t-rbb", "Make the footer blue.", repo.id);
    await expect.poll(() => home.tasks.get("t-rbb")?.activity).toBe("idle");

    const work = at.folders("t-rbb").work;
    const old = await git(work, ["branch", "--show-current"]);
    writeFileSync(join(work, "footer.html"), "<footer>red</footer>\n");
    const oldTip = await commit(work, "feat: a red footer");
    await git(work, ["push", "--quiet", "origin", `HEAD:refs/heads/${old}`]);
    await git(work, ["switch", "--quiet", "-c", REBUILT, project.main]);
    writeFileSync(join(work, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(work, "feat: a blue footer");
    await git(work, ["push", "--quiet", "origin", `HEAD:refs/heads/${REBUILT}`]);

    const steps: Step[] = [
      {
        tools: [
          {
            name: "check_change",
            args: { rebuild: { branch: REBUILT, evidence: "Rebuilt the footer on main." } },
          },
        ],
      },
      { tools: [{ name: "prepare_change", args: { story: rebuiltStory(project.main, tip) } }] },
      { tools: [{ name: "open_change", args: { title: "feat: a blue footer", presentation: 1 } }] },
      { text: "Moved and confirmed." },
    ];
    model(steps);
    const asked = api.requests.length;
    await home.supervisor.steer.steerCrewmate(
      "t-rbb",
      "Declare the rebuild and confirm the story.",
    );
    await expect.poll(() => api.requests.length - asked).toBe(steps.length);
    await expect.poll(() => home.tasks.get("t-rbb")?.activity).toBe("idle");

    expect(said(api.requests[asked + 1])).toContain(
      `Moved this task's change from ${old} to ${REBUILT}.`,
    );
    expect(said(api.requests[asked + 3])).toContain(BATCH_OPEN_WORDS.confirmed(REBUILT));
    expect(home.tasks.get("t-rbb")?.branch).toBe(REBUILT);
    expect(home.tasks.changeFor("t-rbb")?.head.branch).toBe(REBUILT);
    expect(home.tasks.get("t-rbb")?.delivery?.headSha).toBe(tip);
    // The turn's end brought the rebuilt branch home under its own name, and the old one
    // home holds is its own tip, not the rebuild.
    await expect.poll(() => git(project.home, ["rev-parse", `refs/heads/${REBUILT}`])).toBe(tip);
    expect(["", oldTip]).toContain(
      await git(project.home, ["for-each-ref", "--format=%(objectname)", `refs/heads/${old}`]),
    );

    // The task moves to this Mac: its copy here has the rebuilt branch checked out at its
    // tip, the task's branch stays the rebuilt one, and the old branch is not deleted.
    expect(
      await home.supervisor.moves.requestComputerMove("t-rbb", RUNS_ON_THIS_MAC, "captain"),
    ).toMatchObject({ ok: true });
    await expect
      .poll(() => home.tasks.get("t-rbb")?.shape?.computer_move, { timeout: 15_000 })
      .toBeUndefined();
    expect(home.tasks.get("t-rbb")?.deviceId ?? null).toBeNull();
    expect(home.tasks.get("t-rbb")?.branch).toBe(REBUILT);
    const here = home.tasks.get("t-rbb")?.worktreeDir ?? "";
    expect(await git(here, ["branch", "--show-current"])).toBe(REBUILT);
    expect(await git(here, ["rev-parse", "HEAD"])).toBe(tip);
    expect(await git(project.home, ["config", "--get", `branch.${REBUILT}.infinitaryTask`])).toBe(
      "t-rbb",
    );
    await expect(
      git(project.home, ["config", "--get", `branch.${old}.infinitaryTask`]),
    ).rejects.toThrow();
    expect(await git(project.origin, ["rev-parse", `refs/heads/${old}`])).toBe(oldTip);
  });
});
