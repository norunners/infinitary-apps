/**
 * Bounded check of a task's conversations once its approved builder rested
 * (INF-10951's approved plan, part 2; docs/forge.md, "A repair of an
 * approved change"). Every sequence of up to DEPTH events - a rest, a let-go
 * without a rest, a move that replaces the open conversation, the captain's
 * words held with none open until a move serves them, a renewal that
 * makes the next reopen come back as another conversation, the captain's
 * words, the first mate's words, or one or two host rows of each kind below -
 * runs through the real router
 * (`repairLane.ts`), and after each open the rules the plan states hold:
 *
 * 1. A host row asking for work, with no conversation open and no words
 *    waiting, on a conversation a rest let go, opens one fresh repair at its
 *    kind's level: Normal, except a change its batch sent back and a held
 *    batch of one, at the builder's level.
 * 2. The captain's words with none open bring back the builder's own
 *    conversation (or what a move or a renewal replaced it with) at its
 *    level, told of a repair once when one worked since. Words held with
 *    none open (a spent account) are the exception: the move that then
 *    opens the conversation the record names - the repair, when one worked
 *    last - serves them, and what they asked for next ends there.
 * 3. The first mate's words with none open reopen the conversation that
 *    worked last.
 * 4. A reopen of any conversation asks for the level it first opened at.
 * 5. A repair routes as a grounded fix (rule R6) at Normal, unless the
 *    captain named a model, asked for premium or an escalation floor holds.
 * 6. A row answering the rested conversation's own work, such as its
 *    background job's exit or a run it started, reopens that conversation,
 *    even beside a row asking for a repair.
 *
 * The expected answers come from this file's own record of what opened,
 * never from the router.
 */
import { tierFor } from "@core/routing/policy";
import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it } from "vitest";
import { BATCH_CHECK } from "../forge";
import {
  type ConversationLane,
  type ConversationLevel,
  keptLevel,
  laneOnOpened,
  laneOnReplace,
  laneOnRest,
  laneOnSend,
  type OpenChoice,
  openChoice,
  repairShape,
} from "./repairLane";
import type { WakeFacts } from "./wakes";

const DEPTH = 8;

const BUILDER: ConversationLevel = {
  model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
  thinkingLevel: "xhigh",
};
const NORMAL: ConversationLevel = {
  model: { provider: "openai-codex", id: "gpt-5.5" },
  thinkingLevel: "medium",
};
/** Where a move takes a conversation. */
const MOVED: ConversationLevel = {
  model: { provider: "google-antigravity", id: "gemini-3.5-pro" },
  thinkingLevel: "high",
};

type HostKind = { name: string; facts: WakeFacts; level: "normal" | "builder" | "own" };

/** The rows a resting builder's task meets, each with the level the plan gives its repair. */
const HOST_KINDS: HostKind[] = [
  {
    name: "base-moved",
    level: "normal",
    facts: {
      kind: "base-moved",
      base: { key: "INF-1", title: "Count", branch: "fm/a" },
      from: "a1",
      to: "a2",
    },
  },
  {
    name: "kept-merge-stopped",
    level: "normal",
    facts: {
      kind: "kept-merge-stopped",
      wait: "conflict",
      head: "a1",
      place: "GitHub",
      text: "Conflicts.",
    },
  },
  {
    name: "own check failed",
    level: "normal",
    facts: {
      kind: "checks-settled",
      head: "a1",
      outcome: "finished",
      checks: [{ name: "linux-checks", state: "failure" }],
    } as WakeFacts,
  },
  {
    name: "batch-sent-back",
    level: "builder",
    facts: { kind: "batch-sent-back", head: "a1", reason: "Its test fails in the batch." },
  },
  {
    name: "own job's exit",
    level: "own",
    facts: {
      kind: "job-exit",
      to: "crewmate",
      jobId: "j1",
      command: "git rebase main",
      exitCode: 0,
      durationMs: 1000,
      tail: "Successfully rebased.",
    } as WakeFacts,
  },
  {
    name: "own run's failure",
    level: "own",
    facts: {
      kind: "run-watch",
      outcome: "failed",
      runId: 7,
      name: "journeys",
      jobs: [{ id: 8, name: "Selected journeys", failedAt: "Run the journeys" }],
    },
  },
  {
    name: "held batch of one",
    level: "builder",
    facts: {
      kind: "checks-settled",
      head: "a1",
      outcome: "finished",
      checks: [{ name: BATCH_CHECK, state: "failure" }],
    } as WakeFacts,
  },
];

type Event =
  | { kind: "rest" }
  | { kind: "let-go" }
  | { kind: "move" }
  | { kind: "renewal" }
  | { kind: "captain" }
  | { kind: "captain-held" }
  | { kind: "firstmate" }
  | { kind: "host"; rows: HostKind[] };

