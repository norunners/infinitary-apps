import { HERE } from "@shared/deviceNames";
import { type PlacementRejection, placementWait } from "@shared/placement";
import { describe, expect, it } from "vitest";
import { memoryUsedBytes } from "../placed/memoryUsed";
import {
  evaluatePlacement,
  floorHold,
  type PlacementCandidate,
  type PlacementReservation,
  resolvePlacementRequirements,
  signInHold,
} from "./placementEngine";
import type { RoutePreview } from "./router";

/**
 * Outside issue #1161: on a 16 GB Windows PC short of memory, a project
 * whose `git ls-remote` sometimes answered after Automatic's 5 s limit left
 * tasks waiting for hours while the wait line switched between "spare
 * memory" and "project access could not be checked", each switch a new
 * Activity line and a new start to the wait's time. A read that only ran
 * out of time says nothing about access, and that computer had no room
 * either way.
 *
 * The rule, for every case below: while room alone would refuse a computer
 * had its project read answered that the project is reachable, its read
 * running out of time instead leaves the task's wait as it would be with
 * the answer - its kind, whether it is held for its level and whether it
 * is held for a sign-in - unless the task starts elsewhere, and leaves its
 * words as they would be too unless another computer's own refusal
 * changed; and a computer whose project read ran out of time never takes
 * the task. Another computer's refusal changes when it serves a lower
 * model: with the slow computer left out of the model comparison, it is no
 * longer refused for that, so it starts there or adds its own room to the
 * wait's words, which keeps its kind.
 *
 * A bounded check: every combination of this computer alone, or with a
 * Mac mini, each with every room, model, project and reach state below.
 */

const KIB = 1024;
const GIB = 1024 ** 3;

/** A 24 GiB Mac in ordinary use, as Electron reported it in KiB (`placementEngine.test.ts`). */
const ORDINARY = {
  totalBytes: 25_165_824 * KIB,
  freeBytes: 356_672 * KIB,
  purgeableBytes: 335_184 * KIB,
  fileBackedBytes: 6_852_624 * KIB,
};

type Room = "room" | "memory" | "cpu" | "both" | "held" | "unread";
type Model = "best" | "second" | "unserved" | "floor";
type Project = "available" | "unanswered" | "failed" | "sign-in";
type Computer = { room: Room; model: Model; project: Project; inReach: boolean };

const ROOMS: Room[] = ["room", "memory", "cpu", "both", "held", "unread"];
const MODELS: Model[] = ["best", "second", "unserved", "floor"];
const PROJECTS: Project[] = ["available", "unanswered", "failed", "sign-in"];
const REACH = [true, false];
const STATES: Computer[] = ROOMS.flatMap((room) =>
  MODELS.flatMap((model) =>
    PROJECTS.flatMap((project) => REACH.map((inReach) => ({ room, model, project, inReach }))),
  ),
);

function preview(model: Model): RoutePreview {
  const second = model === "second";
  return {
    result: {
      choice: {
        provider: "anthropic-claude",
        id: second ? "claude-sonnet-5-5" : "claude-opus-5-5",
      },
      bucket: "high",
      rule: "R1a",
    },
    reasons: [],
    preferenceRank: model === "unserved" ? Number.POSITIVE_INFINITY : second ? 1 : 0,
    requiresReasoningWait: model === "floor",
  };
}

function candidate(computerId: string | null, state: Computer): PlacementCandidate {
  // Short of memory: about 2.6 GiB counts as free, under the 2 GiB ask
  // once the 2.4 GiB margin a 24 GiB computer keeps is taken off.
  const memory =
    state.room === "memory" || state.room === "both"
      ? { ...ORDINARY, fileBackedBytes: 2_000_000 * KIB }
      : ORDINARY;
  // Short of processors: 10 at 5% idle gives 0.4 of the 0.5 asked.
  const idleFraction = state.room === "cpu" || state.room === "both" ? 0.05 : 0.77;
  const used = memoryUsedBytes(memory);
  if (used === undefined) throw new Error("The reading has no memory figure.");
  return {
    computerId,
    inReach: state.inReach,
    workEnabled: true,
    system: "macos",
    chip: "arm64",
    tools: { git: "available" },
    projectAccess:
      state.project === "available"
        ? "available"
        : state.project === "sign-in"
          ? "unavailable"
          : "unknown",
    ...(state.project === "unanswered" ? { projectUnanswered: true } : {}),
    ...(state.project === "sign-in" ? { projectSignIn: "github.com" } : {}),
    physicalComputerId: (computerId === null ? "a" : "b").repeat(64),
    resources:
      state.room === "unread"
        ? { status: "unknown", reason: "missing" }
        : {
            status: "fresh",
            ageMs: 50,
            observation: {
              epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
              sequence: 1,
              status: "sampled",
              sampleMs: 250,
              cpu: { logicalCpus: 10, idleFraction },
              memory,
            },
            memoryUsedBytes: used,
          },
    model: preview(state.model),
  };
}

