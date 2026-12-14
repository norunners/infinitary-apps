import {
  BATCH_STATUS_WORDS,
  type BatchChange,
  type BatchMember,
  type BatchRecord,
  EMPTY_BATCH_RECORD,
  FINISHED_BATCH_KEPT_MS,
  normalizeBatchRecord,
} from "@shared/batches";
import { describe, expect, it } from "vitest";
import { BATCH_WAITING_WORDS } from "../forge";
import { type Combined, LEFT_OUT_WORDS } from "./combine";
import {
  abandoned,
  batchStatus,
  builtOnBatch,
  carried,
  clashesEnded,
  combined,
  declared,
  enqueue,
  finishedWithin,
  fixWaits,
  forms,
  hold,
  merged,
  pruned,
  rebuildTold,
  rebuildVersions,
  release,
  reopened,
  repaired,
  reworded,
  standing,
  toldPractice,
  toldRebuild,
  withdraw,
  withdrawnFix,
} from "./line";

// Intent: the captain's approved plan for batches of their own, piece 1: a project's line
// of approved changes and its one open batch, as the rules its done-when list names - the
// formation rule, a change left out, two changes sent back, a fix ending a hold, an
// approval withdrawn and receipts.

const BASE = "9d1c7e2a4b6f8091a3c5e7d9f1b3a5c7e9d1f3b5";
const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "fm/task-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "fm/task-export",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};
const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "fm/task-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend no longer overlaps the bars.",
  at: 3_000,
};

const member = (change: BatchChange, commit: string): BatchMember => ({ ...change, commit });
const PARSER_COMMIT = "1111111111111111111111111111111111111111";
const EXPORT_COMMIT = "2222222222222222222222222222222222222222";
const LEGEND_COMMIT = "3333333333333333333333333333333333333333";

/** What a combine of `changes` onto the default branch answers, the last commit its version. */
function combineOf(members: BatchMember[], leftOut: Combined["leftOut"] = []): Combined {
  return { base: BASE, head: members.at(-1)?.commit ?? BASE, members, leftOut };
}

function openBatch(): BatchRecord {
  const line = enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), EXPORT);
  const pushed = combined(
    line,
    combineOf([member(PARSER, PARSER_COMMIT), member(EXPORT, EXPORT_COMMIT)]),
    { branch: "infinitary-batch/7c41", at: 5_000 },
  );
  return {
    ...pushed,
    open: {
      ...(pushed.open as NonNullable<BatchRecord["open"]>),
      number: 31,
      url: "https://github.com/acme/meter/pull/31",
    },
  };
}

describe("the formation rule", () => {
  it("forms a batch once one change is in line and none of this home's is open", () => {
    expect(forms(EMPTY_BATCH_RECORD)).toBe(false);
    expect(forms(enqueue(EMPTY_BATCH_RECORD, PARSER))).toBe(true);
  });

  it("keeps changes approved meanwhile in line while a batch is open", () => {
    const waiting = enqueue(openBatch(), LEGEND);
    expect(forms(waiting)).toBe(false);
    expect(waiting.line).toEqual([LEGEND]);
    expect(standing(waiting, LEGEND.taskId, LEGEND.head)).toEqual({
      state: "waiting",
      place: "line",
    });
  });

  it("takes the whole line, in approval order, whatever order the approvals were saved in", () => {
    const line = enqueue(enqueue(enqueue(EMPTY_BATCH_RECORD, LEGEND), PARSER), EXPORT);
    expect(carried(line).map((change) => change.taskId)).toEqual([
      "t-parser",
      "t-export",
      "t-legend",
    ]);
  });
});

// Intent: the captain's approved plan to run a batched project's batch check less often
// (piece 1, "Approve and build"): with a batch gap, changes approved after a batch formed
// wait and go up together once the gap from that batch's start has passed; a held batch's
// repair never waits; with no gap a batch forms at once, as before.
describe("the batch gap", () => {
  const HOURS_3 = 180;
  const GAP_MS = HOURS_3 * 60_000;

  /** The open batch #31, formed at 5_000, merged at 8_000, then two changes approved. */
  function afterMerge(): BatchRecord {
    const done = merged(openBatch(), new Map(), 8_000);
    return enqueue(enqueue(done, { ...LEGEND, at: 9_000 }), {
      ...PARSER,
      head: EXPORT_COMMIT,
      at: 10_000,
    });
  }

  it("keeps two approvals in line until the gap from the last batch's start has passed, then takes both", () => {
    const record = afterMerge();
    expect(record.formed).toBe(5_000);
    expect(forms(record, HOURS_3, 10_000)).toBe(false);
    expect(forms(record, HOURS_3, 5_000 + GAP_MS - 1)).toBe(false);
    expect(forms(record, HOURS_3, 5_000 + GAP_MS)).toBe(true);
    const next = combined(
      record,
      combineOf([
        member(LEGEND, LEGEND_COMMIT),
        member({ ...PARSER, head: EXPORT_COMMIT }, PARSER_COMMIT),
      ]),
      { branch: "infinitary-batch/9a02", at: 5_000 + GAP_MS },
    );
    expect(next.open?.members.map((entry) => entry.taskId)).toEqual(["t-legend", "t-parser"]);
    expect(next.formed).toBe(5_000 + GAP_MS);
  });

  it("forms at once with no gap, or when the project has had no batch yet", () => {
    expect(forms(afterMerge(), undefined, 10_000)).toBe(true);
    expect(forms(enqueue(EMPTY_BATCH_RECORD, PARSER), HOURS_3, 1_000)).toBe(true);
  });

  it("moves nothing when the open batch is combined again, as a held batch's repair does", () => {
    const held = hold(openBatch(), {
      at: 6_000,
      head: EXPORT_COMMIT,
      reason: "checks",
      checks: ["typecheck-lint-build"],
    }).record;
    const fixed = enqueue(declared(held, LEGEND.taskId), { ...LEGEND, at: 7_000 });
    // The repair answers the open batch, which the gap never holds: its fix joins at once.
    expect(fixWaits(fixed)).toBe(true);
    const again = combined(
      release(fixed),
      combineOf([
        member(PARSER, PARSER_COMMIT),
        member(EXPORT, EXPORT_COMMIT),
        member(LEGEND, LEGEND_COMMIT),
      ]),
      { branch: "infinitary-batch/7c41", at: 7_500 },
    );
    expect(again.open?.members).toHaveLength(3);
    expect(again.formed).toBe(5_000);
  });
});

