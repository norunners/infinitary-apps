import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allowIntegrationReads } from "../../../../../tests/helpers/integrationApprovals";
import {
  closeOpened,
  opened,
  STAND_IN,
  serviceIn,
  task,
} from "../../../../../tests/helpers/mcpIntegrationHome";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";

/**
 * Outside report #1171 on a real Windows computer (docs/integrations.md,
 * "MCP servers"): a stand-in notes server is added through the integrations
 * service, as Settings' Connect adds one, with Runs written each way a
 * person on Windows writes it - Windows paths with or without quotes, node
 * by name, a script whose first line names node, and a batch file found
 * through PATH and PATHEXT - and its notes read back prove every path
 * reached it whole. A script with no #! line is refused in words before
 * anything starts, where Windows would have asked the person which app
 * opens it. It runs only on Windows, in the Windows check's build job
 * (.github/workflows/windows.yml).
 */

vi.setConfig({ testTimeout: 15_000 });

const spawned = vi.hoisted((): string[] => []);
vi.mock("../../../utilityQos", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../utilityQos")>();
  return {
    ...real,
    atUtilityQos: (file: string, args: readonly string[]) => {
      spawned.push(file);
      return real.atUtilityQos(file, args);
    },
  };
});

afterEach(async () => {
  await closeOpened();
  spawned.length = 0;
});

const NOTE = "Water the plants on Sunday";

/** A server's own script, starting the stand-in with the words it was given. */
const starter = (shebang: boolean) =>
  [
    ...(shebang ? ["#!/usr/bin/env node"] : []),
    `import(${JSON.stringify(pathToFileURL(STAND_IN).href)});`,
    "",
  ].join("\n");

type Files = {
  node: string;
  server: string;
  spaced: string;
  shebang: string;
  bin: string;
  notes: string;
};

function filesIn(root: string): Files {
  const servers = join(root, "servers");
  const spacedFolder = join(root, "Notes Server");
  const bin = join(root, "bin");
  for (const folder of [servers, spacedFolder, bin]) mkdirSync(folder, { recursive: true });
  const files: Files = {
    node: process.execPath,
    server: join(servers, "server.js"),
    spaced: join(spacedFolder, "server.js"),
    shebang: join(servers, "cli.js"),
    bin,
    notes: join(root, "notes.json"),
  };
  writeFileSync(files.server, starter(false));
  writeFileSync(files.spaced, starter(false));
  writeFileSync(files.shebang, starter(true));
  writeFileSync(join(bin, "notes-server.cmd"), `@"${files.node}" "${files.server}" %*\r\n`);
  writeFileSync(files.notes, JSON.stringify({ notes: [NOTE] }));
  return files;
}

describe.runIf(process.platform === "win32")("an MCP server's Runs on Windows", () => {
  it.each([
    ["Windows paths with no quotes", (f: Files) => `${f.node} ${f.server} stdio modern ${f.notes}`],
    [
      "Windows paths in double quotes, one with a space",
      (f: Files) => `"${f.node}" "${f.spaced}" stdio modern "${f.notes}"`,
    ],
    ["node by name", (f: Files) => `node ${f.server} stdio modern ${f.notes}`],
    ["a script whose first line names node", (f: Files) => `${f.shebang} stdio modern ${f.notes}`],
    [
      "a batch file by its name alone, through PATH and PATHEXT",
      (f: Files) => `PATH="${f.bin};${dirname(f.node)}" notes-server stdio modern ${f.notes}`,
    ],
  ])("connects to %s and reads its notes", async (_form, runsOf) => {
    const root = scratchDir("mcp-windows-runs");
    const { service, close } = serviceIn(root);
    opened.push({ service, close });
    const runs = runsOf(filesIn(root));

    const { id, view } = await service.add("mcp", { name: "Notes", runs });
    expect(view.integrations.find((row) => row.id === id)).toMatchObject({ runs, health: "ok" });
    allowIntegrationReads(service);
    const listed = await service.call(task, "Notes", "list_notes", {}, "To read the notes.");
    expect(listed.refused).toBeUndefined();
    expect(listed.text).toContain(`1. ${NOTE}`);
  });

  it("refuses a script with no #! line in words, before anything starts", async () => {
    const root = scratchDir("mcp-windows-runs");
    const { service, close } = serviceIn(root);
    opened.push({ service, close });
    const files = filesIn(root);

    await expect(
      service.add("mcp", { name: "Notes", runs: `${files.server} stdio modern ${files.notes}` }),
    ).rejects.toThrow(`Windows does not start ${files.server} by itself`);
    expect(spawned).toEqual([]);
    expect(service.view().integrations).toEqual([]);
  });
});
