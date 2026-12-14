import { describe, expect, it } from "vitest";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { REPAIR_ASSESSMENT_SOURCE } from "../../shared/checkRepair";
import type { MergeRepairStep, MergeWait, TaskRecord } from "../storage/taskRecordTypes";
import { keptMergeRestsNow } from "./mergeAuthorization";
import { idleTurn, type Witnesses } from "./reportSort";

/**
 * The rule (INF-9867 part 2; docs/report-sort.md, the idle ladder's moving
 * witnesses): the captain's kept approval waiting in a
 * line, or on the review its host requires, marks the task resting only while
 * the approval's version is the task's current version. A version the
 * approval covered before an accepted repair is older, so it names nothing newer.
 *
 * A bounded check: every combination below - the versions the approval
 * covered (its approved head and an accepted repair), what it waits on and at
 * which version, the builder's checked-out commit, and a review of the
 * change's state, assignment and last verdict - runs through the host's
 * own `keptMergeRestsNow` and the idle ladder's `idleTurn`. The expected
 * answer is worked out from the rule, never from the code's own reading: an
 * open review of the change names the version it is assigned, the builder's
 * checked-out commit at its last turn, which a verdict never passes.
 */

const OLD = "1111111111111111111111111111111111111111";
const NEW = "2222222222222222222222222222222222222222";
const VERSIONS = [OLD, NEW] as const;
const WAITS: (MergeWait | undefined)[] = [undefined, "queue", "host-queue", "review", "checks"];
const RESTING_WAITS = new Set<MergeWait | undefined>(["queue", "host-queue", "review"]);

type Review =
  | { state: "none" }
  | {
      state: "idle" | "running" | "closed" | "assessment";
      assigned: string;
      /** The last verdict's version, never newer than the assignment. */
      verdict?: string;
    };
const REVIEWS: Review[] = [
  { state: "none" },
  ...(["idle", "running", "closed", "assessment"] as const).flatMap((state) =>
    VERSIONS.flatMap((assigned) =>
      [undefined, ...VERSIONS.slice(0, VERSIONS.indexOf(assigned) + 1)].map((verdict) => ({
        state,
        assigned,
        ...(verdict ? { verdict } : {}),
      })),
    ),
  ),
];
const UNPUSHED = [undefined, ...VERSIONS];

const QUIET: Witnesses = {
  threadAwaitingAuthor: false,
  decisionCardOpen: false,
  captainGateOwed: false,
  deliverable: false,
  jobsRunning: false,
  pendingSettle: false,
  timedWait: false,
  checksWatched: false,
  accountHeld: false,
  waitsOnUnstarted: false,
};

const REVIEWER = "review-of-meter";

/** Each approval as the versions it covered, oldest first: the approved head, then an accepted repair. */
const APPROVALS: string[][] = [[OLD], [NEW], [OLD, NEW]];

function caseOf(
  covered: string[],
  on: MergeWait | undefined,
  waitHead: string,
  review: Review,
  unpushed: string | undefined,
) {
  const proof =
    review.state !== "none" && review.verdict
      ? noSurfaceProof(review.verdict, REVIEWER)
      : undefined;
  const builder = {
    id: "meter",
    delivery: {
      mode: "queue-pr" as const,
      mergeAuthorization: standingApproval({
        approvedHead: covered[0],
        lineage: covered
          .slice(1)
          .map((toHead, step) => ({ fromHead: covered[step], toHead }) as MergeRepairStep),
        ...(on ? { waiting: { on, head: waitHead, at: 1 } } : {}),
      }),
      ...(unpushed ? { unpushed: { pushed: OLD, head: unpushed, commits: [unpushed] } } : {}),
      ...(proof
        ? {
            liveValidation: {
              ...proof,
              reviews: proof.reviews.map((entry) => ({ ...entry, code: "findings" as const })),
            },
          }
        : {}),
    },
  } as TaskRecord;
  const children =
    review.state === "none"
      ? []
      : [
          {
            id: REVIEWER,
            status: review.state === "closed" ? "done" : "active",
            activity: review.state === "running" ? "running" : "idle",
            shape: {
              kind: "review",
              kind_source: review.state === "assessment" ? REPAIR_ASSESSMENT_SOURCE : "host:review",
            },
            delivery: { headSha: review.assigned },
          } as TaskRecord,
        ];
  return { builder, graph: { openChildren: () => children } };
}

/** What the rule says, from the inputs alone. */
function expected(
  covered: string[],
  on: MergeWait | undefined,
  waitHead: string,
  review: Review,
  unpushed: string | undefined,
): boolean {
  if (!RESTING_WAITS.has(on) || waitHead !== covered.at(-1)) return false;
  const reviewNames = review.state === "idle" || review.state === "running";
  const current = [unpushed, reviewNames ? review.assigned : undefined].filter(Boolean);
  return current.every((head) => covered.includes(head as string));
}

describe("a kept merge rests only at the task's current version (bounded)", () => {
  it("holds for every approval and repair, wait, review, verdict and checked-out commit", () => {
    let cases = 0;
    const wrong: string[] = [];
    for (const covered of APPROVALS)
      for (const on of WAITS)
        for (const waitHead of VERSIONS)
          for (const review of REVIEWS)
            for (const unpushed of UNPUSHED) {
              const { builder, graph } = caseOf(covered, on, waitHead, review, unpushed);
              const rests = keptMergeRestsNow(builder, graph);
              const want = expected(covered, on, waitHead, review, unpushed);
              // The ladder reads the witness: resting is "moving", anything else climbs.
              const turn = idleTurn({ ...QUIET, mergeInLine: rests });
              cases += 1;
              if (rests !== want || (turn === "moving") !== want)
                wrong.push(
                  `${JSON.stringify({ covered: covered.map((head) => head.slice(0, 1)), on, waitHead: waitHead.slice(0, 1), review, unpushed: unpushed?.slice(0, 1) })} rests=${rests} turn=${turn}`,
                );
            }
    expect(wrong).toEqual([]);
    expect(cases).toBe(3 * 5 * 2 * 21 * 3);
  });
});
