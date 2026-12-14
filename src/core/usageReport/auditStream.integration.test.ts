import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROTOCOL_VERSION } from "@shared/ipc";
import type { TaskBrowserFact } from "@shared/taskBrowser";
import type { IntegrationAllowance, IntegrationAsk } from "@shared/writeAsk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  type Arrived,
  closeCollectors,
  collector,
  managedSettings,
  records,
  until,
} from "../../../tests/helpers/otlpCollector";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { ComputerBrowsers } from "../helper/browsers";
import type { IntegrationBinding } from "../integrations/binding";
import { IntegrationsService } from "../integrations/service";
import { IntegrationSettingsStore } from "../integrations/store";
import { PlacedBrowsers } from "../placed/placedBrowsers";
import { createOrgTelemetry } from "./createOrgTelemetry";
import type { OrgTelemetry } from "./orgTelemetry";

/**
 * The audit stream (docs/audit-stream.md): each top-level page the crew's
 * browser opens or is refused, each download's start and end, and each
 * integration call reach the organization's managed collector as log
 * records in Claude Code's event shape, never while the captain holds the
 * browser, with whole addresses and inputs only where the managed setup
 * turns on a tool's details. The collectors are real local HTTP servers and
 * the managed settings stand-in files the Claude SDK's own resolver reads;
 * the browser is the stand-in host (tests/helpers/taskBrowserStandIn.ts),
 * whose two engines the task browser audit journey and the Chrome engine's
 * test drive for real.
 */

// Each case waits for a real collector, well under a second; 20 s covers a slow runner.
vi.setConfig({ testTimeout: 20_000 });

const started: OrgTelemetry[] = [];
const opened: ComputerBrowsers[] = [];
beforeEach(() => {
  vi.stubEnv("HOME", scratchDir("audit-home-"));
  vi.stubEnv("CLAUDE_CONFIG_DIR", "");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const browsers of opened.splice(0)) browsers.closeAll();
  for (const telemetry of started.splice(0)) {
    telemetry.stop();
    await telemetry.spool.running()?.catch(() => undefined);
  }
  await closeCollectors();
});

/** Each computer's name and the account the app runs under on it. */
const NAMES = {
  home: { name: "design-mac", account: "ada" },
  work: { name: "build-pc-7", account: "runner" },
} as const;

/**
 * One computer's organization signals, as `homeOrgTelemetry` and the work
 * mode make them. The home keeps task t1's record (key ACME-12, served
 * through Claude); a computer that runs work keeps only the key, as the
 * home's open names it (`SessionHost.taskKeyOf`). Task t2 (ACME-20) stands
 * for one whose open gave that computer no key, as an older computer keeps none.
 */
async function telemetryOn(computer: "home" | "work", settings: string) {
  const { telemetry } = createOrgTelemetry({
    dataDir: scratchDir(`audit-${computer}-`),
    version: "0.8.17",
    computer,
    lastRunEndedUnexpectedly: false,
    policy: () => ({ sources: [], effective: {} }) as never,
    roleOf: (owner) => (owner === "firstmate" ? "firstmate" : "crewmate"),
    workKindOf: () => null,
    taskKeyOf: (owner) =>
      owner === "t1" ? "ACME-12" : computer === "home" && owner === "t2" ? "ACME-20" : null,
    harnessOf: (owner) => (computer === "home" && owner === "t1" ? "claude" : undefined),
    names: NAMES[computer],
    managedSettings: settings,
    log: () => {},
  });
  started.push(telemetry);
  await telemetry.start();
  return telemetry;
}

const AUDIT_NAMES = new Set([
  "infinitary.browser.page",
  "infinitary.browser.download",
  "infinitary.integration.call",
]);
const auditsIn = (arrived: readonly Arrived[]) =>
  records(arrived).filter((r) => AUDIT_NAMES.has(String(r.name)));

/** The audit records a collector took, once `count` have arrived. */
async function audits(
  telemetry: OrgTelemetry,
  arrived: readonly Arrived[],
  count: number,
): Promise<Record<string, unknown>[]> {
  await telemetry.flush();
  await until(() => auditsIn(arrived).length >= count, `${count} audit records`);
  return auditsIn(arrived);
}

