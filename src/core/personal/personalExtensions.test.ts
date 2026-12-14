import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MIN_BACKGROUND_INTERVAL_MS, type PersonalSnapshot } from "@shared/personal/manifest";
import type { PanelMountState, RailsAway } from "@shared/personal/mounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commitAll,
  disposeRuntimes,
  harness,
  PANEL,
  panelRuntimes,
  until,
} from "../../../tests/helpers/personalExtensionsHarness";
import { renderCaptureText, renderPlaceText } from "../pi/panelTools";
import { seedTask } from "../tasks/seedTask";
import { PanelMountsHolder } from "./panelMounts";
import { PersonalExtensions } from "./personalExtensions";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * The Step 2 acceptance, against the real service over a temp workspace:
 * a fixture renders (a panel URL in the snapshot) and disappears when its
 * presence source is empty; an unsupported import is refused with the path
 * named; a background task under 60 s is clamped; a task on the extension
 * lights the running dot; an edit is a new version; a removal unmounts.
 */
afterEach(disposeRuntimes);

describe("PersonalExtensions", () => {
  it("serves a server module's sql over the views its manifest names now, and mounts nothing for a retired one", async () => {
    const h = await harness();
    const asked: unknown[] = [];
    const sql = async (request: unknown) => {
      asked.push(request);
      return { columns: ["n"], rows: [{ n: 2 }], truncated: false, elapsedMs: 1 };
    };
    h.write(
      "tokens/manifest.json",
      JSON.stringify({ api: 2, title: "Tokens", sql: ["v_usage_v1"] }),
    );
    h.write("tokens/panel.tsx", PANEL);
    h.write(
      "tokens/server.ts",
      'import type { ServerContext } from "@firstmate/contracts";\nexport const actions = { count: (input: unknown, context: ServerContext) => context.sql("SELECT COUNT(*) AS n FROM v_usage_v1", [input as number]) };',
    );
    h.write("newer/manifest.json", JSON.stringify({ title: "Newer", sql: ["v_usage_v2"] }));
    h.write("newer/panel.tsx", PANEL);
    h.write("typo/manifest.json", JSON.stringify({ title: "Typo", sql: ["v_usgae_v1"] }));
    h.write(
      "gone/manifest.json",
      JSON.stringify({ title: "Gone", sql: ["v_usage_v1", "v_quota_v1"] }),
    );
    h.write("gone/panel.tsx", PANEL);
    h.write("typo/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({ ...h, watch: false, sql });
    try {
      const [, newer, tokens, typo] = service.snapshot().extensions;
      expect(tokens).toMatchObject({ sql: ["v_usage_v1"], present: true, error: null });
      expect(await service.invoke("tokens", "count", 5)).toEqual({
        ok: true,
        result: { columns: ["n"], rows: [{ n: 2 }], truncated: false, elapsedMs: 1 },
      });
      expect(asked).toEqual([
        { sql: "SELECT COUNT(*) AS n FROM v_usage_v1", params: [5], views: ["v_usage_v1"] },
      ]);
      // Written against views this version does not publish: nothing mounts,
      // and the line says why in plain words.
      expect(newer).toMatchObject({ frame: null, present: false, server: null });
      expect(newer?.error?.message).toContain("written for a newer version of the app");
      expect(typo?.frame).toBeNull();
      expect(service.snapshot().extensions.map((e) => e.id)).toEqual([
        "gone",
        "newer",
        "tokens",
        "typo",
      ]);
      expect(typo?.error?.message).toContain("asks for data the app does not publish");
    } finally {
      service.dispose();
    }
  });

  it("carries a panel's cards, buttons and commands, and names one that points at nothing", async () => {
    const h = await harness();
    const cards = { reader: { view: "reader", title: "Reading", width: "regular" } };
    const header = [{ id: "open", icon: "open", label: "Open reading", emits: "reader" }];
    const commands = [{ id: "open", label: "Open reading", emits: "reader", key: "⌘J" }];
    h.write("reading/manifest.json", JSON.stringify({ title: "Reading", cards, header, commands }));
    h.write("reading/panel.tsx", PANEL);
    h.write("reading/cards/reader.tsx", PANEL);
    h.write("broken/manifest.json", JSON.stringify({ title: "Broken", cards, header }));
    h.write("broken/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      const [broken, reading] = service.snapshot().extensions;
      expect(reading).toMatchObject({
        cardViews: ["reader"],
        cards,
        header,
        commands,
        present: true,
        error: null,
      });
      expect(
        existsSync(
          join(h.cacheRoot, "reading", reading?.frame?.version ?? "", "cards", "reader.mjs"),
        ),
      ).toBe(true);
      expect(broken).toMatchObject({
        cardViews: [],
        cards: {},
        header: [],
        commands: [],
        present: true,
      });
      expect(broken?.error?.message).toContain("there is no cards/reader.tsx");
    } finally {
      service.dispose();
    }
  });

  it("seeds the workspace, mounts a fixture, and follows its presence source", async () => {
    const h = await harness();
    h.write("prs/panel.tsx", PANEL);
    h.write(
      "prs/manifest.json",
      JSON.stringify({
        title: "Open PRs",
        presence: { store: "items", when: "nonEmpty" },
        placement: { x: "left", y: "top" },
      }),
    );
    h.write("always/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      const snapshot = service.snapshot();
      expect(snapshot.extensions.map((e) => e.id)).toEqual(["always", "prs"]);
      const prs = snapshot.extensions[1];
      expect(prs).toMatchObject({
        title: "Open PRs",
        placement: { x: "left", y: "top" },
        present: false,
        running: false,
        server: null,
        error: null,
      });
      // Drawn in a frame (INF-2205 piece C): the view names a version only.
      expect(prs?.panel).toBeNull();
      expect(prs?.frame?.version).toMatch(/^[0-9a-f]{16}$/);
      expect(snapshot.extensions[0]).toMatchObject({
        title: "always",
        present: true,
        // A panel that names no place lands where the create-your-own-panel slot was.
        placement: { x: "left", y: "top" },
      });
      // The workspace was seeded around the fixture.
      expect(() => rmSync(join(h.workspaceDir, "AGENTS.md"))).not.toThrow();

      h.pushes.length = 0;
      h.store.set("prs", "items", [1]);
      expect(h.pushes.map((p) => p.channel)).toEqual(["inf:plugins:db", "inf:plugins:personal"]);
      expect(h.pushes[0]?.payload).toEqual({ extensionId: "prs", key: "items" });
      expect(service.snapshot().extensions[1]?.present).toBe(true);
      h.pushes.length = 0;
      h.store.set("prs", "other", "x");
      // A key the presence rule does not read changes nothing on the snapshot.
      expect(h.pushes.map((p) => p.channel)).toEqual(["inf:plugins:db"]);
      h.store.set("prs", "items", []);
      expect(service.snapshot().extensions[1]?.present).toBe(false);
    } finally {
      service.dispose();
    }
  });

  it("refuses an unsupported import with the path named, keeping the panel absent, and recovers on the fix", async () => {
    const h = await harness();
    h.write("bad/panel.tsx", 'import _ from "lodash";\nexport default () => _;');
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      const [bad] = service.snapshot().extensions;
      expect(bad?.frame).toBeNull();
      expect(bad?.present).toBe(false);
      expect(bad?.error).toEqual({
        stage: "panel",
        message:
          'bad/panel.tsx imports "lodash", which a panel cannot use (react, @infinitary/ui, and files inside bad/)',
      });
      expect(service.errors()).toEqual([{ id: "bad", error: bad?.error }]);
      h.write("bad/panel.tsx", PANEL);
      await service.refresh();
      const fixed = service.snapshot().extensions[0];
      expect(fixed?.error).toBeNull();
      expect(fixed?.present).toBe(true);
      h.write("bad/panel.tsx", "export default (props => {");
      await service.refresh();
      expect(service.snapshot().extensions[0]?.error?.message).toMatch(/^bad\/panel\.tsx:1: /);
    } finally {
      service.dispose();
    }
  });

  it("finds a panel whose manifest.json is not JSON, and names the manifest's error on it", async () => {
    // INF-1055: the entry file makes the panel, whatever its manifest holds.
    const h = await harness();
    h.write("clock/panel.tsx", PANEL);
    h.write("clock/manifest.json", "{ not json");
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      const [clock] = service.snapshot().extensions;
      expect(clock?.id).toBe("clock");
      expect(clock?.error).toMatchObject({ stage: "manifest" });
      expect(clock?.error?.message).toMatch(/^clock\/manifest\.json is not JSON: /);
    } finally {
      service.dispose();
    }
  });

  it("loads server.ts, clamps a fast background task, answers invoke, and reloads on edit", async () => {
    const h = await harness();
    h.write("meter/manifest.json", JSON.stringify({ api: 2 }));
    h.write(
      "meter/server.ts",
      [
        'import type { ServerModule } from "@firstmate/contracts";',
        "export const actions: ServerModule['actions'] = {",
        "  fill: async (input, context) => { await context.db.set('items', input as never); return 'filled'; },",
        "  boom: () => { throw new Error('no'); },",
        "};",
        "export const background: ServerModule['background'] = {",
        "  sample: { everyMs: 1000, run: (context) => context.db.set('sampled', 1) },",
        "};",
      ].join("\n"),
    );
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      const [meter] = service.snapshot().extensions;
      expect(meter?.frame).toBeNull();
      expect(meter?.server).toEqual({
        actions: ["fill", "boom"],
        background: [{ id: "sample", everyMs: MIN_BACKGROUND_INTERVAL_MS }],
      });
      // runOnStart ran the task once through the bound store.
      await until(() => h.store.get("meter", "sampled") === 1);
      expect(await service.invoke("meter", "fill", [1, 2])).toEqual({ ok: true, result: "filled" });
      expect(h.store.get("meter", "items")).toEqual([1, 2]);
      expect(await service.invoke("meter", "boom", null)).toEqual({ ok: false, error: "no" });
      expect(await service.invoke("meter", "nope", null)).toEqual({
        ok: false,
        error: '"meter" has no action "nope" (it has fill, boom)',
      });
      expect(await service.invoke("ghost", "x", null)).toEqual({
        ok: false,
        error: '"ghost" is not in the personal workspace',
      });
      expect(service.storeRequest({ op: "get", extensionId: "meter", key: "items" })).toEqual({
        value: [1, 2],
      });
      expect(service.storeRequest({ op: "get", extensionId: "meter", key: "none" })).toEqual({});
      expect(
        service.storeRequest({ op: "list", extensionId: "meter", prefix: "it" }),
      ).toMatchObject({ entries: [{ key: "items" }] });
      service.storeRequest({ op: "delete", extensionId: "meter", key: "items" });
      expect(h.store.get("meter", "items")).toBeUndefined();

      h.write("meter/server.ts", "export const actions = { fill: () => 'v2' };");
      await service.refresh();
      expect(service.snapshot().extensions[0]?.server).toEqual({
        actions: ["fill"],
        background: [],
      });
      expect(await service.invoke("meter", "fill", null)).toEqual({ ok: true, result: "v2" });
    } finally {
      service.dispose();
    }
  });

  it("lights the running dot while the origin task is active, versions an edit, and unmounts a removal", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-1", title: "Build clock", status: "running" });
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      // A build that reported once and is still open: its last commit names it.
      h.write("clock/panel.tsx", PANEL);
      h.write("clock/manifest.json", JSON.stringify({ origin: { taskId: "t-1" } }));
      commitAll(h.workspaceDir);
      await service.refresh();
      const first = service.snapshot().extensions[0];
      expect(first?.running).toBe(true);
      h.pushes.length = 0;
      h.tasks.close("t-1", { status: "done", reason: "finished", actor: "host" });
      expect(service.snapshot().extensions[0]?.running).toBe(false);
      expect(h.pushes.some((p) => p.channel === "inf:plugins:personal")).toBe(true);

      h.write("clock/panel.tsx", `${PANEL}\n// edited`);
      await service.refresh();
      const edited = service.snapshot().extensions[0];
      expect(edited?.frame?.version).not.toBe(first?.frame?.version);

      rmSync(join(h.workspaceDir, "clock"), { recursive: true });
      await service.refresh();
      expect(service.snapshot().extensions).toEqual([]);

      await service.purge();
      expect(service.snapshot().extensions).toEqual([]);
    } finally {
      service.dispose();
    }
  });
  // INF-2205 piece B, the captain's "Update affected panel code, leaving saved
  // data unchanged": a module written for the store that answered at once is
  // refused before it runs, never run with answers it would misread.
  it("refuses a server.ts written for the earlier panel API before any of it runs", async () => {
    const h = await harness();
    const marker = join(h.workspaceDir, "..", "imported");
    h.write("old/panel.tsx", PANEL);
    h.write(
      "old/server.ts",
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran");\nexport const actions = { n: (_i: unknown, c: { db: { get: (k: string) => unknown } }) => c.db.get("n") };`,
    );
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      const [old] = service.snapshot().extensions;
      expect(old).toMatchObject({ server: null, error: { stage: "server" } });
      expect(old?.error?.message).toContain('set "api": 2 in manifest.json');
      // The panel itself still draws; only its background work waits for the update.
      expect(old?.frame).not.toBeNull();
      expect(existsSync(marker)).toBe(false);
      expect(h.runtimes.running).toBe(0);
    } finally {
      service.dispose();
    }
  });

  // INF-2470, the captain's "Approve and build" on direction A with "Start the
  // update at once": a refused panel carries the typed fact the window and
  // the first mate read, the log says so once per code version, Update panel
  // tells the first mate once, and fixed files clear it with no Retry.
  it("pauses a panel written for the earlier panel API, asks its update once, and runs it once fixed", async () => {
    const h = await harness();
    const logs: string[] = [];
    const asks: unknown[] = [];
    const older = [
      'import type { ServerContext } from "@infinitary/contracts";',
      "export const actions = {",
      "  count: (_input: unknown, context: ServerContext) => {",
      '    const n = (context.db.get("n") as unknown as number | undefined) ?? 0;',
      '    context.db.set("n", n + 1);',
      "    return n + 1;",
      "  },",
      "};",
    ].join("\n");
    h.write("counter/manifest.json", JSON.stringify({ title: "Counter" }));
    h.write("counter/panel.tsx", PANEL);
    h.write("counter/server.ts", older);
    h.store.set("counter", "n", 4);
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      log: (message) => logs.push(message),
      askUpdate: (ask) => asks.push(ask),
    });
    try {
      const counter = () => service.snapshot().extensions.find((e) => e.id === "counter");
      expect(counter()?.paused).toEqual({ api: 1, serves: [2], asked: false });
      expect(counter()?.frame).not.toBeNull();
      const refusals = () => logs.filter((line) => line.includes("counter/server.ts is written"));
      expect(refusals()).toHaveLength(1);
      expect(refusals()[0]).toContain("Updating a panel written for an earlier panel API");

      // The same text refused again is not logged again; a new version of it is.
      await service.refresh();
      h.write("counter/panel.tsx", `${PANEL}\n`);
      await service.refresh();
      expect(refusals()).toHaveLength(1);
      h.write("counter/server.ts", `${older}\n// still the earlier API\n`);
      await service.refresh();
      expect(refusals()).toHaveLength(2);

      expect(service.askUpdate("counter")).toBe(true);
      expect(service.askUpdate("counter")).toBe(false);
      expect(asks).toEqual([{ id: "counter", title: "Counter", api: 1, serves: [2] }]);
      expect(counter()?.paused?.asked).toBe(true);
      expect(service.askUpdate("absent")).toBe(false);

      h.write(
        "counter/server.ts",
        [
          'import type { ServerContext } from "@infinitary/contracts";',
          "export const actions = {",
          "  count: async (_input: unknown, context: ServerContext) => {",
          '    const n = ((await context.db.get("n")) as number | undefined) ?? 0;',
          '    await context.db.set("n", n + 1);',
          "    return n + 1;",
          "  },",
          "};",
        ].join("\n"),
      );
      h.write("counter/manifest.json", JSON.stringify({ api: 2, title: "Counter" }));
      await service.refresh();
      expect(counter()?.paused).toBeUndefined();
      expect(counter()?.error).toBeNull();
      // Its background work runs at once, with no Retry, on the data it kept.
      expect(await service.invoke("counter", "count", null)).toEqual({ ok: true, result: 5 });
    } finally {
      service.dispose();
    }
  });

  // INF-3307 audit: an update that never lands - its build ends with the
  // panel still on the earlier API - must not leave Update panel pressed for
  // the rest of the run; the captain can ask again.
  it("INF-3307 audit: lets the captain ask again once the update's build ends with the panel still paused", async () => {
    const h = await harness();
    const asks: unknown[] = [];
    const older =
      'export const actions = { ping: (_i: unknown, c: { db: { get: (k: string) => unknown } }) => c.db.get("n") };';
    seedTask(h.tasks, { id: "t-update", title: "Update Counter panel", status: "running" });
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      askUpdate: (ask) => asks.push(ask),
    });
    try {
      h.write("counter/manifest.json", JSON.stringify({ title: "Counter" }));
      h.write("counter/panel.tsx", PANEL);
      h.write("counter/server.ts", older);
      commitAll(h.workspaceDir);
      await service.refresh();
      const counter = () => service.snapshot().extensions.find((e) => e.id === "counter");
      expect(counter()?.paused).toEqual({ api: 1, serves: [2], asked: false });
      expect(service.askUpdate("counter")).toBe(true);

      service.beginLiveTask("t-update");
      h.write("counter/server.ts", `${older}\n// started on the update`);
      await service.refresh();
      expect(counter()?.paused?.asked).toBe(true);
      expect(service.askUpdate("counter")).toBe(false);
      expect((await service.commitTurn("t-update", "Update started.")).committed).toBe(true);
      service.endLiveTask("t-update");
      h.tasks.close("t-update", { status: "dropped", reason: "failed", actor: "host" });
      await service.refresh();

      expect(counter()?.paused).toEqual({ api: 1, serves: [2], asked: false });
      expect(service.askUpdate("counter")).toBe(true);
      expect(asks).toHaveLength(2);
    } finally {
      service.dispose();
    }
  });

  // INF-2205 piece B, the captain's "Stop only the identified panel; keep the
  // broad fallback": the stop holds across a restart and a new version until
  // the captain's Retry, and the panel's data stays.
  it("stops a server that holds its loop, keeps it stopped across a restart and an edit, and Retry starts it", async () => {
    const h = await harness({ silenceMs: 1_500 });
    h.write("spin/manifest.json", JSON.stringify({ api: 2, title: "Spin" }));
    h.write("spin/panel.tsx", PANEL);
    h.write(
      "spin/server.ts",
      "export const actions = { spin: async (_i: unknown, c: { db: { set: (k: string, v: number) => Promise<void> } }) => { await c.db.set('kept', 1); for (;;) {} }, ping: () => 'v1' };",
    );
    h.write("calm/manifest.json", JSON.stringify({ api: 2, title: "Calm" }));
    h.write("calm/server.ts", "export const actions = { ping: () => 'pong' };");
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      const spun = await service.invoke("spin", "spin", null);
      expect(spun.ok).toBe(false);
      await until(() => service.snapshot().extensions.some((e) => e.stopped !== undefined));
      const spin = service.snapshot().extensions.find((e) => e.id === "spin");
      expect(spin).toMatchObject({ server: null, stopped: { reason: "unresponsive" } });
      expect(h.store.get("spin", "kept")).toBe(1);
      expect(await service.invoke("calm", "ping", null)).toEqual({ ok: true, result: "pong" });
      expect(await service.invoke("spin", "ping", null)).toMatchObject({
        ok: false,
        error: expect.stringContaining("Retry"),
      });
      expect(await service.lint("spin")).toContain("stopped:");
    } finally {
      service.dispose();
    }

    // The app starts again on the same record: still stopped, nothing spawned for it.
    const again = panelRuntimes(h.db);
    const restarted = await PersonalExtensions.start({ ...h, runtimes: again, watch: false });
    try {
      const spin = () => restarted.snapshot().extensions.find((e) => e.id === "spin");
      expect(spin()).toMatchObject({ server: null, stopped: { reason: "unresponsive" } });
      expect(again.running).toBe(1);
      h.write("spin/server.ts", "export const actions = { ping: () => 'v2' };");
      await restarted.refresh();
      expect(spin()?.stopped).toBeDefined();
      expect(await restarted.retry("spin")).toBe(true);
      expect(spin()?.stopped).toBeUndefined();
      expect(await restarted.invoke("spin", "ping", null)).toEqual({ ok: true, result: "v2" });
      expect(await restarted.retry("calm")).toBe(false);
    } finally {
      restarted.dispose();
    }
    // It waits out a shortened 1.5 s silence and the kill; its fastest
    // measured run is 3 s (docs/test-cohorts.md, "Budgets").
  }, 15_000);
});

