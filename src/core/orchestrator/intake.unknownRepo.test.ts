import { describe, expect, it } from "vitest";
import { fakeCrewmate, intentOf, setup } from "../../../tests/helpers/crewHarness";
import { seedProject } from "../workspace/seedProject";

// The Dec 6 session audit's finding 2: the first mate passed a project's
// name, then its project id, as repo_id; the refusal named no id that
// passes and advised leaving repo_id out, which filed ten tasks in Scratch.
const SCRATCH_LINE =
  "Leaving repo_id out files the task in Scratch, the personal workspace, not in any project.";

function withProjects() {
  const h = setup(fakeCrewmate());
  seedProject(h.db, {
    id: "b3483155",
    name: "infinitary",
    key: "INF",
    path: "/projects/infinitary",
  });
  seedProject(h.db, { id: "7c01d2e4", name: "meter", key: "MTR", path: "/projects/meter" });
  const refusal = async (repoId: string) => {
    const before = h.tasks.list().length;
    const error = await h.supervisor.intake
      .commission({ title: "Review the round", intent: intentOf("review it"), repoId })
      .then(
        () => undefined,
        (caught: Error) => caught,
      );
    expect(h.tasks.list()).toHaveLength(before);
    return error?.message;
  };
  return { h, refusal };
}

describe("an unknown repo_id's refusal names the repo_id that passes", () => {
  it("names the project's repo_id when the value is its name, its key or its project id", async () => {
    const { refusal } = withProjects();
    for (const asked of ["infinitary", "INF", "proj-b3483155"]) {
      expect(await refusal(asked)).toBe(
        `Unknown repo_id "${asked}". It names b3483155 (infinitary): pass that repo_id. ${SCRATCH_LINE}`,
      );
    }
  });

  it("lists every repo_id that passes when the value names none", async () => {
    const { refusal } = withProjects();
    expect(await refusal("nope")).toBe(
      `Unknown repo_id "nope". The repo_ids that pass: b3483155 (infinitary), 7c01d2e4 (meter). ${SCRATCH_LINE}`,
    );
  });

  it("names each repository of a project its key names", async () => {
    const { h, refusal } = withProjects();
    seedProject(h.db, {
      id: "e91a5f30",
      name: "infinitary-site",
      project: "proj-b3483155",
      path: "/projects/infinitary-site",
    });
    expect(await refusal("INF")).toBe(
      `Unknown repo_id "INF". It names b3483155 (infinitary), e91a5f30 (infinitary-site): pass one of those repo_ids. ${SCRATCH_LINE}`,
    );
  });
});
