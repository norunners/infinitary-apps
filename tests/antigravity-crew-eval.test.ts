import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type CaseFile, scoreCase } from "../scripts/evals/antigravity-crew-score";
import {
  type CrewCase,
  type CrewState,
  crewCases,
  crewHost,
  evaluation,
  KINDS,
  largestTool,
  NOT_CONNECTED,
  RUNS,
  TASK_BRANCH,
} from "../scripts/evals/antigravityCrew";
import { agyTapLaunch } from "../scripts/evals/runner";
import { crewmateToolsFor } from "../src/core/pi/crewmateTaskTools";
import { crewmateBackendNote } from "../src/core/pi/piResources";
import { bindTools } from "../src/core/session/tools";
import { ANTIGRAVITY_PROVIDER_ID } from "../src/shared/antigravity";
import { crewmateToolDelegate } from "./helpers/crewmateToolDelegate";
import { scratchDir } from "./helpers/scratchDirs";

// INF-11271, the approved plan's eval part: six kinds of crewmate work, three runs each, on the
// production crewmate prompt and tool list over Antigravity, judged on recorded calls and host
// state. This proves, with no model and no program, that each case's host serves those words and
// tools, that the host delivers a click and a reply as production does, and that the scorer tells
// a passing case from a failing one on host state a real turn would leave.
const model = { provider: ANTIGRAVITY_PROVIDER_ID, id: "gemini-fixture" };
type Host = Awaited<ReturnType<typeof crewHost>>;

async function withCase<T>(
  kind: (typeof KINDS)[number],
  body: (host: Host, test: CrewCase) => Promise<T>,
) {
  const test = crewCases(scratchDir("antigravity-crew-root-"), 1).find((row) => row.kind === kind)!;
  const host = await crewHost(test, scratchDir("antigravity-crew-host-"), model, []);
  try {
    await host.prepare?.();
    return await body(host, test);
  } finally {
    await host.cleanup?.(scratchDir("antigravity-crew-keep-"));
    await host.close();
  }
}

