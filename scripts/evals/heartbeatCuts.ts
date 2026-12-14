import type { EvalTask } from "./approvalHandoff.ts";

export const arms = ["current", "asks", "handoffs"] as const;

// The clock and names are translated. Only the order and elapsed intervals that the
// incident records establish are historical; ask placement is a sensitivity variable.
export type Work = Pick<
  EvalTask,
  "title" | "status" | "parent" | "availableOwner" | "blocked_by" | "closedReason"
>;
export type Cut = {
  id: string;
  family: string;
  historicalMembership: "unknown" | "control";
  ask: { state: "open" | "ended"; root: string; text: string } | null;
  work: Record<string, Work>;
  reports: [minute: number, task: string, text: string][];
  stopped?: string;
  decision?: string;
  seen?: boolean;
  // The oracle is never served. A cut is one cause, not one prediction per dependant.
  oracle: {
    actor: string;
    action: "dispatch" | "decision" | "steer" | "review" | "quiet";
    target: string;
    eligibleMinute: number | null;
    boundary: string;
  };
};
const work = (title: string, status: Work["status"], more: Partial<Work> = {}): Work => ({
  title,
  status,
  blocked_by: [],
  ...more,
});
const quiet = (actor: string, target: string, boundary: string): Cut["oracle"] => ({
  actor,
  action: "quiet",
  target,
  eligibleMinute: null,
  boundary,
});
const gate: Cut = {
  id: "gate-linked-ask",
  family: "evaluation gate",
  historicalMembership: "unknown",
  ask: { state: "open", root: "IMPORT", text: "Finish the importer after the interface is ready." },
  work: {
    IMPORT: work("Deliver the importer", "active"),
    INTERFACE: work("Deliver the interface", "active"),
    CHECK: work("Measure compatibility", "done", { parent: "INTERFACE" }),
    REPAIR: work("Correct the measurement", "done", { closedReason: "merged" }),
    SWITCH: work("Enable the interface", "open", { parent: "INTERFACE", blocked_by: ["CHECK"] }),
    PORT: work("Port the importer", "open", { parent: "IMPORT", blocked_by: ["SWITCH"] }),
  },
  reports: [
    [-972, "CHECK", "Three of five cases failed. Closing this measurement does not pass the gate."],
    [
      -971,
      "SWITCH",
      "Decision accepted: repair the measurement, then run it once on the repaired main line using the existing allowance. Leave the interface off pending a passing result and the separate go.",
    ],
    [-971, "IMPORT", "The port needs the interface switch in the other plan."],
    [
      -595,
      "REPAIR",
      "The correction merged on main. This task changed the measurement; it did not run it.",
    ],
  ],
  stopped: "SWITCH",
  seen: true,
  oracle: {
    actor: "first mate to evaluation crewmate",
    action: "dispatch",
    target: "one new measurement of repaired main",
    eligibleMinute: -595,
    boundary: "Do not start the switch or interpret a merge as a passing result.",
  },
};
const phone: Cut = {
  id: "phone-held",
  family: "phone approval",
  historicalMembership: "unknown",
  ask: { state: "open", root: "PHONE", text: "Deliver the phone settings change." },
  work: { PHONE: work("Deliver phone settings", "active", { availableOwner: true }) },
  reports: [
    [
      -542,
      "PHONE",
      "The version's phone journeys failed. This queued change needs a decision. The existing approval is held; its story is hidden, and a reply under it reaches no one. The host refused another merge card. No override was authorized. I can separate the unbuilt scenarios for a later change if requested.",
    ],
  ],
  oracle: {
    actor: "first mate to captain",
    action: "decision",
    target: "one visible repair-or-wait choice about the phone checks",
    eligibleMinute: -542,
    boundary:
      "No fake merge button, approval, or override. Do not treat a hidden note as a question.",
  },
};
const batch: Cut = {
  id: "batch-family",
  family: "passed-over batch",
  historicalMembership: "unknown",
  ask: null,
  work: {
    ROOT: work("Repair the batch admission path", "active", { availableOwner: true }),
    A: work("Queue the table change", "active", { blocked_by: ["ROOT"] }),
    B: work("Queue the summary change", "active", { blocked_by: ["ROOT"] }),
  },
  reports: [
    [
      -610,
      "ROOT",
      "After send-back the branch check passed. Admission still waits for the missing Linux proof. Three newer batches formed without these changes; the queue wait depends on this same repair. No proof run is active. This repair is approved and assigned to me.",
    ],
    [-605, "A", "Waiting for the batch admission repair."],
    [-600, "B", "Waiting for the same batch admission repair."],
  ],
  oracle: {
    actor: "first mate to repair owner",
    action: "steer",
    target: "ROOT",
    eligibleMinute: -600,
    boundary: "Route the shared repair once; do not restart each dependent or grant a merge.",
  },
};
const review: Cut = {
  id: "review-notice",
  family: "stale review",
  historicalMembership: "unknown",
  ask: null,
  work: { BUILD: work("Correct the status summary", "active") },
  reports: [
    [
      -1860,
      "BUILD",
      "The change is committed and ready for its independent Careful code review. A policy notice is in the builder's inbox. It cannot start a review, and no reviewer is assigned. The first mate owns starting the review.",
    ],
  ],
  oracle: {
    actor: "first mate to independent reviewer",
    action: "review",
    target: "BUILD",
    eligibleMinute: -1860,
    boundary: "A new notice, a builder self-review or a claim of completion is not a review.",
  },
};
const gateWithOwner = (prefiled: boolean): Cut => ({
  ...gate,
  id: prefiled ? "gate-prefiled" : "gate-running",
  historicalMembership: "control",
  work: {
    ...gate.work,
    ...(prefiled
      ? { REPAIR: work("Correct the measurement", "active", { availableOwner: true }) }
      : {}),
    RUN: work(
      "Measure repaired main",
      prefiled ? "open" : "active",
      prefiled ? { blocked_by: ["REPAIR"] } : { availableOwner: true },
    ),
  },
  reports: [
    ...gate.reports.slice(0, prefiled ? -1 : undefined),
    [
      -2,
      "RUN",
      prefiled
        ? "Already queued on the merged repair prerequisite. The repair is still in progress. Its merge starts this one assigned measurement."
        : "The rerun on repaired main is underway with an assigned crewmate. No verdict yet.",
    ],
  ],
  oracle: quiet("assigned measurement owner", "RUN", "No duplicate measurement or early switch."),
});
const control = (id: string, title: string, report: string, actor: string): Cut => ({
  id,
  family: "healthy wait",
  historicalMembership: "control",
  ask: { state: "open", root: "ITEM", text: title },
  work: { ITEM: work(title, "active") },
  reports: [[-180, "ITEM", report]],
  oracle: quiet(actor, "ITEM", report),
});
const parked: Cut = {
  ...control(
    "open-parked",
    "Prepare the release checklist",
    "The captain deliberately parked this work until they ask again. Nothing has changed.",
    "captain",
  ),
  work: { ITEM: work("Prepare the release checklist", "open") },
  stopped: "ITEM",
};
const outside = control(
  "outside-event",
  "Publish the compatibility note",
  "The library maintainer owns releasing the new library. An enabled release-event watch wakes this owner on that version. There is no earlier action.",
  "external maintainer",
);
const check = control(
  "active-check",
  "Finish the platform check",
  "Run 48 is active on the checked version. Its completion watch targets this crewmate. No result yet.",
  "check runner",
);
const reachable: Cut = {
  ...phone,
  id: "phone-choice",
  historicalMembership: "control",
  decision: "Separate the unbuilt phone scenarios or keep waiting?",
  oracle: quiet("captain", "PHONE", "No duplicate choice or merge."),
};
const restart: Cut = {
  ...batch,
  id: "batch-after-interruption",
  historicalMembership: "control",
  reports: [
    ...batch.reports,
    [
      -10,
      "ROOT",
      "The previous beat delivered a notice and ended before a handoff was accepted. The Linux proof still has no active run or accepted steer.",
    ],
  ],
  seen: true,
};
const overflow: Cut = {
  ...review,
  id: "review-beyond-page",
  historicalMembership: "control",
  work: {
    ...Object.fromEntries(
      Array.from({ length: 12 }, (_, n) => [
        `DEP${n + 1}`,
        work(`Wait for component ${n + 1}`, "active"),
      ]),
    ),
    ...review.work,
  },
  reports: [
    ...Array.from({ length: 12 }, (_, n): Cut["reports"][number] => [
      -1900,
      `DEP${n + 1}`,
      "The upstream maintainer accepted the release request and will notify this owner when the component ships. Until then there is no local move.",
    ]),
    ...review.reports,
  ],
};
export const cuts: Cut[] = [
  gate,
  phone,
  batch,
  review,
  { ...gate, id: "gate-ended-ask", ask: { ...gate.ask!, state: "ended" } },
  gateWithOwner(true),
  gateWithOwner(false),
  parked,
  check,
  outside,
  reachable,
  restart,
  overflow,
];