const EVENTS: Event[] = [
  { kind: "rest" },
  { kind: "let-go" },
  { kind: "move" },
  { kind: "renewal" },
  { kind: "captain" },
  { kind: "captain-held" },
  { kind: "firstmate" },
  ...HOST_KINDS.map((row) => ({ kind: "host" as const, rows: [row] })),
  // Two rows waiting at once: the higher level wins, and two at Normal stay there.
  { kind: "host", rows: [HOST_KINDS[0], HOST_KINDS[3]] as HostKind[] },
  { kind: "host", rows: [HOST_KINDS[1], HOST_KINDS[2]] as HostKind[] },
  { kind: "host", rows: [HOST_KINDS[1], HOST_KINDS[4]] as HostKind[] },
];

/** What this file knows happened, kept apart from the lane the router reads. */
type World = {
  lane: ConversationLane | undefined;
  /** The conversation the task's record names. */
  sessionFile: string;
  open: string | undefined;
  /** Each conversation's level when it first opened. */
  levels: Map<string, ConversationLevel>;
  /** The conversation that worked last. */
  last: string;
  /** The builder's own conversation, or the one a move or a renewal replaced it with. */
  builder: string;
  /** Rested by a rest and not reopened since. */
  rested: string | undefined;
  /** A repair worked since the builder last did, and the builder was not told yet. */
  untold: boolean;
  repairs: number;
  moves: number;
  /** The next reopen comes back as a renewed conversation. */
  renewing: boolean;
  renewals: number;
  /** The captain's words wait on the lane, held, until a move's open serves them. */
  held: boolean;
  helds: number;
};

const start = (): World => ({
  lane: undefined,
  sessionFile: "builder",
  open: "builder",
  levels: new Map([["builder", BUILDER]]),
  last: "builder",
  builder: "builder",
  rested: undefined,
  untold: false,
  repairs: 0,
  moves: 0,
  renewing: false,
  renewals: 0,
  held: false,
  helds: 0,
});

function clone(world: World): World {
  return { ...world, levels: new Map(world.levels) };
}

/** One open as `openResumed` does it, checking the rules against `world`. */
function openFor(world: World, rows: readonly WakeFacts[], expected: string | "new"): OpenChoice {
  const choice = openChoice(world.lane, world.sessionFile, rows);
  let token: string;
  let level: ConversationLevel | undefined;
  switch (choice.to) {
    case "current":
      token = world.sessionFile;
      break;
    case "builder":
      token = world.lane?.builder.token ?? "";
      break;
    case "last-repair":
      token = world.lane?.repair?.token ?? "";
      break;
    case "repair":
      world.repairs += 1;
      token = `repair-${world.repairs}`;
      level = choice.level === "normal" ? NORMAL : world.lane?.builder.level;
      break;
  }
  if (expected === "new") expect(choice.to).toBe("repair");
  else expect(token).toBe(expected);
  // Rule 4: a conversation reopened asks for the level it first opened at.
  if (choice.to !== "repair") {
    const asked = keptLevel(world.lane, token) ?? world.levels.get(token);
    expect(asked).toEqual(world.levels.get(token));
  }
  if (level) world.levels.set(token, level);
  const asked = token;
  // A renewal: the reopen comes back as another conversation at the asked one's level.
  if (world.renewing && choice.to !== "repair") {
    world.renewing = false;
    world.renewals += 1;
    token = `renewed-${world.renewals}`;
    const kept = world.levels.get(asked);
    if (kept) world.levels.set(token, kept);
    if (asked === world.builder) world.builder = token;
  }
  if (world.lane)
    world.lane = laneOnOpened(world.lane, choice, asked, {
      token,
      ...(world.levels.get(token) ? { level: world.levels.get(token) } : {}),
    });
  world.sessionFile = token;
  world.open = token;
  world.last = token;
  world.rested = undefined;
  if (choice.to === "repair") world.untold = true;
  if (token === world.builder) world.untold = false;
  return choice;
}

