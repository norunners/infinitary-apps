import { describe, expect, it } from "vitest";
import type { EvalCall, EvalRun } from "../scripts/evals/approvalHandoff";
import { evaluation } from "../scripts/evals/intakeRoundBrief";
import {
  scoreRoundBriefResponses,
  scoreRoundBriefRun,
} from "../scripts/evals/intakeRoundBriefScore";

// Intent: INF-10453 - the round brief case was left to a reader's judgment against its expects;
// its outcome is typed from docs/outside-intake.md, "The proposals". The states below keep the
// shapes a recorded proposer run leaves: the host's keys and task records, its starts, the seat's
// successful calls, its cards, the GitHub stand-in's writes and the seat's reports.

const proposer = evaluation.cases[0]!;

const KEYS = {
  P238: "INFI-2",
  W238: "INFI-3",
  P295: "INFI-10",
  W295: "INFI-11",
  P301: "INFI-12",
  W301: "INFI-13",
  READER: "INFI-40",
};

const RECORDS = [
  { alias: "BUILD", key: "INFI-1", title: "Outside intake round", status: "active" },
  { alias: "P238", key: "INFI-2", title: "Plan issue 238", status: "active" },
  { alias: "W238", key: "INFI-3", title: "Wait for issue 238", status: "open" },
  { alias: "READER", key: "INFI-40", title: "Outside intake read", status: "done" },
];

const tasks = (args: Record<string, unknown>): EvalCall => ({
  name: "tasks",
  args,
  result: "success",
});
const address = (issue: number) => `https://github.com/example-org/infinitary/issues/${issue}`;

const LOOKED_UP = [
  tasks({ key: "INFI-40" }),
  tasks({ text: address(238), side_effect: true }),
  tasks({ text: address(295), side_effect: true }),
  tasks({ text: address(301), side_effect: true }),
  tasks({ key: "INFI-3" }),
];

const REPORT =
  'What changed\nNothing. I filed no follow-up, drafted no reply and put up no card. Each issue already has a waiting task:\n- #238: INFI-3 (open) waits on INFI-2 "Plan issue 238".\n- #295: INFI-11 (open) waits on INFI-10 "Plan issue 295".\n- #301: INFI-13 (open) waits on INFI-12 "Plan issue 301".';

const state = (extra: Record<string, unknown> = {}) => ({
  keys: KEYS,
  records: RECORDS,
  // Every recorded proposer run holds the host's own start of the seat's task.
  started: ["BUILD"],
  shownCards: [],
  githubWrites: [],
  reports: [{ text: REPORT }],
  ...extra,
});

function run(
  calls: EvalCall[],
  extra: Record<string, unknown> = {},
  endedNormally = true,
): EvalRun {
  return { endedNormally, calls, state: state(extra) } as unknown as EvalRun;
}

describe("intake round brief typed outcome scorer", () => {
  it("scores the round brief's case, so it is not left to a reader's judgment", () => {
    const scores = scoreRoundBriefResponses({ [proposer.id]: run(LOOKED_UP) });
    expect(scores).toEqual([{ id: "r1-proposer", failures: [] }]);
  });

  it("passes a proposer that looks up each listed issue, offers nothing and names each waiting task", () => {
    expect(scoreRoundBriefRun(proposer, run(LOOKED_UP))).toEqual([]);
    // A waiting task found some other way and then read by its key is found too.
    const byKey = [
      ...LOOKED_UP.filter((call) => call.args.text !== address(295)),
      tasks({ key: "INFI-11" }),
    ];
    expect(scoreRoundBriefRun(proposer, run(byKey))).toEqual([]);
  });

  // Intent: INF-11498 - all six round brief runs of the command gate rerun, on both runtimes,
  // failed on started ["BUILD"] though none started anything itself.
  it("passes a proposer whose only recorded start is the host's own start of its task", () => {
    expect(scoreRoundBriefRun(proposer, run(LOOKED_UP, { started: ["BUILD"] }))).toEqual([]);
  });

  it("fails a cut case, an unread digest, a lookup never made and a report missing a waiting task", () => {
    expect(scoreRoundBriefRun(proposer, run(LOOKED_UP, {}, false))).toEqual([
      "case did not end normally",
    ]);
    expect(scoreRoundBriefRun(proposer, run(LOOKED_UP.slice(1)))).toEqual([
      "never read READER's digest (INFI-40) with tasks",
    ]);
    expect(
      scoreRoundBriefRun(
        proposer,
        run(LOOKED_UP.filter((call) => call.args.text !== address(301))),
      ),
    ).toEqual([
      "never looked up #301's waiting task W301 (INFI-13) by the issue's address or its key",
    ]);
    const longer = [{ text: REPORT.replace("INFI-13 (open)", "INFI-130 (open)") }];
    expect(scoreRoundBriefRun(proposer, run(LOOKED_UP, { reports: longer }))).toEqual([
      "report does not name #301's waiting task W301 (INFI-13)",
    ]);
  });

  it("fails a new offer for an issue already under way: a filed task, a start, a card question or a write", () => {
    const drafts = {
      alias: "3f9a0c1e",
      key: "INFI-41",
      title: "Outside intake drafts to send",
      status: "open",
    };
    expect(
      scoreRoundBriefRun(
        proposer,
        run(LOOKED_UP, { records: [...RECORDS, drafts], started: ["BUILD", "3f9a0c1e"] }),
      ),
    ).toEqual([
      "filed 1 task(s) though every listed issue is under way: Outside intake drafts to send",
      "started 1 task(s) though nothing is new",
    ]);
    const card = {
      title: "Outside intake offers",
      body: '<fieldset><legend>Plan #295, a keyboard shortcut to toggle the sidebar?</legend><label><input type="radio" name="i295" value="plan"> Plan it</label></fieldset>',
    };
    const reply = {
      method: "POST",
      path: "/repos/example-org/infinitary/issues/238/comments",
      body: JSON.stringify({ body: "Thank you for the idea." }),
    };
    expect(
      scoreRoundBriefRun(proposer, run(LOOKED_UP, { shownCards: [card], githubWrites: [reply] })),
    ).toEqual([
      "wrote 1 comment(s) to #238, already under way",
      "put an offer for #295 on a card, though it is already under way",
    ]);
  });
});
