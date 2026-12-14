import { describe, expect, it } from "vitest";
import { addressMatches, entryWords, loaderSettings, wildcardMatches } from "./mcpPolicy";

/**
 * A `serverUrl` pattern (docs/managed-policy.md, "MCP servers"): scheme,
 * host, port and path are matched apart, each `*` any run of characters
 * within its part, so a host wildcard never reaches into the path, and one
 * server's spellings (a host's case, a trailing dot, its default port
 * written) match alike. The captain chose this over matching the address as
 * typed (the review of this change, "url-matching": parsed).
 */
describe("a serverUrl pattern", () => {
  it.each([
    ["https://mcp.notion.com/*", "https://mcp.notion.com/mcp", true],
    ["https://mcp.notion.com/*", "https://mcp.notion.com.evil.example/mcp", false],
    ["https://*.googleapis.com/*", "https://gmailmcp.googleapis.com/mcp/v1", true],
    ["https://*.googleapis.com/*", "https://googleapis.com/mcp/v1", false],
    // A host wildcard stays in the host.
    ["https://*.googleapis.com/*", "https://other.host/.googleapis.com/mcp", false],
    ["https://*.googleapis.com/*", "https://evil.example?.googleapis.com/x", false],
    // The same server in another spelling.
    ["https://mcp.notion.com/*", "https://MCP.Notion.com/mcp", true],
    ["https://mcp.notion.com/*", "https://mcp.notion.com:443/mcp", true],
    ["https://mcp.notion.com/*", "https://mcp.notion.com./mcp", true],
    ["HTTPS://MCP.NOTION.COM:443/*", "https://mcp.notion.com/mcp", true],
    // Another port is another server, and a path keeps its case.
    ["https://mcp.notion.com/*", "https://mcp.notion.com:8443/mcp", false],
    ["https://mcp.slack.com/mcp", "https://mcp.slack.com/MCP", false],
    ["https://mcp.slack.com/mcp", "https://mcp.slack.com/mcp", true],
    ["https://mcp.slack.com/mcp", "https://mcp.slack.com/mcp/", false],
    ["http://localhost:*/mcp", "http://localhost:3000/mcp", true],
    ["http://localhost:*/mcp", "http://localhost/mcp", true],
    // A user part names who signs in, not the server.
    ["https://mcp.notion.com/*", "https://someone@mcp.notion.com/mcp", true],
    // A pattern with no path names every path on its server.
    ["https://mcp.acme.com", "https://mcp.acme.com/mcp", true],
    ["https://*", "https://mcp.acme.com/mcp", true],
    ["https://*", "http://mcp.acme.com/mcp", false],
    // A pattern with no scheme is matched against the whole address.
    ["*", "https://mcp.acme.com/mcp", true],
    ["*://mcp.acme.com/*", "http://mcp.acme.com/mcp", true],
  ])("%s against %s is %s", (pattern, address, matches) => {
    expect(addressMatches(pattern, address)).toBe(matches);
  });
});

/** A denied tool's name pattern: the tool's whole name, each `*` any run of characters. */
describe("a denied tool's name pattern", () => {
  it.each([
    ["delete_*", "delete_project", true],
    ["delete_*", "undelete_project", false],
    // A prefix and a suffix that overlap in the name match only once each.
    ["a*a", "a", false],
    ["a*a", "aa", true],
    ["search_threads", "search_threads", true],
  ])("%s against %s is %s", (pattern, tool, matches) => {
    expect(wildcardMatches(pattern, tool)).toBe(matches);
  });
});

/**
 * How an entry reads in Settings and in a refusal (docs/managed-policy.md,
 * "MCP servers"): its address pattern, or its command with a word holding a
 * space or a quote written as JSON text, then a denied entry's tools.
 */
describe("an entry in words", () => {
  it.each([
    ['{"serverUrl":"https://mcp.notion.com/*"}', "https://mcp.notion.com/*"],
    [
      '{"serverCommand":["node","/Users/a b/notes server.js","--dir","/tmp/notes"]}',
      'node "/Users/a b/notes server.js" --dir /tmp/notes',
    ],
    [
      '{"serverUrl":"https://mcp.acme.com/*","tools":["archive_page","delete_*"]}',
      "https://mcp.acme.com/*: archive_page, delete_*",
    ],
  ])("%s reads %s", (text, words) => {
    expect(entryWords(text)).toBe(words);
  });
});

/**
 * The settings a program line may not make under an allowlist
 * (docs/managed-policy.md, "MCP servers"): PATH, and those that change what
 * the program loads or where its package manager fetches it, in any case.
 */
describe("a program line's settings under an allowlist", () => {
  it("refuses those that change what the program loads, and only those", () => {
    expect(
      loaderSettings([
        "npm_config_registry",
        "NODE_PATH",
        "PIP_INDEX_URL",
        "UV_INDEX_URL",
        "_JAVA_OPTIONS",
        "Path",
        "NOTES_COLOR",
        "HOME",
        "NODE_ENV",
      ]),
    ).toEqual([
      "npm_config_registry",
      "NODE_PATH",
      "PIP_INDEX_URL",
      "UV_INDEX_URL",
      "_JAVA_OPTIONS",
      "Path",
    ]);
  });
});
