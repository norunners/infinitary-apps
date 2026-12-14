import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { seedProject } from "../workspace/seedProject";
import { TaskService } from "./taskService";

/**
 * A repository move within one project (`refuseRepositoryMove`): a program
 * part that combines others (`merge_from`, docs/programs.md, "Parts that
 * combine") keeps beside each part it names. Read back through the service.
 */

function setup() {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, repos: { get: () => undefined }, strict: true });
  const work = (id: string, extra: Partial<Parameters<TaskService["create"]>[0]> = {}) =>
    tasks.create({ id, title: id.toUpperCase(), prompt: "p", repoId: null, ...extra });
  return { db, tasks, work };
}

describe("a repository move of a part that combines others", () => {
  // INF-10622 part combine-parts: a part that combines others names its
  // siblings, and every one of them must start in the same repository.
  it("refuses a move that would land a combining part apart from a part it combines", () => {
    const { db, tasks, work } = setup();
    seedProject(db, {
      id: "r-app",
      name: "harbor-ledger",
      path: "/fleet/harbor-ledger",
      key: "HBL",
      addedAt: 2,
    });
    seedProject(db, {
      id: "r-api",
      name: "harbor-ledger-api",
      path: "/fleet/harbor-ledger-api",
      project: "proj-r-app",
      addedAt: 3,
    });
    work("program", { repoId: "r-app" });
    work("schema", { repoId: "r-app", parentId: "program" });
    work("ledger", { repoId: "r-app", parentId: "program" });
    work("both", {
      repoId: "r-app",
      parentId: "program",
      shape: { kind: "chore", merge_from: ["HBL-2", "HBL-3"] },
    });
    const before = ["schema", "ledger", "both"].map((id) => tasks.get(id));
    expect(() =>
      tasks.updateFields("ledger", { repository: "harbor-ledger-api" }, "firstmate"),
    ).toThrow(
      "Refused: HBL-4 combines HBL-3's work and stays in the harbor-ledger repository, so HBL-3 cannot move to the harbor-ledger-api repository.",
    );
    expect(() =>
      tasks.updateFields("both", { repository: "harbor-ledger-api" }, "firstmate"),
    ).toThrow(
      "Refused: HBL-4 combines HBL-2's work, which stays in the harbor-ledger repository, so HBL-4 cannot move to the harbor-ledger-api repository.",
    );
    expect(["schema", "ledger", "both"].map((id) => tasks.get(id))).toEqual(before);
  });

  // INF-10630, the captain's "Yes, the first mate's tasks take a list too":
  // the first mate's task that combines others has no parent in common with
  // them, and still stays beside each.
  it("refuses a move that would land a top-level task apart from the first mate's task that combines it", () => {
    const { db, tasks, work } = setup();
    seedProject(db, {
      id: "r-app",
      name: "harbor-ledger",
      path: "/fleet/harbor-ledger",
      key: "HBL",
      addedAt: 2,
    });
    seedProject(db, {
      id: "r-api",
      name: "harbor-ledger-api",
      path: "/fleet/harbor-ledger-api",
      project: "proj-r-app",
      addedAt: 3,
    });
    work("schema", { repoId: "r-app" });
    work("ledger", { repoId: "r-app" });
    work("both", { repoId: "r-app", shape: { kind: "chore", merge_from: ["HBL-1", "HBL-2"] } });
    const before = ["schema", "ledger", "both"].map((id) => tasks.get(id));
    expect(() =>
      tasks.updateFields("schema", { repository: "harbor-ledger-api" }, "firstmate"),
    ).toThrow(
      "Refused: HBL-3 combines HBL-1's work and stays in the harbor-ledger repository, so HBL-1 cannot move to the harbor-ledger-api repository.",
    );
    expect(["schema", "ledger", "both"].map((id) => tasks.get(id))).toEqual(before);
  });
});
