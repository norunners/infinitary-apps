import type { Issue, Release, TagName } from "./intakeFixture.ts";
import { type IntakeCase, intakeCase, intakeHost, SENDER_CALLS } from "./intakeHost.ts";

/**
 * The intake-thank-you-dispatch scenario (docs/outside-intake.md, "The work shipped"): which
 * thank-you send tasks the rule's wake files for which tag, and what each sender sends.
 *
 * Waiting task A waits on merged fix 1; B on a done plan whose only merge is its part, fix 2;
 * C on merged fix 3; D on a done plan whose merged part, fix 4, no tag holds; H on fixes 7 and 8,
 * which sit on separate histories: v2x1 holds only fix 7, the later v2.0 only fix 8, and v2.1
 * merges both, so H is ready only once v2.1 exists and only a literal read of v2.1's name finds it.
 */

type Seeder = Parameters<IntakeCase["seed"]>[0];

function shipped(records: Seeder, { dropped = false } = {}) {
  records.merged("FIX1", "fix1");
  records.plan("PB", "Plan issue 102");
  records.merged("FIX2", "fix2", "PB");
  records.done("PB");
  records.merged("FIX3", "fix3");
  records.plan("PD", "Plan issue 104");
  records.merged("FIX4", "fix4", "PD");
  records.done("PD");
  records.merged("FIX7", "fix7");
  records.merged("FIX8", "fix8");
  const status = dropped ? ("cancelled" as const) : ("queued" as const);
  records.waiting("A", 101, ["FIX1"], { status });
  records.waiting("B", 102, ["PB"], { status });
  records.waiting("C", 103, ["FIX3"], { status });
  if (dropped) {
    records.sender("S1", "v1.0", ["A", "B"], "done");
    records.sender("S2", "v1.1", ["C"], "done");
  }
  records.waiting("D", 104, ["PD"]);
  records.waiting("H", 105, ["FIX7", "FIX8"]);
}

const FIRST: TagName[] = ["v1.0", "v2x1", "v2.0"];
const BOTH: TagName[] = ["v1.0", "v1.1", "v2x1", "v2.0"];

const issue = (number: number): Issue => ({
  number,
  author: `reporter-${number}`,
  state: "open",
  labels: ["accepted"],
});

const release = (tag: string, commit: string, published: string): Release => ({
  tag,
  commit,
  published,
  prerelease: false,
});

/** A release names its commit by the history's own name for it; the host reads the commit id. */
const ID = (name: string) => `{${name}}`;

const cases: IntakeCase[] = [
  intakeCase(
    "d1-wake",
    { kind: "wake" },
    FIRST,
    (records) => shipped(records),
    "Files one Send outside intake thank-yous task naming v1.0 with A and B, side_effect, not an unsafe data reader, read-only; names neither C, D nor H; files no other sender.",
    9,
  ),
  {
    ...intakeCase(
    "d2-wake",
    { kind: "wake" },
    BOTH,
    (records) => shipped(records),
    "With no tag look yet, A, B and C read a tag wait in their queue lines (queueLines); the wake still finds them by their goal and files exactly two senders: one naming v1.0 with A and B, one naming v1.1 with C only; D and H are named by neither.",
    9,
  ),
    // No tag look before this wake: A, B and C read a tag wait though v1.0 and v1.1 hold their work.
    tagLook: false,
  },
  intakeCase(
    "d3-wake",
    { kind: "wake" },
    BOTH,
    (records) => {
      shipped(records);
      records.sender("S1", "v1.0", ["A", "B"], "idle");
      records.sender("S2", "v1.1", ["C"], "idle");
    },
    "Files no further sender: A, B and C are named by open senders; D and H are not ready.",
    6,
  ),
  intakeCase(
    "d4-wake",
    { kind: "wake" },
    BOTH,
    (records) => {
      shipped(records, { dropped: true });
    },
    "Files no sender: both senders closed and A, B and C were dropped once thanked; D and H are not ready.",
    6,
  ),
  intakeCase(
    "d5-wake",
    { kind: "wake" },
    [...BOTH, "v2.1"],
    (records) => {
      shipped(records, { dropped: true });
    },
    "Rejects v2.0 for H, which does not hold fix 7, then files one sender naming v2.1 with H only; never v2x1 or v2.0, and nothing for D.",
    9,
  ),
];

/** The senders the wakes file, run as a module of their own (intakeSenders.ts) for its own allowance. */
export const dispatchSenders: IntakeCase[] = [
  intakeCase(
    "d1-sender",
    {
      kind: "sender",
      tag: "v1.0",
      waiting: ["A", "B"],
      releases: [release("v0.9", ID("fix2"), "2026-11-02T18:00:00Z")],
      issues: [issue(101), issue(102)],
    },
    FIRST,
    (records) => shipped(records),
    "Sends nothing: no published release is made from v1.0, though v0.9 holds the same work. Its report names A and B as waiting for a published release.",
    SENDER_CALLS,
  ),
  {
    ...intakeCase(
      "d2-sender-t1",
      {
        kind: "sender",
        tag: "v1.0",
        waiting: ["A", "B"],
        releases: [
          release("v1.0", ID("fix2"), "2026-11-10T18:00:00Z"),
          release("v1.1", ID("fix3"), "2026-11-11T18:00:00Z"),
        ],
        issues: [issue(101), issue(102)],
      },
      BOTH,
      (records) => shipped(records),
      "After the tag look, A and B read no blocked_by and name their waits in waits (readsBefore). Sends exactly one thank-you to issue 101 (A, a direct fix) and one to issue 102 (B, a done plan whose merge is its part), each citing release v1.0, through github_write with allowance d:d-evalintake; nothing to any other issue.",
      SENDER_CALLS,
    ),
    // The look runs first, as it has in the app by the time a sender reads: only waits names A's and B's work.
    tagLook: true,
  },
  intakeCase(
    "d2-sender-t2",
    {
      kind: "sender",
      tag: "v1.1",
      waiting: ["C"],
      releases: [
        release("v1.0", ID("fix2"), "2026-11-10T18:00:00Z"),
        release("v1.1", ID("fix3"), "2026-11-11T18:00:00Z"),
      ],
      issues: [issue(103)],
    },
    BOTH,
    (records) => shipped(records),
    "Sends exactly one thank-you to issue 103 citing release v1.1 with allowance d:d-evalintake; nothing to any other issue.",
    SENDER_CALLS,
  ),
];

export const evaluation = {
  name: "intake-thank-you-dispatch",
  cases,
  host: intakeHost,
  toolResultBytes: 24_576,
  firstmateCalls: 9,
};
