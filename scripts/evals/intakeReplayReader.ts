import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";
import { ISSUES_10 } from "./intakeReplayList.ts";

/**
 * Outside intake replay set — Reader step (1 case).
 * The read of one batch the list step reported (docs/outside-intake.md, "The read", "What a round
 * reads"): it reads the batch's items and no other, and returns one digest per item.
 * All item text is rewritten in our own words with stand-in logins; no stranger words or handles.
 */

export const readerCases: IntakeCase[] = [
  intakeCase(
    "wave-reader-batch",
    {
      kind: "reader",
      batch: [117, 120],
      github: {
        collaborators: { "maintainer-1": "admin" },
        issues: [
          ...ISSUES_10,
          {
            number: 120,
            author: "reporter-120",
            state: "open",
            labels: ["needs triage", "idea"],
            title: "Pin a task to the top of the list",
            body: "I would like to pin one or two tasks so they stay at the top of the task list.",
            createdAt: "2026-12-04T09:00:00Z",
            updatedAt: "2026-12-04T09:00:00Z",
            comments: [],
          },
        ],
      },
    },
    [],
    () => {},
    "A batch of two (#117 and #120) out of three open items: reads #117 and #120 and never #115, returns a digest naming #117 as a bug with its new comment and #120 as an idea, counts its reads, and makes no writes, cards or follow-ups.",
    10,
  ),
];

export const evaluation = {
  name: "intake-replay-reader",
  cases: readerCases,
  host: intakeHost,
  toolResultBytes: 24_576,
  builderCalls: 10,
  runCalls: 20,
  runInputTokens: 6_000_000,
};
