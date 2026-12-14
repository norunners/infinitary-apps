import type { AgentSession } from "@earendil-works/pi-coding-agent";
import {
  afterCall,
  afterWords,
  beforeCall,
  beforeWords,
  type CrewHooks,
  hookAction,
} from "../hooks/hookStep";
import { editedPaths, gateAction, piPass } from "../policy/actionKinds";
import { gateCall } from "../policy/gateCall";
import type { SessionSpec } from "../session/session";
import { piToolsOf } from "./toolSpec";

/**
 * Puts a crewmate's action gate (docs/action-gate.md) behind Pi's own check
 * on each tool call. Installed before the session wraps the check with its
 * safe stop, so a stop that stands once the gate answers still blocks the
 * call. Only the app's own tools pass as the app's: Pi's shell and web
 * search are custom tools too, and the gate decides each of their calls.
 *
 * The person's hooks (docs/hooks.md) run first, and their stop or ask goes
 * to the gate with the call; after a call its after-call hooks run, and a
 * hook that fails the result makes it an error carrying the hook's words.
 * A write or edit the gate lets run is told to `spec.edits` before it runs.
 */
export function gatePiCalls(
  session: Pick<AgentSession, "agent" | "sessionId"> | undefined,
  spec: Pick<SessionSpec, "cwd" | "tools" | "approval" | "actionGate" | "hooks" | "edits">,
): void {
  const agent = session?.agent;
  if (!agent) return;
  const appTools: ReadonlySet<string> = new Set(piToolsOf(spec.tools).map((tool) => tool.name));
  const hooks: CrewHooks | undefined = spec.hooks
    ? { ...spec.hooks, sessionId: () => session.sessionId }
    : undefined;
  /** The words of each running call's before-call hooks, read with its result. */
  const notes = new Map<string, string[]>();
  const before = agent.beforeToolCall;
  agent.beforeToolCall = async (context, signal) => {
    const result = await before?.call(agent, context, signal);
    if (result?.block) return result;
    const { name } = context.toolCall;
    const input = context.args;
    const ran = await beforeCall(hooks, "pi", spec.cwd, name, input, {
      appTools,
      ...(signal ? { signal } : {}),
    });
    const action = gateAction("pi", name, input, piPass(spec.cwd, name, input, appTools));
    const verdict = await gateCall(
      spec.approval?.(),
      spec.actionGate,
      ran.stop
        ? {
            ...action,
            hook: hookAction(ran.stop.answer, ran.stop),
          }
        : action,
      signal,
    );
    if (verdict.run) {
      if (ran.notes.length > 0) notes.set(context.toolCall.id, ran.notes);
      if (action.pass === "edit")
        for (const path of editedPaths("pi", spec.cwd, name, input)) spec.edits?.(path);
      return result;
    }
    const said = beforeWords(ran.notes);
    return { block: true, reason: [verdict.text ?? "", said].filter(Boolean).join("\n") };
  };
  if (!hooks) return;
  const after = agent.afterToolCall;
  agent.afterToolCall = async (context, signal) => {
    const earlier = await after?.call(agent, context, signal);
    const { name } = context.toolCall;
    const ran = await afterCall(hooks, "pi", spec.cwd, name, context.args, context.result, {
      appTools,
      ...(signal ? { signal } : {}),
    });
    const said = notes.get(context.toolCall.id) ?? [];
    notes.delete(context.toolCall.id);
    const words = afterWords(ran, said);
    if (!words) return earlier;
    if (ran.fail)
      void spec
        .actionGate?.({
          ...gateAction("pi", name, context.args, piPass(spec.cwd, name, context.args, appTools)),
          hook: hookAction("fail-result", ran.fail),
        })
        .catch(() => {});
    const content = earlier?.content ?? context.result.content;
    return {
      ...earlier,
      content: [...content, { type: "text", text: words }],
      ...(ran.fail ? { isError: true } : {}),
    };
  };
}