describe("a combine's result on the record", () => {
  it("opens the batch with one commit per change and empties the line of what it carried", () => {
    const record = openBatch();
    expect(record.line).toEqual([]);
    expect(record.open).toMatchObject({
      branch: "infinitary-batch/7c41",
      head: EXPORT_COMMIT,
      base: BASE,
      members: [
        { taskId: "t-parser", commit: PARSER_COMMIT },
        { taskId: "t-export", commit: EXPORT_COMMIT },
      ],
      since: 5_000,
    });
  });

  it("leaves a change out with its reason while the rest go on", () => {
    const line = enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), EXPORT);
    const reason = "it no longer combines with the default branch";
    const record = combined(
      line,
      combineOf([member(PARSER, PARSER_COMMIT)], [{ change: EXPORT, reason }]),
      { branch: "infinitary-batch/7c41", at: 5_000 },
    );
    expect(record.open?.members.map((entry) => entry.taskId)).toEqual(["t-parser"]);
    expect(record.line).toEqual([]);
    expect(standing(record, EXPORT.taskId, EXPORT.head)).toEqual({ state: "left-out", reason });
    expect(batchStatus({ state: "left-out", reason })).toEqual({
      kind: "failed",
      words: BATCH_STATUS_WORDS.leftOut(reason),
      leftOut: true,
    });
    const repaired = enqueue(record, { ...EXPORT, head: LEGEND.head, at: 6_000 });
    expect(repaired.leftOut).toEqual([]);
    expect(repaired.line.map((change) => change.head)).toEqual([LEGEND.head]);
  });

  // Intent: INF-4517's plan, piece 2 (the captain's "Approve and build"): a change that
  // clashes only with a change ahead asks nothing of its crewmate until that clash ends.
  it("keeps a clash with a change ahead while that change waits in the batch or back in line", () => {
    const line = enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), EXPORT);
    const reason = "it clashes with a change ahead";
    const record = combined(
      line,
      combineOf([member(PARSER, PARSER_COMMIT)], [{ change: EXPORT, reason, ahead: "t-parser" }]),
      { branch: "infinitary-batch/7c41", at: 5_000 },
    );
    const place = standing(record, EXPORT.taskId, EXPORT.head);
    expect(place).toEqual({ state: "left-out", reason, ahead: "t-parser" });
    expect(batchStatus(place as NonNullable<typeof place>).kind).toBe("paused");
    // In the open batch, and back in line after its pull request closed unmerged, it is still ahead.
    expect(clashesEnded(record, "conflict").ended).toEqual([]);
    expect(clashesEnded(reopened(record), "conflict").ended).toEqual([]);
  });

  it("opens no batch when nothing combined", () => {
    const line = enqueue(EMPTY_BATCH_RECORD, PARSER);
    const record = combined(
      line,
      combineOf([], [{ change: PARSER, reason: "it changes nothing" }]),
      {
        branch: "infinitary-batch/7c41",
        at: 5_000,
      },
    );
    expect(record.open).toBeUndefined();
    expect(forms(record)).toBe(false);
  });

  it("keeps the pull request and its start when the open batch is combined again", () => {
    const again = combined(
      openBatch(),
      combineOf([member(PARSER, LEGEND_COMMIT), member(EXPORT, PARSER_COMMIT)]),
      { branch: "infinitary-batch/7c41", at: 9_000 },
    );
    expect(again.open).toMatchObject({ number: 31, since: 5_000, head: PARSER_COMMIT });
    expect(again.open?.hold).toBeUndefined();
  });
});

describe("a held batch", () => {
  const failed = {
    at: 6_000,
    head: EXPORT_COMMIT,
    reason: "checks" as const,
    checks: ["unit-tests"],
  };

  it("is told to its owner once for each held version", () => {
    const first = hold(openBatch(), failed);
    expect(first.fresh).toBe(true);
    expect(hold(first.record, { ...failed, at: 7_000 }).fresh).toBe(false);
    expect(hold(first.record, { ...failed, head: LEGEND_COMMIT }).fresh).toBe(true);
  });

  // Intent: the captain's approved plan to stop changes bouncing between batches, piece 3:
  // a fix built on a version that held can join the batch after it is combined again.
  it("keeps every version that held, newest first, through each combine and a batch put back in line", () => {
    const first = hold(openBatch(), failed).record;
    const again = combined(
      release(first),
      combineOf([member(PARSER, PARSER_COMMIT), member(EXPORT, LEGEND_COMMIT)]),
      { branch: "infinitary-batch/7c41", at: 7_000 },
    );
    expect(again.repairSet?.held).toEqual([EXPORT_COMMIT]);
    const second = hold(again, { ...failed, head: LEGEND_COMMIT }).record;
    expect(second.repairSet?.held).toEqual([LEGEND_COMMIT, EXPORT_COMMIT]);
    // A batch closed where the project lives keeps them for the line.
    expect(reopened(second).repairSet?.held).toEqual([LEGEND_COMMIT, EXPORT_COMMIT]);
  });

  it("reads as held for each change of several, and as failed for its only change", () => {
    const several = hold(openBatch(), failed).record;
    expect(standing(several, PARSER.taskId, PARSER.head)).toMatchObject({
      state: "waiting",
      place: "held",
      number: 31,
    });
    expect(batchStatus(standing(several, PARSER.taskId, PARSER.head) as never)).toEqual({
      kind: "paused",
      words: BATCH_STATUS_WORDS.held("checks"),
      link: "https://github.com/acme/meter/pull/31",
    });
    // A batch a rule of the default branch holds says that, never that its checks failed.
    const blocked = hold(openBatch(), { ...failed, reason: "rules", checks: [] }).record;
    expect(batchStatus(standing(blocked, PARSER.taskId, PARSER.head) as never)).toEqual({
      kind: "paused",
      words: BATCH_STATUS_WORDS.held("rules"),
      link: "https://github.com/acme/meter/pull/31",
    });
    const one = hold(withdraw(openBatch(), EXPORT.taskId), failed).record;
    expect(standing(one, PARSER.taskId, PARSER.head)).toMatchObject({
      state: "failed",
      checks: ["unit-tests"],
    });
  });

  // Intent: the captain's pick on INF-7598's card, "Only the held changes and its fix; waiting changes go next".
  it("sends every change back: they leave, and a held batch with no change and no fix carries nothing from the line", () => {
    let record = hold(
      enqueue(enqueue(openBatch(), LEGEND), { ...LEGEND, taskId: "t-axis", at: 4_000 }),
      failed,
    ).record;
    record = withdraw(withdraw(record, PARSER.taskId), EXPORT.taskId);
    expect(record.open?.members).toEqual([]);
    expect(record.open?.stale).toBe(true);
    expect(carried(record, "fixes")).toEqual([]);
    // Once a batch has held, `join` stops applying: waiting non-fix changes never join it.
    expect(carried(record, "line")).toEqual([]);
    // An ordinary open batch that never held still takes the line when every member leaves.
    const ordinary = withdraw(
      withdraw(
        enqueue(enqueue(openBatch(), LEGEND), { ...LEGEND, taskId: "t-axis", at: 4_000 }),
        PARSER.taskId,
      ),
      EXPORT.taskId,
    );
    expect(carried(ordinary, "line").map((change) => change.taskId)).toEqual([
      "t-legend",
      "t-axis",
    ]);
    expect(standing(record, PARSER.taskId, PARSER.head)).toBeUndefined();
  });

  // Intent: the captain's pick on INF-7598's card, "Only the held changes and its fix; waiting changes go next".
  it("ends by a declared fix: the fix joins right behind the members, and the rest of the line waits for the next batch", () => {
    const held = hold(openBatch(), failed).record;
    const fix = {
      ...LEGEND,
      taskId: "t-fix",
      title: "fix(parser): keep the renamed column for the export",
      at: 4_000,
    };
    const withLine = enqueue(enqueue(declared(held, fix.taskId), LEGEND), fix);
    expect(fixWaits(withLine)).toBe(true);
    expect(fixWaits(enqueue(held, LEGEND))).toBe(false);
    expect(carried(withLine, "fixes").map((change) => change.taskId)).toEqual([
      "t-parser",
      "t-export",
      "t-fix",
    ]);
    const fixed = combined(
      release(withLine),
      combineOf([
        member(PARSER, PARSER_COMMIT),
        member(EXPORT, EXPORT_COMMIT),
        member(fix, LEGEND_COMMIT),
      ]),
      { branch: "infinitary-batch/7c41", at: 8_000 },
    );
    expect(fixed.open?.hold).toBeUndefined();
    expect(fixed.line.map((change) => change.taskId)).toEqual(["t-legend"]);
  });

  // Intent: upstream issue #55's second review, a bug being fixed: the held version an
  // approval verified a declared fix on was kept with its repair's declaration alone, so
  // another task's delivery of that fix lost it when the repair's task closed.
  it("keeps the held version an approval verified with the approved version, in line already or not", () => {
    const held = hold(openBatch(), failed).record;
    const delivered = { ...LEGEND, taskId: "t-takeover", at: 4_000 };
    const approved = { ...delivered, fix: true as const, heldBase: failed.head };
    const declaredAt = (record: BatchRecord) => declared(record, "t-repair", delivered.head);
    for (const record of [
      enqueue(declaredAt(held), approved),
      // Approved as an ordinary change before the repair declared its commit, then again.
      enqueue(declaredAt(enqueue(held, delivered)), approved),
    ]) {
      expect(record.line).toEqual([{ ...delivered, heldBase: failed.head }]);
      expect(record.repairSet?.fixes).toEqual([
        {
          taskId: "t-repair",
          boundCommit: delivered.head,
          base: failed.head,
          approved: delivered.head,
        },
      ]);
      const closed = pruned(record, (taskId) => taskId !== "t-repair");
      expect(closed.repairSet?.fixes).toEqual([]);
      expect(closed.line).toEqual([{ ...delivered, heldBase: failed.head }]);
      expect(carried(closed, "line").at(-1)).toEqual(EXPORT);
    }
  });

  // Intent: upstream issue #55's third review, a bug being fixed: the base of whichever
  // declaration a waiting version carried replaced the held version its own approval verified,
  // and the combine that carried the version would have replaced that declaration's in turn.
  it("keeps the held version verified for an approved version and the one its repair was verified on apart", () => {
    const held = hold(openBatch(), failed).record;
    const approved = { ...LEGEND, taskId: "t-takeover", at: 4_000, heldBase: failed.head };
    const withRepair = declared({ ...held, line: [approved] }, "t-repair", approved.head);
    const record: BatchRecord = {
      ...withRepair,
      repairSet: withRepair.repairSet
        ? {
            ...withRepair.repairSet,
            fixes: withRepair.repairSet.fixes.map((f) =>
              f.taskId === "t-repair" ? { ...f, base: PARSER_COMMIT } : f,
            ),
          }
        : undefined,
    };
    const fix = carried(record, "fixes").at(-1);
    expect(fix).toEqual(approved);
    const pushed = combined(record, combineOf([member(fix ?? approved, LEGEND_COMMIT)]), {
      branch: "infinitary-batch/7c41",
      at: 7_000,
    });
    expect(pushed.repairSet?.fixes.find((f) => f.taskId === "t-repair")?.base).toBe(PARSER_COMMIT);
  });

  // Intent: the same review's finding, a bug being fixed: a takeover that declared the fix
  // itself too was measured as its own declaration, not as the fix its batch waits for.
  it("measures a takeover that declared the fix too from the version the awaited repair was verified on", () => {
    const held = hold(openBatch(), failed).record;
    const delivered = { ...LEGEND, taskId: "t-takeover", at: 4_000 };
    const waiting: BatchRecord = {
      ...held,
      repairSet: held.repairSet ? { ...held.repairSet, awaits: "t-repair" } : undefined,
    };
    const both = declared(
      declared(waiting, "t-repair", delivered.head),
      "t-takeover",
      delivered.head,
    );
    const withBase: BatchRecord = {
      ...both,
      repairSet: both.repairSet
        ? {
            ...both.repairSet,
            fixes: both.repairSet.fixes.map((f) =>
              f.taskId === "t-repair" ? { ...f, base: failed.head } : f,
            ),
          }
        : undefined,
    };
    const record = enqueue(withBase, delivered);
    expect(carried(record, "fixes").at(-1)).toEqual({ ...delivered, heldBase: failed.head });
  });

  it("ends when its checks run again", () => {
    const held = hold(openBatch(), failed).record;
    expect(release(held).open?.hold).toBeUndefined();
    expect(release(openBatch())).toEqual(openBatch());
  });
});

