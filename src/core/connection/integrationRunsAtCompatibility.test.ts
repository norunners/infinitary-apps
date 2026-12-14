import {
  type IntegrationsView,
  integrationsViewSchema,
  integrationViewSchema,
} from "@shared/integrations";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// Where an MCP server's row runs (`integration-runs-at`, the Integrations
// redesign's row line): a view from before reads each integration row
// strictly, so it is never answered or pushed `runsAt` and reads the row as
// before; a view naming the change reads it.
it("leaves where an MCP server runs out for a view without the change", async () => {
  const listed: IntegrationsView = {
    integrations: [
      {
        id: "mcp-notes",
        kind: "mcp",
        name: "Notes",
        account: null,
        health: "ok",
        paused: false,
        runs: "NOTES_TOKEN={secret:notes-token} node /opt/notes/server.mjs",
        runsAt: { kind: "program" },
        actions: [],
      },
      {
        id: "mcp-linear",
        kind: "mcp",
        name: "Linear",
        account: null,
        health: "ok",
        paused: false,
        runs: "https://mcp.linear.app/mcp",
        runsAt: { kind: "address", host: "mcp.linear.app" },
        actions: [],
      },
    ],
    addable: [],
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:integrations:list") return listed;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const changes = ["mcp-command-edit", "integration-sign-in-attempts"];
  const older = await connectClient(grant, { changes });
  const current = await connectClient(grant, { changes: [...changes, "integration-runs-at"] });
  const olderView = integrationsViewSchema.extend({
    integrations: z.array(integrationViewSchema.omit({ runsAt: true }).strict()),
  });
  const asOlder = {
    ...listed,
    integrations: listed.integrations.map(({ runsAt: _runsAt, ...row }) => row),
  };
  expect(olderView.parse(await older.invoke("inf:integrations:list", []))).toEqual(asOlder);
  expect(await current.invoke("inf:integrations:list", [])).toEqual(listed);
  at.events.emit("inf:integrations", listed);
  const pushed = await older.push((push) => push.channel === "inf:integrations");
  expect(olderView.parse(pushed.payload)).toEqual(asOlder);
  expect((await current.push((push) => push.channel === "inf:integrations")).payload).toEqual(
    listed,
  );
  await older.close();
  await current.close();
});
