import type { GateAction, GateVerdict } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import { describe, expect, it } from "vitest";
import { actionKey, gateOrder, verdictOf } from "../policy/actionOrder";
import { claudeActionGate } from "./claudeActionGate";

/**
 * A Claude crewmate's entry points to the action gate (INF-10838's brief:
 * "Claude: the PreToolUse hook and canUseTool"), with a stand-in home that
 * stops every call it is asked about, and the captain's words "when we know
 * claude ... is forced to auto review, we should disable ours to avoid
 * double gates".
 */

const signal = new AbortController().signal;

function gate(mode: CrewApproval["mode"], clientMode: string) {
  const asked: GateAction[] = [];
  const ask = async (action: GateAction): Promise<GateVerdict> => {
    asked.push(action);
    return { run: false, step: "ask", key: actionKey(action), text: "stopped by the gate" };
  };
  return {
    asked,
    ...claudeActionGate({
      cwd: "/work",
      approval: () => ({ mode }),
      ask,
      clientMode: () => clientMode,
    }),
  };
}

const pre = (tool: string, input: unknown) => ({
  hook_event_name: "PreToolUse" as const,
  tool_name: tool,
  tool_input: input,
  tool_use_id: "u1",
  session_id: "s",
  transcript_path: "/t",
  cwd: "/work",
});

describe("the PreToolUse hook", () => {
  it("denies a command the gate stops, with the gate's words", async () => {
    const { hook, asked } = gate("ask", "bypassPermissions");
    const out = await hook(pre("Bash", { command: "curl https://example.com" }) as never, "u1", {
      signal,
    });
    expect(out).toMatchObject({
      hookSpecificOutput: {
        permissionDecision: "deny",
        permissionDecisionReason: "stopped by the gate",
      },
    });
    expect(asked).toHaveLength(1);
  });

  it("passes a read on to the client without asking the home", async () => {
    const { hook, asked } = gate("ask", "bypassPermissions");
    expect(await hook(pre("Read", { file_path: "/etc/hosts" }) as never, "u1", { signal })).toEqual(
      {},
    );
    expect(asked).toEqual([]);
  });

  it("marks a call the client's own auto mode reviews, so the home asks no reviewer", async () => {
    const { hook, asked } = gate("auto", "auto");
    await hook(pre("Bash", { command: "ls -la /" }) as never, "u1", { signal });
    expect(asked[0]).toMatchObject({ runtimeReviews: true });
  });
});

describe("canUseTool", () => {
  it("treats a call the client's auto mode escalated as held for the captain's yes", async () => {
    const { canUseTool, asked } = gate("auto", "auto");
    const out = await canUseTool("Bash", { command: "rm -rf build" }, {
      signal,
      toolUseID: "u2",
    } as never);
    expect(out).toEqual({ behavior: "deny", message: "stopped by the gate" });
    expect(asked[0]).toMatchObject({ held: true });
  });

  it("treats a call a managed ask rule matched as held, even under Full access", async () => {
    const { canUseTool, asked } = gate("full", "bypassPermissions");
    await canUseTool("Bash", { command: "git push" }, {
      signal,
      toolUseID: "u3",
      matchedAskRule: { source: "policySettings", toolName: "Bash", ruleContent: "git push:*" },
    } as never);
    expect(asked[0]).toMatchObject({ held: true });
  });
});

// INF-10838's brief: "ask refuses unless the captain's yes on a consent card
// covers that exact action, once" - under Ask first, a Claude client in its
// default mode asks the hook and then canUseTool about the same call.
describe("the captain's yes through both entry points", () => {
  it("runs the approved call once across the hook and canUseTool, and stops the same call again", async () => {
    const command = { command: "curl https://example.com" };
    const grants = new Set([actionKey({ tool: "Bash", input: JSON.stringify(command) })]);
    const ask = async (action: GateAction): Promise<GateVerdict> => {
      const key = actionKey(action);
      const outcome = await gateOrder(
        {
          mode: "ask",
          held: action.held === true,
          runtimeReviews: false,
          cut: false,
          grant: grants.has(key),
        },
        async () => "allow",
      );
      if (outcome.usesGrant) grants.delete(key);
      return verdictOf(outcome, key);
    };
    const { hook, canUseTool } = claudeActionGate({
      cwd: "/work",
      approval: () => ({ mode: "ask" }),
      ask,
      clientMode: () => "default",
    });
    expect(await hook(pre("Bash", command) as never, "u1", { signal })).toEqual({});
    expect(await canUseTool("Bash", command, { signal, toolUseID: "u1" } as never)).toEqual({
      behavior: "allow",
      updatedInput: command,
    });
    expect(await hook(pre("Bash", command) as never, "u2", { signal })).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny" },
    });
  });
});