const requirements = resolvePlacementRequirements({
  home: { system: "macos", chip: "arm64" },
  workingCopy: true,
});

/** Another start's room on a computer held short: 4 GiB of its roughly 4.8 GiB room. */
function reservations(computers: readonly (readonly [string | null, Computer])[]) {
  return computers.flatMap(([computerId, state]): PlacementReservation[] =>
    state.room === "held"
      ? [
          {
            orderId: `prepare:${computerId ?? "home"}`,
            physicalComputerId: (computerId === null ? "a" : "b").repeat(64),
            demand: { cpu: 0.5, memoryBytes: 4 * GIB },
          },
        ]
      : [],
  );
}

/** What the comparison decides and how its wait reads, as Automatic reads them. */
function compare(computers: readonly (readonly [string | null, Computer])[]) {
  const candidates = computers.map(([computerId, state]) => candidate(computerId, state));
  const decision = evaluatePlacement({
    requirements,
    candidates,
    reservations: reservations(computers),
  });
  const wait = decision.chosen
    ? undefined
    : {
        wait: placementWait(
          decision.candidates.map((row) => ({
            name: row.computerId === null ? HERE.This : "Mac mini",
            rejections: row.rejections,
            capacity: row.capacity,
          })),
          requirements.demand,
        ),
        held: floorHold(decision.candidates)?.rule ?? null,
        signIn: signInHold(candidates, decision.candidates) ?? null,
      };
  return { decision, wait };
}

const ROOM_ALONE: readonly PlacementRejection[] = ["cpu-busy", "memory-busy"];

function rejectionsOf(
  decision: ReturnType<typeof evaluatePlacement>,
  computerId: string | null,
): readonly PlacementRejection[] | undefined {
  return decision.candidates.find((row) => row.computerId === computerId)?.rejections;
}

const cases: (readonly (readonly [string | null, Computer])[])[] = [
  ...STATES.map((home) => [[null, home] as const]),
  ...STATES.flatMap((home) =>
    STATES.map((mini) => [[null, home] as const, ["mac-mini", mini] as const]),
  ),
];

describe("a project read that ran out of time beside a computer short of room", () => {
  it("leaves the wait as the answer would, and never takes the task", () => {
    let compared = 0;
    let worded = 0;
    for (const computers of cases) {
      const late = computers.filter(([, state]) => state.project === "unanswered");
      if (late.length === 0) continue;
      const unanswered = compare(computers);
      for (const [computerId] of late)
        expect(unanswered.decision.chosen?.computerId, JSON.stringify(computers)).not.toBe(
          computerId,
        );
      const answered = compare(
        computers.map(([computerId, state]) => [
          computerId,
          state.project === "unanswered" ? { ...state, project: "available" } : state,
        ]),
      );
      const roomAlone = late.every(([computerId]) => {
        const reasons = rejectionsOf(answered.decision, computerId) ?? [];
        return reasons.length > 0 && reasons.every((reason) => ROOM_ALONE.includes(reason));
      });
      if (!roomAlone || !unanswered.wait || !answered.wait) continue;
      const { words, ...rest } = unanswered.wait.wait;
      const { words: answeredWords, ...answeredRest } = answered.wait.wait;
      expect({ ...unanswered.wait, wait: rest }, JSON.stringify(computers)).toEqual({
        ...answered.wait,
        wait: answeredRest,
      });
      compared++;
      const othersAlike = computers.every(
        ([computerId, state]) =>
          state.project === "unanswered" ||
          JSON.stringify(rejectionsOf(unanswered.decision, computerId)) ===
            JSON.stringify(rejectionsOf(answered.decision, computerId)),
      );
      if (!othersAlike) continue;
      expect(words, JSON.stringify(computers)).toBe(answeredWords);
      worded++;
    }
    // The rule is checked, not skipped: a computer short of room beside each
    // state of the other that leaves the task waiting either way.
    expect(compared).toBeGreaterThan(1_000);
    expect(worded).toBeGreaterThan(1_000);
  });

  it("still names project access for a read that failed on its own", () => {
    for (const computers of cases) {
      const { decision } = compare(computers);
      for (const [computerId, state] of computers) {
        if (state.project !== "failed") continue;
        const reasons = rejectionsOf(decision, computerId);
        expect(reasons, JSON.stringify(computers)).toContain("project-unknown");
        expect(reasons, JSON.stringify(computers)).not.toContain("memory-busy");
        expect(reasons, JSON.stringify(computers)).not.toContain("cpu-busy");
      }
    }
  });
});