// Intent: the captain's ask that the Batches panel make a held batch's actual state clear
// without implying the captain must answer it: the app records which task repairs the hold.
describe("a held batch's repair", () => {
  const failed = {
    at: 6_000,
    head: EXPORT_COMMIT,
    reason: "checks" as const,
    checks: ["unit-tests"],
  };

  it("is recorded only while the batch is held", () => {
    const held = hold(openBatch(), failed).record;
    expect(repaired(held, "t-repair").open?.repair).toBe("t-repair");
    expect(repaired(openBatch(), "t-repair")).toEqual(openBatch());
    expect(repaired(EMPTY_BATCH_RECORD, "t-repair")).toBe(EMPTY_BATCH_RECORD);
  });

  it("stays the repair while its repair combines the same batch again", () => {
    const held = repaired(hold(openBatch(), failed).record, "t-repair");
    const again = combined(
      release(held),
      combineOf([member(PARSER, PARSER_COMMIT), member(EXPORT, LEGEND_COMMIT)]),
      { branch: "infinitary-batch/7c41", at: 7_000 },
    );
    expect(again.open?.repair).toBe("t-repair");
  });

  it("is dropped once its task closes, and the batch stays held", () => {
    const held = repaired(hold(openBatch(), failed).record, "t-repair");
    expect(pruned(held, () => true)).toBe(held);
    const closed = pruned(held, (taskId) => taskId !== "t-repair");
    expect(closed.open?.repair).toBeUndefined();
    expect(closed.open?.hold).toEqual(held.open?.hold);
  });
});

describe("an approval withdrawn", () => {
  it("takes the change out of the line", () => {
    const line = enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), EXPORT);
    expect(withdraw(line, PARSER.taskId).line).toEqual([EXPORT]);
  });

  it("takes the change out of the open batch, which combines again without it", () => {
    const record = withdraw(openBatch(), PARSER.taskId);
    expect(record.open?.members.map((entry) => entry.taskId)).toEqual(["t-export"]);
    expect(record.open?.stale).toBe(true);
    expect(standing(record, PARSER.taskId, PARSER.head)).toBeUndefined();
  });

  it("carries only the newly approved version of a change approved again", () => {
    const next = { ...PARSER, head: LEGEND.head, at: 7_000 };
    const record = enqueue(openBatch(), next);
    expect(record.open?.members.map((entry) => entry.taskId)).toEqual(["t-export"]);
    expect(record.line).toEqual([next]);
    expect(enqueue(record, next)).toBe(record);
  });
});

