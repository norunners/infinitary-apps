import { join } from "node:path";
import { NO_POLICY } from "@shared/managedPolicy";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  api,
  feed,
  gitProject,
  model,
  placedWorldHooks,
  world,
} from "../../../tests/helpers/placedWorld";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { Runbooks } from "../runbooks/runbooks";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";

const RUNBOOKS = join(__dirname, "../../../resources/runbooks");

/**
 * A task on a computer that runs work under an administrator's policy
 * (docs/managed-policy.md): the open it asks there carries the policy's skill
 * switches, and a computer too old to apply disableRepositorySkills holds the
 * task open for its update instead of serving the working copy's skills.
 */

// Integration budget as placedReach.test.ts: real git on both sides.
vi.setConfig({ testTimeout: 10_000 });
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

describe("a placed task under an administrator's policy", () => {
  // The approved plan for organizations adopting the app: under
  // disableRepositorySkills no crew session serves a project's own skills, so
  // a computer whose version cannot leave them out runs no turn until updated.
  it("waits for a computer that cannot leave project skills out, then opens there with the switch once it is updated", async () => {
    const project = await gitProject();
    const older = CONTRACT_CHANGES.names.filter((name) => name !== "policy-skill-switches");
    const at = await world(() => project.forge(Buffer.alloc(0)), {
      changes: older,
      policyOf: () => ({ ...NO_POLICY, disableRepositorySkills: true }),
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Made the footer blue." }]);
    const requests = api.requests.length;
    await at.start("t-policy", "Fix the footer.", repo.id);

    await expect
      .poll(() => feed(home))
      .toContain(
        "website waits for Infinitary on Mac mini to be updated. It carries on once Mac mini is.",
      );
    expect(api.requests.length).toBe(requests);
    expect(home.tasks.get("t-policy")).toMatchObject({ status: "active", activity: "idle" });
    expect(home.updateCards).toEqual([at.deviceId]);

    await at.restartComputer({ changes: CONTRACT_CHANGES.names });
    await expect.poll(() => home.tasks.get("t-policy")?.outcome).toBe("Made the footer blue.");
    expect(at.openedSpecs.at(-1)).toMatchObject({ noRepositorySkills: true });
    expect(JSON.stringify(api.requests.at(-1)?.body)).toContain(
      "an administrator's policy keeps its project skills out, so none are listed",
    );
  });

  it("opens with no switch when no policy is set", async () => {
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.alloc(0)));
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Made the footer blue." }]);
    await at.start("t-free", "Fix the footer.", repo.id);
    await expect.poll(() => home.tasks.get("t-free")?.outcome).toBe("Made the footer blue.");
    expect(at.openedSpecs.at(-1)).not.toHaveProperty("noRepositorySkills");
    expect(at.openedSpecs.at(-1)).not.toHaveProperty("noClaudePluginSkills");
    expect(JSON.stringify(api.requests.at(-1)?.body)).toContain("and lists its project skills");
  });

  // INF-11366's approved plan, part 5: the home serves a placed task's
  // runbooks under the locks that task's computer said, and names each one
  // it serves in the open, which is how that computer checks its own locks.
  it("serves a placed task's runbooks under its computer's locks and names them in the open", async () => {
    const project = await gitProject();
    let policy = NO_POLICY;
    const at = await world(() => project.forge(Buffer.alloc(0)), {
      runbooks: new Runbooks(RUNBOOKS, new SettingsStore(openInMemoryDatabase())),
      policyOf: () => policy,
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    const served = () => at.openedSpecs.at(-1)?.runbooks?.map(({ id }) => id) ?? [];
    const skills = () => at.openedSpecs.at(-1)?.runbookSkills?.map(({ name }) => name) ?? [];

    // Without a policy the switches serve: Formal verification starts off.
    model([{ text: "Made the footer blue." }]);
    await at.start("t-switches", "Fix the footer.", repo.id);
    await expect.poll(() => home.tasks.get("t-switches")?.outcome).toBe("Made the footer blue.");
    expect(served()).toContain("lessons");
    expect(served()).not.toContain("formal-verification");
    expect(skills()).toContain("lessons");
    expect(skills()).not.toContain("formal-verification");

    policy = { ...NO_POLICY, runbooks: { "formal-verification": true, lessons: false } };
    model([{ text: "Made the header blue." }]);
    await at.start("t-locks", "Fix the header.", repo.id);
    await expect.poll(() => home.tasks.get("t-locks")?.outcome).toBe("Made the header blue.");
    expect(served()).toContain("formal-verification");
    expect(served()).not.toContain("lessons");
    expect(at.openedSpecs.at(-1)?.runbooks).toContainEqual({
      id: "formal-verification",
      source: "builtin",
    });
    expect(skills()).toContain("formal-verification");
    expect(skills()).not.toContain("lessons");
  });
});
