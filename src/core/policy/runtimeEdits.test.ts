import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GateAction, GateVerdict } from "@shared/actionGate";
import { afterAll, describe, expect, it } from "vitest";
import { CrewGate } from "../antigravity/crewHooks";
import { claudeActionGate } from "../claude/claudeActionGate";
import { gatePiCalls } from "../pi/piGate";
import { actionKey } from "./actionOrder";

/**
 * Outside issue #1111: with two panel builds running at once, each task's
 * turn commit took the other task's unfinished files; the reporter expected
 * "each turn commit to hold only its own task's files". The personal
 * workspace learns which live task wrote each folder from the crewmate's own
 * write and edit tools, told at each runtime's gate (`SessionSpec.edits`):
 * Claude's PreToolUse hook, Pi's beforeToolCall and Antigravity's
 * permission ask. A command's writes are never told, nor an edit that
 * leaves the working copy.
 */

const work = mkdtempSync(join(tmpdir(), "inf-runtime-edits-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** The home's gate under Full access. */
const ask = async (action: GateAction): Promise<GateVerdict> => ({
  run: true,
  step: "full",
  key: actionKey(action),
});

const signal = new AbortController().signal;

describe("Claude", () => {
  function gate() {
    const told: string[] = [];
    const { hook } = claudeActionGate({
      cwd: work,
      approval: () => ({ mode: "full" }),
      ask,
      clientMode: () => "bypassPermissions",
      edits: (path) => told.push(path),
    });
    const pre = (tool: string, input: unknown) =>
      hook(
        {
          hook_event_name: "PreToolUse",
          tool_name: tool,
          tool_input: input,
          tool_use_id: "u1",
          session_id: "s",
          transcript_path: "/t",
          cwd: work,
        } as never,
        "u1",
        { signal },
      );
    return { told, pre };
  }

  it("tells each file its Write, Edit and MultiEdit write, from the working copy", async () => {
    const { told, pre } = gate();
    await pre("Write", { file_path: join(work, "beta", "manifest.json"), content: "{}" });
    await pre("Edit", {
      file_path: join(work, "beta", "panel.tsx"),
      old_string: "a",
      new_string: "b",
    });
    await pre("MultiEdit", { file_path: join(work, "notes.md"), edits: [] });
    expect(told).toEqual(["beta/manifest.json", "beta/panel.tsx", "notes.md"]);
  });

  it("tells no command, no read and no edit outside the working copy", async () => {
    const { told, pre } = gate();
    await pre("Bash", { command: "echo x > beta/panel.tsx" });
    await pre("Read", { file_path: join(work, "beta", "panel.tsx") });
    await pre("Write", { file_path: join(tmpdir(), "elsewhere.txt"), content: "x" });
    expect(told).toEqual([]);
  });
});

describe("Pi", () => {
  type Before = (context: unknown, signal?: AbortSignal) => Promise<unknown>;
  function agent() {
    const told: string[] = [];
    const runtime: { beforeToolCall?: Before } = {};
    gatePiCalls(
      { agent: runtime as never, sessionId: "s" },
      {
        cwd: work,
        tools: [],
        approval: () => ({ mode: "full" }),
        actionGate: ask,
        edits: (path) => told.push(path),
      },
    );
    const call = (name: string, args: unknown) =>
      runtime.beforeToolCall?.({ toolCall: { id: name, name }, args });
    return { told, call };
  }

  it("tells each file its write and edit tools write, a relative path from the working copy", async () => {
    const { told, call } = agent();
    await call("write", { path: "alpha/panel.tsx", content: "x" });
    await call("edit", { path: join(work, "alpha", "manifest.json"), oldText: "a", newText: "b" });
    expect(told).toEqual(["alpha/panel.tsx", "alpha/manifest.json"]);
  });

  it("tells no command and no edit outside the working copy", async () => {
    const { told, call } = agent();
    await call("bash", { command: "mkdir beta && echo x > beta/panel.tsx" });
    await call("write", { path: "../outside.txt", content: "x" });
    expect(told).toEqual([]);
  });
});

describe("Antigravity", () => {
  const OPTIONS = [
    { kind: "allow_once", optionId: "yes" },
    { kind: "reject_once", optionId: "no" },
  ];
  function crew() {
    const told: string[] = [];
    const gate = new CrewGate(() => ({
      cwd: work,
      approval: () => ({ mode: "full" }),
      actionGate: ask,
      tools: [],
      edits: (path) => told.push(path),
      sessionId: "s",
    }));
    return { told, gate };
  }

  it("tells each location of an edit it lets run", async () => {
    const { told, gate } = crew();
    const edit = {
      name: "write_to_file",
      kind: "edit",
      locations: [{ path: join(work, "gamma", "panel.tsx") }],
      rawInput: { TargetFile: join(work, "gamma", "panel.tsx") },
    };
    expect(await gate.answer(edit, OPTIONS)).toEqual({
      outcome: { outcome: "selected", optionId: "yes" },
    });
    expect(told).toEqual(["gamma/panel.tsx"]);
  });

  it("tells no command", async () => {
    const { told, gate } = crew();
    const command = {
      name: "run_command",
      kind: "execute",
      rawInput: { CommandLine: "echo x > gamma/panel.tsx" },
    };
    await gate.answer(command, OPTIONS);
    expect(told).toEqual([]);
  });
});
