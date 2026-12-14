import { join } from "node:path";
import type { ComputerResourcesView } from "@shared/resources";
import { expect, it, vi } from "vitest";
import { fakeClockEachTest, setup, tick } from "../../../tests/helpers/firstmateHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LineWait } from "./lineWait";
import { LoadLine } from "./loadLine";
import { processesFromPs } from "./processResources";

fakeClockEachTest();

const GIB = 1024 ** 3;
const WAIT = 30 * 60_000;
const observation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 0.8 },
  memory: {
    totalBytes: 24 * GIB,
    freeBytes: 16 * GIB,
    availableBytes: 16 * GIB,
    memoryPressure: "normal",
  },
} as const;

// INF-10198 finding 1 asked for one move card per computer's line, revised in
// place. Once the captain answers that card with a choice, emit_card refuses a
// card with actions under its id, so the next long wait on that line offers the
// next id in the card's series instead of one the first mate cannot raise.
it("offers the next card id once the captain answered the line's move card", async () => {
  const f = setup({ silent: true });
  const dir = scratchDir("line-move-card-");
  let now = Date.parse("2026-12-07T09:40:00Z");
  const rows =
    processesFromPs(`  118 1 118 1:17.87 45040 Tue Oct 27 11:03:36 2026
  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026
  120 1 120 0:01.12 6110 Tue Oct 27 11:03:40 2026`) ?? [];
  const line = new LoadLine({
    stateFile: join(dir, "holds.json"),
    now: () => now,
    wallClock: () => now,
    processes: async () => rows,
    groupExists: () => true,
  });
  const notify = vi.fn();
  try {
    const big = { cpu: 8, memoryBytes: 8 * GIB };
    await line.forTask("c0ffee01").claim({ pid: 118, demand: { cpu: 4, memoryBytes: 8 * GIB } });
    line.observe(observation, rows, now);
    await line.forTask("479823ee").claim({ pid: 119, demand: big });
    const reading = { status: "fresh", ageMs: 0, memoryUsedBytes: 8 * GIB, observation } as const;
    const view = (): ComputerResourcesView => ({
      computers: [
        {
          computerId: "mac-mini",
          label: "Mac mini",
          reading,
          load: { status: "fresh", runs: line.snapshot().runs },
        },
        { computerId: null, label: "This computer", reading, load: { status: "fresh", runs: [] } },
      ],
    });
    const watch = new LineWait({
      task: (id) => ({ key: id, taskState: "open" }),
      takesWork: () => true,
      moveDestinations: async (_task, computers) => computers,
      cardId: (stable) => f.supervisor.cards.offerCardId(stable),
      snapshot: view,
      notify,
      heard: () => [],
    });
    now += WAIT;
    watch.observe(view());
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    const first = notify.mock.calls[0]?.[0].facts.card;
    expect(first).toBe("line-move-mac-mini");
    const card = {
      title: "Move work out of the Mac mini's line",
      body: "<p>479823ee has waited 30 minutes for room on the Mac mini.</p>",
      actions: [
        { id: "move", label: "Move it to this computer", default: true },
        { id: "leave", label: "Leave it" },
      ],
    };
    const raised = f.supervisor.cards.addFirstmateCard({ id: first, ...card });
    f.supervisor.cardActions.act(raised, "leave", "chrome");
    await tick();
    expect(() => f.supervisor.cards.addFirstmateCard({ id: first, ...card })).toThrow(
      "the captain already answered card",
    );

    await line.forTask("5eed5eed").claim({ pid: 120, demand: big });
    now += WAIT;
    watch.observe(view());
    await vi.waitFor(() =>
      expect(notify.mock.calls.map(([wake]) => wake.facts.run.taskId)).toContain("5eed5eed"),
    );
    const later = notify.mock.calls.slice(1).map(([wake]) => wake.facts);
    expect(later.map((facts) => facts.card)).toEqual(later.map(() => "line-move-mac-mini-2"));
    const next = later.find((facts) => facts.run.taskId === "5eed5eed");
    expect(f.supervisor.cards.addFirstmateCard({ id: next.card, ...card })).toBe(
      "card-fm-line-move-mac-mini-2",
    );
  } finally {
    line.dispose();
  }
});