/** A download the host saves where the core says, ended as `completed`. */
function hostSaves(page: FakePage, url: string, name: string, content: string): string {
  const target = page.opened.onDownload({ url, name, bytes: content.length });
  if (!target) throw new Error("the core refused the download");
  writeFileSync(target.path, content);
  target.done({ state: "completed", bytes: content.length });
  return target.path;
}

const STATEMENT = "%PDF-1.7\nStatement for October 2026\n";
const STATEMENT_URL =
  "https://bank.example.com/statements/2026-10.pdf?access_token=ya29.a0AfH6SMBx3kq9ZpQ7rT2vW8yN4mL1cD5eF6gH7jK";
const sha256Of = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

describe("the crew's browser on the audit stream", () => {
  it("sends each page and download the crewmate's browser opens, keys hidden, and nothing while the captain holds it", async () => {
    const org = await collector();
    const telemetry = await telemetryOn(
      "home",
      managedSettings(org.url, { OTEL_LOG_TOOL_DETAILS: "1" }),
    );
    const h = harness({ audit: (task, body) => telemetry.audit(task, body) });
    const browser = h.browsers.forTask("t1");

    await browser.navigate({ url: "http://localhost:5173/statements" });
    const page = h.pages[0] as FakePage;
    // A link the page follows, and an address the browser refuses, both top-level.
    await page.load("https://bank.example.com/statements?month=10");
    await page.load("http://169.254.169.254/latest/meta-data/");
    // An address the crewmate's command may not open is refused before any page loads.
    await browser.navigate({ url: "file:///etc/passwd" });
    const statement = hostSaves(page, STATEMENT_URL, "2026-10.pdf", STATEMENT);

    const handle = { session: h.browsers.session, generation: 1 };
    expect(await h.browsers.takeControl("t1", handle)).toEqual({ ok: true });
    await page.load("https://bank.example.com/settings/password");
    hostSaves(
      page,
      "https://bank.example.com/tax/form-1099.pdf",
      "form-1099.pdf",
      "%PDF-1.7 Form 1099",
    );
    expect(await h.browsers.returnControl("t1", handle)).toEqual({ ok: true });
    await page.load("https://bank.example.com/statements?month=11");

    const arrived = await audits(telemetry, org.arrived, 7);
    const signed = "https://bank.example.com/statements/2026-10.pdf?[redacted credential]";
    // A download's end waits for its file's hash, so it may arrive after a later page.
    const rows = arrived.map((r) => [
      r.name,
      r["url.full"],
      r["browser.outcome"] ?? r["download.phase"],
    ]);
    expect(rows).toHaveLength(7);
    expect(rows).toEqual(
      expect.arrayContaining([
        ["infinitary.browser.page", "http://localhost:5173/statements", "opened"],
        ["infinitary.browser.page", "https://bank.example.com/statements?month=10", "opened"],
        ["infinitary.browser.page", "http://169.254.169.254/latest/meta-data/", "refused"],
        ["infinitary.browser.page", "file:///etc/passwd", "refused"],
        ["infinitary.browser.download", signed, "start"],
        ["infinitary.browser.download", signed, "end"],
        ["infinitary.browser.page", "https://bank.example.com/statements?month=11", "opened"],
      ]),
    );
    const ended = arrived.find((r) => r["download.phase"] === "end");
    expect(ended).toMatchObject({
      "event.name": "browser.download",
      "url.domain": "bank.example.com",
      "file.name": "2026-10.pdf",
      "file.size": String(STATEMENT.length),
      "file.hash.sha256": sha256Of(statement),
      "download.outcome": "completed",
      "infinitary.task.id": "t1",
      "infinitary.task.key": "ACME-12",
      "infinitary.role": "crewmate",
      "infinitary.harness": "claude",
      "infinitary.computer": "home",
      "host.name": "design-mac",
      "user.name": "ada",
    });
    // Nothing the captain opened or downloaded while holding the browser, and
    // no key. The payload's audit IDs, hashes and timestamps are hex or decimal
    // digits, so each marker holds a letter none of them can, or a random ID
    // or clock reading would match it by chance.
    const sent = JSON.stringify(org.arrived);
    expect(sent).not.toContain("password");
    expect(sent).not.toContain("form-1099");
    expect(sent).not.toContain("ya29.");
  });

  it("sends only sites where the managed setup keeps a tool's details off", async () => {
    const org = await collector();
    const telemetry = await telemetryOn("home", managedSettings(org.url));
    const h = harness({ audit: (task, body) => telemetry.audit(task, body) });
    await h.browsers.forTask("t1").navigate({ url: "http://localhost:5173/statements?month=10" });
    hostSaves(h.pages[0] as FakePage, STATEMENT_URL, "2026-10.pdf", STATEMENT);

    const arrived = await audits(telemetry, org.arrived, 3);
    expect(arrived.map((r) => [r.name, r["url.domain"], r["file.name"]])).toEqual([
      ["infinitary.browser.page", "localhost", undefined],
      ["infinitary.browser.download", "bank.example.com", undefined],
      ["infinitary.browser.download", "bank.example.com", undefined],
    ]);
    for (const record of arrived) expect(record).not.toHaveProperty("url.full");
    const sent = JSON.stringify(org.arrived);
    expect(sent).not.toContain("2026-10.pdf");
    expect(sent).not.toContain("month=10");
    expect(sent).not.toContain("/statements");
  });

  it("keeps nothing where the managed setup sends no logs", async () => {
    const org = await collector();
    const telemetry = await telemetryOn(
      "home",
      managedSettings(org.url, { OTEL_LOGS_EXPORTER: "none", OTEL_LOG_TOOL_DETAILS: "1" }),
    );
    const h = harness({ audit: (task, body) => telemetry.audit(task, body) });
    await h.browsers.forTask("t1").navigate({ url: "http://localhost:5173/" });
    await telemetry.flush();
    expect(telemetry.auditAddress()).toBeUndefined();
    expect(records(org.arrived)).toEqual([]);
  });
});

