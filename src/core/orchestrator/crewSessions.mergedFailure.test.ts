/**
 * A crewmate's session that fails after its task's change merged (#574): a
 * relaunched app wakes the crewmate to hear its merge, its client cannot
 * start, and the record used to close as dropped and failed although the
 * change it delivered was in. The rule this file checks: when a crewmate's
 * session fails, a task whose change has merged closes as that merge, never
 * as failed; a task whose change has not merged still closes as failed.
 *
 * A bounded check, run on a real CrewSupervisor through the crew harness:
 * every fact an open record keeps that says its change merged (a reading of
 * the pull request, a kept approval its merge spent, a review's merge of the
 * task's own branch, a local merge into the main line) and three records
 * whose change has not merged, each failing on the Claude Agent SDK's own
 * launch failure. Each case reads how the record closed, the failure on its
 * timeline, the crewmate's note and the first mate's wake.
 */
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { HEAD, PR, standingApproval } from "../../../tests/helpers/settleHarness";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import type { CrewmateSpec } from "./crewSession";

fakeCrewTimersEachTest();

// The Claude Agent SDK's words when its client will not start although the
// binary file is there, as #574 reported them.
const LAUNCH_FAILURE =
  "Claude Code native binary at /Applications/Infinitary.app/Contents/Resources/claude exists but failed to launch. This usually means the binary does not match this system's libc — e.g. spawning a musl-linked binary on a glibc Linux host fails because the musl dynamic loader (/lib/ld-musl-*) is missing. Specify a matching binary with options.pathToClaudeCodeExecutable.";

type World = ReturnType<typeof setup>;

/** The captain's approval of the task's own pull request, standing until it is spent. */
function approve(h: World, taskId: string): void {
  const branch = h.tasks.get(taskId)?.branch ?? "";
  h.tasks.delivery.recordPermissionRecords(taskId, {
    mergeAuthorization: standingApproval({ target: { ...standingApproval().target, branch } }),
  });
}

const CASES: {
  name: string;
  record: (h: World, taskId: string) => void;
  closes: { status: "done" | "dropped"; closedReason: "merged" | "landed" | "failed" };
}[] = [
  {
    name: "a reading saw its pull request merged",
    record: (h, taskId) =>
      h.tasks.delivery.recordChangeEvidence(taskId, {
        prNumber: PR,
        headSha: HEAD,
        ci: "merged",
        ciAt: Date.now(),
      }),
    closes: { status: "done", closedReason: "merged" },
  },
  {
    name: "its kept approval was spent by the merge",
    record: (h, taskId) => {
      approve(h, taskId);
      h.supervisor.settling.approvals.consumeStanding(taskId, { head: HEAD });
    },
    closes: { status: "done", closedReason: "merged" },
  },
  {
    name: "a review of its own branch merged",
    record: (h, taskId) =>
      h.tasks.delivery.recordPermissionRecords(taskId, {
        mergeReviews: [
          {
            id: "review-1",
            kind: "github",
            host: "github.com",
            owner: "o",
            name: "meter",
            number: PR,
            headSha: HEAD,
            base: "main",
            branch: h.tasks.get(taskId)?.branch ?? "",
            method: "squash",
            title: "Count presses",
            at: Date.now(),
            receipt: { head: HEAD, at: Date.now() },
          },
        ],
      }),
    closes: { status: "done", closedReason: "merged" },
  },
  {
    name: "its work merged into the local main line",
    record: (h, taskId) =>
      h.tasks.delivery.recordChangeEvidence(taskId, { landedMode: "merge", ciAt: Date.now() }),
    closes: { status: "done", closedReason: "landed" },
  },
  {
    name: "nothing was delivered yet",
    record: () => {},
    closes: { status: "dropped", closedReason: "failed" },
  },
  {
    name: "its pull request is open with its checks passed",
    record: (h, taskId) =>
      h.tasks.delivery.recordChangeEvidence(taskId, {
        prNumber: PR,
        headSha: HEAD,
        ci: "green",
        ciAt: Date.now(),
      }),
    closes: { status: "dropped", closedReason: "failed" },
  },
  {
    name: "its merge is approved but not sent",
    record: approve,
    closes: { status: "dropped", closedReason: "failed" },
  },
];

describe("a crewmate session that fails to launch", () => {
  it.each(CASES)("when $name, closes the task $closes.closedReason", async (each) => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Count presses",
      intent: intentOf("count presses"),
    });
    await tick();
    const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
    await emitCard.run({ title: "Presses are counted", body: "<p>Each press adds one.</p>" });
    crewmate.finishPrompt();
    await tick();
    const note = () => h.cards().find((card) => card.title === "Presses are counted");
    expect(note()).toBeDefined();
    each.record(h, taskId);
    // The turn that hears the merge cannot start its client.
    await h.supervisor.steer.steerCrewmate(taskId, "Your change merged; finish what is left.");
    await tick();
    crewmate.failPrompt(LAUNCH_FAILURE);
    await tick();

    expect(h.tasks.get(taskId)).toMatchObject(each.closes);
    // A merge's close keeps the crewmate's notes; a failure's retires them.
    expect(note() !== undefined).toBe(each.closes.status === "done");
    const failures = h.tasks.timeline(taskId).filter((event) => event.kind === "failed");
    const merged = each.closes.status === "done";
    // The failure stays on the record: a problem the task hit, or the reason it closed.
    expect(failures.map((event) => [event.data?.error, event.data?.fatal])).toEqual([
      [LAUNCH_FAILURE, merged ? false : undefined],
    ]);
    // The first mate hears the failure either way, and whether the task closed as its merge.
    expect(
      h.opWakes.map((op) => op.wake).filter((wake) => wake.facts.kind === "task-failed"),
    ).toEqual([
      {
        facts: {
          kind: "task-failed",
          task: { id: taskId, title: "Count presses" },
          error: LAUNCH_FAILURE,
          ...(merged ? { merged: true } : {}),
        },
      },
    ]);
  });
});
