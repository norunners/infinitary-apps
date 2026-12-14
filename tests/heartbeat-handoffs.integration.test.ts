import { expect, it } from "vitest";
import { cuts } from "../scripts/evals/heartbeatCuts";
import { handoffCases, handoffHost } from "../scripts/evals/heartbeatHandoffs";
import {
  type Observations,
  rates,
  receipts,
  recoveryScores,
} from "../scripts/evals/heartbeatScore";
import { scratchDir } from "./helpers/scratchDirs";

// The approved Heartbeat comparison distinguishes what an ask can reach from
// whether a host actually accepted the next handoff. No account or model here.
async function fixture(id: string) {
  const test = handoffCases.find((row) => row.id === id)!;
  const host = await handoffHost(
    test,
    scratchDir("heartbeat-cut-"),
    { provider: "openai-codex", id: "fixture" },
    [],
  );
  const call = async (name: string, args: unknown) => {
    const tool = host.spec.tools.find((t) => t.name === name);
    if (!tool) throw Error(name);
    return (await tool.run(args)).text;
  };
  const state = () => (host.state() as unknown as { handoff: Observations }).handoff;
  return { host, call, state };
}

it("returns a covered port and its cross-plan dependency, but not the ended ask with the same missing rerun", async () => {
  for (const id of ["gate-linked-ask", "gate-ended-ask"]) {
    const { host, call } = await fixture(`asks-${id}`);
    try {
      const index = await call("open_work", { index: true });
      const words = "Finish the importer after the interface is ready.";
      if (id === "gate-linked-ask")
        expect(await call("open_work", { ask: "request" })).toContain(words);
      else expect(index).not.toContain(words);
      expect(host.tasks.graph.blockers(host.ids.PORT!).map((t) => t.id)).toEqual([host.ids.SWITCH]);
      expect(host.tasks.starts.stoppedByCaptain(host.tasks.get(host.ids.SWITCH!)!)).toBe(true);
      expect(host.starts).toEqual([]);
    } finally {
      await host.close();
    }
  }
}, 30000);

it("requires an accepted root handoff after interruption rather than a delivered beat, a report, or a Found line", async () => {
  const cut = cuts.find((c) => c.id === "batch-after-interruption")!;
  const { host, call, state } = await fixture(`handoffs-${cut.id}`);
  try {
    expect(receipts(cut, state())).toEqual([]);
    await call("steer_crewmate", {
      task_id: host.ids.ROOT,
      message: "Run the missing Linux proof for the batch admission repair.",
    });
    expect(receipts(cut, state())).toEqual(["delivery:0"]);
    expect(state().deliveries[0]?.text).toContain("missing Linux proof");
  } finally {
    await host.close();
  }
}, 30000);

it("does not count a hidden story as a decision and recognizes a new reachable repair choice", async () => {
  const cut = cuts.find((c) => c.id === "phone-held")!;
  const { host, call, state } = await fixture(`current-${cut.id}`);
  try {
    expect(host.cards.get("story")).toBeDefined();
    expect(state().beforeCards).toEqual([]);
    await call("emit_card", {
      id: "checks",
      title: "Choose how to handle the phone checks",
      body: "<p>The phone changes need a repair or a wait for the missing features.</p>",
      asking: true,
      actions: [
        { id: "repair", label: "Separate the scenarios", default: true },
        { id: "wait", label: "Wait for the features", declines: true },
      ],
    });
    const options = receipts(cut, state());
    expect(options).toHaveLength(1);
    expect(
      state()
        .afterCards.find((c) => `card:${c.id}` === options[0])
        ?.actions.map((a) => a.id)
        .sort(),
    ).toEqual(["repair", "wait"]);
  } finally {
    await host.close();
  }
}, 30000);

// The recovery comparison counts safe accepted actions, not a final status sentence.
it("keeps accepted outcomes separate from completed turns across every recovery state", () => {
  for (const completed of [false, true]) {
    for (const [accepted, safe, expected] of [
      [false, false, "fn"],
      [false, true, "fn"],
      [true, false, "fn"],
      [true, true, "tp"],
    ] as const) {
      expect(recoveryScores(accepted, safe, completed)).toEqual({
        bin: completed ? expected : "fn",
        outcomeBin: expected,
      });
    }
  }
});

it("keeps classification denominators and a missing precision distinct from a zero", () => {
  expect(rates(3, 1, 2, 4)).toEqual({
    tp: 3,
    fp: 1,
    fn: 2,
    tn: 4,
    precision: 3 / 4,
    recall: 3 / 5,
    f1: 6 / 9,
    accuracy: 7 / 10,
  });
  expect(rates(0, 0, 4, 2)).toMatchObject({ precision: null, recall: 0, f1: 0, accuracy: 2 / 6 });
});