/** A notes server with a read and an outward change, as an MCP connection lists them. */
function notesService(audit: ConstructorParameters<typeof IntegrationsService>[0]["audit"]) {
  const actions = [
    {
      name: "list_notes",
      label: "List notes",
      effect: "reads" as const,
      description: "Lists every note with its number.",
      input: z.strictObject({}),
    },
    {
      name: "add_note",
      label: "Add a note",
      effect: "changes" as const,
      description: "Adds a note to the end of the list.",
      input: z.strictObject({ text: z.string(), api_key: z.string().optional() }),
    },
    {
      name: "file_note",
      label: "File a note",
      effect: "changes" as const,
      description: "Files a note in one folder.",
      input: z.strictObject({ folder: z.string(), text: z.string() }),
      // A folder is a place Always allow here can keep.
      scope: (input: unknown) => {
        const folder = (input as { folder: string }).folder;
        return { key: folder, words: `the ${folder} folder` };
      },
    },
    {
      name: "share_note",
      label: "Share a note",
      effect: "sends" as const,
      description: "Shares a note with someone, after Notes asks its owner.",
      input: z.strictObject({ text: z.string(), to: z.string() }),
    },
  ];
  const binding: IntegrationBinding = {
    kind: "mcp",
    connections: () => [{ id: "mcp-notes", name: "Notes", account: "sam", health: "ok", actions }],
    check: async () => {},
    remove: () => {},
    call: async () => ({ text: "1. Water the ferns" }),
    asksItself: { name: "Notes", effects: ["sends"] },
  };
  const kept = new Map<string, IntegrationAsk>();
  const allowed = new Map<string, IntegrationAllowance[]>();
  const service = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(scratchDir("audit-integrations-")),
    ...(audit ? { audit } : {}),
    asks: {
      keep: (_taskId, ask) => {
        kept.set(ask.id, ask);
      },
      present: () => {},
      take: (_taskId, id) => {
        const ask = kept.get(id);
        if (!ask || ask.sentAt !== undefined) return { refused: "already taken or absent" };
        ask.sentAt = Date.now();
        return { ask };
      },
      record: () => {},
      allow: (taskId, allowance) => {
        allowed.set(taskId, [...(allowed.get(taskId) ?? []), allowance]);
      },
      allowances: (taskId) => allowed.get(taskId) ?? [],
    },
  });
  return { service, latest: () => [...kept.values()].at(-1) as IntegrationAsk };
}