describe("PersonalExtensions live build loop (Step 4)", () => {
  const log = (dir: string) =>
    execFileSync("git", ["-C", dir, "log", "--format=%s"], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean);

  it("stamps a live task onto touched extensions, commits the turn with the report, and lints at the commit", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-live", title: "Tokyo clock", status: "running" });
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      const seeded = log(h.workspaceDir).length;
      service.beginLiveTask("t-live");
      h.write("clock/panel.tsx", `${PANEL}\nconst color = "#ff0000";`);
      await service.refresh();
      // The stamp landed before the load read the manifest: the draft is
      // the task's, and a new panel is on no rail until its first commit.
      expect(JSON.parse(readFileSync(join(h.workspaceDir, "clock/manifest.json"), "utf8"))).toEqual(
        {
          origin: { taskId: "t-live" },
        },
      );
      expect(service.snapshot().extensions).toEqual([]);
      expect(service.snapshot().drafts?.[0]).toMatchObject({ id: "clock", running: true });
      expect(await service.touched()).toEqual(["clock"]);

      const commit = await service.commitTurn("t-live", "Tokyo clock panel added. It is small.");
      expect(commit.committed).toBe(true);
      expect(commit.touched).toEqual(["clock"]);
      expect(commit.findings.map((finding) => finding.rule)).toEqual(["raw-color"]);
      expect(log(h.workspaceDir)).toHaveLength(seeded + 1);
      expect(log(h.workspaceDir)[0]).toBe("Tokyo clock panel added.");
      expect(await service.touched()).toEqual([]);
      // The commit is the report: the panel is on its rail, its build still open.
      expect(service.snapshot().extensions[0]).toMatchObject({ id: "clock", running: true });
      expect(service.snapshot().drafts).toBeUndefined();
      expect((await service.commitTurn("t-live", "again")).committed).toBe(false);
      expect(log(h.workspaceDir)).toHaveLength(seeded + 1);
      service.endLiveTask("t-live");
      h.tasks.close("t-live", { status: "done", reason: "finished", actor: "host" });
      expect(service.snapshot().extensions[0]?.running).toBe(false);
    } finally {
      service.dispose();
    }
  });

  it("commits lesson turns that end together one after another, none failing on git's lock", async () => {
    // INF-539: a choice the captain made while a lesson turn was finishing
    // started the next turn as the last one's commit ran. The two commits
    // raced for git's index lock, one failed on `index.lock: File exists`,
    // and the first mate was woken about a lesson with nothing wrong.
    const h = await harness();
    const service = await PersonalExtensions.start({ ...h, watch: false });
    const progress = (round: number) =>
      `# Chess\nGoal: beat my dad at chess\n## Skills\n- rook slides | practising | round ${round}\n`;
    try {
      const reports = ["Round ready.", "Round ready.", "Progress saved.", "Round ready."];
      const turns = reports.map((report, index) => {
        h.write("lessons/chess/progress.md", progress(index + 1));
        return service.commitTurn("t-lesson", report);
      });
      // A turn whose commit lost the race rejects with git's words.
      const commits = await Promise.all(turns);
      expect(commits.some((commit) => commit.committed)).toBe(true);
      const workspace = (...args: string[]) =>
        execFileSync("git", ["-C", h.workspaceDir, ...args], { encoding: "utf8" });
      expect(workspace("show", "HEAD:lessons/chess/progress.md")).toBe(progress(reports.length));
      expect(workspace("status", "--porcelain")).toBe("");
    } finally {
      service.dispose();
    }
  });

  it("leaves lesson files alone in a live build: no manifest written, nothing touched, no committed copy", async () => {
    // INF-1055: only a folder holding panel.tsx or server.ts is a panel.
    const h = await harness();
    seedTask(h.tasks, { id: "t-lesson", title: "Chess", status: "running" });
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      h.write("lessons/learner.md", "# Learner\nLikes short rounds.\n");
      h.write("lessons/chess/record.json", JSON.stringify({ goal: "beat my dad at chess" }));
      commitAll(h.workspaceDir);
      service.beginLiveTask("t-lesson");
      h.write("lessons/chess/progress.md", "# Chess\nGoal: beat my dad at chess\n");
      await service.refresh();
      expect(await service.touched()).toEqual([]);
      expect(existsSync(join(h.workspaceDir, "lessons/manifest.json"))).toBe(false);
      expect(existsSync(join(h.cacheRoot, ".committed", "lessons"))).toBe(false);
      expect(service.snapshot().extensions).toEqual([]);
      expect(service.snapshot().drafts).toBeUndefined();
    } finally {
      service.dispose();
    }
  });

  it("lints one extension or every touched one, naming the compiler's verdict, and refuses a capture without a host", async () => {
    const h = await harness();
    h.write("good/panel.tsx", PANEL);
    h.write(
      "bad/panel.tsx",
      'import lodash from "lodash";\nexport default () => String(lodash);\n',
    );
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      expect(await service.lint("good")).toBe("good: No findings.");
      const bad = await service.lint("bad");
      expect(bad).toContain("bad: No findings.");
      expect(bad).toContain('compile: bad/panel.tsx imports "lodash"');
      // Both are uncommitted: an id-less lint covers every touched one.
      const all = await service.lint();
      expect(all).toContain("bad:");
      expect(all).toContain("good:");
      expect(await service.lint("missing")).toContain("no files found");
      expect(await service.capture("good", "t-1")).toEqual({
        ok: false,
        id: "good",
        reason: "captures are not available in this build",
      });
    } finally {
      service.dispose();
    }
  });

  it("captures a docked panel in both themes through the host and writes the files under the task", async () => {
    const h = await harness();
    h.write("clock/panel.tsx", PANEL);
    const captureCalls: { panelId: string; theme: string }[] = [];
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      capture: {
        capturePanel: async (input) => {
          captureCalls.push(input);
          return { png, width: 300, height: 120 };
        },
      },
      captureDirFor: (taskId) => join(h.cacheRoot, "..", "captures", taskId),
    });
    try {
      const result = await service.capture("clock", "t-9");
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("expected a capture");
      expect(captureCalls).toEqual([
        { panelId: "clock", theme: "dark" },
        { panelId: "clock", theme: "light" },
      ]);
      expect(result.images.map((image) => [image.theme, image.width, image.height])).toEqual([
        ["dark", 300, 120],
        ["light", 300, 120],
      ]);
      for (const image of result.images) {
        expect(image.path.endsWith(`captures/t-9/clock-${image.theme}.png`)).toBe(true);
        expect(readFileSync(image.path).equals(png)).toBe(true);
        expect(image.data).toBe(png.toString("base64"));
      }
      expect(await service.capture("nope", "t-9")).toMatchObject({ ok: false, id: "nope" });
    } finally {
      service.dispose();
    }
  });

  it("credits a panel only to the live task whose turn changed it, with a second task live", async () => {
    // INF-7603's reported steps: a committed panel, two live tasks, task A
    // revising the panel while task B works elsewhere, their turns ending in
    // turn. Neither a reconcile nor B's turn commit may credit B with A's edits.
    const h = await harness();
    seedTask(h.tasks, { id: "t-a", title: "Task A revises the clock", status: "running" });
    seedTask(h.tasks, { id: "t-b", title: "Task B works elsewhere", status: "idle" });
    const manifestAt = (rev: string) =>
      JSON.parse(
        execFileSync("git", ["-C", h.workspaceDir, "show", `${rev}:clock/manifest.json`], {
          encoding: "utf8",
        }),
      ) as { title?: string; origin?: { taskId?: string } };
    const working = () =>
      JSON.parse(readFileSync(join(h.workspaceDir, "clock/manifest.json"), "utf8")) as {
        origin?: { taskId?: string };
      };
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      h.write("clock/manifest.json", `${JSON.stringify({ api: 2, title: "Clock" }, null, 2)}\n`);
      h.write("clock/panel.tsx", PANEL);
      h.write("clock/notes.txt", "start\n");
      h.write("records/b.md", "");
      commitAll(h.workspaceDir, "chore: add the clock panel");
      service.beginLiveTask("t-a");
      service.beginLiveTask("t-b");
      h.write("clock/notes.txt", "start\nline 1\n");
      await service.refresh();
      expect(working().origin).toEqual({ taskId: "t-a" });

      const first = await service.commitTurn("t-a", "Turn 1 by t-a.");
      expect(first).toMatchObject({ committed: true, touched: ["clock"] });
      expect(manifestAt("HEAD")).toEqual({ api: 2, title: "Clock", origin: { taskId: "t-a" } });

      // A keeps revising while B's turn ends with work of its own outside the panel.
      h.write("clock/notes.txt", "start\nline 1\nline 2\n");
      h.write("records/b.md", "B's record\n");
      await service.refresh();
      expect(working().origin).toEqual({ taskId: "t-a" });
      const second = await service.commitTurn("t-b", "Turn 2 by t-b.");
      expect(second).toMatchObject({ committed: true, touched: [] });
      expect(
        execFileSync("git", ["-C", h.workspaceDir, "show", "--name-only", "--format=", "HEAD"], {
          encoding: "utf8",
        }).trim(),
      ).toBe("records/b.md");
      expect(manifestAt("HEAD").origin).toEqual({ taskId: "t-a" });
      expect(await service.touched()).toEqual(["clock"]);

      const third = await service.commitTurn("t-a", "Turn 3 by t-a.");
      expect(third).toMatchObject({ committed: true, touched: ["clock"] });
      expect(manifestAt("HEAD")).toEqual({ api: 2, title: "Clock", origin: { taskId: "t-a" } });
      expect(
        execFileSync("git", ["-C", h.workspaceDir, "show", "HEAD:clock/notes.txt"], {
          encoding: "utf8",
        }),
      ).toBe("start\nline 1\nline 2\n");
    } finally {
      service.dispose();
    }
  });

  it("credits a second live task that revises a panel an open, idle task built", async () => {
    // The INF-7603 fix's review: task A's committed stamp stays in the
    // manifest while A waits open, and B's revision must still be B's.
    const h = await harness();
    seedTask(h.tasks, { id: "t-a", title: "Task A built the clock", status: "idle" });
    seedTask(h.tasks, { id: "t-b", title: "Task B revises the clock", status: "running" });
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      h.write(
        "clock/manifest.json",
        `${JSON.stringify({ api: 2, title: "Clock", origin: { taskId: "t-a" } }, null, 2)}\n`,
      );
      h.write("clock/panel.tsx", PANEL);
      commitAll(h.workspaceDir, "chore: task A's clock panel");
      service.beginLiveTask("t-a");
      service.beginLiveTask("t-b");
      h.write("clock/panel.tsx", `${PANEL}\n// rows are smaller`);
      await service.refresh();
      expect(
        JSON.parse(readFileSync(join(h.workspaceDir, "clock/manifest.json"), "utf8")).origin,
      ).toEqual({ taskId: "t-b" });
      expect(await service.commitTurn("t-b", "The clock rows are smaller.")).toMatchObject({
        committed: true,
        touched: ["clock"],
      });
      expect(await service.touched()).toEqual([]);
      expect(
        JSON.parse(
          execFileSync("git", ["-C", h.workspaceDir, "show", "HEAD:clock/manifest.json"], {
            encoding: "utf8",
          }),
        ).origin,
      ).toEqual({ taskId: "t-b" });
    } finally {
      service.dispose();
    }
  });

  it("keeps a just-ended turn's panel with its task while that turn's commit waits behind a reconcile", async () => {
    // The supervisor marks a turn idle before it asks for the commit, so a
    // reconcile queued just ahead of that commit sees the task idle; the
    // panel must still go into that task's commit, credited to it.
    const h = await harness();
    seedTask(h.tasks, { id: "t-a", title: "Task A revises the clock", status: "idle" });
    seedTask(h.tasks, { id: "t-b", title: "Task B works elsewhere", status: "running" });
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      h.write(
        "clock/manifest.json",
        `${JSON.stringify({ api: 2, title: "Clock", origin: { taskId: "t-a" } }, null, 2)}\n`,
      );
      h.write("clock/panel.tsx", PANEL);
      commitAll(h.workspaceDir, "chore: task A's clock panel");
      service.beginLiveTask("t-a");
      service.beginLiveTask("t-b");
      await service.refresh();
      h.write("clock/panel.tsx", `${PANEL}\n// task A's revision`);
      const reconcile = service.refresh();
      const commit = await service.commitTurn("t-a", "Task A revised the clock.");
      await reconcile;
      expect(commit).toMatchObject({ committed: true, touched: ["clock"] });
      expect(
        JSON.parse(
          execFileSync("git", ["-C", h.workspaceDir, "show", "HEAD:clock/manifest.json"], {
            encoding: "utf8",
          }),
        ).origin,
      ).toEqual({ taskId: "t-a" });
      expect(await service.touched()).toEqual([]);
    } finally {
      service.dispose();
    }
  });

  it("refuses a removal while a live turn is building the extension, and removes it once that turn ended", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-b", title: "Build clock", status: "running" });
    h.write("clock/panel.tsx", PANEL);
    h.write("clock/manifest.json", JSON.stringify({ title: "Clock", origin: { taskId: "t-b" } }));
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      commitAll(h.workspaceDir, "chore: the clock as task B first left it");
      service.beginLiveTask("t-b");
      h.write("clock/panel.tsx", `${PANEL}\n// task B's revision`);
      await service.refresh();
      expect(await service.remove("clock")).toEqual({
        removed: false,
        committed: false,
        building: "t-b",
      });
      expect(existsSync(join(h.workspaceDir, "clock"))).toBe(true);
      await service.commitTurn("t-b", "Clock added");
      service.endLiveTask("t-b");
      expect(await service.remove("clock")).toEqual({ removed: true, committed: true });
      expect(log(h.workspaceDir)[0]).toBe("remove clock on the captain's word");
      expect(service.snapshot().extensions).toEqual([]);
    } finally {
      service.dispose();
    }
  });

  // Outside issue #318: a panel whose crewmate finished its work and waits
  // on the captain (the task still active, its session over) was refused as
  // "still being built". Only a live session building it refuses.
  it("removes a panel whose building task finished its work and waits, with no live session", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-waits", title: "Build clock", status: "completed" });
    h.write("clock/panel.tsx", PANEL);
    h.write(
      "clock/manifest.json",
      JSON.stringify({ title: "Clock", origin: { taskId: "t-waits" } }),
    );
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      commitAll(h.workspaceDir, "chore: the clock as its task left it");
      await service.refresh();
      expect(h.tasks.get("t-waits")?.status).toBe("active");
      expect(await service.remove("clock")).toMatchObject({ removed: true, committed: true });
      expect(existsSync(join(h.workspaceDir, "clock"))).toBe(false);
    } finally {
      service.dispose();
    }
  });

  it("refuses off-mode removal before the owning live builder's first save (approved manual removal plan)", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-a", title: "Build clock", status: "running" });
    h.write("clock/panel.tsx", PANEL);
    h.write("clock/manifest.json", JSON.stringify({ title: "Clock", origin: { taskId: "t-a" } }));
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      commitAll(h.workspaceDir, "chore: keep the clock from the last turn");
      await service.setEnabled(false);
      service.beginLiveTask("t-a");
      expect(await service.remove("clock")).toEqual({
        removed: false,
        committed: false,
        building: "t-a",
      });
      expect(existsSync(join(h.workspaceDir, "clock", "panel.tsx"))).toBe(true);
    } finally {
      service.dispose();
    }
  });

  // Formal verification, rule 1 (the captain's report that a panel could
  // not be removed, and outside issue #318): a removal is refused exactly
  // while a live crewmate session is building that panel, and otherwise
  // removes. Bounded over the panel's own task's states, whether its
  // session is live, another task's session, and whether the panel has
  // changes no turn has committed yet.
  describe("refuses a removal exactly while a live turn is building the panel", () => {
    const builder = ["queued", "running", "idle", "interrupted", "completed", "cancelled"] as const;
    const other = ["none", "live-idle", "live-running"] as const;
    const cases = builder.flatMap((status) =>
      [true, false].flatMap((live) =>
        other.flatMap((elsewhere) =>
          [true, false].map((changed) => ({ status, live, elsewhere, changed })),
        ),
      ),
    );
    it.each(cases)(
      "builder $status, live $live; other task $elsewhere; uncommitted changes $changed",
      async ({ status, live, elsewhere, changed }) => {
        const h = await harness();
        seedTask(h.tasks, { id: "t-a", title: "Build clock", status });
        if (elsewhere !== "none")
          seedTask(h.tasks, {
            id: "t-b",
            title: "Work elsewhere",
            status: elsewhere === "live-running" ? "running" : "idle",
          });
        h.write("clock/panel.tsx", PANEL);
        h.write(
          "clock/manifest.json",
          JSON.stringify({ title: "Clock", origin: { taskId: "t-a" } }),
        );
        const service = await PersonalExtensions.start({ ...h, watch: false });
        try {
          commitAll(h.workspaceDir, "chore: the clock as task A left it");
          if (live) service.beginLiveTask("t-a");
          if (elsewhere !== "none") service.beginLiveTask("t-b");
          if (changed) h.write("clock/panel.tsx", `${PANEL}\n// a revision no turn committed`);
          await service.refresh();
          // Typed from the rule: a live session's turn is underway only for a
          // running task. The panel's own task builds it, saved yet or not;
          // another builds it only through changes its turn's commit would take.
          const aBuilds = live && status === "running";
          const bBuilds = changed && elsewhere === "live-running";
          const answer = await service.remove("clock");
          if (aBuilds || bBuilds) {
            expect(answer).toEqual({
              removed: false,
              committed: false,
              building: aBuilds ? "t-a" : "t-b",
            });
            expect(existsSync(join(h.workspaceDir, "clock"))).toBe(true);
          } else {
            expect(answer).toEqual({ removed: true, committed: true });
            expect(existsSync(join(h.workspaceDir, "clock"))).toBe(false);
          }
        } finally {
          service.dispose();
        }
      },
    );
  });

  it("removes an extension that was never committed, with no commit to make", async () => {
    const h = await harness();
    h.write("draft/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      expect(await service.remove("draft")).toEqual({ removed: true, committed: false });
      expect(service.snapshot().extensions).toEqual([]);
    } finally {
      service.dispose();
      rmSync(join(h.workspaceDir, ".."), { recursive: true, force: true });
    }
  });
});

