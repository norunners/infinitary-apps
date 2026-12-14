import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allowIntegrationReads } from "../../../../../tests/helpers/integrationApprovals";
import { integrationKeys } from "../../../../../tests/helpers/integrationKeys";
import {
  closeOpened,
  opened,
  serviceIn,
  task,
} from "../../../../../tests/helpers/mcpIntegrationHome";
import {
  type SignInStandIn,
  serveSignInNotes,
} from "../../../../../tests/helpers/mcpSignInStandIn";
import { SAMPLE_NOTES } from "../../../../../tests/helpers/mcpStandIn";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";

vi.setConfig({ testTimeout: 90_000 });

const standIns: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  await closeOpened();
  for (const standIn of standIns.splice(0)) await standIn.close();
});

/**
 * #748, as INF-12076 reproduced it: a granted scope of 2,048 characters still
 * works after a restart, 2,049 does not take the other servers' sign-ins with
 * it, and the three knock-ons (remove, sign another server in, remove and add
 * again) no longer drop the records that were readable.
 */

const REASON = "To perform the task’s requested action.";

async function pair(grant: string) {
  const root = scratchDir("mcp-long-scope-");
  const secrets = integrationKeys();
  const notes = await serveSignInNotes("modern");
  const wide = await serveSignInNotes("modern", { grant });
  const docs = await serveSignInNotes("modern");
  standIns.push(notes, wide, docs);
  const byIssuer = new Map<string, SignInStandIn>([
    [notes.issuer, notes],
    [wide.issuer, wide],
    [docs.issuer, docs],
  ]);
  let browsed: Promise<string> | undefined;
  const launch = () => {
    const launched = serviceIn(root, secrets.keys, {
      open: async (page) => {
        const standIn = byIssuer.get(new URL(page).origin);
        if (!standIn) throw new Error(`No stand-in for ${page}`);
        browsed = standIn.browse(page);
      },
    });
    opened.push({ service: launched.service, close: launched.close });
    return launched;
  };
  let current = launch();
  const add = async (name: string, standIn: SignInStandIn) => {
    browsed = undefined;
    const added = await current.service.add("mcp", { name, runs: standIn.url }, true);
    await browsed;
    return added.id;
  };
  const restart = async () => {
    await current.service.dispose();
    secrets.restart();
    current = launch();
    await current.binding.moveKeys();
    return current;
  };
  const list = async (name: string) => {
    allowIntegrationReads(current.service);
    const listed = await current.service.call(task, name, "list_notes", {}, REASON);
    expect(listed.refused, `${name}: ${listed.text}`).toBeUndefined();
    expect(listed.text, name).toContain(SAMPLE_NOTES[0]);
  };
  const saved = () =>
    JSON.parse(readFileSync(join(root, "mcp-sign-ins.json"), "utf8")) as {
      signIns: { id: string; scope?: string }[];
    };
  return {
    root,
    secrets,
    notes,
    wide,
    docs,
    add,
    restart,
    list,
    saved,
    service: () => current.service,
  };
}

describe("a long granted MCP scope", () => {
  it("keeps both sign-ins after a restart when the grant is 2048 characters", async () => {
    const grant = "s".repeat(2048);
    const world = await pair(grant);
    await world.add("Notes", world.notes);
    const wide = await world.add("Wide", world.wide);
    await world.restart();
    await world.list("Notes");
    await world.list("Wide");
    expect(world.saved().signIns.find((entry) => entry.id === wide)?.scope).toBe(grant);
  });

  it("keeps both sign-ins after a restart when the grant is 2049 characters", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const world = await pair("s".repeat(2049));
      await world.add("Notes", world.notes);
      const wide = await world.add("Wide", world.wide);
      await world.restart();
      await world.list("Notes");
      await world.list("Wide");
      expect(world.saved().signIns.find((entry) => entry.id === wide)?.scope).toBeUndefined();
      expect(warn.mock.calls.flat().join("\n")).not.toContain(
        "the MCP sign-ins file could not be read",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("revokes only the long-scope server when it is removed after a restart, and the other still works after the next", async () => {
    const world = await pair("s".repeat(5807));
    await world.add("Notes", world.notes);
    const wide = await world.add("Wide", world.wide);
    const lasting = [...world.wide.lasting];
    await world.restart();
    await world.service().remove(wide);
    expect(world.wide.revoked).toEqual(expect.arrayContaining(lasting));
    expect(world.notes.revoked).toEqual([]);
    expect(world.saved().signIns.map((entry) => entry.id)).toEqual(["mcp-notes"]);
    expect((await world.secrets.entries()).map((entry) => entry.label)).toEqual(["Notes sign-in"]);
    await world.restart();
    await world.list("Notes");
  });

  it("keeps the other records when another server signs in", async () => {
    const world = await pair("s".repeat(5807));
    await world.add("Notes", world.notes);
    await world.add("Wide", world.wide);
    await world.add("Docs", world.docs);
    expect(world.saved().signIns.map((entry) => entry.id)).toEqual([
      "mcp-notes",
      "mcp-wide",
      "mcp-docs",
    ]);
    expect((await world.secrets.entries()).map((entry) => entry.label).sort()).toEqual([
      "Docs sign-in",
      "Notes sign-in",
      "Wide sign-in",
    ]);
    await world.restart();
    await world.list("Notes");
    await world.list("Wide");
    await world.list("Docs");
  });

  it("keeps the other record when the long-scope server is removed and added again", async () => {
    const world = await pair("s".repeat(5807));
    await world.add("Notes", world.notes);
    const wide = await world.add("Wide", world.wide);
    await world.service().remove(wide);
    await world.add("Wide", world.wide);
    expect(
      world
        .saved()
        .signIns.map((entry) => entry.id)
        .sort(),
    ).toEqual(["mcp-notes", "mcp-wide"]);
    await world.restart();
    await world.list("Notes");
    await world.list("Wide");
  });

  it("leaves a sign-ins file that is not a list of sign-ins unchanged", async () => {
    const bodies = ["not json", "[]", '{"signIns":"no"}\n', '{"signIns":[],"extra":1}\n'];
    for (const body of bodies) {
      const world = await pair("notes:read");
      const notes = await world.add("Notes", world.notes);
      writeFileSync(join(world.root, "mcp-sign-ins.json"), body);
      const restarted = await world.restart();
      await expect(restarted.service.signInAgain(notes)).rejects.toThrow(
        m.integrationsSignInNoneAgain({ name: "Notes" }),
      );
      expect(readFileSync(join(world.root, "mcp-sign-ins.json"), "utf8"), body).toBe(body);
      await restarted.service.remove(notes);
      expect(readFileSync(join(world.root, "mcp-sign-ins.json"), "utf8"), body).toBe(body);
      await world.add("Wide", world.wide);
      expect(readFileSync(join(world.root, "mcp-sign-ins.json"), "utf8"), body).toBe(body);
      await world.restart();
      expect(readFileSync(join(world.root, "mcp-sign-ins.json"), "utf8"), body).toBe(body);
    }
  });
});
