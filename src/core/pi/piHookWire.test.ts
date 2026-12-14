import { join } from "node:path";
import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { hookInput, wireCall } from "../hooks/hookWire";

/**
 * INF-11292's approved plan, part personal-hooks: a hook written for Claude
 * Code reads every runtime's call as Claude Code names it - "normalization
 * against tool calls from each runtime". Each Pi call here is first checked
 * against the parameters Pi's own coding tools declare, so a renamed Pi
 * field fails here; each expected input is Claude Code's documented field
 * names for that tool, typed by hand.
 */

const cwd = "/work/print-shop";
const pi = {
  bash: createBashToolDefinition(cwd),
  read: createReadToolDefinition(cwd),
  write: createWriteToolDefinition(cwd),
  edit: createEditToolDefinition(cwd),
  grep: createGrepToolDefinition(cwd),
  find: createFindToolDefinition(cwd),
  ls: createLsToolDefinition(cwd),
};

/** A Pi call its own tool accepts, as Claude Code's hook input names it. */
function piWire(tool: keyof typeof pi, args: Record<string, unknown>) {
  const definition = pi[tool];
  expect(Value.Check(definition.parameters, args), `${tool} takes ${JSON.stringify(args)}`).toBe(
    true,
  );
  const call = wireCall("pi", cwd, definition.name, args);
  return hookInput({ event: "PreToolUse", call, cwd, sessionId: "s1" });
}

describe("a Pi call as Claude Code's hook input", () => {
  it.each([
    ["bash", { command: "npm test", timeout: 60 }, "Bash", { command: "npm test", timeout: 60 }],
    [
      "read",
      { path: "src/app.ts", offset: 10, limit: 20 },
      "Read",
      { file_path: join(cwd, "src/app.ts"), offset: 10, limit: 20 },
    ],
    [
      "write",
      { path: "/work/print-shop/notes.md", content: "# Notes" },
      "Write",
      { file_path: "/work/print-shop/notes.md", content: "# Notes" },
    ],
    [
      "edit",
      { path: "src/app.ts", edits: [{ oldText: "a", newText: "b" }] },
      "Edit",
      { file_path: join(cwd, "src/app.ts"), old_string: "a", new_string: "b" },
    ],
    [
      "edit",
      {
        path: "src/app.ts",
        edits: [
          { oldText: "a", newText: "b" },
          { oldText: "c", newText: "d" },
        ],
      },
      "MultiEdit",
      {
        file_path: join(cwd, "src/app.ts"),
        edits: [
          { old_string: "a", new_string: "b" },
          { old_string: "c", new_string: "d" },
        ],
      },
    ],
    [
      "grep",
      { pattern: "TODO", path: "src", glob: "*.ts" },
      "Grep",
      { pattern: "TODO", path: join(cwd, "src"), glob: "*.ts" },
    ],
    ["find", { pattern: "*.md" }, "Glob", { pattern: "*.md" }],
    ["ls", {}, "LS", { path: cwd }],
  ] as const)("names %s as Claude Code's tool", (tool, args, name, input) => {
    expect(piWire(tool, args)).toEqual({
      session_id: "s1",
      cwd,
      hook_event_name: "PreToolUse",
      tool_name: name,
      tool_input: input,
    });
  });

  it("names an app tool as Claude's client names it", () => {
    const call = wireCall(
      "pi",
      cwd,
      "note_progress",
      { text: "Halfway." },
      new Set(["note_progress"]),
    );
    expect(call).toEqual({ tool: "mcp__infinitary__note_progress", input: { text: "Halfway." } });
  });
});

describe("a Claude call as its own hook input", () => {
  it("passes the client's own tool name and fields through", () => {
    const input = { file_path: "/work/print-shop/a.ts", old_string: "a", new_string: "b" };
    expect(wireCall("claude", cwd, "Edit", input)).toEqual({ tool: "Edit", input });
  });
});