/**
 * A build runs apart from the rails (docs/personal-panels.md, "Built
 * apart"): while a crewmate is building an extension, the rails keep its
 * last commit - the same version, the same server module, the same store -
 * and the working files run as a draft with a store and server of their
 * own; the report's commit swaps the new version in and the draft goes.
 */
describe("PersonalExtensions builds apart from the rails", () => {
  const SERVER = (word: string) =>
    [
      'import type { ServerModule } from "@firstmate/contracts";',
      `export const actions: ServerModule["actions"] = { word: () => "${word}" };`,
      "",
    ].join("\n");

  it("keeps the rails on the last commit while a live task saves, runs the draft apart, and swaps in at the report", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-live", title: "Change the clock", status: "running" });
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      h.write("clock/panel.tsx", PANEL);
      h.write("clock/server.ts", SERVER("before"));
      h.write("clock/manifest.json", JSON.stringify({ api: 2, title: "Clock" }));
      commitAll(h.workspaceDir);
      await service.refresh();
      h.store.set("clock", "note", "the captain's");
      const before = service.snapshot().extensions[0];
      expect(before?.frame?.version).toMatch(/^[0-9a-f]{16}$/);
      expect(await service.invoke("clock", "word", null)).toEqual({ ok: true, result: "before" });

      service.beginLiveTask("t-live");
      h.write("clock/panel.tsx", `${PANEL}\n// smaller rows`);
      h.write("clock/server.ts", SERVER("after"));
      h.write("clock/manifest.json", JSON.stringify({ api: 2, title: "Clock, smaller" }));
      h.pushes.length = 0;
      await service.refresh();
      const during = service.snapshot();
      expect(during.extensions[0]).toMatchObject({
        id: "clock",
        title: "Clock",
        running: true,
        frame: before?.frame,
      });
      expect(during.drafts?.[0]).toMatchObject({ id: "clock", title: "Clock, smaller" });
      expect(during.drafts?.[0]?.frame?.version).not.toBe(before?.frame?.version);
      expect(await service.invoke("clock", "word", null)).toEqual({ ok: true, result: "before" });
      expect(await service.invoke("clock", "word", null, { draft: true })).toEqual({
        ok: true,
        result: "after",
      });
      // The draft's store starts as the panel's, and what it writes stays its own.
      expect(
        service.storeRequest({ op: "get", extensionId: "clock", key: "note", draft: true }),
      ).toEqual({ value: "the captain's" });
      service.storeRequest({
        op: "set",
        extensionId: "clock",
        key: "note",
        value: "the build's",
        draft: true,
      });
      expect(h.pushes).toContainEqual({
        channel: "inf:plugins:db",
        payload: { extensionId: "clock", key: "note", draft: true },
      });
      expect(h.store.get("clock", "note")).toBe("the captain's");

      // A save that does not compile is the draft's to show, never the rails'.
      h.write("clock/panel.tsx", "export default () => <div>");
      await service.refresh();
      expect(service.snapshot().extensions[0]).toMatchObject({ frame: before?.frame, error: null });
      expect(service.snapshot().drafts?.[0]?.error?.stage).toBe("panel");
      expect(await service.lint("clock")).toContain("compile: clock/panel.tsx");
      h.write("clock/panel.tsx", `${PANEL}\n// smaller rows`);
      await service.refresh();
      const draftVersion = service.snapshot().drafts?.[0]?.frame?.version;
      // Every push while the build went on drew the rails' panel as it was.
      const railVersions = h.pushes
        .filter((push) => push.channel === "inf:plugins:personal")
        .map((push) => (push.payload as PersonalSnapshot).extensions[0]?.frame?.version);
      expect(new Set(railVersions)).toEqual(new Set([before?.frame?.version]));

      h.pushes.length = 0;
      await service.commitTurn("t-live", "The clock rows are smaller.");
      const after = service.snapshot();
      expect(after.extensions[0]).toMatchObject({ title: "Clock, smaller", running: true });
      expect(after.extensions[0]?.frame?.version).toBe(draftVersion);
      expect(after.drafts).toBeUndefined();
      expect(await service.invoke("clock", "word", null)).toEqual({ ok: true, result: "after" });
      expect(await service.invoke("clock", "word", null, { draft: true })).toEqual({
        ok: false,
        error: '"clock" is not being built right now',
      });
      // The build's store went with it; the panel's own is as the captain left it.
      expect(h.store.get("clock", "note")).toBe("the captain's");
      expect(h.store.slices()).toEqual(["clock"]);
      expect(() =>
        service.storeRequest({
          op: "set",
          extensionId: "clock",
          key: "note",
          value: "late",
          draft: true,
        }),
      ).toThrow(/not being built/);
      const lastRail = h.pushes
        .filter((push) => push.channel === "inf:plugins:personal")
        .map((push) => (push.payload as PersonalSnapshot).extensions[0]?.frame?.version);
      expect(lastRail.at(-1)).toBe(draftVersion);
    } finally {
      service.dispose();
    }
  });

  it("puts a new panel on no rail until its first commit, and captures its draft", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-new", title: "Build a clock", status: "running" });
    const captureCalls: { panelId: string; theme: string }[] = [];
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      capture: {
        capturePanel: async (input) => {
          captureCalls.push(input);
          return { png, width: 300, height: 120 };
        },
      },
    });
    try {
      service.beginLiveTask("t-new");
      h.write("fresh/panel.tsx", PANEL);
      await service.refresh();
      expect(service.snapshot().extensions).toEqual([]);
      expect(service.snapshot().drafts?.map((draft) => [draft.id, draft.present])).toEqual([
        ["fresh", true],
      ]);
      // The capture photographs the version being built, where the window draws it.
      expect((await service.capture("fresh", "t-new")).ok).toBe(true);
      expect(captureCalls).toEqual([
        { panelId: "fresh.draft", theme: "dark" },
        { panelId: "fresh.draft", theme: "light" },
      ]);
      // "Remove it" names what is on the rails; a panel still being built is not.
      expect(await service.remove("fresh")).toEqual({ removed: false, committed: false });

      await service.commitTurn("t-new", "A clock panel.");
      expect(service.snapshot().extensions.map((e) => [e.id, e.present])).toEqual([
        ["fresh", true],
      ]);
      expect(service.snapshot().drafts).toBeUndefined();
      captureCalls.length = 0;
      expect((await service.capture("fresh", "t-new")).ok).toBe(true);
      expect(captureCalls.map((call) => call.panelId)).toEqual(["fresh", "fresh"]);
    } finally {
      service.dispose();
    }
  });

  it("keeps a build that stopped before its report apart, and lets a hand edit through", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-gone", title: "Change the clock", status: "running" });
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      h.write("clock/panel.tsx", PANEL);
      h.write("hand/panel.tsx", PANEL);
      commitAll(h.workspaceDir);
      await service.refresh();
      const committed = Object.fromEntries(
        service.snapshot().extensions.map((e) => [e.id, e.frame?.version]),
      );
      // Left by a build whose session is gone (the app restarted mid-build):
      // the files name the task, which has not finished.
      h.write("clock/panel.tsx", `${PANEL}\n// half done`);
      h.write("clock/manifest.json", JSON.stringify({ origin: { taskId: "t-gone" } }));
      // Edited by hand, with no task behind it: it hot-reloads as it always has.
      h.write("hand/panel.tsx", `${PANEL}\n// by hand`);
      await service.refresh();
      const [clock, hand] = service.snapshot().extensions;
      expect(clock).toMatchObject({ id: "clock", running: true });
      expect(clock?.frame?.version).toBe(committed.clock);
      expect(hand?.frame?.version).not.toBe(committed.hand);
      // No session, no draft: nothing reads one.
      expect(service.snapshot().drafts).toBeUndefined();

      h.tasks.close("t-gone", { status: "dropped", reason: "cancelled", actor: "host" });
      await service.refresh();
      expect(service.snapshot().extensions[0]).toMatchObject({ id: "clock", running: false });
      expect(service.snapshot().extensions[0]?.frame?.version).toBe(committed.clock);
    } finally {
      service.dispose();
    }
  });
});

