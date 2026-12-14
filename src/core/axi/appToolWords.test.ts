import { describe, expect, it } from "vitest";
import { APP_TOOL_COMMANDS } from "./appToolRegistry";
import {
  appTool,
  appToolWordsMode,
  BRIDGED_APP_TOOL_NAMES,
  DISTINCTIVE_BRIDGED_APP_TOOLS,
  keepAppToolMentions,
  renderAppToolMentions,
  renderKeptAppToolMentions,
  withAppToolWords,
} from "./appToolWords";

/**
 * INF-9584 part 3 (`served-words`): every served mention of the 22 bridged
 * crewmate app tools goes through one helper, naming tools until a runtime's
 * switch is on and `<command> <verb>` once it is on.
 */
describe("appToolWords (INF-9584 part 3)", () => {
  it("defaults to tools mode and maps every bridged tool to itself", () => {
    expect(appToolWordsMode()).toBe("tools");
    expect(BRIDGED_APP_TOOL_NAMES).toHaveLength(22);
    expect(DISTINCTIVE_BRIDGED_APP_TOOLS).toHaveLength(18);
    for (const tool of BRIDGED_APP_TOOL_NAMES) {
      expect(appTool(tool)).toBe(tool);
      expect(appTool(tool, "tools")).toBe(tool);
    }
  });

  it("maps every bridged tool to its registry command and verb in commands mode", () => {
    const expected = new Map<string, string>();
    for (const entry of APP_TOOL_COMMANDS) {
      for (const { verb, tool } of entry.verbs) {
        expected.set(tool, `${entry.command} ${verb}`);
      }
    }

    withAppToolWords("commands", () => {
      expect(appToolWordsMode()).toBe("commands");
      for (const tool of BRIDGED_APP_TOOL_NAMES) {
        expect(appTool(tool)).toBe(expected.get(tool));
      }
      expect(appTool("emit_card", "tools")).toBe("emit_card");
    });

    expect(appToolWordsMode()).toBe("tools");
  });

  it("propagates mode across async boundaries and restores nested modes", async () => {
    const seen = await withAppToolWords("commands", async () => {
      await Promise.resolve();
      const outer = appTool("check_change");
      const inner = await withAppToolWords("tools", async () => {
        await Promise.resolve();
        return appTool("check_change");
      });
      const afterInner = appTool("check_change");
      return { outer, inner, afterInner };
    });

    expect(seen).toEqual({
      outer: "infinitary-change-axi check",
      inner: "check_change",
      afterInner: "infinitary-change-axi check",
    });
    expect(appTool("check_change")).toBe("check_change");
  });

  it("expands {{tool:...}} placeholders in both modes and refuses unknown names", () => {
    const sample = "Call {{tool:prepare_change}}, then {{tool:open_change}} and {{tool:report}}.";
    expect(renderAppToolMentions(sample)).toBe("Call prepare_change, then open_change and report.");
    expect(renderAppToolMentions(sample, "commands")).toBe(
      "Call infinitary-change-axi prepare, then infinitary-change-axi open and infinitary-task-axi report.",
    );
    expect(withAppToolWords("commands", () => renderAppToolMentions(sample))).toBe(
      "Call infinitary-change-axi prepare, then infinitary-change-axi open and infinitary-task-axi report.",
    );
    expect(renderAppToolMentions("Plain text without placeholders")).toBe(
      "Plain text without placeholders",
    );
    expect(() => renderAppToolMentions("Bad {{tool:not_a_real_tool}}")).toThrow(
      /Unknown bridged app tool placeholder: not_a_real_tool/,
    );
  });
});

// The captain's answer on INF-9705's review (fix-here): a brief one task
// files for another is kept whole and read in its reader's words.
describe("a kept brief", () => {
  it("keeps every mention a placeholder until its reader renders it", () => {
    const kept = keepAppToolMentions(
      () =>
        `Show it with ${appTool("emit_card")}; ${renderAppToolMentions("then {{tool:report}}")}.`,
    );
    expect(kept).toBe("Show it with {{tool:emit_card}}; then {{tool:report}}.");
    expect(renderKeptAppToolMentions(kept, "tools")).toBe("Show it with emit_card; then report.");
    expect(withAppToolWords("commands", () => renderKeptAppToolMentions(kept))).toBe(
      "Show it with infinitary-card-axi emit; then infinitary-task-axi report.",
    );
  });

  it("leaves a placeholder the captain's own words hold that names no tool", () => {
    expect(renderKeptAppToolMentions("They typed {{tool:x}}.", "commands")).toBe(
      "They typed {{tool:x}}.",
    );
  });
});