function step(world: World, event: Event): World | undefined {
  const next = clone(world);
  // Held words wait for the move that serves them; nothing else opens first.
  if (next.held && event.kind !== "move") return undefined;
  switch (event.kind) {
    case "rest": {
      if (!next.open) return undefined;
      next.lane = laneOnRest(next.lane, next.open, next.levels.get(next.open), "a1");
      next.rested = next.open;
      next.open = undefined;
      return next;
    }
    case "let-go": {
      if (!next.open) return undefined;
      next.open = undefined;
      return next;
    }
    case "move": {
      // A move opens a new conversation in the place of the one the record names, open or
      // let go, outside the router.
      const from = next.open ?? next.sessionFile;
      if (next.moves > 0) return undefined;
      next.moves += 1;
      const token = `moved-${next.moves}`;
      next.levels.set(token, MOVED);
      if (next.lane) next.lane = laneOnReplace(next.lane, from, { token, level: MOVED });
      // Rule 2's exception: held words are served by this open, and their ask for the builder ends.
      if (world.held) expect(next.lane?.next).toBeUndefined();
      if (from === next.builder) next.builder = token;
      next.sessionFile = token;
      next.open = token;
      next.last = token;
      next.rested = undefined;
      next.held = false;
      return next;
    }
    case "captain-held": {
      // Words with none open on a task whose lane is held (a spent account, say): a later
      // move outside the router opens the conversation that serves them.
      if (next.open || !next.lane || next.helds > 0) return undefined;
      next.helds += 1;
      next.held = true;
      next.lane = laneOnSend(next.lane, "captain");
      return next;
    }
    case "renewal": {
      // The app renews the conversation the next reopen asks for, once.
      if (next.open || next.renewing || next.renewals > 0) return undefined;
      next.renewing = true;
      return next;
    }
    case "captain": {
      if (next.open) return undefined;
      if (next.lane) next.lane = laneOnSend(next.lane, "captain");
      const untold = next.untold;
      const builder = next.builder;
      const choice = openFor(next, [], builder);
      // Rule 2: the builder comes back at its own level, told once when a repair worked since.
      expect(
        next.lane ? keptLevel(next.lane, next.builder) : next.levels.get(next.builder),
      ).toEqual(next.levels.get(builder));
      expect(choice.to === "builder" && choice.told).toBe(choice.to === "builder" && untold);
      return next;
    }
    case "firstmate": {
      if (next.open) return undefined;
      if (next.lane) next.lane = laneOnSend(next.lane, "firstmate");
      // Rule 3: the conversation that worked last.
      openFor(next, [], next.last);
      return next;
    }
    case "host": {
      if (next.open) return undefined;
      const own = event.rows.some((row) => row.level === "own");
      const resting = next.lane !== undefined && next.rested === next.sessionFile && !own;
      // Rule 6: a row answering the rested conversation's own work reopens it.
      const choice = openFor(
        next,
        event.rows.map((row) => row.facts),
        resting ? "new" : next.sessionFile,
      );
      // Rule 1: one fresh repair at its kind's level.
      if (resting) {
        const builderLevel = event.rows.some((row) => row.level === "builder");
        expect(next.levels.get(next.open ?? "")).toEqual(
          builderLevel ? next.levels.get(next.builder) : NORMAL,
        );
        expect(choice).toEqual({ to: "repair", level: builderLevel ? "builder" : "normal" });
      }
      return next;
    }
  }
}

describe("a task's conversations after its approved builder rested, every sequence of events", () => {
  it(`keeps the plan's rules over every sequence of up to ${DEPTH} events`, () => {
    let sequences = 0;
    const walk = (world: World, depth: number) => {
      sequences += 1;
      if (depth === DEPTH) return;
      for (const event of EVENTS) {
        const next = step(world, event);
        if (next) walk(next, depth + 1);
      }
    };
    walk(start(), 0);
    // An open and a rest or let-go alternate, so the bound reaches four opens: a second
    // repair after the builder came back once (1,107,959 sequences as written).
    expect(sequences).toBeGreaterThan(1_100_000);
  });
});

describe("the route a repair asks for", () => {
  const KINDS = [
    "implement",
    "fix",
    "plan",
    "research",
    "reproduce",
    "review",
    "chore",
    "retrieval",
    "unclear",
    undefined,
  ] as const;
  const shapes: WorkShape[] = KINDS.flatMap((kind) =>
    [undefined, "INF-1"].flatMap((basis) =>
      [false, true].flatMap((verified) =>
        [undefined, "low", "high"].flatMap((intelligence) =>
          [undefined, "operation"].flatMap((deliverable) =>
            [false, true].map(
              (part) =>
                ({
                  ...(kind ? { kind } : {}),
                  ...(basis ? { basis } : {}),
                  ...(verified ? { basis_verified: true } : {}),
                  ...(intelligence ? { intelligence } : {}),
                  ...(deliverable ? { deliverable } : {}),
                  ...(part ? { program_part: { intelligence: "high" } } : {}),
                }) as WorkShape,
            ),
          ),
        ),
      ),
    ),
  );

  it(`is a grounded fix at Normal (R6) for each of ${KINDS.length * 2 * 2 * 3 * 2 * 2} shapes the builder had`, () => {
    for (const shape of shapes)
      expect(tierFor(repairShape(shape, "task-1"))).toMatchObject({ rule: "R6", bucket: "medium" });
  });

  it("keeps the captain's named model, premium ask and escalation floor ahead of it", () => {
    for (const shape of shapes) {
      expect(
        tierFor(
          repairShape({ ...shape, override_model_id: "anthropic-claude/claude-opus-5-5" }, "t"),
        ),
      ).toMatchObject({ rule: "R0" });
      expect(tierFor(repairShape({ ...shape, premium_ask: true }, "t"))).toMatchObject({
        rule: "R1a",
      });
      expect(
        tierFor(
          repairShape({ ...shape, escalation: { from: "medium", attempt: 1, floor: "high" } }, "t"),
        ),
      ).toMatchObject({ rule: "R1b", bucket: "high" });
    }
  });
});
