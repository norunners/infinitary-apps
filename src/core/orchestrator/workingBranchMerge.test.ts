import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { insertTask } from "../../../tests/helpers/prCiHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import type { ChangeChecks } from "./changeChecks";
import { ChangeContext, type ChangeDeliveryOptions } from "./changeContext";
import { ChangeMerge, type MergeGuard } from "./changeMerge";

// Intent: the working-branch setting. A pull request with no base of its own
// joins the batch on the working branch and is not stacked. An explicit other
// base stays stacked. With no working branch, the host default is that line.
describe("a batch join measured from the working branch", () => {
  const HEAD = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

  async function joined(input: { workingBranch?: string; base?: string; defaultBranch?: string }) {
    const db = freshDatabase();
    const tasks = new TaskService({ db, strict: true });
    const root = scratchDir("infinitary-working-branch-merge-");
    const repos = new RepoRegistry(db, join(root, "fleet"));
    seedProject(db, {
      id: "repo-meter",
      name: "meter",
      path: root,
      origin: "https://github.com/acme/meter.git",
      delivery: "queue-pr",
    });
    if (input.workingBranch) repos.configure("repo-meter", { workingBranch: input.workingBranch });
    insertTask(tasks, { id: "task01", repoId: "repo-meter", branch: "fm/task-task01" });
    const enqueued: { base?: string }[] = [];
    const forge = {
      host: "github.com",
      place: "GitHub",
      label: () => "pull request #7",
      defaultBranch: async () => {
        if (input.defaultBranch === undefined) throw new Error("the host default was read");
        return input.defaultBranch;
      },
    };
    const context = new ChangeContext({
      tasks: Object.assign(tasks, { changeFor: () => undefined }),
      repos,
      batches: () => ({
        standing: () => undefined,
        enqueue: (_repoId: string, change: { base?: string }) => {
          enqueued.push(change);
        },
      }),
      forgeFor: () => forge,
      now: () => 1,
      validateRange: async () => {},
    } as unknown as ChangeDeliveryOptions);
    const change = {
      branch: "fm/task-task01",
      headSha: HEAD,
      number: 7,
      title: "fix: ship it",
      ...(input.base ? { base: input.base } : {}),
    };
    const checks = {
      run: async () => ({ checked: { change, forge }, recorded: true, text: "" }),
      reading: () => ({ overall: "green" }),
    } as unknown as ChangeChecks;
    const guard: MergeGuard = {
      head: HEAD,
      prNumber: 7,
      unattended: false,
      beforeDispatch: () => undefined,
    };
    const outcome = await new ChangeMerge(context, checks).merge("task01", guard);
    return { outcome, enqueued };
  }

  it("does not stack a pull request that has no base of its own", async () => {
    const { outcome, enqueued } = await joined({ workingBranch: "staging" });
    expect(outcome.stop).toBe("queue");
    expect(enqueued).toEqual([expect.not.objectContaining({ base: expect.anything() })]);
    expect(enqueued[0]?.base).toBeUndefined();
  });

  it("keeps an explicit other base as stacked", async () => {
    const { outcome, enqueued } = await joined({ workingBranch: "staging", base: "release" });
    expect(outcome.stop).toBe("queue");
    expect(enqueued.map((change) => change.base)).toEqual(["release"]);
  });

  it("does not stack a base that is the working branch", async () => {
    const { enqueued } = await joined({ workingBranch: "staging", base: "staging" });
    expect(enqueued[0]?.base).toBeUndefined();
  });

  it("measures an empty setting from the host default", async () => {
    const ontoDefault = await joined({ defaultBranch: "main", base: "main" });
    const ontoOther = await joined({ defaultBranch: "main", base: "release" });
    expect(ontoDefault.enqueued[0]?.base).toBeUndefined();
    expect(ontoOther.enqueued.map((change) => change.base)).toEqual(["release"]);
  });
});
