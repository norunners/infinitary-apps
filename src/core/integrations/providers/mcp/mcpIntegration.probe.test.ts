import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allowIntegrationReads } from "../../../../../tests/helpers/integrationApprovals";
import { integrationKeys } from "../../../../../tests/helpers/integrationKeys";
import {
  closeOpened,
  opened,
  serviceIn,
  task,
} from "../../../../../tests/helpers/mcpIntegrationHome";
import { serveSignIn } from "../../../../../tests/helpers/mcpSignInStandIn";
import { SAMPLE_NOTES, serveNotesHttp } from "../../../../../tests/helpers/mcpStandIn";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";

vi.setConfig({ testTimeout: 10_000 });

afterEach(closeOpened);

/**
 * Outside report #1379: a signed-in 2025-era server answered the version
 * probe (`server/discover`) with HTTP 200 and a JSON-RPC error carrying
 * another id, so the probe never heard its own answer. The person expects it
 * to connect the older way and keep the sign-in they just gave.
 */
describe("a signed-in MCP server whose version probe answer carries another id", () => {
  /** The reply the report describes, to the probe alone; every other request reaches the notes. */
  const answerProbe =
    (probes: string[]) =>
    (request: IncomingMessage, reply: ServerResponse): boolean => {
      if (request.method !== "POST" || request.headers["mcp-method"] !== "server/discover")
        return false;
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const probe = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id: unknown };
        probes.push(String(probe.id));
        reply.writeHead(200, { "content-type": "application/json" });
        reply.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: -32603,
            error: { code: -32603, message: "Unknown request tag" },
          }),
        );
      });
      return true;
    };

  it("connects the older way after the probe's wait and keeps its sign-in", async () => {
    const root = scratchDir("mcp-probe-");
    const secrets = integrationKeys();
    const probes: string[] = [];
    const standIn = await serveSignIn((guard) =>
      serveNotesHttp("legacy", undefined, (request, reply) =>
        guard(request, reply) ? true : answerProbe(probes)(request, reply),
      ),
    );
    let browsed: Promise<string> | undefined;
    const world = serviceIn(root, secrets.keys, {
      open: async (page) => {
        browsed = standIn.browse(page, "approve");
      },
      now: () => Date.now(),
      probeWaitMs: 500,
    });
    opened.push({
      service: world.service,
      close: () => {
        world.close();
        void standIn.close();
      },
    });

    const { id, view } = await world.service.add("mcp", { name: "Notes", runs: standIn.url }, true);
    await browsed;

    // The probe with the new key reached the server and heard only another id.
    expect(probes).toHaveLength(1);
    expect(probes[0]).not.toBe("-32603");
    expect(view.integrations.find((one) => one.id === id)).toMatchObject({
      name: "Notes",
      health: "ok",
      signIn: true,
    });
    expect(view.integrations[0]?.actions.map((action) => action.name)).toEqual([
      "list_notes",
      "get_note",
      "add_note",
      "read_resource",
    ]);
    // The sign-in stays: nothing revoked at the sign-in, its lasting key kept in Secrets.
    expect(standIn.revoked).toEqual([]);
    expect(standIn.lasting.size).toBe(1);
    expect(await secrets.entries()).toEqual([expect.objectContaining({ label: "Notes sign-in" })]);

    allowIntegrationReads(world.service);
    const listed = await world.service.call(
      task,
      "Notes",
      "list_notes",
      {},
      "To perform the task’s requested action.",
    );
    expect(listed.refused).toBeUndefined();
    expect(listed.text).toContain(`1. ${SAMPLE_NOTES[0]}`);
  });
});
