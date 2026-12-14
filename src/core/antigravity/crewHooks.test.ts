import { describe, expect, it } from "vitest";
import { appToolCall } from "./crewHooks";

// The program gives a crewmate the app's tools by their own names, so its
// permission question may name one bare or after its server
// (docs/action-gate.md, "Antigravity"): each must run as an app tool, never
// reach the gate, or Ask first would stop a crewmate's own report.
const own = new Set(["report", "emit_card", "note_progress"]);

describe("appToolCall", () => {
  it("reads an app tool by the name the program gives it, bare or after the app's server", () => {
    expect(appToolCall({ kind: "other", name: "report" }, own)).toBe(true);
    expect(appToolCall({ kind: "other", name: "infinitary/emit_card" }, own)).toBe(true);
    expect(appToolCall({ kind: "other", name: "mcp_infinitary_note_progress" }, own)).toBe(true);
  });

  it("leaves a call to the gate when only its model-written title or arguments name an app tool", () => {
    expect(
      appToolCall(
        { kind: "other", name: "run_command", title: "report", rawInput: { name: "report" } },
        own,
      ),
    ).toBe(false);
    expect(
      appToolCall({ title: "Run mcp_infinitary_report", rawInput: { toolName: "report" } }, own),
    ).toBe(false);
  });

  it("leaves the program's own calls and other servers' tools to the gate", () => {
    expect(appToolCall({ kind: "execute", name: "report" }, own)).toBe(false);
    expect(appToolCall({ kind: "edit", name: "emit_card" }, own)).toBe(false);
    expect(appToolCall({ kind: "other", name: "other_server/report" }, own)).toBe(false);
    expect(appToolCall({ kind: "other", name: "mcp_github_report" }, own)).toBe(false);
    expect(appToolCall({ kind: "other", name: "infinitary/delete_everything" }, own)).toBe(false);
  });
});