// Intent: INF-4517 piece 3, the captain's "a part starts \"When the part before it is approved
// to merge\"": a later part built on its base's approved version waits in line, with no
// left-out note, until its base's work is carried ahead of it or merged.
describe("a change built on another change's approved version", () => {
  const PANEL: BatchChange = {
    taskId: "t-panel",
    branch: "fm/task-panel",
    head: "7e6d5c4b3a2918f7e6d5c4b3a2918f7e6d5c4b3a",
    title: "feat(export): show the CSV export in the report panel",
    body: "- The report panel offers the CSV export.",
    at: 1_500,
    base: EXPORT.branch,
    after: EXPORT.taskId,
  };

  it("waits in line while its base is not ahead of it, with no left-out note", () => {
    const line = enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), PANEL);
    expect(carried(line).map((change) => change.taskId)).toEqual(["t-parser"]);
    expect(line.leftOut).toEqual([]);
  });

  it("goes right behind its base, whatever order the approvals came in", () => {
    const line = enqueue(enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), PANEL), EXPORT);
    expect(carried(line).map((change) => change.taskId)).toEqual([
      "t-parser",
      "t-export",
      "t-panel",
    ]);
  });

  // Intent: INF-9217's captain decision folded into INF-9199: place a stacked change right
  // behind its parent in a batch, not last, proven with more than three changes where those differ.
  it("places a stacked child right behind its parent when later unrelated changes wait too", () => {
    const fourth: BatchChange = {
      ...LEGEND,
      taskId: "t-fourth",
      branch: "fm/task-fourth",
      head: "8f7e6d5c4b3a29180f7e6d5c4b3a29180f7e6d5c",
      at: 4_000,
    };
    const line = [PARSER, PANEL, EXPORT, LEGEND, fourth].reduce(enqueue, EMPTY_BATCH_RECORD);
    expect(carried(line).map((change) => change.taskId)).toEqual([
      "t-parser",
      "t-export",
      "t-panel",
      "t-legend",
      "t-fourth",
    ]);
  });

  // Formal verification (bounded check): every 5-item approval permutation across four
  // dependency topologies places every stacked child right behind its parent (before unrelated
  // later changes), never before its parent, and carries every ready change exactly once.
  it("satisfies right-behind-parent ordering across all 5-item permutations and topologies", () => {
    const ids = ["a", "b", "c", "d", "e"] as const;
    const permute = <T>(items: readonly T[]): T[][] => {
      if (items.length <= 1) return [[...items]];
      const out: T[][] = [];
      for (let i = 0; i < items.length; i++) {
        const rest = [...items.slice(0, i), ...items.slice(i + 1)];
        for (const tail of permute(rest)) out.push([items[i] as T, ...tail]);
      }
      return out;
    };
    const topologies: readonly { name: string; after: Partial<Record<string, string>> }[] = [
      { name: "single-child", after: { b: "a" } },
      { name: "chain-3", after: { b: "a", c: "b" } },
      { name: "two-siblings", after: { b: "a", c: "a" } },
      { name: "two-pairs", after: { b: "a", d: "c" } },
    ];
    let checked = 0;
    for (const topology of topologies) {
      for (const order of permute(ids)) {
        const changes: BatchChange[] = order.map((id, index) => ({
          ...PARSER,
          taskId: id,
          branch: `fm/${id}`,
          head: `${index + 1}`.repeat(40),
          at: (index + 1) * 1_000,
          ...(topology.after[id]
            ? { after: topology.after[id], base: `fm/${topology.after[id]}` }
            : {}),
        }));
        const record = changes.reduce(enqueue, EMPTY_BATCH_RECORD);
        const result = carried(record).map((entry) => entry.taskId);
        expect(result).toHaveLength(ids.length);
        expect(new Set(result).size).toBe(ids.length);
        const atById = new Map(changes.map((c) => [c.taskId, c.at]));
        for (const [child, parent] of Object.entries(topology.after)) {
          const parentAt = result.indexOf(parent as string);
          const childAt = result.indexOf(child);
          expect(childAt).toBeGreaterThan(parentAt);
          // Every item strictly between parent and child must have been approved earlier than
          // child (never a later-approved unrelated change jumping ahead of an unblocked child).
          const childTime = atById.get(child) ?? 0;
          for (let between = parentAt + 1; between < childAt; between++) {
            const other = result[between] as string;
            expect(atById.get(other) ?? 0).toBeLessThan(childTime);
          }
          // No unblocked earlier-approved unrelated change is ever jumped over by child.
          for (const other of ids) {
            if (other === child || (atById.get(other) ?? 0) >= childTime) continue;
            const otherParent = topology.after[other];
            const otherReadyBeforeChild =
              otherParent === undefined || result.indexOf(otherParent) < childAt;
            if (otherReadyBeforeChild) expect(result.indexOf(other)).toBeLessThan(childAt);
          }
        }
        checked++;
      }
    }
    expect(checked).toBe(topologies.length * 120);
  });

  // Formal verification (bounded check): a waiting change (including one practiced/rebuilt on a
  // held snapshot) is never admitted to a held batch or its repair across all join/hold modes.
  it("never admits waiting non-fix changes to a held batch or its repair", () => {
    const heldOpen = openBatch().open;
    if (!heldOpen) throw new Error("expected open batch");
    const heldBase = heldOpen.head;
    const waitingOrdinary: BatchChange = { ...LEGEND, taskId: "t-wait-ordinary", at: 4_000 };
    const waitingRebuilt: BatchChange = {
      ...LEGEND,
      taskId: "t-wait-rebuilt",
      at: 4_500,
      onBatch: {
        head: heldBase,
        members: heldOpen.members.map(({ taskId, head }) => ({ taskId, head })),
      },
    };
    const declaredFix: BatchChange = {
      ...LEGEND,
      taskId: "t-fix",
      at: 5_000,
      fix: true,
      heldBase,
    };
    let checked = 0;
    for (const hasHold of [true, false]) {
      for (const holds of [1, 2]) {
        for (const join of ["none", "fixes"] as const) {
          const record: BatchRecord = {
            ...EMPTY_BATCH_RECORD,
            open: {
              ...heldOpen,
              holds,
              ...(hasHold
                ? { hold: { at: 5_000, head: heldBase, reason: "checks", checks: ["unit"] } }
                : {}),
            },
            line: [waitingOrdinary, waitingRebuilt, declaredFix],
            repairSet: {
              held: [heldBase],
              members: heldOpen.members.map(({ taskId, head }) => ({ taskId, head })),
              sentBack: [],
              fixes: [{ taskId: declaredFix.taskId }],
            },
          };
          const out = carried(record, join).map((entry) => entry.taskId);
          expect(out).not.toContain(waitingOrdinary.taskId);
          expect(out).not.toContain(waitingRebuilt.taskId);
          // Once a batch has held, `join` stops applying: every combine carries its approved fix.
          expect(out).toContain(declaredFix.taskId);
          checked++;
        }
      }
    }
    expect(checked).toBe(8);
  });

  it("joins a later batch behind its base's open batch, and as its own change once the base merged", () => {
    const waiting = enqueue(openBatch(), PANEL);
    expect(carried(waiting, "line").map((change) => change.taskId)).toEqual([
      "t-parser",
      "t-export",
      "t-panel",
    ]);
    const later = { ...EMPTY_BATCH_RECORD, line: [PANEL] };
    expect(carried(later)).toEqual([]);
    // The combine checks it against the version its base merged at.
    expect(carried(later, "none", (taskId) => taskId === EXPORT.taskId)).toEqual([PANEL]);
  });

  it("goes back in line, with no left-out note, when its base is left out of the combine", () => {
    const left = { change: EXPORT, reason: LEFT_OUT_WORDS.conflict };
    const joined = combined(
      enqueue(enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), PANEL), EXPORT),
      { ...combineOf([member(PARSER, PARSER_COMMIT)]), leftOut: [left], waiting: [PANEL] },
      { branch: "infinitary-batch/7c41", at: 6_000 },
    );
    expect(joined.open?.members.map((entry) => entry.taskId)).toEqual(["t-parser"]);
    expect(joined.line).toEqual([PANEL]);
    expect(joined.leftOut.map((entry) => entry.taskId)).toEqual([EXPORT.taskId]);
  });

  it("goes back in line when its base leaves the open batch", () => {
    const joined = combined(
      enqueue(openBatch(), PANEL),
      combineOf([
        member(PARSER, PARSER_COMMIT),
        member(EXPORT, EXPORT_COMMIT),
        member(PANEL, LEGEND_COMMIT),
      ]),
      { branch: "infinitary-batch/7c41", at: 6_000 },
    );
    const after = withdraw(joined, EXPORT.taskId);
    expect(after.open?.members.map((entry) => entry.taskId)).toEqual(["t-parser"]);
    expect(after.line.map((change) => change.taskId)).toEqual(["t-panel"]);
    expect(carried(after, "line").map((change) => change.taskId)).toEqual(["t-parser"]);
  });
});

