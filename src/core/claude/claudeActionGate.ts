import type { CanUseTool, HookCallback } from "@anthropic-ai/claude-agent-sdk";
import type { GateAction, GateVerdict } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import {
  afterCall,
  afterWords,
  beforeCall,
  beforeWords,
  type CrewHooks,
  hookAction,
} from "../hooks/hookStep";
import { claudePass, editedPaths, gateAction } from "../policy/actionKinds";
import { type ActionGateAsk, gateCall } from "../policy/gateCall";

/**
 * A Claude crewmate's two entry points to the action gate
 * (docs/action-gate.md, "Claude"):
 *
 * - The `PreToolUse` hook, which the client asks before every call in
 *   every mode, bypass included. It only refuses or passes a call on to
 *   the client's own permission check, never allows one, so a company's
 *   managed rules still hold.
 * - `canUseTool`, which the client asks when its own check holds a call:
 *   in auto mode its reviewer escalated it, or a managed `ask` rule
 *   matched. Such a call is held: only the captain's yes on a consent card
 *   lets it run. In ask-first mode, where the client runs only when a
 *   Claude Code policy turns off both bypass and auto mode, the client asks
 *   for every call no rule allows: a read or an edit inside the working
 *   copy runs on the hook's verdict, and any other call is held, since that
 *   policy asks a person's yes for each.
 *
 * With the person's hooks on (docs/hooks.md), the `PreToolUse` hook runs
 * them first and hands the gate their stop or ask, and an in-app
 * `PostToolUse` hook runs the after-call hooks, whose failure the model
 * reads with the call's result. The client asks both in every mode, even
 * with its own hooks turned off.
 */

export type ClaudeActionGateInput = {
  cwd: string;
  approval: () => CrewApproval | undefined;
  ask: ActionGateAsk | undefined;
  /**
   * The mode the client runs in: the one it reported at start, or the one
   * the session asked for before it reported any. A policy can put the
   * client in another mode than the one asked for.
   */
  clientMode: () => string;
  /** The person's turned-on hooks for this task; none while Hooks is off. */
  hooks?: CrewHooks;
  /** Told each file a write or edit the hook lets run writes (`SessionSpec.edits`). */
  edits?: (path: string) => void;
};

/** The most hook verdicts kept for the permission check that may follow. */
const KEPT_VERDICTS_MAX = 256;

export function claudeActionGate(input: ClaudeActionGateInput): {
  hook: HookCallback;
  canUseTool: CanUseTool;
  after: HookCallback;
} {
  const ran = new Map<string, GateVerdict>();
  const keep = (id: string, verdict: GateVerdict) => {
    ran.set(id, verdict);
    if (ran.size > KEPT_VERDICTS_MAX) {
      const oldest = ran.keys().next().value;
      if (oldest !== undefined) ran.delete(oldest);
    }
  };
  const action = (tool: string, toolInput: unknown, held: boolean): GateAction =>
    gateAction("claude", tool, toolInput, claudePass(input.cwd, tool, toolInput), {
      ...(held ? { held: true as const } : {}),
      // The client's own reviewer decides each call in auto mode: Infinitary's is not asked as well.
      ...(input.clientMode() === "auto" ? { runtimeReviews: true as const } : {}),
    });
  const decide = (tool: string, toolInput: unknown, held: boolean, signal?: AbortSignal) =>
    gateCall(input.approval(), input.ask, action(tool, toolInput, held), signal);
  const hook: HookCallback = async (hookInput, toolUseId, options) => {
    if (hookInput.hook_event_name !== "PreToolUse") return {};
    const hooks = await beforeCall(
      input.hooks,
      "claude",
      input.cwd,
      hookInput.tool_name,
      hookInput.tool_input,
      { signal: options.signal },
    );
    const verdict = hooks.stop
      ? await gateCall(
          input.approval(),
          input.ask,
          {
            ...action(hookInput.tool_name, hookInput.tool_input, false),
            hook: hookAction(hooks.stop.answer, hooks.stop),
          },
          options.signal,
        )
      : await decide(hookInput.tool_name, hookInput.tool_input, false, options.signal);
    const said = beforeWords(hooks.notes);
    if (!verdict.run)
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: [verdict.text ?? "", said].filter(Boolean).join("\n"),
        },
      };
    if (claudePass(input.cwd, hookInput.tool_name, hookInput.tool_input) === "edit")
      for (const path of editedPaths(
        "claude",
        input.cwd,
        hookInput.tool_name,
        hookInput.tool_input,
      ))
        input.edits?.(path);
    const id = toolUseId ?? hookInput.tool_use_id;
    if (id) keep(id, verdict);
    return said
      ? { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: said } }
      : {};
  };
  const canUseTool: CanUseTool = async (tool, toolInput, options) => {
    const mode = input.clientMode();
    const held =
      mode === "auto" ||
      options.matchedAskRule !== undefined ||
      (mode === "default" && claudePass(input.cwd, tool, toolInput) === undefined);
    const earlier = ran.get(options.toolUseID);
    ran.delete(options.toolUseID);
    // The hook's verdict stands unless the client held the call; a held call
    // still runs on the hook's consent, since that already used the
    // captain's one yes for this exact call.
    const verdict =
      earlier?.run && (!held || earlier.step === "consent")
        ? earlier
        : await decide(tool, toolInput, held, options.signal);
    return verdict.run
      ? { behavior: "allow", updatedInput: toolInput }
      : { behavior: "deny", message: verdict.text ?? "" };
  };
  const after: HookCallback = async (hookInput, _toolUseId, options) => {
    if (hookInput.hook_event_name !== "PostToolUse") return {};
    const ran = await afterCall(
      input.hooks,
      "claude",
      input.cwd,
      hookInput.tool_name,
      hookInput.tool_input,
      hookInput.tool_response,
      { signal: options.signal },
    );
    if (ran.fail)
      void input
        .ask?.({
          ...action(hookInput.tool_name, hookInput.tool_input, false),
          hook: hookAction("fail-result", ran.fail),
        })
        .catch(() => {});
    const words = afterWords(ran);
    if (!words) return {};
    // A failed result's words go once, as the block's reason; other words join the result.
    return ran.fail
      ? { decision: "block" as const, reason: words }
      : { hookSpecificOutput: { hookEventName: "PostToolUse" as const, additionalContext: words } };
  };
  return { hook, canUseTool, after };
}
