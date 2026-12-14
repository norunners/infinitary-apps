import { describe, expect, it } from "vitest";
import {
  type EffectivePolicy,
  type ManagedPolicyValues,
  type PolicySource,
  strictestOf,
  strictestPolicy,
} from "./managedPolicy";
import { type McpServerFacts, policyEntryText, serverAllowed, toolDenied } from "./mcpPolicy";

/**
 * The rule (docs/managed-policy.md, "MCP servers", from the approved
 * enterprise controls plan's part "policy-mcp-allowlist"): an MCP server
 * runs only when every source's `allowedMcpServers` has an entry that
 * matches it - with no source naming the key it runs, and an empty list or
 * an unreadable source allows none - and a tool is denied when any source's
 * `deniedMcpTools` entry naming its server has a tool pattern matching it,
 * `*` standing for any run of characters. A `serverUrl` names a server by
 * its scheme, host, port and path apart, however its host and default port
 * are spelled. A task's calls follow the strictest of its home's and its
 * computer's policies by the same rule, so splitting the sources between two
 * computers changes nothing.
 *
 * A bounded check on the real merge and match: every list of up to three
 * sources, each unreadable or read with each allowlist and denied list
 * below, in every order, against seven servers, one of them Notion's address
 * spelled another way and one naming Google only in its path. Which entry
 * matches which server is typed here from the entries' words, never worked
 * out by the matcher it checks.
 */

const NOTION = { serverUrl: "https://mcp.notion.com/*" };
const GOOGLE = { serverUrl: "https://*.googleapis.com/*" };
const MEMORY = { serverCommand: ["npx", "-y", "@modelcontextprotocol/server-memory"] };

type Server = { name: string; facts: McpServerFacts };
const SERVERS: readonly Server[] = [
  { name: "notion", facts: { url: "https://mcp.notion.com/mcp" } },
  // The same server written another way: host case and its default port.
  { name: "notion-spelled", facts: { url: "https://MCP.Notion.com:443/mcp" } },
  // A host that is not Google's, with Google's name in its path.
  { name: "path-trick", facts: { url: "https://other.host/.googleapis.com/mcp" } },
  { name: "gmail", facts: { url: "https://gmailmcp.googleapis.com/mcp/v1" } },
  { name: "slack", facts: { url: "https://mcp.slack.com/mcp" } },
  { name: "memory", facts: { command: ["npx", "-y", "@modelcontextprotocol/server-memory"] } },
  {
    name: "memory-with-file",
    facts: { command: ["npx", "-y", "@modelcontextprotocol/server-memory", "/tmp/notes"] },
  },
];

/** The servers each entry names, typed from its words. */
const MATCHES = new Map<object, readonly string[]>([
  [NOTION, ["notion", "notion-spelled"]],
  [GOOGLE, ["gmail"]],
  [MEMORY, ["memory"]],
]);

const ALLOWS: readonly (object[] | undefined)[] = [
  undefined,
  [],
  [NOTION],
  [GOOGLE, MEMORY],
  [NOTION, GOOGLE],
];

/** The tools asked about on every server. */
const TOOLS = ["delete_page", "delete_project", "forget", "list_notes"] as const;

const DELETE_ON_NOTION = { ...NOTION, tools: ["delete_page"] };
const ANY_DELETE_ON_NOTION = { ...NOTION, tools: ["delete_*"] };
const FORGET_ON_MEMORY = { ...MEMORY, tools: ["forget", "delete_page"] };
/** The tools each denied entry takes away, by server, typed from its words. */
const DENIES = new Map<object, Record<string, readonly string[]>>([
  [DELETE_ON_NOTION, { notion: ["delete_page"], "notion-spelled": ["delete_page"] }],
  [
    ANY_DELETE_ON_NOTION,
    {
      notion: ["delete_page", "delete_project"],
      "notion-spelled": ["delete_page", "delete_project"],
    },
  ],
  [FORGET_ON_MEMORY, { memory: ["delete_page", "forget"] }],
]);
const DENIED: readonly (object[] | undefined)[] = [
  undefined,
  [DELETE_ON_NOTION],
  [FORGET_ON_MEMORY, ANY_DELETE_ON_NOTION],
];

type Source = Pick<PolicySource, "state" | "values"> & {
  allow?: readonly object[];
  deny?: readonly object[];
};

const text = (entry: object) => policyEntryText(entry) as string;

function everySource(): Source[] {
  const sources: Source[] = [{ state: "unreadable", values: {} }];
  for (const allow of ALLOWS)
    for (const deny of DENIED) {
      const values: ManagedPolicyValues = {};
      if (allow) values.allowedMcpServers = allow.map(text);
      if (deny) values.deniedMcpTools = deny.map(text);
      sources.push({
        state: "read",
        values,
        ...(allow ? { allow } : {}),
        ...(deny ? { deny } : {}),
      });
    }
  return sources;
}
const SOURCES = everySource();

function* listsUpTo(size: number): Generator<Source[]> {
  yield [];
  let lists: Source[][] = [[]];
  for (let length = 1; length <= size; length++) {
    lists = lists.flatMap((list) => SOURCES.map((source) => [...list, source]));
    yield* lists;
  }
}

/** The rule's sentences: whether the server runs. */
function runs(sources: readonly Source[], server: string): boolean {
  if (sources.some((source) => source.state === "unreadable")) return false;
  return sources.every(
    (source) =>
      source.allow === undefined ||
      source.allow.some((entry) => MATCHES.get(entry)?.includes(server)),
  );
}

/** The rule's sentences: the server's tools some source denies. */
function denied(sources: readonly Source[], server: string): string[] {
  const tools = sources.flatMap((source) =>
    (source.deny ?? []).flatMap((entry) => DENIES.get(entry)?.[server] ?? []),
  );
  return [...new Set(tools)].sort();
}

function answers(effective: EffectivePolicy) {
  return SERVERS.map((server) => ({
    server: server.name,
    runs: serverAllowed(effective.allowedMcpServers, server.facts),
    denied: TOOLS.filter((tool) => toolDenied(effective.deniedMcpTools, server.facts, tool)),
  }));
}

function expectedAnswers(sources: readonly Source[]) {
  return SERVERS.map((server) => ({
    server: server.name,
    runs: runs(sources, server.name),
    denied: denied(sources, server.name),
  }));
}

describe("an MCP server runs only where every source allows it, and a tool any source denies is denied", () => {
  it("for every list of up to three sources, in every order", () => {
    let cases = 0;
    for (const list of listsUpTo(3)) {
      expect(answers(strictestOf(list)), JSON.stringify(list.map((s) => s.values))).toEqual(
        expectedAnswers(list),
      );
      cases += 1;
    }
    // 16 sources: 1 + 16 + 256 + 4096 lists.
    expect(cases).toBe(4369);
  });

  it("splitting the sources between a home and the computer a task runs on changes nothing", () => {
    let cases = 0;
    for (const list of listsUpTo(3))
      for (let cut = 0; cut <= list.length; cut++) {
        const home = strictestOf(list.slice(0, cut));
        const computer = strictestOf(list.slice(cut));
        expect(
          answers(strictestPolicy([home, computer])),
          JSON.stringify(list.map((s) => s.values)),
        ).toEqual(expectedAnswers(list));
        cases += 1;
      }
    expect(cases).toBeGreaterThan(4369);
  });
});