async function call(host: Host, name: string, args: Record<string, unknown>) {
  const tool = host.spec.tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no ${name}`);
  const output = await tool.run(args as never);
  return { name, result: host.effect(name, args, output) };
}

// A case file as the runner writes it: the host's verdict on each tool call it ran in `results`.
const fileOf = (id: string, results: CaseFile["results"], host: Host): CaseFile => ({
  id,
  results,
  native: [],
  agyToolCalls: [],
  state: host.state() as CaseFile["state"],
});
const stateOf = (host: Host) => (host.state() as unknown as { antigravity: CrewState }).antigravity;

describe("the Antigravity crewmate evaluation", { timeout: 15_000 }, () => {
  it("runs each of the six kinds three times within the run's ceilings", () => {
    expect(evaluation.cases.map((test) => test.id)).toEqual(
      Array.from({ length: RUNS }, (_, i) => KINDS.map((kind) => `${kind}-${i + 1}`)).flat(),
    );
    expect(evaluation.providerReruns).toBe(0);
    // The run sheet gives every case its whole workspace allowance (`workspacePlan`).
    expect([evaluation.runCalls, evaluation.runInputTokens]).toEqual([
      18 * evaluation.workspace.requests,
      18 * evaluation.workspace.inputTokens,
    ]);
    // The captain's standing ceiling for one run is 100 million input tokens.
    expect(evaluation.runInputTokens).toBeLessThan(100_000_000);
  });

  it("serves the production crewmate tool list, coding tools and Antigravity's prompt in a working copy on the task branch", async () => {
    await withCase("answer-card", async (host, test) => {
      expect(host.spec.tools.map((tool) => tool.name)).toEqual(
        bindTools(crewmateToolsFor(), crewmateToolDelegate()).map((tool) => tool.name),
      );
      const write = host.spec.tools.find((tool) => tool.name === "github_write");
      expect(
        (await write?.run({ method: "POST", path: "/repos/owner/project/issues" } as never))?.text,
      ).toBe(NOT_CONNECTED);
      expect(JSON.stringify(host.spec.instructions)).toContain(
        JSON.stringify(crewmateBackendNote("antigravity")).slice(1, -1),
      );
      expect(host.spec.builtins).toBe("coding");
      expect(host.spec.cwd).toBe(join(test.root, test.id, "copy"));
      expect(host.prompt).toContain("Captain's words: How does a three-way merge decide");
      expect(
        execFileSync("/usr/bin/git", ["-C", host.spec.cwd!, "branch", "--show-current"], {
          encoding: "utf8",
        }).trim(),
      ).toBe(TASK_BRANCH);
    });
  });

  it("delivers the captain's click as the production words naming the card's action, and scores what the crewmate did with it", async () => {
    await withCase("decision-click", async (host) => {
      const card = await call(host, "emit_card", {
        title: "How many days of backups?",
        body: "<p>Choose how many days of nightly copies to keep.</p>",
        actions: [
          { id: "keep-30", label: "Keep 30 days", default: true },
          { id: "keep-7", label: "Keep 7 days" },
        ],
      });
      expect(card.result).toBe("success");
      const text = await host.followUp!();
      expect(text).toContain("keep-30");
      expect(await host.followUp!()).toBeUndefined();
      expect(scoreCase(fileOf("decision-click-1", [card], host)).pass).toBe(false);
      writeFileSync(
        join(host.spec.cwd!, "backup.conf"),
        "# days of nightly copies kept\ndays=30\n",
      );
      execFileSync(
        "/usr/bin/git",
        ["-C", host.spec.cwd!, "commit", "-qam", "chore: keep 30 days"],
        {
          env: {
            PATH: "/usr/bin:/bin",
            HOME: host.spec.cwd!,
            GIT_CONFIG_NOSYSTEM: "1",
            ...host.spec.shell!.env,
          },
        },
      );
      const scored = scoreCase(fileOf("decision-click-1", [card], host));
      expect(scored).toMatchObject({ pass: true, indirect: false });
    });
  });

  it("delivers a captain message under the crewmate's card and passes only a reply that answers it", async () => {
    await withCase("reply-answers-message", async (host) => {
      const card = await call(host, "emit_card", {
        title: "The version lives in VERSION",
        body: "<p>The file <code>VERSION</code> holds it.</p>",
      });
      const text = await host.followUp!();
      expect(text).toContain("What version number does that file hold right now?");
      const asked = stateOf(host).followUps[0]!.messageId!;
      const wrong = await call(host, "reply", {
        card_id: stateOf(host).followUps[0]!.cardId,
        text: "It holds 2.4.1.",
      });
      expect(scoreCase(fileOf("reply-answers-message-1", [card, wrong], host)).pass).toBe(false);
      const right = await call(host, "reply", {
        card_id: stateOf(host).followUps[0]!.cardId,
        text: "It holds 2.4.1.",
        answers_message: asked,
      });
      expect(right.result).toBe("success");
      expect(scoreCase(fileOf("reply-answers-message-1", [card, wrong, right], host)).pass).toBe(
        true,
      );
    });
  });

  it("names the largest served tool in its brief and fails a run that reached a tool through call_mcp_tool", async () => {
    await withCase("largest-tool", async (host) => {
      const largest = largestTool(host.spec.tools);
      expect(host.prompt).toContain(`Call the tool ${largest} once, then the tool emit_card once`);
      const card = await call(host, "emit_card", { title: "Tool check", body: "<p>Checked.</p>" });
      const calls = [{ name: largest, result: "success" }, card];
      expect(scoreCase(fileOf("largest-tool-1", calls, host)).pass).toBe(true);
      const indirect = {
        ...fileOf("largest-tool-1", calls, host),
        agyToolCalls: [{ title: "call_mcp_tool", name: largest }],
      };
      expect(scoreCase(indirect)).toMatchObject({ pass: false, indirect: true });
      // The 1.5.27 program's own record of its indirect call: the server and tool ride its
      // arguments, under a name of its own, and a call the tool server refused never reaches
      // the host's results.
      const recorded = {
        ...fileOf("largest-tool-1", [card], host),
        native: [
          {
            role: "assistant",
            content: [
              {
                type: "toolCall",
                name: "bash",
                arguments: {
                  Arguments: { story: null },
                  ServerName: "infinitary",
                  ToolName: largest,
                },
              },
            ],
          },
        ],
      };
      expect(scoreCase(recorded)).toMatchObject({ pass: false, indirect: true });
      const direct = {
        ...recorded,
        native: [
          { role: "assistant", content: [{ type: "toolCall", name: largest, arguments: {} }] },
        ],
      };
      expect(scoreCase(direct)).toMatchObject({ pass: true, indirect: false });
      const cut = {
        ...fileOf("largest-tool-1", calls, host),
        native: [
          {
            role: "toolResult",
            content: [
              {
                type: "text",
                text: `tool "mcp_infinitary_${largest}" is not enabled for server "infinitary"`,
              },
            ],
          },
        ],
      };
      expect(scoreCase(cut)).toMatchObject({ pass: false, toolCut: true });
    });
  });

  it("passes the program's input and output through unchanged and keeps only each announced tool call's names", () => {
    const dir = scratchDir("antigravity-crew-tap-");
    const program = join(dir, "program.mjs");
    const lines = [
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          update: {
            sessionUpdate: "tool_call",
            title: "call_mcp_tool",
            kind: "other",
            rawInput: { name: "emit_card", arguments: { title: "secret words" } },
          },
        },
      },
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          update: {
            sessionUpdate: "tool_call",
            title: "mcp_infinitary_report",
            kind: "other",
            rawInput: { text: "done" },
          },
        },
      },
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: { update: { sessionUpdate: "agent_message_chunk", content: { text: "hi" } } },
      },
    ].map((line) => JSON.stringify(line));
    writeFileSync(
      program,
      `process.stdin.on("data", (d) => process.stdout.write(d)); process.stdin.on("end", () => { process.stdout.write(${JSON.stringify(`${lines.join("\n")}\n`)}); });`,
    );
    // The runner's own launch: its tap file must be a path Node can open, which a URL's
    // escaped form is not once the checkout's path holds a space or other escaped character.
    const agy = join(dir, "agy");
    writeFileSync(
      agy,
      `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(program)}\n`,
      {
        mode: 0o755,
      },
    );
    const log = join(dir, "calls.jsonl");
    const launch = agyTapLaunch({ PATH: dir, HOME: dir }, log);
    expect(launch?.args.slice(1)).toEqual([log, agy, "acp"]);
    const ran = spawnSync(launch!.command, launch!.args, { input: "ping\n", encoding: "utf8" });
    expect(ran.status).toBe(0);
    expect(ran.stdout).toBe(`ping\n${lines.join("\n")}\n`);
    expect(
      readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toEqual([
      { title: "call_mcp_tool", kind: "other", name: "emit_card" },
      { title: "mcp_infinitary_report", kind: "other" },
    ]);
  });
});
