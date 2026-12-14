import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { integrationLines } from "@shared/integrationActions";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allowIntegrationReads } from "../../../../../tests/helpers/integrationApprovals";
import { integrationKeys } from "../../../../../tests/helpers/integrationKeys";
import {
  closeOpened,
  opened,
  STAND_IN,
  serve,
  serviceIn,
  task,
} from "../../../../../tests/helpers/mcpIntegrationHome";
import {
  NOTES_KEY_VARIABLE,
  publishNotes,
  SAMPLE_NOTES,
  type StandInEra,
  serveNotesHttp,
} from "../../../../../tests/helpers/mcpStandIn";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { IntegrationSettingsStore } from "../../index";
import { McpServerStore } from "./store";

vi.setConfig({ testTimeout: 10_000 });

// This file chains stand-in server starts and is not about the utility-QoS
// clamp, so what the binding spawns runs at this run's own priority
// (tests/helpers/unclampedQos.ts).
vi.mock("../../../utilityQos", async (importOriginal) =>
  (await import("../../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

afterEach(closeOpened);

// INF-3984, from INF-785 (the captain: "secrets used to access the external
// data should be handled by the planned secret management capability"): a
// server's key moves into Secrets and its line keeps only a reference; the
// program still gets it as it starts. The captain on INF-3984's review: "when
// a user puts a value into the mcp server config, that's their consent for it
// to be used whenever the mcp server is needed", so no start asks; and PATH
// stays on the line, since it decides which program runs.
describe("an MCP server's key", () => {
  /** A key a notes service might hand out, which the stand-in server checks. */
  const KEY = "nk_live_4Fq9sT2vXw8LmC3pRb7Y";

  /** A keyed notes book, and the program that serves it as a person writes it. */
  function keyedNotes(root: string, era: StandInEra): string {
    const file = join(root, "notes.json");
    publishNotes(file, { notes: [...SAMPLE_NOTES], key: KEY });
    return `'${process.execPath}' '${STAND_IN}' stdio ${era} '${file}'`;
  }

  describe.each(["legacy", "modern"] as const)("in the %s era", (era) => {
    it("goes into Secrets as the server is added, and reaches its program at each start with no question", async () => {
      const root = scratchDir("mcp-keys-");
      const secrets = integrationKeys();
      const { service, close } = serviceIn(root, secrets.keys);
      opened.push({ service, close });
      const program = keyedNotes(root, era);

      const { id } = await service.add("mcp", {
        name: "Notes",
        runs: `${NOTES_KEY_VARIABLE}=${KEY} ${program}`,
      });
      const [entry, ...others] = await secrets.entries();
      expect(others).toEqual([]);
      expect(entry).toMatchObject({
        label: `Notes: ${NOTES_KEY_VARIABLE}`,
        discoverable: false,
        forProgram: true,
      });
      const row = () => service.view().integrations.find((one) => one.id === id);
      expect(row()).toMatchObject({
        health: "ok",
        runs: `${NOTES_KEY_VARIABLE}={secret:${entry?.ref}} ${program}`,
      });
      expect(readFileSync(join(root, "mcp.json"), "utf8")).not.toContain(KEY);

      await service.check(id);
      expect(row()?.health).toBe("ok");
      allowIntegrationReads(service);
      const listed = await service.call(task, "Notes", "list_notes", {}, "Read the notes.");
      expect(listed.text).toContain(`1. ${SAMPLE_NOTES[0]}`);
      expect(secrets.cards).toEqual([]);
      const { rules, history } = await secrets.keys.view();
      expect(rules).toEqual([]);
      // What happened marks each start as covered by the key given with it.
      expect(history.length).toBeGreaterThanOrEqual(2);
      for (const use of history)
        expect(use).toMatchObject({ state: "completed", given: true, secrets: [entry?.ref] });

      await service.remove(id);
      expect(await secrets.entries()).toEqual([]);
    });
  });

  it("keeps a local server’s key on a command edit and refuses an approval for the old program", async () => {
    const root = scratchDir("mcp-command-edit-");
    const secrets = integrationKeys();
    const { service, tasks, close } = serviceIn(root, secrets.keys);
    opened.push({ service, close });
    const program = keyedNotes(root, "modern");
    const { id } = await service.add("mcp", {
      name: "Notes",
      runs: `${NOTES_KEY_VARIABLE}=${KEY} ${program}`,
    });
    const [entry] = await secrets.entries();
    const nextFile = join(root, "studio-notes.json");
    const nextNote = "Order the frames before Friday's installation";
    publishNotes(nextFile, { notes: [nextNote], key: KEY });
    const updated = `'${process.execPath}' '${STAND_IN}' stdio modern '${nextFile}'`;
    service.setRule(
      id,
      "list_notes",
      true,
      service.view().integrations.find((row) => row.id === id)?.runsRevision,
    );
    service.configure(id, { actions: { get_note: false } });
    await service.call(task, "Notes", "add_note", { text: "Call the framer" }, "Keep a reminder.");
    const ask = tasks.get(task.taskId)?.delivery?.writeAsks?.[0];
    if (!ask) throw new Error("The old program’s write must wait for approval.");

    const baseline = service.view();
    const [, queued] = integrationLines["integration-settings"].toRequest(
      { id, changes: { runs: program } },
      baseline,
    ) as [string, { runs: string; expected: string }];
    const reference = new IntegrationSettingsStore(root).connections()[id]?.ref;
    const blocked = join(root, `action-approvals.json.${process.pid}.tmp`);
    mkdirSync(blocked);
    const view = await service
      .editRuns(id, updated, baseline.integrations[0]?.runsRevision)
      .finally(() => rmdirSync(blocked));
    // Older builds check this saved reference before honoring a held approval.
    expect(new IntegrationSettingsStore(root).connections()[id]?.ref).not.toBe(reference);
    await expect(service.editRuns(id, queued.runs, queued.expected)).rejects.toThrow();
    expect(service.view()).toEqual(view);
    expect(view.integrations).toHaveLength(1);
    expect(view.integrations[0]).toMatchObject({
      id,
      runs: `${NOTES_KEY_VARIABLE}={secret:${entry?.ref}} ${updated}`,
      actions: expect.arrayContaining([
        expect.objectContaining({ name: "list_notes", rule: "ask" }),
        expect.objectContaining({ name: "get_note", enabled: false }),
      ]),
    });
    expect((await secrets.entries()).map(({ ref }) => ref)).toEqual([entry?.ref]);
    expect((await service.sendAsk(task.taskId, ask.id)).outcome).toMatchObject({ kind: "refused" });
    const store = new IntegrationSettingsStore(root);
    const grants = store.approvals();
    expect(() => service.setRule(id, "list_notes", true, queued.expected)).toThrow(
      "Reopen the Integrations tab",
    );
    expect(() => service.setRule(id, "list_notes", true)).toThrow(
      "Update the app showing Settings",
    );
    expect(store.approvals()).toEqual(grants);
    service.setRule(
      id,
      "list_notes",
      true,
      service.view().integrations.find((row) => row.id === id)?.runsRevision,
    );
    expect((await service.call(task, "Notes", "list_notes", {}, "Read the new book.")).text).toBe(
      `1. ${nextNote}`,
    );
  });

  it("leaves the current command and keys in place if the replacement cannot start", async () => {
    const root = scratchDir("mcp-command-refusal-");
    const secrets = integrationKeys();
    const { service, close } = serviceIn(root, secrets.keys);
    opened.push({ service, close });
    const program = keyedNotes(root, "modern");
    const { id } = await service.add("mcp", {
      name: "Notes",
      runs: `${NOTES_KEY_VARIABLE}=${KEY} ${program}`,
    });
    service.setRule(
      id,
      "list_notes",
      true,
      service.view().integrations.find((row) => row.id === id)?.runsRevision,
    );
    const before = service.view().integrations[0];
    const [entry] = await secrets.entries();
    await expect(
      service.editRuns(id, `${NOTES_KEY_VARIABLE}='expired key' ${program}`),
    ).rejects.toThrow();
    expect(service.view().integrations[0]).toEqual(before);
    expect((await secrets.entries()).map(({ ref }) => ref)).toEqual([entry?.ref]);
    expect(
      (await service.call(task, "Notes", "list_notes", {}, "Read the original book.")).text,
    ).toContain(SAMPLE_NOTES[0]);
  });

  it("returns a receipt instead of a whole list when the saved command cannot refresh", async () => {
    const root = scratchDir("mcp-command-refresh-");
    let blockRefresh = false;
    const blocked = join(root, "refresh-output");
    mkdirSync(blocked);
    const { service, close } = serviceIn(root, undefined, undefined, {
      push: () => {
        if (blockRefresh) writeFileSync(blocked, "refresh");
      },
    });
    const other = await serveNotesHttp("modern");
    opened.push({ service, http: other, close });
    const original = await serve("modern", "stdio", root);
    const { id } = await service.add("mcp", { name: "Notes", runs: original.runs });
    await service.add("mcp", { name: "Shared notes", runs: other.url });
    const before = service.view();
    const nextFile = join(root, "installation-notes.json");
    publishNotes(nextFile, { notes: ["Order frames for the installation"] });
    const runs = `'${process.execPath}' '${STAND_IN}' stdio modern '${nextFile}'`;
    blockRefresh = true;
    const result = await service.editRuns(id, runs);
    expect(result).toEqual({
      integrations: [],
      addable: [],
      refreshPending: {
        id,
        name: "Notes",
        revision: service.view().integrations.find((row) => row.id === id)?.runsRevision,
      },
    });
    expect(new McpServerStore(root).read()?.find((row) => row.id === id)?.runs).toBe(runs);
    const line = integrationLines["integration-settings"];
    expect(line.trailOf([id, { runs }], result, before)).toEqual({ id: "Notes" });
    expect(line.answers(result)).toEqual({
      saved: true,
      integration: { id, name: "Notes" },
      refreshPending: true,
    });
  });

  it("does not defer grant invalidation for an action that disappears on a live connection", async () => {
    const root = scratchDir("mcp-live-grant-cleanup-");
    const { service, close } = serviceIn(root);
    const action = "installation_notes";
    let names = [action];
    const http = await serveNotesHttp("modern", () => names);
    opened.push({ service, http, close });
    const { id } = await service.add("mcp", { name: "Notes", runs: http.url });
    service.setRule(id, action, true);
    const blocked = join(root, `action-approvals.json.${process.pid}.tmp`);
    mkdirSync(blocked);
    names = [];
    try {
      await expect(service.check(id)).rejects.toMatchObject({ code: "EISDIR" });
    } finally {
      rmdirSync(blocked);
    }
    expect(service.view().integrations[0]?.actions.some((tool) => tool.name === action)).toBe(
      false,
    );
    names = [action];
    await service.check(id);
    expect(service.view().integrations[0]?.actions.find((tool) => tool.name === action)?.rule).toBe(
      "ask",
    );
  });

  it("keeps the original grant when the replacement's command file cannot be written", async () => {
    const root = scratchDir("mcp-command-save-");
    const { service, close } = serviceIn(root);
    opened.push({ service, close });
    const original = await serve("modern", "stdio", root);
    const { id } = await service.add("mcp", { name: "Notes", runs: original.runs });
    service.setRule(
      id,
      "list_notes",
      true,
      service.view().integrations.find((row) => row.id === id)?.runsRevision,
    );
    const before = service.view().integrations[0];
    const nextFile = join(root, "installation-notes.json");
    publishNotes(nextFile, { notes: ["Order the frames for the installation"] });
    const updated = `'${process.execPath}' '${STAND_IN}' stdio modern '${nextFile}'`;
    const blocked = join(root, `mcp.json.${process.pid}.tmp`);
    mkdirSync(blocked);
    try {
      await expect(service.editRuns(id, updated)).rejects.toThrow();
    } finally {
      rmdirSync(blocked);
    }
    expect(service.view().integrations[0]).toEqual(before);
    expect(
      (await service.call(task, "Notes", "list_notes", {}, "Read the original book.")).text,
    ).toContain(SAMPLE_NOTES[0]);
  });

  it("recovers approvals on restart only for the verified original MCP command", async () => {
    const root = scratchDir("mcp-command-restart-");
    const original = serviceIn(root);
    opened.push(original);
    const { runs } = await serve("modern", "stdio", root);
    const { id } = await original.service.add("mcp", { name: "Notes", runs });
    const revision = original.service.view().integrations[0]?.runsRevision;
    original.service.setRule(id, "list_notes", true, revision);
    const commandFile = join(root, "mcp.json");
    const oldCommand = readFileSync(commandFile);
    const store = new IntegrationSettingsStore(root);
    const oldGrants = store.approvals();
    const write = IntegrationSettingsStore.prototype.writeConnections;
    let witness = store.commandRecovery();
    let commandAtRotation: Buffer | undefined;
    const record = vi.spyOn(IntegrationSettingsStore.prototype, "writeConnections");
    record.mockImplementation(function (this: IntegrationSettingsStore, refs) {
      witness = this.commandRecovery();
      commandAtRotation = readFileSync(commandFile);
      write.call(this, refs);
    });
    const nextFile = join(root, "installation-notes.json");
    publishNotes(nextFile, { notes: ["Order the frames for the installation"] });
    const replacement = `'${process.execPath}' '${STAND_IN}' stdio modern '${nextFile}'`;
    await original.service.editRuns(id, replacement, revision).finally(() => record.mockRestore());
    await original.service.dispose();
    const rotated = store.connections();
    const newCommand = readFileSync(commandFile);
    const pending = witness[id];
    expect(commandAtRotation).toEqual(oldCommand);
    expect(pending?.rotated).toBe(rotated[id]?.ref);
    if (!pending) throw new Error("The rotation needs a saved recovery record.");
    const blocked = join(root, `command-recovery.json.${process.pid}.tmp`);
    for (const [command, expectedRuns, proof, rule] of [
      [oldCommand, runs, pending, "allow"],
      [newCommand, replacement, pending, "ask"],
      [oldCommand, runs, { ...pending, rotated: pending.before }, "ask"],
    ] as const) {
      writeFileSync(commandFile, command);
      store.writeConnections(rotated);
      store.writeApprovals(oldGrants);
      store.writeCommandRecovery({ [id]: proof });
      const restarted = serviceIn(root);
      opened.push(restarted);
      mkdirSync(blocked);
      try {
        const row = restarted.service.view().integrations.find((entry) => entry.id === id);
        expect(row?.runs).toBe(expectedRuns);
        expect(row?.actions.find((action) => action.name === "list_notes")?.rule).toBe(rule);
      } finally {
        rmdirSync(blocked);
      }
      restarted.service.view();
      expect(store.commandRecovery()).toEqual({});
    }
  });

  // INF-3984's review: every value on a line moves, not only the first.
  it("moves with every other value on its line, the last word for a name written twice", async () => {
    const root = scratchDir("mcp-keys-");
    const secrets = integrationKeys();
    const { service, close } = serviceIn(root, secrets.keys);
    opened.push({ service, close });
    const program = keyedNotes(root, "modern");
    // An expired key the person wrote over later in the line, as a shell reads it.
    const expired = "nk_live_9Rt2Lp8Vx4Qm1Kc7Wb3D";

    const { id } = await service.add("mcp", {
      name: "Notes",
      runs: `${NOTES_KEY_VARIABLE}=${expired} NOTES_ACCOUNT=acct_6Rw1Hn9Tb4Kx ${NOTES_KEY_VARIABLE}=${KEY} ${program}`,
    });
    const entries = await secrets.entries();
    const refOf = (variable: string) =>
      entries.find((entry) => entry.label === `Notes: ${variable}`)?.ref;
    expect(entries.map((entry) => entry.label).sort()).toEqual([
      "Notes: NOTES_ACCOUNT",
      `Notes: ${NOTES_KEY_VARIABLE}`,
    ]);
    const line = `NOTES_ACCOUNT={secret:${refOf("NOTES_ACCOUNT")}} ${NOTES_KEY_VARIABLE}={secret:${refOf(NOTES_KEY_VARIABLE)}} ${program}`;
    // Connected only if the program got the later key: the stand-in refuses the expired one.
    expect(service.view().integrations.find((one) => one.id === id)).toMatchObject({
      health: "ok",
      runs: line,
    });
    const saved = readFileSync(join(root, "mcp.json"), "utf8");
    expect(JSON.parse(saved).servers[0].runs).toBe(line);
    for (const value of [KEY, expired, "acct_6Rw1Hn9Tb4Kx"]) expect(saved).not.toContain(value);
    expect(secrets.cards).toEqual([]);
  });

  // The captain on INF-3984's review: "Keep PATH on the line as a setting that never moves".
  it("leaves PATH on the line, where the program is found and runs with it", async () => {
    const root = scratchDir("mcp-keys-");
    const secrets = integrationKeys();
    const { service, close } = serviceIn(root, secrets.keys);
    opened.push({ service, close });
    // A server a package runner starts, found only on the PATH the line names.
    const book = join(root, "notes.json");
    publishNotes(book, { notes: [...SAMPLE_NOTES], key: KEY });
    const tools = scratchDir("mcp-path-");
    writeFileSync(
      join(tools, "npx"),
      `#!/bin/sh\n[ "$1" = -y ] && [ "$2" = notes-server ] || exit 1\nexec '${process.execPath}' '${STAND_IN}' stdio modern '${book}'\n`,
      { mode: 0o755 },
    );
    const path = `PATH=${tools}:/usr/bin:/bin`;

    const { id } = await service.add("mcp", {
      name: "Notes",
      runs: `${path} ${NOTES_KEY_VARIABLE}=${KEY} npx -y notes-server`,
    });
    const [entry, ...others] = await secrets.entries();
    expect(others).toEqual([]);
    expect(entry?.label).toBe(`Notes: ${NOTES_KEY_VARIABLE}`);
    const line = `${path} ${NOTES_KEY_VARIABLE}={secret:${entry?.ref}} npx -y notes-server`;
    expect(service.view().integrations.find((one) => one.id === id)).toMatchObject({
      health: "ok",
      runs: line,
    });
    expect(JSON.parse(readFileSync(join(root, "mcp.json"), "utf8")).servers[0].runs).toBe(line);
    await service.check(id);
    expect(service.view().integrations.find((one) => one.id === id)?.health).toBe("ok");
  });

  // A line names only keys kept for its own server, so a typed reference to
  // another server's key never reaches a program with no question.
  it("is never named by another server's line", async () => {
    const root = scratchDir("mcp-keys-");
    const secrets = integrationKeys();
    const { service, close } = serviceIn(root, secrets.keys);
    opened.push({ service, close });
    const program = keyedNotes(root, "modern");
    await service.add("mcp", { name: "Notes", runs: `${NOTES_KEY_VARIABLE}=${KEY} ${program}` });
    const [entry] = await secrets.entries();

    await expect(
      service.add("mcp", {
        name: "Copy",
        runs: `${NOTES_KEY_VARIABLE}={secret:${entry?.ref}} ${program}`,
      }),
    ).rejects.toThrow(
      "Runs names a key kept in Secrets: write the key itself, and Infinitary keeps it in Secrets for this server.",
    );
    expect(service.view().integrations.map((one) => one.name)).toEqual(["Notes"]);
    expect((await secrets.keys.view()).history.map((use) => use.secrets)).toEqual([[entry?.ref]]);
  });

  it("moves from an earlier version's line into Secrets once", async () => {
    const root = scratchDir("mcp-keys-");
    const program = keyedNotes(root, "modern");
    new McpServerStore(root).write([
      {
        id: "mcp-notes",
        name: "Notes",
        runs: `${NOTES_KEY_VARIABLE}=${KEY} ${program}`,
        health: "ok",
        tools: [],
        resources: [],
        subscribe: false,
      },
    ]);
    const secrets = integrationKeys();
    // An addition the app quit during kept its key before its line was saved.
    await secrets.keys.keepHidden({
      label: "Notes: NOTES_KEY",
      value: Buffer.from(KEY),
      forProgram: true,
    });
    const { service, binding, close } = serviceIn(root, secrets.keys);
    opened.push({ service, close });

    await binding.moveKeys();
    await binding.moveKeys();
    const [entry, ...others] = await secrets.entries();
    expect(others).toEqual([]);
    expect(entry).toMatchObject({ discoverable: false, forProgram: true });
    expect(service.view().integrations[0]?.runs).toBe(
      `${NOTES_KEY_VARIABLE}={secret:${entry?.ref}} ${program}`,
    );
    expect(readFileSync(join(root, "mcp.json"), "utf8")).not.toContain(KEY);

    await service.check("mcp-notes");
    expect(service.view().integrations[0]?.health).toBe("ok");
    expect(secrets.cards).toEqual([]);
  });

  // INF-3984's review: a list the app cannot read whole never makes a key
  // look unused, or switching back to an older build would forget them all.
  it("is kept at launch while the saved list cannot be read whole", async () => {
    const root = scratchDir("mcp-keys-");
    const program = keyedNotes(root, "modern");
    const secrets = integrationKeys();
    const ref = await secrets.keys.keepHidden({
      label: "Notes: NOTES_KEY",
      value: Buffer.from(KEY),
      forProgram: true,
    });
    const saved = {
      id: "mcp-notes",
      name: "Notes",
      runs: `${NOTES_KEY_VARIABLE}={secret:${ref}} ${program}`,
      health: "ok",
      tools: [],
      resources: [],
      subscribe: false,
    };
    const files = {
      "a newer build's file, saving a field this build does not know": JSON.stringify({
        servers: [{ ...saved, folder: root }],
      }),
      "a file cut short": JSON.stringify({ servers: [saved] }).slice(0, 80),
      "a line left with an open quote": JSON.stringify({
        servers: [{ ...saved, runs: `${saved.runs} '--notes` }],
      }),
    };
    for (const [kind, text] of Object.entries(files)) {
      writeFileSync(join(root, "mcp.json"), text);
      const { binding, close } = serviceIn(root, secrets.keys);
      // The review of INF-5409: a file that cannot be read whole may hold servers, so it counts as set up.
      expect(binding.saved?.(), kind).toBe(true);
      await binding.moveKeys();
      close();
      expect(await secrets.entries(), kind).toMatchObject([{ ref, forProgram: true }]);
    }
  });

  it("stays on the line where Secrets is not offered, and a reference cannot start there", async () => {
    const root = scratchDir("mcp-keys-");
    const program = keyedNotes(root, "modern");
    // A line saved where Secrets is offered, in a data folder brought here.
    new McpServerStore(root).write([
      {
        id: "mcp-kept-notes",
        name: "Kept notes",
        runs: `${NOTES_KEY_VARIABLE}={secret:kept-notes-key} ${program}`,
        health: "ok",
        tools: [
          { tool: "list_notes", action: "list_notes", readOnly: true, schema: { type: "object" } },
        ],
        resources: [],
        subscribe: false,
      },
    ]);
    const { service, close } = serviceIn(root);
    opened.push({ service, close });
    const runs = `${NOTES_KEY_VARIABLE}=${KEY} ${program}`;
    const { id } = await service.add("mcp", { name: "Notes", runs });
    expect(service.view().integrations.find((one) => one.id === id)).toMatchObject({
      runs,
      health: "ok",
    });
    allowIntegrationReads(service);
    const refused = await service.call(task, "Kept notes", "list_notes", {}, "Read the notes.");
    expect(refused.text).toContain(
      "Kept notes keeps its keys in Secrets, which this computer does not offer, so it cannot start here.",
    );
  });
});