/**
 * A build placed on the captain's own rail (INF-607, docs/personal-panels.md
 * "Placed on the rail"): the crewmate's `place_panel` puts its working
 * files where its last commit was, the answer is the window's own word,
 * and the capture photographs the docked panel. The window here is a stand-in
 * that answers every snapshot it is pushed the way the real one does
 * (src/renderer/src/plugins/panelMounts.ts): the app's own Activity drawn,
 * and each panel of the captain's with the state the test gives.
 */
describe("PersonalExtensions places a build on the rail", () => {
  type WindowWord = { state: PanelMountState; why: string | null; away?: RailsAway };
  const APP_ACTIVITY = {
    id: "activity",
    kind: "app",
    version: null,
    state: "drawn",
    rail: "left",
    why: null,
  } as const;
  function windowFor(word: (id: string) => WindowWord | null) {
    const mounts = new PanelMountsHolder();
    const answer = (snapshot: PersonalSnapshot) =>
      queueMicrotask(() =>
        mounts.note({
          panels: [
            APP_ACTIVITY,
            ...snapshot.extensions.flatMap((view) => {
              const said = word(view.id);
              return said
                ? [
                    {
                      id: view.id,
                      kind: "personal" as const,
                      version: view.frame?.version ?? null,
                      rail: view.placement.x,
                      ...said,
                    },
                  ]
                : [];
            }),
          ],
        }),
      );
    return { mounts, answer };
  }

  it("puts a new panel's working files on the rail, answers with the window's word, and photographs it docked", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-new", title: "Build a clock", status: "running" });
    const window = windowFor(() => ({ state: "drawn", why: null }));
    const captureCalls: string[] = [];
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      mounts: window.mounts,
      emit: (channel, payload) => {
        h.emit(channel, payload);
        if (channel === "inf:plugins:personal") window.answer(payload as PersonalSnapshot);
      },
      capture: {
        capturePanel: async (input) => {
          captureCalls.push(input.panelId);
          return { png, width: 300, height: 120 };
        },
      },
    });
    try {
      service.beginLiveTask("t-new");
      h.write("fresh/panel.tsx", PANEL);
      await service.refresh();
      expect(service.snapshot().extensions).toEqual([]);
      const draftVersion = service.snapshot().drafts?.[0]?.frame?.version;
      const before = await service.capture("fresh", "t-new");
      expect(before).toMatchObject({ ok: true, photographed: "draft" });
      expect(renderCaptureText(before)).toContain("the captain's rail does not show it yet");

      const placed = await service.place("t-new");
      expect(placed).toMatchObject({
        ok: true,
        panels: [
          {
            id: "fresh",
            placed: true,
            mount: { state: "drawn", version: draftVersion, rail: "left" },
            last: null,
          },
        ],
      });
      expect(renderPlaceText(placed)).toContain("The window says it is drawn on the left rail.");
      expect(service.snapshot().extensions).toMatchObject([
        { id: "fresh", running: true, frame: { version: draftVersion } },
      ]);
      expect(service.snapshot().drafts).toBeUndefined();
      // Nothing was committed: the report still makes the one save point.
      expect(
        execFileSync("git", ["-C", h.workspaceDir, "status", "--porcelain"], { encoding: "utf8" }),
      ).toContain("fresh/");
      captureCalls.length = 0;
      const docked = await service.capture("fresh", "t-new");
      expect(docked).toMatchObject({ ok: true, photographed: "docked" });
      expect(captureCalls).toEqual(["fresh", "fresh"]);

      // A save after placing runs apart again; the rail keeps what was placed.
      h.write("fresh/panel.tsx", `${PANEL}\n// smaller rows`);
      await service.refresh();
      expect(service.snapshot().extensions[0]?.frame?.version).toBe(draftVersion);
      const newer = service.snapshot().drafts?.[0]?.frame?.version;
      expect(newer).not.toBe(draftVersion);
      expect(await service.place("t-new", "fresh")).toMatchObject({
        ok: true,
        panels: [{ id: "fresh", placed: true, mount: { state: "drawn", version: newer } }],
      });
      expect(service.snapshot().drafts).toBeUndefined();

      await service.commitTurn("t-new", "A clock panel.");
      expect(service.snapshot().extensions[0]?.frame?.version).toBe(newer);
      expect(service.snapshot().drafts).toBeUndefined();
    } finally {
      service.dispose();
    }
  });

  it("answers the window's refusal, never photographs the app's panel holding its id, and takes the placed version back at the task's end", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-live", title: "Change my activity panel", status: "running" });
    // The captain's own panel named after the app's Activity: the one
    // refusal a rail still makes (PR #187), in the window's words.
    const why =
      'side-panel: "activity" from "personal-activity" is already registered by "firstmate"';
    const window = windowFor(() => ({ state: "refused", why }));
    const captureCalls: string[] = [];
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      mounts: window.mounts,
      emit: (channel, payload) => {
        h.emit(channel, payload);
        if (channel === "inf:plugins:personal") window.answer(payload as PersonalSnapshot);
      },
      // The rail holds the app's Activity under that id, which the window
      // would photograph if it were asked.
      capture: {
        capturePanel: async (input) => {
          captureCalls.push(input.panelId);
          return { png: Buffer.from("89504e47", "hex"), width: 300, height: 120 };
        },
      },
    });
    try {
      h.write("activity/panel.tsx", PANEL);
      commitAll(h.workspaceDir);
      await service.refresh();
      const committed = service.snapshot().extensions[0]?.frame?.version;
      service.beginLiveTask("t-live");
      h.write("activity/panel.tsx", `${PANEL}\n// smaller rows`);
      const placed = await service.place("t-live", "activity");
      expect(placed).toMatchObject({
        ok: true,
        panels: [
          { id: "activity", placed: true, mount: { kind: "personal", state: "refused", why } },
        ],
      });
      expect(renderPlaceText(placed)).toContain(`The window says it is refused: ${why}.`);
      const capture = await service.capture("activity", "t-live");
      expect(capture).toEqual({
        ok: false,
        id: "activity",
        reason: `"activity" is not on screen: refused: ${why}`,
      });
      expect(captureCalls).toEqual([]);
      expect(service.snapshot().extensions[0]?.frame?.version).not.toBe(committed);

      service.endLiveTask("t-live");
      await service.refresh();
      expect(service.snapshot().extensions[0]?.frame?.version).toBe(committed);
    } finally {
      service.dispose();
    }
  });

  it("says where a short rail put a placed panel: folded for room, or gathered into More with no picture to take", async () => {
    // INF-711: a panel the rail folded or gathered is built and on the
    // captain's rail; the crewmate hears where it sits, never "drawn".
    const h = await harness();
    seedTask(h.tasks, { id: "t-short", title: "Build a clock", status: "running" });
    let word: WindowWord = { state: "folded", why: null };
    const window = windowFor(() => word);
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      mounts: window.mounts,
      emit: (channel, payload) => {
        h.emit(channel, payload);
        if (channel === "inf:plugins:personal") window.answer(payload as PersonalSnapshot);
      },
      // The window has no box for a panel gathered into More, as for any
      // panel it does not show.
      capture: {
        capturePanel: async () =>
          word.state === "gathered"
            ? null
            : { png: Buffer.from("89504e47", "hex"), width: 300, height: 40 },
      },
    });
    try {
      service.beginLiveTask("t-short");
      h.write("fresh/panel.tsx", PANEL);
      const folded = renderPlaceText(await service.place("t-short"));
      expect(folded).toContain(
        "The window says it is on the left rail, folded to its header for room",
      );
      expect(folded).not.toContain("drawn");
      const header = await service.capture("fresh", "t-short");
      expect(header).toMatchObject({
        ok: true,
        photographed: "docked",
        window: { state: "folded" },
      });
      expect(renderCaptureText(header)).toContain("folded to its header for room");

      word = { state: "gathered", why: null };
      h.write("fresh/panel.tsx", `${PANEL}\n// smaller rows`);
      const gathered = renderPlaceText(await service.place("t-short"));
      expect(gathered).toContain(
        "The window says it is in the More row at the foot of the left rail",
      );
      const capture = await service.capture("fresh", "t-short");
      expect(capture).toMatchObject({ ok: false, id: "fresh" });
      expect(capture.ok ? "" : capture.reason).toContain(
        '"fresh" is not on screen: in the More row at the foot of the left rail',
      );
    } finally {
      service.dispose();
    }
  });

  it("says when the rails are folded away or Settings is open, beside a drawn panel's photo or its refusal", async () => {
    // INF-6925's finding 2: a placed panel's photos were refused in words
    // that also said it was drawn. With Settings open the window has no
    // rails and no box to photograph; folded away for a card, the panel
    // keeps its box and is photographed.
    const h = await harness();
    seedTask(h.tasks, { id: "t-away", title: "Build a clock", status: "running" });
    let word: WindowWord = { state: "drawn", why: null, away: "folded" };
    const window = windowFor(() => word);
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      mounts: window.mounts,
      emit: (channel, payload) => {
        h.emit(channel, payload);
        if (channel === "inf:plugins:personal") window.answer(payload as PersonalSnapshot);
      },
      capture: {
        capturePanel: async () =>
          word.away === "settings"
            ? null
            : { png: Buffer.from("89504e47", "hex"), width: 300, height: 120 },
      },
    });
    try {
      service.beginLiveTask("t-away");
      h.write("fresh/panel.tsx", PANEL);
      const folded = renderPlaceText(await service.place("t-away"));
      expect(folded).toContain(
        "The window says it is drawn on the left rail; the window has its rails folded away right now",
      );
      const photo = await service.capture("fresh", "t-away");
      expect(photo).toMatchObject({
        ok: true,
        photographed: "docked",
        window: { state: "drawn", away: "folded" },
      });
      expect(renderCaptureText(photo)).toContain(
        "The window says it is drawn on the left rail; the window has its rails folded away right now",
      );

      word = { state: "drawn", why: null, away: "settings" };
      h.write("fresh/panel.tsx", `${PANEL}\n// smaller rows`);
      await service.place("t-away");
      const refused = await service.capture("fresh", "t-away");
      expect(refused).toMatchObject({ ok: false, id: "fresh" });
      expect(refused.ok ? "" : refused.reason).toBe(
        '"fresh" is not on screen: drawn on the left rail; the captain has Settings open, where the window draws no rails, so nothing of it is on screen to photograph until they go back',
      );
    } finally {
      service.dispose();
    }
  });

  it("says the window did not answer, and refuses with nothing to place", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-quiet", title: "Build a clock", status: "running" });
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      mounts: new PanelMountsHolder(),
      placeWaitMs: 20,
    });
    try {
      service.beginLiveTask("t-quiet");
      expect(await service.place("t-quiet")).toEqual({
        ok: false,
        reason: "nothing to place: no extension has uncommitted changes. Pass id to look at one",
      });
      h.write("fresh/panel.tsx", PANEL);
      const placed = await service.place("t-quiet");
      expect(placed).toMatchObject({
        ok: true,
        panels: [{ id: "fresh", placed: true, mount: null, last: null }],
      });
      expect(renderPlaceText(placed)).toContain("The window did not answer for it");
    } finally {
      service.dispose();
    }
  });
});

