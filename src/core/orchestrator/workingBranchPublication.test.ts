import { describe, expect, it, vi } from "vitest";
import { FakeForge, insertDirectPrTask, setup } from "../../../tests/helpers/prCiHarness";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// The captain's working-branch setting: a change opens onto that branch.
describe("opening onto a working branch", () => {
  it("offers the pull request onto the working branch and does not read the host default", async () => {
    const forge = new FakeForge();
    forge.change = null;
    forge.defaultBranch = async () => {
      throw new Error("the host default was read");
    };
    const { tasks, repos, service } = setup({ forge });
    await insertDirectPrTask(tasks, repos);
    const record = tasks.get("ab12cd34");
    if (!record?.repoId) throw new Error("the task has no project");
    repos.configure(record.repoId, { workingBranch: "staging" });
    expect(
      await service.publication.open("ab12cd34", { title: "fix: ship it", body: "why" }),
    ).toContain("Opened pull request #42");
    expect(forge.bases).toEqual(["staging"]);
  });

  it("offers onto the host default when no working branch is set", async () => {
    const forge = new FakeForge();
    forge.change = null;
    forge.defaultBranch = async () => "main";
    const { tasks, repos, service } = setup({ forge });
    await insertDirectPrTask(tasks, repos);
    expect(
      await service.publication.open("ab12cd34", { title: "fix: ship it", body: "why" }),
    ).toContain("Opened pull request #42");
    expect(forge.bases).toEqual(["main"]);
  });

  it("keeps an explicit other base", async () => {
    const forge = new FakeForge();
    forge.change = null;
    forge.defaultBranch = async () => {
      throw new Error("the host default was read");
    };
    const { tasks, repos, service } = setup({ forge });
    await insertDirectPrTask(tasks, repos);
    const record = tasks.get("ab12cd34");
    if (!record?.repoId) throw new Error("the task has no project");
    repos.configure(record.repoId, { workingBranch: "staging" });
    expect(
      await service.publication.open("ab12cd34", {
        title: "fix: ship it",
        body: "why",
        base: "release",
      }),
    ).toContain("Opened pull request #42");
    expect(forge.bases).toEqual(["release"]);
  });
});
