import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commitAll,
  disposeRuntimes,
  harness,
  PANEL,
} from "../../../tests/helpers/personalExtensionsHarness";
import { seedTask } from "../tasks/seedTask";
import { PersonalExtensions } from "./personalExtensions";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

afterEach(disposeRuntimes);

// Outside issue #1111: "with two panel builds running at once, each task's
// turn commit took the other task's unfinished files", once leaving a panel
// on stand-in data until a later commit; the reporter expected "each turn
// commit to hold only its own task's files". Two live tasks, both turns
// running, each writing a new panel with its own write tool, as
// INF-12575's lab reproduced it.
describe("two panel builds at once", () => {
  const manifest = (title: string) => `${JSON.stringify({ api: 2, title }, null, 2)}\n`;
  const STAND_IN = `${PANEL}\n// stand-in rows until the real feed is wired\n`;
  const REAL = `${PANEL}\n// rows from the real feed\n`;
  type H = Awaited<ReturnType<typeof harness>>;
  const headFiles = (h: H) =>
    execFileSync("git", ["-C", h.workspaceDir, "show", "--name-only", "--format=", "HEAD"], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .sort();
  const committedOrigin = (h: H, id: string) =>
    JSON.parse(
      execFileSync("git", ["-C", h.workspaceDir, "show", `HEAD:${id}/manifest.json`], {
        encoding: "utf8",
      }),
    ).origin;

  async function twoBuilds(options: { betaHalfBuilt?: boolean } = {}) {
    const h = await harness();
    seedTask(h.tasks, { id: "t-a", title: "Task A builds alpha", status: "running" });
    seedTask(h.tasks, { id: "t-b", title: "Task B builds beta", status: "running" });
    const service = await PersonalExtensions.start({ ...h, watch: false });
    h.write("records/readme.md", "workspace\n");
    commitAll(h.workspaceDir, "chore: seed");
    service.beginLiveTask("t-a");
    service.beginLiveTask("t-b");
    // Each crewmate's own write tool, told to the workspace before it writes.
    const write = (taskId: string, path: string, content: string) => {
      service.wrote(taskId, path);
      h.write(path, content);
    };
    write("t-a", "alpha/manifest.json", manifest("Alpha"));
    write("t-a", "alpha/panel.tsx", PANEL);
    await service.refresh();
    write("t-b", "beta/manifest.json", manifest("Beta"));
    if (options.betaHalfBuilt) write("t-b", "beta/fixture.json", '{"rows":["stand-in"]}\n');
    else write("t-b", "beta/panel.tsx", STAND_IN);
    await service.refresh();
    const endTurn = (taskId: string, report: string) => {
      h.tasks.turns.setActivity(taskId, "idle");
      return service.commitTurn(taskId, report);
    };
    return { h, service, write, endTurn };
  }

  for (const first of ["t-a", "t-b"] as const) {
    it(`each turn commit carries only the panel its task wrote, when ${first} ends first`, async () => {
      const { h, service, write, endTurn } = await twoBuilds();
      try {
        const own = first === "t-a" ? "alpha" : "beta";
        const other = first === "t-a" ? "beta" : "alpha";
        const second = first === "t-a" ? "t-b" : "t-a";
        expect(await endTurn(first, `Turn by ${first}.`)).toMatchObject({
          committed: true,
          touched: [own],
        });
        expect(headFiles(h)).toEqual([`${own}/manifest.json`, `${own}/panel.tsx`]);
        expect(committedOrigin(h, own)).toEqual({ taskId: first });
        // The rails take only what is committed: the other build is on none yet.
        expect(service.snapshot().extensions.map((each) => each.id)).toEqual([own]);

        if (second === "t-b") write("t-b", "beta/panel.tsx", REAL);
        await service.refresh();
        expect(await endTurn(second, `Turn by ${second}.`)).toMatchObject({
          committed: true,
          touched: [other],
        });
        expect(headFiles(h)).toEqual([`${other}/manifest.json`, `${other}/panel.tsx`]);
        expect(committedOrigin(h, other)).toEqual({ taskId: second });
        expect(await service.touched()).toEqual([]);
        expect(
          execFileSync("git", ["-C", h.workspaceDir, "show", "HEAD:beta/panel.tsx"], {
            encoding: "utf8",
          }),
        ).toBe(second === "t-b" ? REAL : STAND_IN);
      } finally {
        service.dispose();
      }
    });
  }

  it("leaves out another live task's half-built folder, which has no entry file yet", async () => {
    const { h, service, write, endTurn } = await twoBuilds({ betaHalfBuilt: true });
    try {
      expect(await endTurn("t-a", "Alpha is built.")).toMatchObject({ touched: ["alpha"] });
      expect(headFiles(h)).toEqual(["alpha/manifest.json", "alpha/panel.tsx"]);
      write("t-b", "beta/panel.tsx", REAL);
      await service.refresh();
      expect(await endTurn("t-b", "Beta is built.")).toMatchObject({ touched: ["beta"] });
      expect(headFiles(h)).toEqual(["beta/fixture.json", "beta/manifest.json", "beta/panel.tsx"]);
    } finally {
      service.dispose();
    }
  });

  it("forgets a task's writes once its commit carried them, so another task revising the panel takes it", async () => {
    const { h, service, write, endTurn } = await twoBuilds();
    try {
      await endTurn("t-a", "Alpha is built.");
      await endTurn("t-b", "Beta is built.");
      // A's session goes on; B revises A's panel while A's next turn runs.
      h.tasks.turns.setActivity("t-a", "running");
      h.tasks.turns.setActivity("t-b", "running");
      write("t-b", "alpha/panel.tsx", REAL);
      await service.refresh();
      expect(await endTurn("t-a", "Nothing more from A.")).toMatchObject({
        committed: false,
        touched: [],
      });
      expect(await endTurn("t-b", "Alpha reads the real feed.")).toMatchObject({
        committed: true,
        touched: ["alpha"],
      });
      expect(committedOrigin(h, "alpha")).toEqual({ taskId: "t-b" });
    } finally {
      service.dispose();
    }
  });
});
