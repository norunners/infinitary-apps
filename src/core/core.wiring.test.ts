import { X509Certificate } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { ACTIONS } from "@shared/actions";
import { parsePairingLink } from "@shared/devices";
import type { FeedLine } from "@shared/feed";
import { providerLabel } from "@shared/modelSlots";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mockModelsJson } from "../../tests/e2e/mockModels";
import { type MockProviderServer, startMockProvider } from "../../tests/e2e/mockProvider";
import { latestContext } from "../../tests/e2e/providerRequest";
import { fakeHost, quotaFixture, waitFor } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { interruptedJobNote } from "./bootRecovery";
import { createKeyIdentity } from "./devices/identity";
import { DevicePairing } from "./devices/pairing";
import { ForgeSignInStore } from "./forge/signIns";
import { type Core, startCore } from "./index";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { openDatabase } from "./storage/db";
import { JobStore } from "./storage/jobStore";
import { FIRSTMATE_USAGE_TASK_ID, UsageStore } from "./storage/usageStore";
import { seedTask } from "./tasks/seedTask";
import { TaskService } from "./tasks/taskService";

// The core boots real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * What the app wiring (`src/core/services.ts`) answers with logic of its
 * own, held through the whole booted core before the wiring is split into
 * its owners (INF-2625's plan): the boot notes for background jobs the last
 * run left, the open changes and projects read from every signed-in forge,
 * the names Usage gives what it counts, the first mate's quota line, and the
 * core's stop taking the presentation pass with it.
 * Each is read the way the window or the first mate reads it, so the same
 * cases hold whichever module the logic moves to.
 */

function forgeStandIn(): Promise<{ server: Server; url: string; gitlabFails: { now: boolean } }> {
  const gitlabFails = { now: false };
  const json = (response: ServerResponse, status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const path = request.url ?? "";
    if (request.method === "POST" && path === "/github/graphql") {
      json(response, 200, {
        data: {
          viewer: {
            pullRequests: {
              nodes: [
                {
                  repository: { nameWithOwner: "acme/older" },
                  number: 7,
                  title: "Older pull request",
                  url: "https://github.com/acme/older/pull/7",
                  isDraft: false,
                  updatedAt: "2026-10-01T00:00:00Z",
                  commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
                },
                {
                  repository: { nameWithOwner: "acme/newest" },
                  number: 9,
                  title: "Newest pull request",
                  url: "https://github.com/acme/newest/pull/9",
                  isDraft: true,
                  updatedAt: "2026-10-03T00:00:00Z",
                  commits: { nodes: [] },
                },
              ],
            },
          },
        },
      });
      return;
    }
    if (request.method === "GET" && path.startsWith("/github/user/repos")) {
      json(response, 200, [
        {
          full_name: "acme/newest",
          clone_url: "https://github.com/acme/newest.git",
          html_url: "https://github.com/acme/newest",
          updated_at: "2026-10-03T00:00:00Z",
          private: true,
        },
      ]);
      return;
    }
    if (gitlabFails.now && path.startsWith("/gitlab/")) {
      json(response, 500, { message: "down" });
      return;
    }
    if (request.method === "GET" && path.startsWith("/gitlab/merge_requests?")) {
      json(response, 200, [
        {
          iid: 4,
          project_id: 11,
          title: "Middle merge request",
          web_url: "https://gitlab.com/group/middle/-/merge_requests/4",
          updated_at: "2026-10-02T00:00:00Z",
          references: { full: "group/middle!4" },
        },
      ]);
      return;
    }
    if (request.method === "GET" && path === "/gitlab/projects/11/merge_requests/4") {
      json(response, 200, { iid: 4, project_id: 11, head_pipeline: { status: "failed" } });
      return;
    }
    json(response, 404, { message: `no stand-in for ${request.method} ${path}` });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${port}`, gitlabFails });
    });
  });
}

describe("the app wiring's own answers, through the booted core", () => {
  const CUSTOM_PROVIDER = "fm-custom-0123456789abcdef";
  const LONG_COMMAND = `pnpm vitest run ${"src/core/a-long-path/".repeat(6)}`;
  let userDataDir: string;
  let quotaDir: string;
  let core: Core;
  let mock: MockProviderServer;
  let forge: Awaited<ReturnType<typeof forgeStandIn>>;
  let forgeStore: ForgeSignInStore;

  beforeAll(async () => {
    process.env.PI_OFFLINE = "1";
    userDataDir = scratchDir("infinitary-core-wiring-");
    // What the last run left: a job its quit stopped, and one still running
    // when it ended without its quit; a task that owns the second; and
    // usage recorded on models of three kinds of provider.
    const db = openDatabase(userDataDir);
    seedTask(new TaskService({ db }), {
      id: "build-task",
      title: "Speed up the build",
      status: "completed",
    });
    const jobs = new JobStore(db);
    jobs.keep({ id: "job-1", ownerId: "firstmate", command: "pnpm dev", startedAt: 1 });
    jobs.markStopped("job-1", "firstmate", 3);
    jobs.keep({ id: "job-2", ownerId: "build-task", command: LONG_COMMAND, startedAt: 2 });
    const usage = new UsageStore(db);
    for (const provider of [CUSTOM_PROVIDER, "anthropic", "nobody-knows"])
      usage.record({
        taskId: FIRSTMATE_USAGE_TASK_ID,
        model: { provider, id: `${provider}-model` },
        usage: { input: 10, output: 5 },
        at: Date.now(),
      });
    db.close();
    quotaDir = quotaFixture("infinitary-core-wiring-quota-", [
      {
        provider: "codex",
        label: "Codex",
        accountLabel: "work",
        status: "ok",
        stale: false,
        windows: [{ id: "weekly", label: "weekly", percentRemaining: 62 }],
      },
      {
        provider: "claude",
        label: "Claude",
        status: "ok",
        stale: false,
        windows: [{ id: "weekly", label: "weekly", percentRemaining: 40.4 }],
      },
      {
        provider: "gemini",
        label: "Gemini",
        status: "error",
        stale: false,
        windows: [{ id: "weekly", label: "weekly", percentRemaining: 90 }],
      },
    ]);
    forge = await forgeStandIn();
    process.env.INFINITARY_GITHUB_API_URL = `${forge.url}/github`;
    process.env.INFINITARY_GITLAB_API_URL = `${forge.url}/gitlab`;
    mock = await startMockProvider();
    mkdirSync(join(userDataDir, "auth"), { recursive: true, mode: 0o700 });
    writeFileSync(join(userDataDir, "auth", "models.json"), mockModelsJson(mock.port));
    core = await startCore(fakeHost(userDataDir).host);
    forgeStore = new ForgeSignInStore(core.paths.forgesDir);
  }, 120_000);

  afterAll(async () => {
    await core?.dispose();
    await core?.services.workspace.poolSettled();
    await core?.services.workspace.deletionsSettled();
    await catalogRefreshesSettled();
    await mock?.close();
    await new Promise((resolve) => forge?.server.close(resolve));
    delete process.env.INFINITARY_GITHUB_API_URL;
    delete process.env.INFINITARY_GITLAB_API_URL;
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
    rmSync(userDataDir, { recursive: true, force: true });
    rmSync(quotaDir, { recursive: true, force: true });
  }, 30_000);

  it("says once at boot which background job the last quit stopped, and which it may have left running", async () => {
    const notes = ((await core.dispatch("inf:feed:recent", [])) as FeedLine[]).filter((line) =>
      line.text.includes("background job"),
    );
    const key = core.services.tasks.get("build-task")?.key;
    // Both notes land in the same moment, so the feed's order between them says nothing.
    const said = notes
      .map((line) => ({ text: line.text, taskKey: line.taskKey ?? null }))
      .sort((a, b) => a.text.localeCompare(b.text));
    // The words are bootRecovery.test.ts's; this holds that the wiring says each
    // stranded job once, under its task's title and on its task's record.
    const titleOf = (id: string) => (id === "build-task" ? "Speed up the build" : undefined);
    const note = (job: Parameters<typeof interruptedJobNote>[0]) =>
      interruptedJobNote(job, titleOf).text;
    expect(said).toEqual([
      {
        text: note({ ownerId: "build-task", command: LONG_COMMAND, interrupted: "crash" }),
        taskKey: key,
      },
      {
        text: note({ ownerId: "firstmate", command: "pnpm dev", interrupted: "quit" }),
        taskKey: null,
      },
    ]);
  });

  it("lists open changes from every signed-in GitHub and GitLab host newest first, and says when a host could not be read", async () => {
    expect(await core.dispatch("inf:forges:changes", [])).toEqual({
      signedIn: false,
      reachable: true,
      changes: [],
    });
    for (const host of ["github.com", "gitlab.com"])
      forgeStore.write(host, {
        token: "disposable-forge-sign-in",
        scopes: [],
        login: "fixture",
        createdAt: 1,
      });
    const read = await core.dispatch("inf:forges:changes", []);
    expect(read.signedIn).toBe(true);
    expect(read.reachable).toBe(true);
    expect(read.changes.map((row) => [row.host, row.label, row.project, row.checks])).toEqual([
      ["github.com", "#9", "acme/newest", "none"],
      ["gitlab.com", "!4", "group/middle", "failed"],
      ["github.com", "#7", "acme/older", "passed"],
    ]);

    forge.gitlabFails.now = true;
    const partial = await core.dispatch("inf:forges:changes", []);
    forge.gitlabFails.now = false;
    expect(partial.reachable).toBe(false);
    expect(partial.changes.map((row) => row.label)).toEqual(["#9", "#7"]);
  });

  it("lists a signed-in host's projects and refuses a host the app does not know", async () => {
    forgeStore.write("github.com", {
      token: "disposable-forge-sign-in",
      scopes: [],
      login: "fixture",
      createdAt: 1,
    });
    expect(
      (await core.dispatch("inf:forges:projects", ["github.com"])).map((row) => row.fullName),
    ).toEqual(["acme/newest"]);
    await expect(core.dispatch("inf:forges:projects", ["git.example.org"])).rejects.toThrow(
      "This app does not know that project host yet. Ask your first mate to add it.",
    );
  });

  it("names each model's provider in Usage as Settings does: a custom API's by its kind, any other by its name", async () => {
    const summary = await core.dispatch("inf:usage:summary", [{ period: "all", scope: "all" }]);
    // The first mate's own turns on the stand-in model may add a row of their own.
    const seeded = new Set<string | null>([CUSTOM_PROVIDER, "anthropic", "nobody-knows"]);
    const names = Object.fromEntries(
      summary.models
        .filter((model) => seeded.has(model.provider))
        .map((model) => [model.provider, [model.providerName, model.name]]),
    );
    expect(names).toEqual({
      [CUSTOM_PROVIDER]: ["Custom API", `${CUSTOM_PROVIDER}-model`],
      anthropic: [providerLabel("anthropic"), "anthropic-model"],
      "nobody-knows": ["nobody-knows", "nobody-knows-model"],
    });
  });

  // The turn-end stalls recorded in 0.8.16-alpha.135: a crewmate's turn end read every active
  // task's posture to send the crew counts, twice, and the presentation pass after it read them
  // all again. A crew change asks for that pass, whose counts are the ones that go out.
  it("sends a crew change's counts from the presentation pass and reads none where the change happens", async () => {
    // The boot hands the job the last run left running to its task, which starts a turn and ends
    // it idle. That start moves the crew counts too, so it must be over before they are read here:
    // otherwise it lands inside the pass's wait (PRESENTATION_WAIT_MS) and the pass counts it.
    await waitFor(() => core.services.tasks.get("build-task")?.activity === "idle", 10_000);
    const counts: unknown[] = [];
    const stop = core.events.subscribe((channel, payload) => {
      if (channel === "inf:event" && (payload as { type?: string }).type === "crew_counts")
        counts.push(payload);
    });
    // The planned task adds one to the open work.
    const before = core.services.supervisor.facts.crewCounts();
    const read = vi.spyOn(core.services.supervisor.facts, "crewCounts");
    try {
      seedTask(core.services.tasks, {
        id: "planned-task",
        title: "Plan the release",
        status: "queued",
      });
      core.services.supervisor.facts.broadcastCrewCounts();
      expect(counts).toEqual([]);
      await waitFor(() => counts.length > 0);
      await new Promise((resolve) => setImmediate(resolve));
      expect(counts).toEqual([{ type: "crew_counts", ...before, queued: before.queued + 1 }]);
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
      stop();
    }
  }, 15_000);

  it("tells the first mate each readable account's quota left in one line", async () => {
    const before = mock.requestBodies().length;
    await core.dispatch("inf:converse", ["hello there, all well?"]);
    let quota: unknown;
    await waitFor(() => {
      quota = mock
        .requestBodies()
        .slice(before)
        // What the model holds on that request: a fact goes again only when it changed.
        .map((body) => (latestContext(body) as Record<string, unknown> | undefined)?.quota)
        .find((line) => line !== undefined);
      return quota !== undefined && !core.services.firstmate.isBusy();
    }, 60_000);
    expect(quota).toBe("codex/work 62%; claude 40%");
  }, 120_000);

  // INF-6043's change 4: a user pressed Add it on the first mate's card, the add was refused,
  // and the first mate never heard. Its card's click and the add it opens are wired here, so the
  // first mate hears the refusal's own words on its next request. A Windows PC adds no computer
  // by its address: its card makes a link instead.
  it.skipIf(process.platform === "win32")(
    "tells the first mate how the add its card began ended, in the refusal's own words",
    async () => {
      const address = "sam@mini.local";
      // The card the first mate's app_change puts up, from the catalog line's own offer.
      const offer = ACTIONS["device-invite"].offer?.(
        { how: "address", address, name: "Mac mini" },
        undefined,
        { platform: process.platform },
      );
      if (!offer || !("arrival" in offer)) throw new Error("No card offered.");
      const cardId = core.services.supervisor.addFirstmateCard({
        id: core.services.supervisor.cards.offerCardId(offer.cardId),
        title: offer.title,
        body: offer.paragraphs.map((text) => `<p>${text}</p>`).join(""),
        actions: [
          {
            id: "open",
            label: offer.label,
            default: true,
            effect: { kind: "open", target: "devices", ...offer.arrival },
          },
          { id: "not-now", label: offer.decline, declines: true },
        ],
      });
      const chosen = await core.dispatch("inf:cards:act", [cardId, "open", "chrome"]);
      expect(chosen.effect).toMatchObject({ kind: "open", target: "devices", add: address });
      const before = mock.requestBodies().length;
      // The copy a test runs cannot send itself, so the add Settings -> Devices runs is refused.
      const refused = await core
        .dispatch("inf:devices:add", [address])
        .catch((error: unknown) => error as Error);
      const lines = String((refused as Error).message).split("\n");
      expect(lines).toHaveLength(2);
      let heard: string | undefined;
      await waitFor(() => {
        heard = mock
          .requestBodies()
          .slice(before)
          .find((body) => body.includes(`to add the computer at ${address}, and it was not added`));
        return heard !== undefined && !core.services.firstmate.isBusy();
      }, 60_000);
      for (const line of lines) expect(heard).toContain(JSON.stringify(`"${line}"`).slice(1, -1));
    },
    120_000,
  );
});

describe("the core's stop", () => {
  // The bug this guards: the core's stop left the presentation pass live, so a write landing
  // after a quit - a background job's exit, or a closed task's temporary-folder sweep finishing,
  // whose note is written below - ran a pass whose timing line reached a test worker that had
  // already closed, and failed that test file with every test passed.
  it("runs no timed pass for a task written after the core stopped", async () => {
    process.env.PI_OFFLINE = "1";
    const userDataDir = scratchDir("infinitary-core-stop-");
    const quotaDir = quotaFixture("infinitary-core-stop-quota-");
    const db = openDatabase(userDataDir);
    seedTask(new TaskService({ db }), {
      id: "closed-task",
      title: "Speed up the build",
      status: "completed",
    });
    db.close();
    const stopped = await startCore(fakeHost(userDataDir).host);
    const info = vi.spyOn(console, "info");
    try {
      await stopped.dispose();
      await new Promise((resolve) => setImmediate(resolve));
      info.mockClear();
      const reason = "its computer is out of reach";
      stopped.services.tasks.note("closed-task", `temporary files kept: ${reason}`, {
        news: false,
        data: { tempPending: reason },
      });
      await new Promise((resolve) => setImmediate(resolve));
      // Every pass the host times prints one `[ticker]` line (tests/e2e/main-thread-freeze.spec.ts reads them).
      const passes = info.mock.calls
        .map(([line]) => String(line))
        .filter((line) => line.startsWith("[ticker] "));
      expect(passes).toEqual([]);
    } finally {
      info.mockRestore();
      await stopped.services.workspace.poolSettled();
      await stopped.services.workspace.deletionsSettled();
      await catalogRefreshesSettled();
      delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
      rmSync(userDataDir, { recursive: true, force: true });
      rmSync(quotaDir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("stopping a copy outside the row", () => {
  // The #341 plan: "A listed computer keeps at least one of control, take work or can run.
  // Turning off the last one asks to remove it." Stopping a copy outside the row, as the
  // first mate's or a panel's copy-stop does, holds the same rule (docs/devices.md, "What a
  // computer can do").
  it("keeps the copy of a computer whose copy is its last switch on, and says to remove it instead", async () => {
    const userData = scratchDir("infinitary-core-copy-last-");
    const seeded = new DevicePairing({
      dir: join(userData, "devices"),
      onProblem: () => {},
      interfaces: () => ({}),
      ownUid: 501,
    });
    const key = createKeyIdentity("Build box");
    const joined = seeded.claim(
      {
        code: parsePairingLink(seeded.invite({ kind: "work" }).link).code,
        kind: "work",
        name: "Build box",
        user: { name: "builder", uid: 502 },
      },
      {
        headers: {},
        socket: {
          remoteAddress: "192.168.1.30",
          getPeerX509Certificate: () => new X509Certificate(key.cert),
        },
      } as unknown as IncomingMessage,
    );
    if (!joined.ok) throw new Error(joined.reason);
    const id = joined.grant.deviceId;
    // Its Can run is on and Can take work off: its copy is its last switch on.
    writeFileSync(
      join(userData, "devices", "standbys.json"),
      `${JSON.stringify({ version: 1, standbys: [{ deviceId: id, copyAt: null }], dropping: [] })}\n`,
    );
    expect(seeded.setAbility(id, "work", false)).toEqual({ ok: true });
    seeded.dispose();
    const movable = await startCore(fakeHost(userData).host, { onHomeMoved: () => {} });
    try {
      expect(await movable.dispatch("inf:standby:name", [id, false])).toEqual({
        ok: false,
        text: "Build box would have nothing left to do, so it keeps its copy. Remove it instead.",
      });
      const listed = await movable.dispatch("inf:standby:list", []);
      expect(listed.standbys.map((one: { deviceId: string }) => one.deviceId)).toEqual([id]);
    } finally {
      await movable.dispose();
    }
  }, 60_000);
});
