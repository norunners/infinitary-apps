import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import type { CustomNetworkMode } from "../../../pi/customApiPolicy";
import {
  checkSignInAddress,
  holdMcpDestination,
  type McpResolver,
  readMcpDestination,
} from "./guardedFetch";

/**
 * The rule (docs/managed-policy.md, the approved enterprise controls plan's
 * part "mcp-loopback-ports" and the captain's answer "loopback": only
 * computers whose policy sets restrictLoopbackMcp): with the key on, an MCP
 * address on this computer - a server's or its sign-in's - is reached only
 * at localhost or 127.0.0.1, with a port from 1024 to 65535 written in it;
 * every other address is checked as it was, and with the key off nothing
 * changes.
 *
 * A bounded check: every written host form below, with every port below and
 * both schemes, through the three real checks with the key on and off, for
 * every network class a server or its sign-in can be held under. The
 * expected answer is worked out here from the written address and this
 * file's own resolver table, never from the checks themselves.
 */

/** What each name resolves to here; a literal address answers itself. */
const ANSWERS: Record<string, readonly string[]> = {
  localhost: ["127.0.0.1", "::1"],
  "localhost.": ["127.0.0.1", "::1"],
  "box.local": ["127.0.0.1"],
  "v6.box.local": ["::1"],
  "zero.test": ["0.0.0.0"],
  "lan.example": ["192.168.1.5"],
  "api.example.com": ["93.184.216.34"],
};

const resolve: McpResolver = async (hostname) => {
  const answers = ANSWERS[hostname];
  if (!answers) throw new Error(`no answer for ${hostname}`);
  return answers;
};

/** Each host as a person writes it, and the address or name it is. */
const HOSTS: readonly { written: string; bare: string }[] = [
  { written: "localhost", bare: "localhost" },
  { written: "LOCALHOST", bare: "localhost" },
  { written: "localhost.", bare: "localhost." },
  { written: "127.0.0.1", bare: "127.0.0.1" },
  { written: "127.0.0.2", bare: "127.0.0.2" },
  { written: "127.255.255.254", bare: "127.255.255.254" },
  { written: "[::1]", bare: "::1" },
  { written: "[::ffff:127.0.0.1]", bare: "::ffff:127.0.0.1" },
  { written: "0.0.0.0", bare: "0.0.0.0" },
  { written: "[::]", bare: "::" },
  { written: "box.local", bare: "box.local" },
  { written: "v6.box.local", bare: "v6.box.local" },
  { written: "zero.test", bare: "zero.test" },
  { written: "lan.example", bare: "lan.example" },
  { written: "192.168.1.5", bare: "192.168.1.5" },
  { written: "api.example.com", bare: "api.example.com" },
  { written: "93.184.216.34", bare: "93.184.216.34" },
];

/** Each port as written; null writes none. */
const PORTS: readonly (string | null)[] = [
  null,
  "0",
  "1",
  "80",
  "443",
  "1023",
  "1024",
  "3000",
  "8443",
  "65535",
];

const SCHEMES = ["http", "https"] as const;
const CLASSES: readonly CustomNetworkMode[] = ["local", "private", "public"];

/** An answer that reaches this computer: loopback, 0.0.0.0/8 or ::, plain or inside IPv6. */
function reachesThisComputer(answer: string): boolean {
  const v4 = answer.startsWith("::ffff:") ? answer.slice("::ffff:".length) : answer;
  return answer === "::1" || answer === "::" || v4.startsWith("127.") || v4.startsWith("0.");
}

function answersOf(bare: string): readonly string[] {
  return ANSWERS[bare] ?? [bare];
}

function onThisComputer(bare: string): boolean {
  return answersOf(bare).some(reachesThisComputer);
}

/** The rule's sentence on the written address. */
function followsRule(host: { written: string }, port: string | null): boolean {
  const name = host.written.toLowerCase();
  return (
    (name === "localhost" || name === "127.0.0.1") &&
    port !== null &&
    Number(port) >= 1024 &&
    Number(port) <= 65535
  );
}

function* everyAddress() {
  for (const scheme of SCHEMES)
    for (const host of HOSTS)
      for (const port of PORTS)
        yield {
          host,
          port,
          scheme,
          address: `${scheme}://${host.written}${port === null ? "" : `:${port}`}/mcp`,
        };
}

const RULE_WORDS = m.integrationsMcpLoopbackRule();

/** A check's outcome as a comparable value: what it answered, or the words it refused with. */
async function outcomeOf(run: () => unknown): Promise<{ ok: unknown } | { refused: string }> {
  try {
    return { ok: await run() };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  }
}

describe("an MCP address on this computer under restrictLoopbackMcp (bounded check)", () => {
  it("readMcpDestination reaches only localhost or 127.0.0.1 on ports 1024 to 65535, and changes nothing else", async () => {
    let cases = 0;
    for (const { host, port, address } of everyAddress()) {
      const on = await outcomeOf(() => readMcpDestination(address, resolve, true));
      const off = await outcomeOf(() => readMcpDestination(address, resolve, false));
      cases += 1;
      expect(off, address).not.toEqual({ refused: RULE_WORDS });
      if (onThisComputer(host.bare) && !followsRule(host, port))
        expect(on, address).toEqual({ refused: RULE_WORDS });
      else expect(on, address).toEqual(off);
      if ("ok" in on && (on.ok as { mode: string }).mode === "local")
        expect(followsRule(host, port), address).toBe(true);
    }
    expect(cases).toBe(SCHEMES.length * HOSTS.length * PORTS.length);
  });

  it("holdMcpDestination holds a saved address on this computer to the rule at every start, and changes nothing else", async () => {
    for (const { host, port, address } of everyAddress())
      for (const mode of CLASSES) {
        const on = await outcomeOf(() => holdMcpDestination(address, mode, true));
        const off = await outcomeOf(() => holdMcpDestination(address, mode, false));
        const label = `${address} held as ${mode}`;
        expect(off, label).not.toEqual({ refused: RULE_WORDS });
        if (mode === "local" && !followsRule(host, port))
          expect(on, label).toEqual({ refused: RULE_WORDS });
        else expect(on, label).toEqual(off);
      }
  });

  it("checkSignInAddress reaches a sign-in on this computer only as the rule writes it, and changes nothing else", async () => {
    for (const { host, port, scheme, address } of everyAddress())
      for (const server of CLASSES) {
        const url = new URL(address);
        const on = await outcomeOf(() => checkSignInAddress(url, server, resolve, true));
        const off = await outcomeOf(() => checkSignInAddress(url, server, resolve, false));
        const label = `${address} for a ${server} server`;
        const words = m.integrationsMcpLoopbackSignIn({ host: url.host });
        expect(off, label).not.toEqual({ refused: words });
        // Plain http to a server that is not on this computer is refused first, in its own words.
        const httpRefused = scheme === "http" && server !== "local";
        if (onThisComputer(host.bare) && !followsRule(host, port) && !httpRefused)
          expect(on, label).toEqual({ refused: words });
        else expect(on, label).toEqual(off);
        if (onThisComputer(host.bare) && !followsRule(host, port))
          expect("refused" in on, label).toBe(true);
      }
  });
});