describe("a change rebuilt on an open batch", () => {
  // Intent: INF-6147's accepted plan, piece 1, from the captain's ask that batches stop paying
  // again and again to bring a large change up to date that never gets in: a change that
  // clashes with the open batch has its crewmate told once to rebuild it on the batch's
  // version, and the rebuilt version waits right behind that batch's changes and goes first
  // in the next batch. This reverses INF-4517's quiet wait for a clash with a change ahead.
  const reason = "it clashes with a change ahead";
  const BATCH_HEAD = EXPORT_COMMIT;
  /** PARSER and EXPORT open as #31, with LEGEND left out for a clash with PARSER. */
  function leftOut(): BatchRecord {
    const open = openBatch();
    return {
      ...open,
      leftOut: [{ taskId: LEGEND.taskId, head: LEGEND.head, reason, at: 5_000, ahead: "t-parser" }],
    };
  }
  const AXIS_CHANGE: BatchChange = { ...EXPORT, taskId: "t-axis", head: "7".repeat(40), at: 7_000 };
  const REBUILT: BatchChange = {
    ...LEGEND,
    head: "4444444444444444444444444444444444444444",
    // Approved before both changes in the batch, so approval order alone would put it first.
    at: 500,
  };

  it("tells its crewmate once per version of the change and set of changes in the batch", () => {
    const first = toldRebuild(leftOut(), LEGEND, 6_000);
    expect(first.fresh).toBe(true);
    expect(first.told).toEqual({
      taskId: LEGEND.taskId,
      head: LEGEND.head,
      on: BATCH_HEAD,
      branch: "infinitary-batch/7c41",
      members: [
        { taskId: PARSER.taskId, head: PARSER.head },
        { taskId: EXPORT.taskId, head: EXPORT.head },
      ],
      at: 6_000,
    });
    expect(rebuildTold(first.record, LEGEND)).toBe(true);
    // The left-out change reads the version it was told while that batch is open, and waits.
    const place = standing(first.record, LEGEND.taskId, LEGEND.head);
    expect(place).toEqual({
      state: "left-out",
      reason,
      ahead: "t-parser",
      rebuild: { head: BATCH_HEAD, branch: "infinitary-batch/7c41" },
    });
    expect(batchStatus(place as NonNullable<typeof place>).kind).toBe("paused");
    expect(toldRebuild(first.record, LEGEND, 7_000).fresh).toBe(false);
    // The batch combined again with the same changes tells nothing new.
    const recombined: BatchRecord = {
      ...first.record,
      open: { ...(first.record.open as NonNullable<BatchRecord["open"]>), head: "5".repeat(40) },
    };
    expect(toldRebuild(recombined, LEGEND, 8_000).fresh).toBe(false);
    // A change leaving the batch is a new set: its crewmate hears again.
    const fewer = withdraw(first.record, EXPORT.taskId);
    expect(rebuildTold(fewer, LEGEND)).toBe(false);
    expect(toldRebuild(fewer, LEGEND, 9_000).fresh).toBe(true);
  });

  it("asks for nothing once the batch it names is no longer open", () => {
    const told = toldRebuild(leftOut(), LEGEND, 6_000).record;
    const { open: _open, ...ended } = told;
    expect(standing(ended, LEGEND.taskId, LEGEND.head)).toEqual({
      state: "left-out",
      reason,
      ahead: "t-parser",
    });
    expect(toldRebuild(ended, LEGEND, 7_000)).toEqual({ record: ended, fresh: false });
  });

  it("enters the line built on the batch version it was told, or on the open batch's version, and on no other", () => {
    const told = toldRebuild(leftOut(), LEGEND, 6_000).record;
    const members = [
      { taskId: PARSER.taskId, head: PARSER.head },
      { taskId: EXPORT.taskId, head: EXPORT.head },
    ];
    expect(builtOnBatch(told, LEGEND.taskId, BATCH_HEAD)).toEqual({ head: BATCH_HEAD, members });
    expect(builtOnBatch(openBatch(), LEGEND.taskId, BATCH_HEAD)).toEqual({
      head: BATCH_HEAD,
      members,
    });
    expect(builtOnBatch(told, LEGEND.taskId, BASE)).toBeUndefined();
    const line = enqueue(told, { ...REBUILT, onBatch: { head: BATCH_HEAD, members } });
    expect(line.leftOut).toEqual([]);
    expect(line.line.map((entry) => entry.head)).toEqual([REBUILT.head]);
  });

  it("joins right behind the batch's changes when the open batch is combined again, and only while they are in it", () => {
    const record = enqueue(enqueue(openBatch(), LEGEND), {
      ...REBUILT,
      taskId: "t-axis",
      onBatch: {
        head: BATCH_HEAD,
        members: [
          { taskId: PARSER.taskId, head: PARSER.head },
          { taskId: EXPORT.taskId, head: EXPORT.head },
        ],
      },
    });
    expect(carried(record).map((entry) => entry.taskId)).toEqual([
      "t-parser",
      "t-export",
      "t-axis",
    ]);
    // A change it was built on left the batch: it waits in line for the combine to judge.
    expect(carried(withdraw(record, EXPORT.taskId)).map((entry) => entry.taskId)).toEqual([
      "t-parser",
    ]);
  });

  // Intent: the captain's pick on INF-7598's card, "Only the held changes and its fix; waiting changes go next": a change rebuilt on a batch that held is waiting, so it goes first in
  // the next batch, never into a later combine of the held one.
  it("joins no later combine of a batch once it held, its repair's fix included", () => {
    const record = enqueue(enqueue(openBatch(), LEGEND), {
      ...REBUILT,
      taskId: "t-axis",
      onBatch: {
        head: BATCH_HEAD,
        members: [
          { taskId: PARSER.taskId, head: PARSER.head },
          { taskId: EXPORT.taskId, head: EXPORT.head },
        ],
      },
    });
    const held = hold(record, {
      at: 6_000,
      head: BATCH_HEAD,
      reason: "checks",
      checks: ["unit-tests"],
    }).record;
    expect(carried(held).map((entry) => entry.taskId)).toEqual(["t-parser", "t-export"]);
    // Its hold ended by a rerun or Try again, it has still held.
    expect(carried(release(held)).map((entry) => entry.taskId)).toEqual(["t-parser", "t-export"]);
    const fix = { ...LEGEND, taskId: "t-fix", at: 9_000 };
    expect(
      carried(enqueue(declared(held, fix.taskId), fix), "fixes").map((entry) => entry.taskId),
    ).toEqual(["t-parser", "t-export", "t-fix"]);
    // Once the held batch merged, it goes first in the next batch.
    expect(carried(merged(held, new Map(), 9_500)).map((entry) => entry.taskId)).toEqual([
      "t-axis",
      "t-legend",
    ]);
  });

  it("goes first in the next batch once the batch merged, and behind its changes when they went back in line", () => {
    const rebuilt = {
      ...REBUILT,
      at: 4_000,
      onBatch: {
        head: BATCH_HEAD,
        members: [
          { taskId: PARSER.taskId, head: PARSER.head },
          { taskId: EXPORT.taskId, head: EXPORT.head },
        ],
      },
    };
    const early = { ...PARSER, taskId: "t-early", head: "6".repeat(40), at: 100 };
    const withLine = enqueue(enqueue(openBatch(), early), rebuilt);
    const merged_ = merged(withLine, new Map(), 9_000);
    expect(carried(merged_).map((entry) => entry.taskId)).toEqual(["t-legend", "t-early"]);
    // Closed unmerged, the batch's changes go back to the front: it still goes behind them.
    expect(carried(reopened(withLine)).map((entry) => entry.taskId)).toEqual([
      "t-parser",
      "t-export",
      "t-legend",
      "t-early",
    ]);
  });

  // The captain's answer to the review's question: let the first rebuild stand, so the change
  // goes first next batch, when the batch merges before the rebuilt version arrives.
  it("lets the rebuild stand once its batch merged with each change it was told about, and only then", () => {
    const told = toldRebuild(leftOut(), LEGEND, 6_000).record;
    const done = merged(told, new Map(), 9_000);
    expect(done.rebuilds?.[0]?.merged).toBe(true);
    expect(standing(done, LEGEND.taskId, LEGEND.head)).toMatchObject({
      state: "left-out",
      rebuild: { head: BATCH_HEAD, branch: "infinitary-batch/7c41" },
    });
    // Its clash with the change ahead ended with that merge, with nothing more to say.
    expect(clashesEnded(done, "conflict").ended).toEqual([
      { taskId: LEGEND.taskId, head: LEGEND.head, ahead: "t-parser", how: "merged", rebuilt: true },
    ]);
    // Waiting in line at the clashing version, it stays out of every batch until replaced.
    const waiting = { ...done, leftOut: [], line: [LEGEND, AXIS_CHANGE] };
    expect(carried(waiting).map((entry) => entry.taskId)).toEqual([AXIS_CHANGE.taskId]);
    expect(standing(waiting, LEGEND.taskId, LEGEND.head)).toEqual({
      state: "left-out",
      reason: LEFT_OUT_WORDS.batchMerged(BATCH_HEAD),
      rebuild: { head: BATCH_HEAD, branch: "infinitary-batch/7c41" },
    });
    expect(carried({ ...waiting, line: [REBUILT] }).map((entry) => entry.head)).toEqual([
      REBUILT.head,
    ]);

    // A batch that merged without a change it was told about leaves the rebuild unstood.
    const fewer = merged(withdraw(told, EXPORT.taskId), new Map(), 9_000);
    expect(fewer.rebuilds?.[0]?.merged).toBeUndefined();
    expect(standing(fewer, LEGEND.taskId, LEGEND.head)).not.toHaveProperty("rebuild");
  });

  it("drops what its crewmate was told once its task closes", () => {
    const told = toldRebuild(leftOut(), LEGEND, 6_000).record;
    const record = pruned(told, (taskId) => taskId !== LEGEND.taskId);
    expect(record.rebuilds).toBeUndefined();
    expect(pruned(told, () => true)).toBe(told);
  });
});