describe("PersonalExtensions and the host-owned switch (Step 5)", () => {
  /**
   * Off is not a renderer trick: the core stops every server module and pushes ONE empty
   * snapshot, which is what unmounts the panels. A background task still
   * ticking, or a `server.ts` still answering, would mean the switch did
   * not take back what it promises to.
   */
  it("off unmounts everything personal in one push and stops the server modules; on brings them back", async () => {
    const h = await harness();
    h.write("prs/panel.tsx", PANEL);
    h.write("meter/manifest.json", JSON.stringify({ api: 2 }));
    h.write(
      "meter/server.ts",
      [
        "let ticks = 0;",
        "export const actions = { count: () => ticks };",
        "export const background = {",
        "  sample: { everyMs: 1000, run: async (context) => { ticks += 1; await context.db.set('ticks', ticks); } },",
        "};",
      ].join("\n"),
    );
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      expect(service.isEnabled).toBe(true);
      expect(service.snapshot().extensions.map((e) => e.id)).toEqual(["meter", "prs"]);
      await until(() => h.store.get("meter", "ticks") === 1);

      h.pushes.length = 0;
      await service.setEnabled(false);
      expect(h.pushes).toEqual([{ channel: "inf:plugins:personal", payload: { extensions: [] } }]);
      expect(service.isEnabled).toBe(false);
      expect(service.snapshot()).toEqual({ extensions: [] });
      // The server module is gone, not merely hidden: its action is
      // unreachable and its background timer is disposed with it.
      expect(await service.invoke("meter", "count", null)).toEqual({
        ok: false,
        error: '"meter" is not in the personal workspace',
      });
      const ticksWhenOff = h.store.get("meter", "ticks");
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(h.store.get("meter", "ticks")).toBe(ticksWhenOff);

      h.pushes.length = 0;
      await service.setEnabled(false);
      expect(h.pushes).toEqual([]);

      await service.setEnabled(true);
      expect(service.snapshot().extensions.map((e) => e.id)).toEqual(["meter", "prs"]);
      expect(await service.invoke("meter", "count", null)).toMatchObject({ ok: true });
    } finally {
      service.dispose();
      rmSync(join(h.workspaceDir, ".."), { recursive: true, force: true });
    }
  });

  it("a rescan that changed nothing does not push again", async () => {
    const h = await harness();
    h.write("prs/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({ ...h, watch: false });
    try {
      h.pushes.length = 0;
      await service.refresh();
      expect(h.pushes.filter((p) => p.channel === "inf:plugins:personal")).toEqual([]);
    } finally {
      service.dispose();
      rmSync(join(h.workspaceDir, ".."), { recursive: true, force: true });
    }
  });

  // docs/ui-plugins.md, "Personal extensions": a save rescans on the workspace's watch.
  it("a save on disk reloads without a manual refresh", async () => {
    const h = await harness();
    h.write("clock/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({ ...h, debounceMs: 20, pollMs: 25 });
    const versionOf = (id: string) =>
      service.snapshot().extensions.find((extension) => extension.id === id)?.frame?.version;
    try {
      const first = versionOf("clock");
      expect(first).toMatch(/^[0-9a-f]{16}$/);
      // A folder watch starts listening a moment after it returns, and a save
      // in that moment is never reported, so the save below waits until the
      // watch has shown another panel. Each poll saves that one again, further
      // apart than the debounce, so a save cannot keep putting the rescan off.
      let probe = 0;
      await vi.waitFor(
        () => {
          const shown = versionOf("probe");
          if (shown === undefined) {
            probe += 1;
            h.write("probe/panel.tsx", `${PANEL}\n// ${probe}`);
          }
          expect(shown, "the watch shows the probe panel").toBeDefined();
        },
        { timeout: 3_000, interval: 100 },
      );
      h.write("clock/panel.tsx", `${PANEL}\n// edited`);
      await vi.waitFor(
        () => {
          expect(versionOf("clock")).not.toBe(first);
        },
        { timeout: 3_000, interval: 20 },
      );
    } finally {
      service.dispose();
      rmSync(join(h.workspaceDir, ".."), { recursive: true, force: true });
    }
  });

  it("starting off runs nothing at all: no seed, no scan, no compile", async () => {
    const h = await harness();
    h.write("prs/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({ ...h, watch: false, enabled: false });
    try {
      expect(service.isEnabled).toBe(false);
      expect(service.snapshot()).toEqual({ extensions: [] });
      expect(existsSync(join(h.workspaceDir, "AGENTS.md"))).toBe(false);
      expect(existsSync(h.cacheRoot)).toBe(false);
      // The two crewmate-facing checks say why rather than answering blankly.
      expect(await service.lint("prs")).toContain("turned off right now");
      expect(await service.capture("prs", "task-1")).toMatchObject({
        ok: false,
        reason: expect.stringContaining("turned off right now"),
      });

      // The switch is the only way in, and it seeds on the way.
      await service.setEnabled(true);
      expect(service.snapshot().extensions.map((e) => e.id)).toEqual(["prs"]);
      expect(existsSync(join(h.workspaceDir, "AGENTS.md"))).toBe(true);
    } finally {
      service.dispose();
      rmSync(join(h.workspaceDir, ".."), { recursive: true, force: true });
    }
  });
});

describe("PersonalExtensions shows a runbook's panels", () => {
  // The captain's ask that runbooks can include panels (docs/runbooks.md,
  // "Panels"): a runbook that is on shows the panels its manifest lists, with
  // the grants its source allows, and they go when it is turned off.
  it("mounts an on runbook's panels under its name, lets your own panel keep its id, and mounts nothing unagreed or with code", async () => {
    const h = await harness();
    const books = join(h.workspaceDir, "..", "runbooks");
    const place = (folder: string, files: Record<string, string>) => {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(join(books, folder, file, ".."), { recursive: true });
        writeFileSync(join(books, folder, file), text);
      }
      return join(books, folder);
    };
    const reading = place("desk/reading", {
      "manifest.json": JSON.stringify({ title: "Reading", reads: ["tasks.board"] }),
      "panel.tsx": PANEL,
    });
    const coded = place("desk/coded", {
      "manifest.json": JSON.stringify({ title: "Coded" }),
      "panel.tsx": PANEL,
      "server.ts": "export default {};",
    });
    const desk = { id: "desk", name: "Reading desk" };
    type Grants = "own" | "unasked";
    type Panel = { id: string; slice: string; dir: string; runbook: typeof desk; grants: Grants };
    let panels: Panel[] = [
      { id: "desk-reading", slice: "desk:reading", dir: reading, runbook: desk, grants: "own" },
      { id: "desk-coded", slice: "desk:coded", dir: coded, runbook: desk, grants: "own" },
    ];
    const lines: string[] = [];
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      log: (line) => lines.push(line),
      installed: {
        dir: join(h.workspaceDir, "..", "plugins"),
        cacheRoot: join(h.workspaceDir, "..", "installed-cache"),
        list: () => [],
        runbooks: () => panels,
      },
    });
    try {
      const view = (id: string) => service.snapshot().extensions.find((e) => e.id === id);
      expect(view("desk-reading")).toMatchObject({
        source: "installed",
        runbook: "desk",
        by: "Reading desk",
        title: "Reading",
        reads: ["tasks.board"],
        error: null,
      });
      const version = view("desk-reading")?.frame?.version ?? "";
      expect(version).toMatch(/^[0-9a-f]{16}$/);
      // Its compiled files go to a frame through the added-panel door, as a
      // view of another Mac and the phone ask for them.
      const served = service.framePanelDir("installed", "desk-reading", version);
      expect(served && existsSync(served)).toBe(true);
      // Its saved data lives under its runbook's own slice, never its shown
      // id, and its window hears a change under the shown id.
      h.pushes.length = 0;
      service.storeRequest({ op: "set", extensionId: "desk-reading", key: "items", value: [1] });
      expect(h.store.get("desk:reading", "items")).toEqual([1]);
      expect(h.store.get("desk-reading", "items")).toBeUndefined();
      expect(h.pushes[0]?.payload).toEqual({ extensionId: "desk-reading", key: "items" });
      // The panels switch takes it back with every other panel, files included.
      await service.setEnabled(false);
      expect(service.snapshot()).toEqual({ extensions: [] });
      expect(service.framePanelDir("installed", "desk-reading", version)).toBeNull();
      await service.setEnabled(true);
      expect(view("desk-reading")?.frame?.version).toBe(version);
      expect(view("desk-coded")?.frame).toBeNull();
      expect(view("desk-coded")?.error?.message).toContain("inside a runbook");

      h.write("desk-reading/panel.tsx", PANEL);
      await service.refresh();
      await service.refresh();
      expect(view("desk-reading")).toMatchObject({ source: "yours", error: null });
      expect(view("desk-reading")?.runbook).toBeUndefined();
      expect(lines.filter((line) => line.includes("another panel has that id"))).toEqual([
        "personal: Reading desk's panel desk-reading is not shown: another panel has that id",
      ]);
      expect(service.snapshot().refused).toEqual([
        {
          id: "desk-reading",
          runbook: "desk",
          by: "Reading desk",
          why: "another panel has that id",
        },
      ]);
      rmSync(join(h.workspaceDir, "desk-reading"), { recursive: true });

      panels = [{ ...(panels[0] as Panel), grants: "unasked" }];
      await service.refresh();
      expect(service.snapshot().refused).toBeUndefined();
      expect(view("desk-reading")?.frame).toBeNull();
      expect(view("desk-reading")?.reads).toEqual([]);
      expect(view("desk-reading")?.error?.message).toContain("has not agreed to this panel");

      // Turned off, the runbook lists no panels, and they go.
      panels = [];
      await service.refresh();
      expect(service.snapshot().extensions.filter((e) => e.runbook)).toEqual([]);
    } finally {
      service.dispose();
    }
  });
});