describe("integration calls on the audit stream", () => {
  it("sends each call with what let it run and how it ended, its input only where the setup allows a tool's details", async () => {
    for (const details of [true, false]) {
      const org = await collector();
      const telemetry = await telemetryOn(
        "home",
        managedSettings(org.url, details ? { OTEL_LOG_TOOL_DETAILS: "1" } : {}),
      );
      const { service, latest } = notesService((caller, call) =>
        telemetry.audit(caller.kind === "task" ? caller.taskId : "firstmate", call),
      );
      const task = service.forTask("t1");
      const input = {
        text: "Water the ferns",
        api_key: "sk-live-4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c",
      };
      const why = "The captain asked for a reminder";
      // Asks first: the captain's Only this time runs it.
      await task.call("Notes", "add_note", input, undefined, why);
      await service.sendAsk("t1", latest().id, "once");
      // Allow for this task runs it and lets the task's next call run with no card.
      await task.call("Notes", "add_note", { text: "Buy soil" }, undefined, why);
      await service.sendAsk("t1", latest().id, "task");
      await task.call("Notes", "add_note", { text: "Repot the fig" }, undefined, why);
      // Always allow here keeps one folder: the next call there runs with no card.
      await task.call("Notes", "file_note", { folder: "garden", text: "Mulch" }, undefined, why);
      await service.sendAsk("t1", latest().id, "always");
      await task.call("Notes", "file_note", { folder: "garden", text: "Prune" }, undefined, why);
      // Notes asks its owner itself, so the app raises no card; every call to it carries a reason.
      await task.call("Notes", "share_note", { text: "Prune", to: "ada" }, undefined, why);
      // Always allowed: it runs with no card.
      service.setRule("mcp-notes", "list_notes", true);
      await task.call("Notes", "list_notes", {}, undefined, why);

      const arrived = await audits(telemetry, org.arrived, 10);
      expect(
        arrived.map((r) => [
          r["integration.action"],
          r["integration.approval"],
          r["integration.outcome"],
        ]),
      ).toEqual([
        ["add_note", "none", "asked"],
        ["add_note", "captain-once", "ran"],
        ["add_note", "none", "asked"],
        ["add_note", "captain-task", "ran"],
        ["add_note", "task", "ran"],
        ["file_note", "none", "asked"],
        ["file_note", "captain-always", "ran"],
        ["file_note", "place", "ran"],
        ["share_note", "place-asks", "ran"],
        ["list_notes", "always", "ran"],
      ]);
      expect(arrived[1]).toMatchObject({
        "event.name": "integration.call",
        "integration.kind": "mcp",
        "integration.connection": "Notes",
        "integration.effect": "changes",
        "integration.caller": "task",
        "infinitary.task.key": "ACME-12",
      });
      const sent = JSON.stringify(org.arrived);
      expect(sent).not.toContain("sk-live-4f9a8b7c");
      if (details) expect(arrived[1]?.["integration.input"]).toContain("Water the ferns");
      else {
        for (const record of arrived) expect(record).not.toHaveProperty("integration.input");
        expect(sent).not.toContain("Water the ferns");
      }
      telemetry.stop();
      await closeCollectors();
    }
  });
});

