import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { strictestOf } from "@shared/managedPolicy";
import { serverAllowed } from "@shared/mcpPolicy";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { readPolicySources, systemPolicyIo } from "./readPolicy";

/**
 * How a source holds `allowedMcpServers` and `deniedMcpTools`
 * (docs/managed-policy.md, "How each source holds a value"): each entry as
 * an object, as a JSON file writes it, or as that object's JSON text, the
 * registry's only way, read as one text so the same entry written both ways
 * is one item; an entry of a shape the key does not know is listed and
 * allows nothing, and an item that is neither makes the source unreadable.
 */

async function read(policy: unknown) {
  const folder = scratchDir("policy-mcp-");
  writeFileSync(join(folder, "managed-policy.json"), JSON.stringify(policy));
  return readPolicySources({ folders: [folder] }, systemPolicyIo());
}

describe("an administrator's MCP entries in a policy file", () => {
  it("reads an entry written as an object and as its JSON text as the same one item", async () => {
    const [source] = await read({
      allowedMcpServers: [
        { serverUrl: "https://mcp.notion.com/*" },
        '{ "serverUrl": " https://mcp.notion.com/* " }',
        { serverCommand: ["npx", "-y", "@modelcontextprotocol/server-memory"] },
      ],
      deniedMcpTools: [
        { tools: ["delete_page", "archive_page"], serverUrl: "https://mcp.notion.com/*" },
      ],
    });
    expect(source).toMatchObject({
      state: "read",
      values: {
        allowedMcpServers: [
          '{"serverUrl":"https://mcp.notion.com/*"}',
          '{"serverCommand":["npx","-y","@modelcontextprotocol/server-memory"]}',
        ],
        deniedMcpTools: [
          '{"serverUrl":"https://mcp.notion.com/*","tools":["archive_page","delete_page"]}',
        ],
      },
      unknownValues: [],
    });
  });

  it("lists an entry of a shape it does not know, which allows nothing", async () => {
    const sources = await read({
      allowedMcpServers: [{ serverName: "notion" }, { serverUrl: "https://mcp.notion.com/*" }],
    });
    expect(sources[0]).toMatchObject({
      state: "read",
      values: { allowedMcpServers: ['{"serverUrl":"https://mcp.notion.com/*"}'] },
      unknownValues: [{ key: "allowedMcpServers", value: '{"serverName":"notion"}' }],
    });
    const { allowedMcpServers } = strictestOf(sources);
    expect(serverAllowed(allowedMcpServers, { url: "https://mcp.notion.com/mcp" })).toBe(true);
    expect(serverAllowed(allowedMcpServers, { url: "https://mcp.linear.app/mcp" })).toBe(false);
  });

  it("reads a source whose entry is neither an object nor text as unreadable, so no server runs", async () => {
    const sources = await read({ allowedMcpServers: [42] });
    expect(sources[0]).toMatchObject({ state: "unreadable", values: {} });
    expect(strictestOf(sources).allowedMcpServers).toEqual([[]]);
  });
});