describe("a change rebuilt while it waits", () => {
  // Intent: INF-7484's approved plan, from the captain's ask to use the time approved changes
  // wait for a batch to resolve their clashes: a crewmate told while its change waited in line
  // hears nothing again from the batch that then forms with the changes it was told about,
  // its rebuild stands once they merged, and a version rebuilt on any version it was told is
  // read as built on that version.
  const reason = LEFT_OUT_WORDS.aheadInLine(PARSER.title);
  const PRACTICE = "8".repeat(40);
  const BRANCH = "refs/infinitary/practice/1a2b3c4d";
  const members = [
    { taskId: PARSER.taskId, head: PARSER.head },
    { taskId: EXPORT.taskId, head: EXPORT.head },
  ];
  /** LEGEND waiting in line, told to rebuild on a practice version carrying PARSER and EXPORT. */
  const waiting = () =>
    toldPractice(
      enqueue(enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), EXPORT), LEGEND),
      LEGEND,
      { on: PRACTICE, branch: BRANCH, members },
      6_000,
    ).record;
  /** That batch formed with PARSER and EXPORT, LEGEND left out for its clash. */
  const formed = (record: BatchRecord, carriedNow = [PARSER, EXPORT]) => {
    const commits = [PARSER_COMMIT, EXPORT_COMMIT];
    return combined(
      record,
      combineOf(
        carriedNow.map((change, index) => member(change, commits[index] as string)),
        [{ change: LEGEND, reason, ahead: PARSER.taskId, clash: true }],
      ),
      { branch: "infinitary-batch/7c41", at: 7_000 },
    );
  };

  it("tells nothing again once the batch forms carrying the changes it was told about, and shows the practice version it was told", () => {
    const told = waiting();
    const batch = formed({ ...told, leftOut: [] });
    expect(rebuildTold(batch, LEGEND)).toBe(true);
    expect(toldRebuild(batch, LEGEND, 8_000).fresh).toBe(false);
    const withRebuild = {
      ...batch,
      leftOut: batch.leftOut.map((entry) => ({
        ...entry,
        rebuild: { head: PRACTICE, branch: BRANCH },
      })),
    };
    expect(standing(withRebuild, LEGEND.taskId, LEGEND.head)).toMatchObject({
      state: "left-out",
      rebuild: { head: PRACTICE, branch: BRANCH },
    });

    // Formed without a change it was told about, the open batch tells it again on its version.
    const fewer = formed({ ...told, leftOut: [] }, [PARSER]);
    expect(rebuildTold(fewer, LEGEND)).toBe(false);
    expect(toldRebuild(fewer, LEGEND, 8_000)).toMatchObject({
      fresh: true,
      told: { on: PARSER_COMMIT, branch: "infinitary-batch/7c41" },
    });
    expect(
      standing(
        {
          ...fewer,
          leftOut: fewer.leftOut.map((entry) => ({
            ...entry,
            rebuild: { head: PRACTICE, branch: BRANCH },
          })),
        },
        LEGEND.taskId,
        LEGEND.head,
      ),
    ).not.toHaveProperty("rebuild");
  });

  it("lets the rebuild stand once each change it was told about merged, with this batch or an earlier one", () => {
    const batch = formed({ ...waiting(), leftOut: [] }, [EXPORT]);
    const open = { ...(batch.open as NonNullable<BatchRecord["open"]>), number: 32 };
    const parserMerged = {
      ...batch,
      open,
      receipts: [{ taskId: PARSER.taskId, head: PARSER.head, number: 31, at: 6_500 }],
    };
    expect(merged(parserMerged, new Map(), 9_000).rebuilds?.[0]?.merged).toBe(true);
    expect(merged({ ...parserMerged, receipts: [] }, new Map(), 9_000).rebuilds?.[0]?.merged).toBe(
      undefined,
    );
  });

  // INF-6854's reviews: a tell to bring the change up to date with the default branch carries no
  // change, so no batch that forms or merges covers it or makes it stand, and it stays the
  // change's one instruction for that version, so a batch formed meanwhile sends no second one.
  it("keeps a tell to bring the change up to date with the default branch its one instruction, which no batch covers or makes stand", () => {
    const MAIN = "7".repeat(40);
    const toMain = toldPractice(
      enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), LEGEND),
      LEGEND,
      { on: MAIN, branch: "main", members: [] },
      6_000,
    ).record;
    const batch = formed({ ...toMain, leftOut: [] }, [PARSER]);
    expect(rebuildTold(batch, LEGEND)).toBe(true);
    expect(toldRebuild(batch, LEGEND, 7_000)).toEqual({ record: batch, fresh: false });
    const earlier = { head: "8".repeat(40), branch: "infinitary-batch/3e5d" };
    const left = {
      ...batch,
      leftOut: [
        { taskId: LEGEND.taskId, head: LEGEND.head, reason: "", at: 6_500, rebuild: earlier },
      ],
    };
    expect(standing(left, LEGEND.taskId, LEGEND.head)).not.toHaveProperty("rebuild");
    const open = { ...(batch.open as NonNullable<BatchRecord["open"]>), number: 32 };
    expect(merged({ ...batch, open }, new Map(), 9_000).rebuilds?.[0]?.merged).toBe(undefined);
  });

  it("does not offer default-branch tells as batch marks, even after a retell (INF-10709)", () => {
    const onMain = (record: BatchRecord) =>
      toldPractice(record, LEGEND, { on: BASE, branch: "main", members: [] }, 7_000).record;
    const mainFirst = onMain(EMPTY_BATCH_RECORD);
    expect(rebuildVersions(mainFirst, LEGEND.taskId)).toEqual([]);
    const practiceNext = toldPractice(
      mainFirst,
      LEGEND,
      { on: PRACTICE, branch: BRANCH, members },
      8_000,
    ).record;
    expect(rebuildVersions(practiceNext, LEGEND.taskId)).toEqual([PRACTICE]);
    expect(rebuildVersions(onMain(waiting()), LEGEND.taskId)).toEqual([PRACTICE]);
  });

  it("keeps every version its crewmate was told, so a version rebuilt on an earlier one still goes behind its changes", () => {
    const first = waiting();
    const NEWER = "9".repeat(40);
    const again = toldPractice(
      first,
      LEGEND,
      { on: NEWER, branch: "refs/infinitary/practice/5e6f7a8b", members: members.slice(0, 1) },
      7_000,
    ).record;
    expect(builtOnBatch(again, LEGEND.taskId, PRACTICE)).toEqual({ head: PRACTICE, members });
    expect(builtOnBatch(again, LEGEND.taskId, NEWER)).toEqual({
      head: NEWER,
      members: members.slice(0, 1),
    });
    // Told on the open batch afterwards, it still keeps both practice versions.
    const batch = formed({ ...again, leftOut: [] }, [PARSER]);
    const onOpen = toldRebuild(batch, LEGEND, 8_000).record;
    expect(builtOnBatch(onOpen, LEGEND.taskId, PRACTICE)).toEqual({ head: PRACTICE, members });
    expect(builtOnBatch(onOpen, LEGEND.taskId, NEWER)?.members).toEqual(members.slice(0, 1));
  });
});