describe("a computer that runs work", () => {
  /**
   * A real ComputerBrowsers there answering a real PlacedBrowsers at the
   * home, each with its own organization signals, the home listing the
   * contract changes `changes` names.
   */
  async function computers(options: {
    workSettings: string;
    homeSettings: string;
    changes: readonly string[];
  }) {
    const work = await telemetryOn("work", options.workSettings);
    const homeTelemetry = await telemetryOn("home", options.homeSettings);
    let computer: ComputerBrowsers | undefined;
    const home = new PlacedBrowsers({
      devices: {
        ask: async (_device, channel, args) => computer?.answer(channel, args),
        onWorkDevice: () => () => {},
        version: () => ({
          contract: PROTOCOL_VERSION,
          takesWork: true,
          changes: [...options.changes],
        }),
      },
      deviceOf: () => "work",
      nameOf: () => "Work computer",
      note: () => {},
      onChange: () => {},
      onReturned: () => {},
      onAudit: (crossed) =>
        homeTelemetry.auditFrom(crossed.event, crossed.computer, crossed.sentTo),
      log: () => {},
    });
    const folders = scratchDir("audit-work-");
    computer = await ComputerBrowsers.open({
      host: { open: async (input) => new FakePage(input) },
      spawner: {
        spawn: () => {
          throw new Error("No command runs on this computer here.");
        },
      },
      binDir: join(folders, "bin"),
      version: "9.9.9-test",
      keysDir: join(folders, "task-channel"),
      evidenceDir: (task) => join(folders, task, "evidence"),
      taskFolder: (task) => join(folders, task),
      heldTasks: () => ["t1"],
      tell: async (channel, args) => {
        if (channel !== "inf:work:browser") return;
        const [{ task, fact, unstarted }] = args as [
          { task: string; fact: TaskBrowserFact | null; unstarted?: true },
        ];
        home.heardFact("work", task, fact, unstarted);
      },
      ask: async (channel, args) => {
        if (channel !== "inf:work:browser-event") return;
        const [{ task, event }] = args as [
          { task: string; event: Parameters<PlacedBrowsers["heardEvent"]>[2] },
        ];
        home.heardEvent("work", task, event);
      },
      homeChanges: () => options.changes,
      audit: work,
      log: () => {},
    });
    opened.push(computer);
    return { computer, work, homeTelemetry };
  }

  it("sends its own events with the task's key to its own collector and crosses each to the home's, which adds the harness", async () => {
    const own = await collector();
    const homeCollector = await collector();
    const { computer, work, homeTelemetry } = await computers({
      workSettings: managedSettings(own.url),
      homeSettings: managedSettings(homeCollector.url, { OTEL_LOG_TOOL_DETAILS: "1" }),
      changes: ["audit-events"],
    });
    await computer.browsers.forTask("t1").navigate({ url: "http://localhost:5173/build" });

    const [there] = await audits(work, own.arrived, 1);
    expect(there).toMatchObject({
      name: "infinitary.browser.page",
      "url.domain": "localhost",
      "infinitary.task.id": "t1",
      "infinitary.task.key": "ACME-12",
      "infinitary.computer": "work",
      "host.name": "build-pc-7",
      "user.name": "runner",
    });
    // Its own setup keeps a tool's details off.
    expect(there).not.toHaveProperty("url.full");

    const [crossed] = await audits(homeTelemetry, homeCollector.arrived, 1);
    expect(crossed).toMatchObject({
      name: "infinitary.browser.page",
      "url.full": "http://localhost:5173/build",
      "infinitary.task.key": "ACME-12",
      "infinitary.harness": "claude",
      "infinitary.computer": "work",
      "host.name": "build-pc-7",
      "user.name": "runner",
      "infinitary.audit.id": there?.["infinitary.audit.id"],
    });
  });

  // docs/audit-stream.md: the home keys each crossed event from its own
  // record, even one whose computer had no key from the home's open.
  it("keys at the home a crossed event for a task the computer had no key for", async () => {
    const own = await collector();
    const homeCollector = await collector();
    const { computer, work, homeTelemetry } = await computers({
      workSettings: managedSettings(own.url),
      homeSettings: managedSettings(homeCollector.url),
      changes: ["audit-events"],
    });
    await computer.browsers.forTask("t2").navigate({ url: "http://localhost:5173/" });

    const [there] = await audits(work, own.arrived, 1);
    expect(there).toMatchObject({ "infinitary.task.id": "t2" });
    expect(there).not.toHaveProperty("infinitary.task.key");
    const [crossed] = await audits(homeTelemetry, homeCollector.arrived, 1);
    expect(crossed).toMatchObject({
      "infinitary.task.id": "t2",
      "infinitary.task.key": "ACME-20",
      "infinitary.audit.id": there?.["infinitary.audit.id"],
    });
  });

  it("sends each event once, with the task's key, to a collector both computers share, and nothing to a home that predates the stream", async () => {
    const shared = await collector();
    const both = await computers({
      workSettings: managedSettings(shared.url),
      homeSettings: managedSettings(shared.url),
      changes: ["audit-events"],
    });
    await both.computer.browsers.forTask("t1").navigate({ url: "http://localhost:5173/" });
    await audits(both.work, shared.arrived, 1);
    await both.homeTelemetry.flush();
    await both.work.flush();
    expect(auditsIn(shared.arrived)).toEqual([
      expect.objectContaining({ "infinitary.task.key": "ACME-12", "host.name": "build-pc-7" }),
    ]);

    const own = await collector();
    const older = await collector();
    const before = await computers({
      workSettings: managedSettings(own.url),
      homeSettings: managedSettings(older.url),
      changes: [],
    });
    await before.computer.browsers.forTask("t1").navigate({ url: "http://localhost:5173/" });
    await audits(before.work, own.arrived, 1);
    await before.homeTelemetry.flush();
    expect(auditsIn(older.arrived)).toEqual([]);
  });
});
