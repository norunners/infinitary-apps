import { describe, expect, it, vi } from "vitest";
import { FakeForge, insertDirectPrTask, setup } from "../../../tests/helpers/prCiHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { git } from "../workspace/git";

// INF-11899's part E, approved by the captain: an approved prerequisite
// publication is tied to the task's project and branch (docs/delivery-rigor.md),
// so open_change publishes a later version of that branch under it once the
// reviewer clears the code there, and another branch or an unknown earlier
// outcome does not.

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const author = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
const input = {
  title: "fix: stop every remote connection under the managed switch",
  body: "Publishes the branch so its desktop journey can run.",
};

async function commit(dir: string, branch: string, message: string): Promise<string> {
  await git(dir, [...author, "commit", "--allow-empty", "-m", message]);
  return git(dir, ["rev-parse", branch]);
}

/** A Careful pull-request task whose captain approved publishing its branch at its first version. */
async function approvedAtFirstVersion(narrow?: string) {
  const harness = setup({ forge: new FakeForge({ kind: "github" }) });
  const { tasks, repos, forge } = harness;
  forge.change = null;
  await insertDirectPrTask(tasks, repos, {
    shape: { kind: "fix", rigor: "reviewed", rigor_ask: "reviewed" },
  });
  const task = tasks.get("ab12cd34")!;
  await git(task.repoDir, [...author, "commit", "--allow-empty", "-m", "chore: start the switch"]);
  await git(task.repoDir, ["branch", task.branch!]);
  await git(task.repoDir, ["checkout", task.branch!]);
  const first = await git(task.repoDir, ["rev-parse", task.branch!]);
  if (narrow) await git(task.repoDir, ["branch", narrow]);
  const published = narrow ?? task.branch!;
  const scenario = {
    id: "desktop-journey",
    source: "Turning on the managed switch stops every remote connection.",
    importance: "required" as const,
    action: "Run the desktop journey on the published branch.",
    expected: "No remote transport starts.",
    adverse: "A saved pairing must not reconnect.",
    environment: "The project's hosted runner",
    signal: "The journey's transport log.",
    boundary: "Actual forge publication",
  };
  tasks.delivery.recordLiveValidation(
    task.id,
    {
      kind: "plan",
      previousRevision: 0,
      reason: "The journey runs only there.",
      scenarios: [scenario],
    },
    { head: first },
  );
  tasks.delivery.recordLiveValidation(
    task.id,
    {
      kind: "request",
      request: {
        kind: "effect",
        id: "publish-branch",
        head: first,
        scenario: scenario.id,
        action: "Publish the reviewed branch so its desktop journey runs",
        destination: "The project's repository, the task's branch",
        audience: "People who can read the repository",
        visibility: "others",
        persistent: true,
        purpose: "Run the desktop journey on the exact source",
        lastingEffects: "The branch and a draft pull request become visible",
        cleanup: "The branch is retired with the change",
        access: "The app's sign-in where the project lives",
        preChange: false,
        prerequisitePublication: true,
        publication: { repoId: task.repoId!, branch: published },
      },
    },
    { head: first },
  );
  clearCode(harness.tasks, task.id, first);
  tasks.delivery.recordLiveValidation(
    task.id,
    { kind: "decision", request: "publish-branch", card: "publish-card", action: "publish" },
    { head: first, decision: { offer: "shown" } },
  );
  tasks.delivery.decideLiveValidation(task.id, {
    card: "publish-card",
    offer: "shown",
    action: "publish",
    label: "Publish the branch",
    head: first,
  });
  return { ...harness, task, first };
}

function clearCode(tasks: ReturnType<typeof setup>["tasks"], id: string, head: string): void {
  const effects =
    tasks.get(id)?.delivery?.liveValidation?.permissions.map((item) => item.request.id) ?? [];
  tasks.delivery.recordLiveValidation(
    id,
    {
      kind: "review",
      head,
      revision: 0,
      code: "clear",
      coverage: "complete",
      coverageReason: "The publication is the journey's boundary.",
      effects,
      omitted: [],
      verdict: "inconclusive",
      reason: "Read the whole change at this version.",
    },
    { head, reviewer: "reviewer", assignment: { head, revision: 0, scenarioRevision: 1, effects } },
  );
}