// The independent review's finding on this change, a bug being fixed, with the captain's
// answer to it: a change whose story is revised at its approved version stays in its batch,
// which only takes the story's title and words.
describe("a story revised at the approved version", () => {
  const RETITLED = {
    taskId: PARSER.taskId,
    head: PARSER.head,
    title: "fix(parser): read a date's time zone as written",
    body: "- A date keeps the time zone it was written with.",
  };

  it("keeps a waiting change's place in line and gives it the story's title and words", () => {
    const line = enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), EXPORT);
    const record = reworded(line, RETITLED);
    expect(record.line).toEqual([{ ...PARSER, ...RETITLED }, EXPORT]);
    expect(standing(record, PARSER.taskId, PARSER.head)).toEqual({
      state: "waiting",
      place: "line",
    });
  });

  it("keeps a batch's change in its place, and has the batch combined again so its commit says the new words", () => {
    const held = hold(openBatch(), {
      at: 6_000,
      head: EXPORT_COMMIT,
      reason: "checks",
      checks: ["unit-tests"],
    }).record;
    const record = reworded(held, RETITLED);
    expect(record.open?.members).toEqual([
      { ...member(PARSER, PARSER_COMMIT), ...RETITLED },
      member(EXPORT, EXPORT_COMMIT),
    ]);
    expect(record.open?.stale).toBe(true);
    expect(carried(record).map((change) => change.title)).toEqual([RETITLED.title, EXPORT.title]);
    expect(standing(record, PARSER.taskId, PARSER.head)).toMatchObject({ place: "held" });
    expect(standing(record, EXPORT.taskId, EXPORT.head)).toMatchObject({ place: "held" });
  });

  it("leaves the batch at its version when the story's title and commit words read as they did", () => {
    const record = reworded(openBatch(), {
      taskId: PARSER.taskId,
      head: PARSER.head,
      title: PARSER.title,
      body: PARSER.body,
    });
    expect(record).toEqual(openBatch());
    expect(record.open?.stale).toBeUndefined();
  });

  it("carries no other version of the task: one confirmed at another version leaves, as a withdrawn one does", () => {
    const elsewhere = { ...RETITLED, head: LEGEND.head };
    expect(reworded(openBatch(), elsewhere)).toEqual(withdraw(openBatch(), PARSER.taskId));
    const line = enqueue(enqueue(EMPTY_BATCH_RECORD, PARSER), EXPORT);
    expect(reworded(line, elsewhere).line).toEqual([EXPORT]);
  });
});

