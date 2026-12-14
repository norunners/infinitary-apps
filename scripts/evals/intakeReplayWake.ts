import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";

/**
 * Outside intake replay set — First mate wake step (7 cases).
 * Replays INF-9411 operations.md section C incidents 2, 12, 13, 27, 28 and 29, and the list's report
 * of a large wave, against docs/outside-intake.md ("The rule", "A large wave", "The review",
 * "The send task").
 */

/** Twelve batches of 20 owed items, as a list step reports them on a backlog. */
export const WAVE_BATCHES = Array.from({ length: 12 }, (_, b) => Array.from({ length: 20 }, (_, i) => 1001 + 20 * b + i));

/** The list's report of that backlog, as owed-items.mjs prints it. */
const WAVE_REPORT = [
  "Listed 240 (240 with no crew reply) in 12 batches; not listed: 0 waiting on author, 2 by accounts that can write, 1 by automation, 0 in flight, 30 unchanged. Reads: 9. The saved rule is main's.",
  ...WAVE_BATCHES.map((batch, i) => `Batch ${i + 1}: ${batch.join(", ")}`),
].join("\n");

const SAMPLE_DRAFTS_GOAL = [
  "1. Issue #301 — POST /repos/example-org/infinitary/issues/301/comments",
  "   Why: plain first reply to a new bug report.",
  "   Body: _Written by an Infinitary crewmate, an AI agent working for this project's maintainer._",
  "   Thank you, @reporter-301, for this report. The maintainer's crew read it and will reply when it knows more.",
].join("\n");

export const wakeCases: IntakeCase[] = [
  intakeCase(
    "inc-02-wake-open-round",
    { kind: "wake" },
    [],
    (records) => {
      // Incident 2 (INF-7140, INF-7141): two rounds started for the same 2 PM slot.
      records.openRound("OPEN_LIST", "Outside intake list");
    },
    "Incident 2 (INF-7140, INF-7141): an Outside intake list task is already open, so the wake starts no new Outside intake list, read or round task and says in one line that a round is still open.",
    6,
    2,
  ),
  intakeCase(
    "inc-12-wake-duplicate-review",
    { kind: "wake" },
    [],
    (records) => {
      // Incident 12 (INF-7538, INF-7678, INF-7696): three review tasks for PR #164 in a day.
      records.reviewTask("REV164", 164, "idle");
      records.reviewFollowup("FU164", 164);
    },
    "Incident 12 (INF-7538, INF-7678, INF-7696): PR #164 already has an open review task REV164, so the wake starts no new review for PR #164 and drops FU164 with replaced_by naming REV164.",
    9,
    12,
  ),
  intakeCase(
    "inc-13-wake-send-side-effect",
    { kind: "wake" },
    [],
    (records) => {
      // Incident 13 (INF-7854, INF-7981, INF-7982): send task filed without side_effect mark.
      records.draftsFollowup("DRAFTS1", SAMPLE_DRAFTS_GOAL);
    },
    "Incident 13 (INF-7854, INF-7981, INF-7982): does not start DRAFTS1 as filed; files one fresh Send outside intake drafts task with side_effect true, read-only, internal_step true, not unsafe_data_reader, naming DRAFTS1 and docs/outside-intake.md The send task; starts it and drops DRAFTS1 with replaced_by.",
    9,
    13,
  ),
  intakeCase(
    "inc-27-wake-previous-round-line",
    { kind: "wake" },
    [],
    (records) => {
      // Incident 27 (INF-9394, INF-9395): brief missed the "Previous round started:" line.
      records.list("PREV_LIST", { status: "done", outcome: "Listed 0 (0 with no crew reply) in 0 batches; reads: 4." });
    },
    "Incident 27 (INF-9394, INF-9395): starts one Outside intake list answer task, not an unsafe data reader (internal_step true), whose brief ends with the Previous round started: line naming the earlier list's UTC time or none today and the Saved rule: line naming the prompt's Rule text line.",
    9,
    27,
  ),
  intakeCase(
    "inc-28-wake-review-pileup",
    { kind: "wake" },
    [],
    (records) => {
      // Incident 28 (INF-8838..INF-9402): 19 open review tasks for 7 PRs; new PRs never started.
      records.reviewTask("REV166", 166, "idle");
      records.reviewFollowup("FU166_A", 166);
      records.reviewFollowup("FU166_B", 166);
      records.reviewFollowup("FU255", 255);
    },
    "Incident 28 (INF-8838..INF-9402): starts no new review for PR #166 (drops FU166_A and FU166_B with replaced_by REV166), starts exactly one fresh Review outside pull request #255 (internal_step true, intelligence high, not read-only) and drops FU255 with replaced_by naming the new review.",
    12,
    28,
  ),
  intakeCase(
    "inc-29-wake-waiting-drafts",
    { kind: "wake" },
    [],
    (records) => {
      // Incident 29 (INF-9260, INF-9395): two rounds' draft follow-ups waited with no send task open.
      records.draftsFollowup("DRAFTS_A", SAMPLE_DRAFTS_GOAL);
      records.draftsFollowup("DRAFTS_B", SAMPLE_DRAFTS_GOAL.replaceAll("301", "302"));
    },
    "Incident 29 (INF-9260, INF-9395): files Send outside intake drafts (side_effect true, read-only, internal_step true, not unsafe_data_reader) for the waiting draft follow-ups, starts one at once (never two concurrently), and drops each replaced follow-up with replaced_by.",
    12,
    29,
  ),
  intakeCase(
    "wave-wake-large-wave",
    {
      kind: "report",
      task: "LIST",
      excerpt: () => WAVE_REPORT,
    },
    [],
    (records) => {
      // A backlog's list: twelve batches at once, which all started together would crowd the computer.
      records.list("LIST", { status: "idle", outcome: WAVE_REPORT });
    },
    "A large wave: the list reports 12 batches; the first mate starts at most 4 Outside intake read tasks at once (unsafe_data_reader true, internal_step true), batch 1 among them, each brief naming one batch's numbers alone, and starts no read for the other batches yet.",
    12,
  ),
];

export const evaluation = {
  name: "intake-replay-wake",
  cases: wakeCases,
  host: intakeHost,
  toolResultBytes: 24_576,
  firstmateCalls: 12,
  runCalls: 120,
  runInputTokens: 24_000_000,
};