describe("open_change under a branch's publication approval", () => {
  it("opens the draft at a later version once its code is cleared, consuming the earlier approval with no new request", async () => {
    const { tasks, service, forge, task } = await approvedAtFirstVersion();
    const second = await commit(task.repoDir, task.branch!, "fix: hold saved pairings offline");
    forge.opened = { ...forge.opened, headSha: second };
    seedDelivery(tasks, task.id, { reviewVerdict: "pass", reviewSha: second });
    clearCode(tasks, task.id, second);
    expect(await service.publication.open(task.id, input)).not.toContain("Cannot");
    expect(forge.drafts).toEqual([true]);
    const permissions = tasks.get(task.id)!.delivery!.liveValidation!.permissions;
    expect(permissions).toHaveLength(1);
    expect(permissions[0]).toMatchObject({ state: "succeeded", request: { id: "publish-branch" } });
    expect(
      tasks
        .timeline(task.id)
        .some(
          (event) =>
            (event.data as { validation?: { kind?: string; head?: string } } | undefined)
              ?.validation?.kind === "effect-state" &&
            (event.data as { validation: { head?: string } }).validation.head === second,
        ),
    ).toBe(true);
  });

  it("opens the draft from the branch open_change publishes when the approval names it and the record names another", async () => {
    // INF-10458's shape: its approvals name a narrower branch than its record's.
    const narrow = "inf/managed-remote-access-narrow-d71d";
    const { tasks, service, forge, task, first } = await approvedAtFirstVersion(narrow);
    expect(task.branch).not.toBe(narrow);
    forge.opened = { ...forge.opened, headSha: first };
    await service.publication.open(task.id, { ...input, branch: narrow });
    expect(forge.calls.filter((call) => call.startsWith("openChange"))).toEqual([
      `openChange ${narrow} ${input.title}`,
    ]);
    expect(forge.drafts).toEqual([true]);
    expect(tasks.get(task.id)!.delivery!.liveValidation!.permissions[0]?.state).toBe("succeeded");
  });

  it("takes no publication approval at a later version the reviewer has not cleared", async () => {
    const { tasks, service, forge, task } = await approvedAtFirstVersion();
    const second = await commit(task.repoDir, task.branch!, "fix: hold saved pairings offline");
    forge.opened = { ...forge.opened, headSha: second };
    seedDelivery(tasks, task.id, { reviewVerdict: "pass", reviewSha: second });
    await service.publication.open(task.id, input);
    expect(forge.drafts).toEqual([false]);
    expect(tasks.get(task.id)!.delivery!.liveValidation!.permissions[0]?.state).toBe("approved");
  });

  it("retries a draft opening that failed under the same approval, with no new request", async () => {
    const { tasks, service, forge, task, first } = await approvedAtFirstVersion();
    forge.opened = { ...forge.opened, headSha: first };
    forge.fail.openChange = new Error("The host refused the pull request.");
    await service.publication.open(task.id, input);
    delete forge.fail.openChange;
    tasks.delivery.recordLiveValidation(
      task.id,
      {
        kind: "effect-state",
        request: "publish-branch",
        state: "failed",
        evidence: "The host lists no pull request and no branch for the change.",
      },
      { head: first },
    );
    expect(await service.publication.open(task.id, input)).not.toContain("Cannot");
    expect(forge.drafts).toEqual([true, true]);
    const permissions = tasks.get(task.id)!.delivery!.liveValidation!.permissions;
    expect(permissions).toHaveLength(1);
    expect(permissions[0]?.state).toBe("succeeded");
  });

  it("refuses another publication of the branch while the earlier outcome is unknown", async () => {
    const { tasks, service, forge, task } = await approvedAtFirstVersion();
    forge.opened = {
      ...forge.opened,
      headSha: await git(task.repoDir, ["rev-parse", task.branch!]),
    };
    forge.fail.openChange = new Error("The connection ended before the host's answer.");
    expect(await service.publication.open(task.id, input)).toContain("connection ended");
    expect(tasks.get(task.id)!.delivery!.liveValidation!.permissions[0]?.state).toBe("unknown");
    delete forge.fail.openChange;
    const second = await commit(task.repoDir, task.branch!, "fix: hold saved pairings offline");
    forge.opened = { ...forge.opened, headSha: second };
    seedDelivery(tasks, task.id, { reviewVerdict: "pass", reviewSha: second });
    clearCode(tasks, task.id, second);
    expect(await service.publication.open(task.id, input)).toContain("unknown outcome");
    expect(forge.drafts).toEqual([true]);
  });
});
