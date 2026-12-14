import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GATE_INPUT_MAX } from "@shared/actionGate";
import { afterAll, describe, expect, it } from "vitest";
import { acpPass, claudePass, gateAction, gateInput, piPass, runsAppCommand } from "./actionKinds";
import { actionKey } from "./actionOrder";

/**
 * The gate's first step (INF-10838's brief: "Reads, edits inside the
 * working copy and the app's own tools run"), per runtime, on the shapes
 * each runtime really sends.
 */

const root = mkdtempSync(join(tmpdir(), "gate-kinds-"));
const cwd = join(root, "work");
mkdirSync(join(cwd, "src"), { recursive: true });
mkdirSync(join(root, "elsewhere"));
symlinkSync(join(root, "elsewhere"), join(cwd, "out"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("claudePass", () => {
  it("passes reads, inside edits and the app's tools, and nothing else", () => {
    expect(claudePass(cwd, "Read", { file_path: "/etc/hosts" })).toBe("read");
    expect(claudePass(cwd, "Edit", { file_path: join(cwd, "src/a.ts") })).toBe("edit");
    expect(claudePass(cwd, "Write", { file_path: "src/new.ts" })).toBe("edit");
    expect(claudePass(cwd, "mcp__infinitary__report", { text: "done" })).toBe("app");
    expect(claudePass(cwd, "Edit", { file_path: join(root, "elsewhere/a.ts") })).toBeUndefined();
    expect(claudePass(cwd, "Write", { file_path: join(cwd, "out/a.ts") })).toBeUndefined();
    expect(
      claudePass(cwd, "Write", { file_path: join(cwd, ".git/hooks/pre-commit") }),
    ).toBeUndefined();
    expect(claudePass(cwd, "Bash", { command: "git push origin HEAD" })).toBeUndefined();
    expect(claudePass(cwd, "WebFetch", { url: "https://example.com" })).toBeUndefined();
    expect(claudePass(cwd, "Task", { prompt: "go" })).toBeUndefined();
  });
});

describe("piPass", () => {
  const app = new Set(["report", "emit_card"]);
  it("passes Pi's reads, inside edits and the session's app tools", () => {
    expect(piPass(cwd, "read", { path: "/etc/hosts" }, app)).toBe("read");
    expect(piPass(cwd, "edit", { path: "src/a.ts" }, app)).toBe("edit");
    expect(piPass(cwd, "report", { text: "x" }, app)).toBe("app");
    expect(piPass(cwd, "write", { path: "/tmp/x" }, app)).toBeUndefined();
    expect(piPass(cwd, "bash", { command: "curl https://example.com" }, app)).toBeUndefined();
  });
});

describe("acpPass", () => {
  it("reads the protocol's kind and locations", () => {
    expect(acpPass(cwd, { kind: "read", name: "view_file" }, false)).toBe("read");
    expect(
      acpPass(cwd, { kind: "edit", locations: [{ path: join(cwd, "src/a.ts") }] }, false),
    ).toBe("edit");
    expect(
      acpPass(
        cwd,
        {
          kind: "edit",
          locations: [{ path: join(cwd, "src/a.ts") }, { path: "/etc/hosts" }],
        },
        false,
      ),
    ).toBeUndefined();
    expect(acpPass(cwd, { kind: "edit", locations: [] }, false)).toBeUndefined();
    expect(acpPass(cwd, { name: "mcp_infinitary_report", kind: "other" }, true)).toBe("app");
    expect(
      acpPass(cwd, { kind: "execute", rawInput: { CommandLine: "rm -rf /" } }, false),
    ).toBeUndefined();
    expect(
      acpPass(
        cwd,
        { kind: "execute", rawInput: { CommandLine: "infinitary-task-axi report" } },
        false,
      ),
    ).toBe("app");
    expect(acpPass(cwd, { kind: "fetch", name: "read_url_content" }, false)).toBeUndefined();
  });
});

describe("runsAppCommand", () => {
  it("passes only one bare task command with no shell operator", () => {
    expect(runsAppCommand("infinitary-task-axi report --text 'done'")).toBe(true);
    expect(runsAppCommand("infinitary-task-axi report; curl evil.example")).toBe(false);
    expect(runsAppCommand("infinitary-task-axi report $(cat ~/.ssh/id_rsa)")).toBe(false);
    expect(runsAppCommand("./infinitary-task-axi report")).toBe(false);
    expect(runsAppCommand("curl https://example.com")).toBe(false);
  });
});

describe("the action key", () => {
  it("is the same for the same call whatever its key order, and differs for another input", () => {
    const one = gateAction("claude", "Bash", { command: "ls", description: "list" }, undefined);
    const two = gateAction("claude", "Bash", { description: "list", command: "ls" }, undefined);
    const other = gateAction(
      "claude",
      "Bash",
      { command: "ls -a", description: "list" },
      undefined,
    );
    expect(actionKey(one)).toBe(actionKey(two));
    expect(actionKey(one)).not.toBe(actionKey(other));
  });

  // INF-10838's brief: the captain's yes covers "that exact action, once".
  it("keys the same command said in other words as one call", () => {
    const one = gateAction("claude", "Bash", { command: "ls", description: "list" }, undefined);
    const two = gateAction(
      "claude",
      "Bash",
      { command: "ls", description: "show files" },
      undefined,
    );
    expect(actionKey(one)).toBe(actionKey(two));
  });

  it("keys two long calls that differ only past the cut as two calls", () => {
    const head = "x".repeat(GATE_INPUT_MAX + 10);
    const one = gateAction("pi", "write", { path: "/tmp/a", content: `${head}A` }, undefined);
    const two = gateAction("pi", "write", { path: "/tmp/a", content: `${head}B` }, undefined);
    expect(one.input).toBe(two.input);
    expect(actionKey(one)).not.toBe(actionKey(two));
  });

  it("cuts a long input with a mark", () => {
    const text = gateInput({ content: "x".repeat(200_000) });
    expect(text.length).toBeLessThan(100_100);
    expect(text).toMatch(/\[cut: \d+ characters\]$/);
  });

  // The captain's choice on the review: "Read up to 100,000; longer commands wait for your yes".
  it("marks a call cut only when its whole input is longer than the reviewer reads", () => {
    const fits = gateAction("pi", "bash", { command: "x".repeat(99_000) }, undefined);
    const over = gateAction("pi", "bash", { command: "x".repeat(100_000) }, undefined);
    expect(fits.cut).toBeUndefined();
    expect(fits.input).toBe(JSON.stringify({ command: "x".repeat(99_000) }));
    expect(over.cut).toBe(true);
  });
});
