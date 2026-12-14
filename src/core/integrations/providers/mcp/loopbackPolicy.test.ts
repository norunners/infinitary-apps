import * as m from "@shared/i18n/messages.generated";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type NotesHttpServer, serveNotesHttp } from "../../../../../tests/helpers/mcpStandIn";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { hostEnv } from "../../../hostEnv";
import { atUtilityQos } from "../../../utilityQos";
import { IntegrationsService } from "../../service";
import { IntegrationSettingsStore } from "../../store";
import { mcpIntegration } from "./mcpIntegration";

/**
 * A saved MCP server the administrator's `restrictLoopbackMcp` refuses
 * (docs/managed-policy.md; the approved enterprise controls plan's part
 * "mcp-loopback-ports"): it "stays listed, unstarted, saying why, with
 * Remove", and the key turned off starts it again. The server here is the
 * notes stand-in on 127.0.0.1, written under another name for this computer
 * that a stand-in resolver answers, which the rule refuses.
 */

vi.setConfig({ testTimeout: 10_000 });

vi.mock("../../../utilityQos", async (importOriginal) =>
  (await import("../../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const caller = { kind: "task", taskId: "task-1" } as const;
const opened: { close: () => Promise<unknown> }[] = [];

afterEach(async () => {
  for (const one of opened.splice(0)) await one.close();
});

async function heldSetup() {
  const http = await serveNotesHttp("modern");
  const port = new URL(http.url).port;
  let restrict = false;
  let changed = 0;
  // Every request resolves the name again, so this counts what reached the server.
  let reached = 0;
  const binding = mcpIntegration({
    root: scratchDir("mcp-loopback-policy"),
    env: () => hostEnv(),
    belowUi: (file, args) => atUtilityQos(file, args),
    cwd: () => process.cwd(),
    version: "0.0.0-test",
    changed: () => {
      changed += 1;
    },
    resolve: async (hostname) => {
      if (hostname !== "notes.box.test") throw new Error(`no answer for ${hostname}`);
      reached += 1;
      return ["127.0.0.1"];
    },
    restrictLoopback: () => restrict,
  });
  opened.push({
    close: async () => {
      await binding.close?.();
      await http.close();
    },
  });
  const { add } = binding;
  if (!add) throw new Error("the MCP binding adds servers from Settings");
  return {
    binding,
    add,
    http: http as NotesHttpServer,
    runs: `http://notes.box.test:${port}/mcp`,
    turn: async (on: boolean) => {
      restrict = on;
      await binding.policyChanged();
    },
    reached: () => reached,
    changed: () => changed,
  };
}

describe("a saved MCP server the loopback policy refuses", () => {
  it("stays listed with the reason, is refused before any request, and starts again when the key turns off", async () => {
    const setup = await heldSetup();
    const id = await setup.add({ name: "Notes", runs: setup.runs });
    expect(setup.binding.connections()).toMatchObject([{ id, health: "ok" }]);
    expect(setup.binding.connections()[0]).not.toHaveProperty("held");

    const before = setup.changed();
    await setup.turn(true);
    expect(setup.changed()).toBeGreaterThan(before);
    expect(setup.binding.connections()).toMatchObject([
      { id, health: "ok", held: "loopback-policy" },
    ]);
    const sent = setup.reached();
    await expect(setup.binding.call(id, "list_notes", {}, caller)).rejects.toThrow(
      m.integrationsMcpLoopbackRule(),
    );
    // Check again reaches nothing either.
    await setup.binding.check(id);
    expect(setup.reached()).toBe(sent);
    // Its health is the server's, untouched by the hold.
    expect(setup.binding.connections()).toMatchObject([{ id, health: "ok" }]);

    await setup.turn(false);
    expect(setup.binding.connections()[0]).not.toHaveProperty("held");
    const answer = await setup.binding.call(id, "list_notes", {}, caller);
    expect(answer.refused).toBeUndefined();
    expect(setup.reached()).toBeGreaterThan(sent);

    await setup.turn(true);
    await setup.binding.remove(id);
    expect(setup.binding.connections()).toEqual([]);
  });

  it("refuses such an address as it is added, before any request", async () => {
    const setup = await heldSetup();
    await setup.turn(true);
    await expect(setup.add({ name: "Notes", runs: setup.runs })).rejects.toThrow(
      m.integrationsMcpLoopbackRule(),
    );
    // The add resolved the name once to read its class, and sent nothing.
    expect(setup.reached()).toBe(1);
    expect(setup.binding.connections()).toEqual([]);
  });

  it("tells the first mate and crew that the server is held, and why, before any call", async () => {
    const setup = await heldSetup();
    const service = new IntegrationsService({
      bindings: [setup.binding],
      store: new IntegrationSettingsStore(scratchDir("mcp-loopback-roster")),
    });
    await setup.add({ name: "Notes", runs: setup.runs });
    expect(service.rosterLine()).toBe("Notes");

    await setup.turn(true);
    const why =
      "held by the administrator's policy, which allows an MCP server on this computer only at localhost or 127.0.0.1 with a port from 1024 to 65535; the captain removes it in Settings → Integrations";
    expect(service.rosterLine()).toBe(`Notes (${why})`);
    expect(service.roster()).toContainEqual(
      expect.objectContaining({ name: "Notes", held: "loopback-policy", heldWhy: why }),
    );
    expect(service.show("Notes")).toMatchObject({ held: "loopback-policy", heldWhy: why });
  });
});
