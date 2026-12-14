import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeMockClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import { type StubApi, startStubApi } from "../../../tests/helpers/anthropicDialect";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { questionSessionSpec } from "../session/questionSession";
import { resolveClaudeExecutable } from "./claudeCli";
import { MessageQueue, userMessage } from "./claudeQueryCore";
import { claudeSessionOptions } from "./claudeSessionOptions";

/**
 * The repository's rule for its own tests: a test that runs a real Claude
 * client gives the client's own scratch a folder of the test's. Claude Code
 * keeps a folder per session, and a settings-watch check folder a short run
 * leaves, in `/tmp/claude-<uid>` unless CLAUDE_CODE_TMPDIR names another
 * folder, and never removes them. The box every boxed test runs through
 * (`tests/e2e/mockClaudeClient.ts` turn mode) names its throwaway HOME's
 * temporary folder; this runs one real turn through it and reads where the
 * client made its scratch.
 */
vi.setConfig({ testTimeout: 15_000 });

let api: StubApi;
beforeAll(async () => {
  api = await startStubApi(() => true);
});
afterAll(async () => {
  await api.close();
});

describe("a boxed Claude client's own scratch", () => {
  it("lands in the box's temporary folder, not the shared /tmp/claude-<uid>", async () => {
    const home = scratchDir("infinitary-claude-scratch-");
    const cwd = join(home, "repo");
    mkdirSync(cwd);
    const client = resolveClaudeExecutable();
    const executable = writeMockClaudeClient(home, {
      turns: { baseUrl: api.url, maxRetries: 0, ...(client ? { client } : {}) },
    });
    const options = claudeSessionOptions({
      spec: questionSessionSpec({
        homeDir: cwd,
        binding: { backend: "claude", accountId: "acct_claude_scratch" },
        model: { provider: "anthropic-claude", id: "claude-haiku-4-5" },
        instruction: "Answer with exactly one of: left, right.",
      }),
      env: { PATH: process.env.PATH ?? "", HOME: home },
      executable,
      stderr: () => {},
    });

    const input = new MessageQueue();
    const session = query({ prompt: input, options });
    let answered = false;
    try {
      input.push(userMessage("Which way?"));
      for await (const message of session) {
        if (message.type === "result") {
          expect(message.is_error).toBe(false);
          answered = true;
          input.close();
        }
      }
    } finally {
      input.close();
      session.close();
    }
    expect(answered, "the turn ran to its result").toBe(true);

    // Claude Code roots its scratch at CLAUDE_CODE_TMPDIR, else /tmp, plus
    // claude-<uid>, and makes that root as it starts: its settings-watch
    // check folder goes there first, and a run this short leaves it.
    expect(readdirSync(join(home, ".claude-client-tmp"))).toEqual([
      `claude-${process.getuid?.() ?? 0}`,
    ]);
  });
});