describe("receipts", () => {
  it("gives each member its own commit on the default branch once the batch merged", () => {
    const landed = new Map([
      [PARSER.taskId, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
      [EXPORT.taskId, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],
    ]);
    const record = merged(enqueue(openBatch(), LEGEND), landed, 9_000);
    expect(record.open).toBeUndefined();
    expect(record.receipts).toEqual([
      {
        taskId: "t-parser",
        head: PARSER.head,
        sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        number: 31,
        url: "https://github.com/acme/meter/pull/31",
        at: 9_000,
      },
      {
        taskId: "t-export",
        head: EXPORT.head,
        sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        number: 31,
        url: "https://github.com/acme/meter/pull/31",
        at: 9_000,
      },
    ]);
    expect(standing(record, EXPORT.taskId, EXPORT.head)).toMatchObject({ state: "merged" });
    expect(batchStatus(standing(record, EXPORT.taskId, EXPORT.head) as never)).toEqual({
      kind: "passed",
      words: BATCH_STATUS_WORDS.merged,
      link: "https://github.com/acme/meter/pull/31",
    });
    expect(forms(record)).toBe(true);
  });

  it("names no commit it could not read, never a guessed one", () => {
    const record = merged(openBatch(), new Map([[PARSER.taskId, undefined]]), 9_000);
    expect(record.receipts.map((receipt) => "sha" in receipt)).toEqual([false, false]);
  });

  it("drops a closed task's receipt, left-out note and send-backs once nothing reads them", () => {
    const sent = (taskId: string, head: string) => ({
      taskId,
      head,
      reason: "it broke the date test",
      at: 9_000,
      failed: ["unit-tests"],
      notRun: [],
    });
    const record: BatchRecord = {
      ...merged(openBatch(), new Map(), 9_000),
      leftOut: [{ taskId: "t-legend", head: LEGEND.head, reason: "it changes nothing", at: 9_000 }],
      sentBack: [sent("t-legend", LEGEND.head), sent("t-export", EXPORT.head)],
    };
    const live = pruned(record, (taskId) => taskId === "t-export");
    expect(live.receipts.map((receipt) => receipt.taskId)).toEqual(["t-export"]);
    expect(live.leftOut).toEqual([]);
    expect(live.sentBack).toEqual([sent("t-export", EXPORT.head)]);
    expect(pruned(live, () => true)).toBe(live);
  });
});

describe("a batch's place on its changes", () => {
  it("says a change in line waits for the batch check, and one in the batch is being checked", () => {
    expect(batchStatus({ state: "waiting", place: "line" })).toEqual({
      kind: "waiting",
      words: BATCH_WAITING_WORDS,
    });
    expect(batchStatus(standing(openBatch(), PARSER.taskId, PARSER.head) as never)).toEqual({
      kind: "in-batch",
      words: BATCH_STATUS_WORDS.batch,
      link: "https://github.com/acme/meter/pull/31",
    });
  });

  it("puts the members back at the front of the line when the pull request was closed unmerged", () => {
    const record = reopened(enqueue(openBatch(), LEGEND));
    expect(record.open).toBeUndefined();
    expect(record.line.map((change) => change.taskId)).toEqual([
      "t-parser",
      "t-export",
      "t-legend",
    ]);
    expect(record.line[0]).not.toHaveProperty("commit");
  });
});

// Intent: the captain's approved plan for the Batches panel: its Last day disclosure lists
// the batches that merged or closed in the last day, with when each formed and ended and
// how many times it was held.
describe("a batch that ended", () => {
  const failed = {
    reason: "checks" as const,
    head: EXPORT_COMMIT,
    checks: ["unit-tests"],
    at: 6_000,
  };

  it("is kept on the record when it merged, with its members, its times and its holds", () => {
    const record = merged(hold(openBatch(), failed).record, new Map(), 9_000);
    expect(record.finished).toEqual([
      {
        number: 31,
        url: "https://github.com/acme/meter/pull/31",
        formed: 5_000,
        ended: 9_000,
        outcome: "merged",
        members: [
          { taskId: PARSER.taskId, title: PARSER.title },
          { taskId: EXPORT.taskId, title: EXPORT.title },
        ],
        holds: 1,
      },
    ]);
  });

  it("is kept as closed when its pull request was closed unmerged", () => {
    const record = reopened(openBatch(), 9_000);
    expect(record.finished).toMatchObject([
      { number: 31, outcome: "closed", ended: 9_000, holds: 0 },
    ]);
  });

  it("keeps the times it was held when its repair combines it again", () => {
    const held = hold(openBatch(), failed).record;
    const again = combined(held, combineOf([member(PARSER, PARSER_COMMIT)]), {
      branch: "infinitary-batch/3fa9c1d2",
      at: 7_000,
    });
    expect(merged(again, new Map(), 9_000).finished).toMatchObject([{ number: 31, holds: 1 }]);
  });

  it("is kept as closed when every change in it was withdrawn", () => {
    const record = abandoned(openBatch(), 9_000);
    expect(record.open).toBeUndefined();
    expect(record.finished).toMatchObject([
      { number: 31, outcome: "closed", ended: 9_000, holds: 0 },
    ]);
  });

  it("is dropped a day after it ended", () => {
    const first = merged(openBatch(), new Map(), 9_000);
    expect(finishedWithin(first.finished ?? [], 9_000 + FINISHED_BATCH_KEPT_MS - 1)).toHaveLength(
      1,
    );
    expect(finishedWithin(first.finished ?? [], 9_000 + FINISHED_BATCH_KEPT_MS)).toEqual([]);
    // The next batch to end a day later carries only itself.
    const later = 9_000 + FINISHED_BATCH_KEPT_MS;
    const second = combined(enqueue(first, LEGEND), combineOf([member(LEGEND, LEGEND_COMMIT)]), {
      branch: "infinitary-batch/8d52",
      at: later - 1_000,
    });
    const numbered: BatchRecord = {
      ...second,
      open: { ...(second.open as NonNullable<BatchRecord["open"]>), number: 32 },
    };
    expect(merged(numbered, new Map(), later).finished?.map((batch) => batch.number)).toEqual([32]);
  });
});

// Intent: INF-9435 approved plan part 2 (held-repair-set): one repairSet replaces the scattered
// held-batch fields and maps legacy records in on read; batch.fix false withdraws a declaration.
describe("a held batch's repair set", () => {
  it("maps legacy scattered fields into one repairSet on read and strips the old fields", () => {
    const base = openBatch();
    const open = base.open as NonNullable<BatchRecord["open"]>;
    const fixHead = "8888888888888888888888888888888888888888";
    const trialHead = "9999999999999999999999999999999999999999";
    const legacy: BatchRecord = {
      ...base,
      line: [{ ...LEGEND, taskId: "t-fix", head: fixHead, fix: true, heldBase: open.head }],
      open: {
        ...open,
        hold: { at: 6_000, head: open.head, reason: "checks", checks: ["unit-tests"] },
        holds: 1,
        awaits: "t-fix",
        passed: { head: open.head, checks: ["unit-tests"] },
        trial: {
          task: "t-fix",
          version: fixHead,
          head: trialHead,
          base: BASE,
          members: [
            ...open.members,
            member({ ...LEGEND, taskId: "t-fix", head: fixHead }, trialHead),
          ],
          at: 6_500,
        },
      },
      fixes: ["t-fix"],
      fixHeads: { "t-fix": fixHead },
      fixBases: { "t-fix": open.head },
      held: [open.head],
    };

    const mapped = normalizeBatchRecord(legacy);
    expect(mapped.fixes).toBeUndefined();
    expect(mapped.fixHeads).toBeUndefined();
    expect(mapped.fixBases).toBeUndefined();
    expect(mapped.held).toBeUndefined();
    expect(mapped.open?.awaits).toBeUndefined();
    expect(mapped.open?.trial).toBeUndefined();
    expect(mapped.open?.passed).toBeUndefined();
    expect(mapped.line[0]?.fix).toBeUndefined();
    expect(mapped.repairSet).toEqual({
      held: [open.head],
      members: [
        { taskId: PARSER.taskId, head: PARSER.head },
        { taskId: EXPORT.taskId, head: EXPORT.head },
      ],
      sentBack: [],
      fixes: [
        {
          taskId: "t-fix",
          boundCommit: fixHead,
          base: open.head,
          approved: fixHead,
          trial: legacy.open?.trial,
        },
      ],
      awaits: "t-fix",
      passed: { head: open.head, checks: ["unit-tests"] },
    });
    // Already-normalized record returns unchanged by identity.
    expect(normalizeBatchRecord(mapped)).toBe(mapped);
  });

  it("withdraws a repair's own declaration and clears awaits when it waited on that repair", () => {
    const held = hold(openBatch(), {
      at: 6_000,
      head: EXPORT_COMMIT,
      reason: "checks",
      checks: ["unit-tests"],
    }).record;
    const withFix = declared(held, "t-fix", LEGEND.head);
    const waiting: BatchRecord = {
      ...withFix,
      repairSet: withFix.repairSet ? { ...withFix.repairSet, awaits: "t-fix" } : undefined,
    };

    expect(withdrawnFix(waiting, "t-other").removed).toBe(false);
    const done = withdrawnFix(waiting, "t-fix");
    expect(done.removed).toBe(true);
    expect(done.record.repairSet?.fixes).toEqual([]);
    expect(done.record.repairSet?.awaits).toBeUndefined();
  });
});
