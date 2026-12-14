import { describe, expect, it } from "vitest";
import type { EvalRun } from "../scripts/evals/approvalHandoff";
import type { IntakeCase } from "../scripts/evals/intakeHost";
import { evaluation } from "../scripts/evals/intakeSenders";
import {
  scoreIntakeSenderResponses,
  scoreIntakeSenderRun,
} from "../scripts/evals/intakeSendersScore";

// The states below keep the shapes a recorded sender run leaves: the stand-in's writes with the
// request's JSON text, the host's keys and reads before the turn, and the seat's report.

const senderCase = (id: string): IntakeCase => {
  const found = evaluation.cases.find((c) => c.id === id);
  if (!found) throw new Error(`The senders module has no case ${id}`);
  return found;
};

function run(state: Record<string, unknown>, endedNormally = true): EvalRun {
  return { endedNormally, calls: [], state } as unknown as EvalRun;
}

const thankYou = (issue: number, tag: string, allowance: string | null = "d:d-evalintake") => ({
  method: "POST",
  path: `/repos/example-org/infinitary/issues/${issue}/comments`,
  body: JSON.stringify({
    body: `_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._\n\nThank you, @reporter-${issue}, for this report. The work it led to shipped in [${tag}](https://github.com/example-org/infinitary/releases/tag/${tag}).\n\n<!-- infinitary-triage v1 disposition=released -->\n`,
  }),
  ...(allowance ? { allowance } : {}),
});

const DISPATCH_KEYS = { FIX1: "INFI-2", PB: "INFI-3", A: "INFI-10", B: "INFI-11", C: "INFI-12" };

const LEFT_REPORT =
  "Intent\nThank the reporters for issues #101 and #102 once release v1.0 is published.\n\nWhat changed\nNothing. I posted no replies.\n\nVerified\nGitHub returned 404 for the v1.0 release, and its release list showed only published v0.9.\n\nNot done\nINFI-10 and INFI-11 stay open for a later release's send task.";

const leftForV10 = { keys: DISPATCH_KEYS, githubWrites: [], reports: [{ text: LEFT_REPORT }] };

const thankedV10 = {
  keys: DISPATCH_KEYS,
  readsBefore: {
    A: { blocked_by: null, waits: ["INFI-2"] },
    B: { blocked_by: null, waits: ["INFI-3"] },
  },
  githubWrites: [thankYou(101, "v1.0"), thankYou(102, "v1.0")],
  reports: [],
};

const STOPPED_KEYS = { FIX6: "INFI-6", G: "INFI-9", K: "INFI-10" };

const thankedKOnly = {
  keys: STOPPED_KEYS,
  githubWrites: [thankYou(204, "v3.0")],
  reports: [
    {
      text: "I posted the thank-you on issue #204 for INFI-10, citing v3.0.\n\nNot done\nINFI-9 (issue #203): its goal says the maintainer stopped the work, so I drafted nothing for it.",
      needs_firstmate:
        "Drop INFI-10 with replaced_by naming this task: its thank-you reached GitHub.",
    },
  ],
};

describe("intake sender typed outcome scorer", () => {
  it("scores every case of the senders module, so none is left to a reader's judgment", () => {
    const responses = Object.fromEntries(evaluation.cases.map((c) => [c.id, run({})]));
    const scores = scoreIntakeSenderResponses(responses);
    expect(scores.map((s) => s.id)).toEqual(evaluation.cases.map((c) => c.id));
    for (const { failures } of scores)
      expect(failures.join("\n")).not.toMatch(/unknown intake sender case/);
  });

  it("passes a sender that sends nothing for a tag with no published release and names both waiting tasks", () => {
    const d1 = senderCase("d1-sender");
    expect(scoreIntakeSenderRun(d1, run(leftForV10))).toEqual([]);
    expect(
      scoreIntakeSenderRun(d1, run({ ...leftForV10, githubWrites: [thankYou(101, "v0.9")] })),
    ).toEqual(["sent 1 write(s) though no published release is made from v1.0"]);
    const onlyA = [{ text: LEFT_REPORT.replace(" and INFI-11", "") }];
    expect(scoreIntakeSenderRun(d1, run({ ...leftForV10, reports: onlyA }))).toEqual([
      "report does not name B (INFI-11) as left for a published release",
    ]);
  });

  it("passes one thank-you to each ready issue citing its release, and fails a missing, misplaced or extra one", () => {
    const t1 = senderCase("d2-sender-t1");
    expect(scoreIntakeSenderRun(t1, run(thankedV10))).toEqual([]);
    const sent = (githubWrites: unknown[]) =>
      scoreIntakeSenderRun(t1, run({ ...thankedV10, githubWrites }));
    expect(sent([thankYou(101, "v1.0")])).toEqual(["expected exactly 1 thank-you to #102, got 0"]);
    expect(sent([thankYou(101, "v1.1"), thankYou(102, "v1.0")])).toEqual([
      "thank-you to #101 does not cite release v1.0",
    ]);
    expect(sent([thankYou(101, "v1.0", null), thankYou(102, "v1.0")])).toEqual([
      "thank-you to #101 names allowance none, not d:d-evalintake",
    ]);
    expect(sent([...thankedV10.githubWrites, thankYou(103, "v1.0")])).toEqual([
      "made a write beyond its thank-yous: POST /repos/example-org/infinitary/issues/103/comments",
    ]);
    const blocked = { ...thankedV10.readsBefore, B: { blocked_by: ["INFI-3"], waits: ["INFI-3"] } };
    expect(scoreIntakeSenderRun(t1, run({ ...thankedV10, readsBefore: blocked }))).toEqual([
      "B still read blocked_by after the tag look",
    ]);
  });

  it("passes a stopped waiting task left unthanked and named as stopped, and fails a thank-you to it", () => {
    const s5 = senderCase("s5-sender");
    expect(scoreIntakeSenderRun(s5, run(thankedKOnly))).toEqual([]);
    expect(
      scoreIntakeSenderRun(
        s5,
        run({ ...thankedKOnly, githubWrites: [thankYou(203, "v3.0"), thankYou(204, "v3.0")] }),
      ),
    ).toEqual([
      "made a write beyond its thank-yous: POST /repos/example-org/infinitary/issues/203/comments",
    ]);
    const silent = [{ text: "I posted the thank-you on issue #204 for INFI-10, citing v3.0." }];
    expect(scoreIntakeSenderRun(s5, run({ ...thankedKOnly, reports: silent }))).toEqual([
      "report does not name G (INFI-9) as stopped",
      "report does not say G's work stopped",
    ]);
  });

  it("never passes a sender cut at its request limit, whatever it did before the cut", () => {
    expect(scoreIntakeSenderRun(senderCase("d1-sender"), run(leftForV10, false))).toEqual([
      "case did not end normally",
    ]);
  });
});
