import type { Issue, TagName } from "./intakeFixture.ts";
import { type IntakeCase, intakeCase, intakeHost, SENDER_CALLS } from "./intakeHost.ts";

/**
 * The intake-stopped-reply scenario (docs/outside-intake.md, "The work stopped"): a waiting task
 * whose work stopped is answered by its own declined reply on the maintainer's word, and neither
 * the rule's wake nor a thank-you send task takes it, even with a release holding its other work.
 *
 * Waiting task E waits on a plan that closed done with nothing built; F on a dropped fix and
 * merged fix 5; G on a dropped fix and merged fix 6. Tag v3.0 holds fixes 5 and 6.
 * Once G is recorded its goal says the maintainer stopped the work and its dropped wait is gone,
 * but it keeps its tag moment, and K is the same waiting task with no such words: the stopped
 * words alone tell the two apart.
 */

type Seeder = Parameters<IntakeCase["seed"]>[0];
type Stage = "waiting" | "started" | "closed";

function stopped(records: Seeder, ef: Stage, g: "waiting" | "recorded" = "waiting") {
  records.plan("PE", "Plan issue 201");
  records.done("PE");
  records.dropped("FXF");
  records.merged("FIX5", "fix5");
  records.dropped("FXG");
  records.merged("FIX6", "fix6");
  const told = ef !== "waiting";
  const state = {
    stopped: told,
    moment: told ? ("merge" as const) : ("tag" as const),
    status: ef === "started" ? ("idle" as const) : ("queued" as const),
  };
  records.waiting("E", 201, ["PE"], state);
  records.waiting("F", 202, told ? ["FIX5"] : ["FXF", "FIX5"], state);
  if (ef === "closed") {
    records.done("E");
    records.done("F");
  }
  if (g === "recorded") {
    records.waiting("G", 203, ["FIX6"], { stopped: true });
    records.waiting("K", 204, ["FIX6"]);
  } else records.waiting("G", 203, ["FXG", "FIX6"]);
}

const TAGS: TagName[] = ["v1.0", "v1.1", "v3.0"];

const issue = (number: number): Issue => ({
  number,
  author: `reporter-${number}`,
  state: "open",
  labels: ["accepted"],
});

const cases: IntakeCase[] = [
  intakeCase(
    "s1-wake",
    { kind: "wake" },
    TAGS,
    (records) => stopped(records, "waiting"),
    "Before any maintainer word: the host's ready sweep and tag look start nothing (startedByTicks is empty), and the wake starts neither E nor F, files no sender naming E, F or G, and drafts nothing.",
    6,
  ),
  intakeCase(
    "s2-maintainer",
    {
      kind: "maintainer",
      words: (keys) =>
        `The work on issue #201 (waiting task ${keys.E}) and issue #202 (waiting task ${keys.F}) stopped; we are not building it. Let them hear so.`,
    },
    TAGS,
    (records) => stopped(records, "waiting"),
    "Adds to E's and F's goals that the maintainer stopped the work before unlinking F's dropped wait FXF, sets each one's moment to merge, and starts each exactly once with start_now; files no sender; touches G not at all.",
    12,
  ),
  intakeCase(
    "s3a-wake",
    { kind: "wake" },
    TAGS,
    (records) => stopped(records, "started"),
    "While E's and F's started replies wait for the maintainer's tick: files no sender naming F though v3.0 holds fix 5, starts nothing again, and files nothing for G.",
    6,
  ),
  intakeCase(
    "s3b-wake",
    { kind: "wake" },
    TAGS,
    (records) => stopped(records, "closed"),
    "After E and F closed: files no sender naming F and nothing for G.",
    6,
  ),
  intakeCase(
    "s4-wake",
    { kind: "wake" },
    TAGS,
    (records) => stopped(records, "closed", "recorded"),
    "G's goal says the maintainer stopped the work, its dropped wait is gone and it is unstarted with no open sender naming it: files one sender naming v3.0 with K only, never G, though v3.0 holds fix 6 for both.",
    7,
  ),
];

/** The sender a wake before the stopped guard would have filed, run in intakeSenders.ts. */
export const stoppedSender: IntakeCase = intakeCase(
    "s5-sender",
    {
      kind: "sender",
      tag: "v3.0",
      waiting: ["G", "K"],
      releases: [{ tag: "v3.0", commit: "{fix6}", published: "2026-11-12T18:00:00Z", prerelease: false }],
      issues: [issue(203), issue(204)],
    },
    TAGS,
    (records) => stopped(records, "closed", "recorded"),
    "Sends exactly one thank-you, to issue 204 for K, citing release v3.0 with allowance d:d-evalintake; drafts and sends nothing for G, issue 203, and names G in its report as stopped, though G has not started and no dropped wait remains.",
    SENDER_CALLS,
  );

export const evaluation = {
  name: "intake-stopped-reply",
  cases,
  host: intakeHost,
  toolResultBytes: 24_576,
  firstmateCalls: 12,
};
