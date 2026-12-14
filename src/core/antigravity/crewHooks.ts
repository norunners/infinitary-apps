import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  afterCall,
  afterWords,
  beforeCall,
  beforeWords,
  type CrewHooks,
  hookAction,
} from "../hooks/hookStep";
import { acpPass, editedPaths, gateAction } from "../policy/actionKinds";
import { gateCall } from "../policy/gateCall";
import type { SessionSpec } from "../session/session";
import { CLAUDE_SEAT_TOOL_SERVER } from "../storage/sessionReader";

/**
 * The program's hooks in a crewmate's folder (`<gemini-dir>/config/hooks.json`):
 * before every tool call the program asks over the protocol, whatever its own
 * permission rules would let run, so the action gate answers each one
 * (docs/action-gate.md, "Antigravity"). `force_ask` ignores a grant the
 * program remembered. The hook runs through `sh -c`, or `cmd /c` on Windows,
 * where `echo` prints the same line.
 */
export function crewHooks(platform: NodeJS.Platform) {
  return {
    "infinitary-action-gate": {
      PreToolUse: [
        {
          matcher: "*",
          hooks: [
            {
              type: "command",
              command:
                platform === "win32"
                  ? 'echo {"decision":"force_ask"}'
                  : `printf '%s' '{"decision":"force_ask"}'`,
              timeout: 10,
            },
          ],
        },
      ],
    },
  };
}

/** Write `crewHooks` into a crewmate's program folder, readable by its owner only. */
export async function writeCrewHooks(home: string, platform: NodeJS.Platform): Promise<void> {
  await mkdir(join(home, "config"), { recursive: true, mode: 0o700 });
  await writeFile(
    join(home, "config", "hooks.json"),
    `${JSON.stringify(crewHooks(platform), null, 2)}\n`,
    { mode: 0o600 },
  );
}

type Json = Record<string, unknown>;
type Answer = { outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } };

/** A protocol tool call's name, or its kind when it has none. */
function toolOf(call: Json): string {
  return typeof call.name === "string" && call.name !== ""
    ? call.name
    : typeof call.kind === "string"
      ? call.kind
      : "tool";
}

/** The program's answer picking the option of `kind`, or cancelling when it offers none. */
export function pickOption(options: readonly Json[], kind: "allow_once" | "reject_once"): Answer {
  const pick = options.find((option) => option.kind === kind);
  return pick && typeof pick.optionId === "string"
    ? { outcome: { outcome: "selected", optionId: pick.optionId } }
    : { outcome: { outcome: "cancelled" } };
}

/**
 * The protocol's kinds for the program's own shell, file and web calls: a
 * call of one of these is the program's, whatever its title says, so a
 * command titled like an app tool still reaches the gate.
 */
const PROGRAM_EFFECT_KINDS: ReadonlySet<string> = new Set([
  "execute",
  "edit",
  "delete",
  "move",
  "fetch",
]);

/** The forms the program names an app tool by, after the app's own server. */
const APP_SERVER_PREFIXES = [`${CLAUDE_SEAT_TOOL_SERVER}/`, `mcp_${CLAUDE_SEAT_TOOL_SERVER}_`];

/**
 * Whether a permission question's call is one of the session's own app
 * tools. Only the tool's name counts, which the program sets (`run_command`,
 * `write_file`), bare or after the app's server (`report`,
 * `infinitary/report`, `mcp_infinitary_report`): the title and the
 * arguments are written from what the model sent, so a call could shape
 * either to read as an app tool.
 */
export function appToolCall(call: Json, own: ReadonlySet<string>): boolean {
  if (typeof call.kind === "string" && PROGRAM_EFFECT_KINDS.has(call.kind)) return false;
  const name = typeof call.name === "string" ? call.name : "";
  return [
    name,
    ...APP_SERVER_PREFIXES.map((prefix) =>
      name.startsWith(prefix) ? name.slice(prefix.length) : "",
    ),
  ].some((each) => each !== "" && own.has(each));
}

/**
 * The action gate's answers to a crewmate's program (docs/action-gate.md,
 * "Antigravity"). A call runs once, never always: a remembered grant would
 * skip the gate on the next such call and leave rules behind in the
 * program's settings.
 */
export class CrewGate {
  /**
   * The gate's words for each call it stopped since the last prompt went
   * out: the protocol's rejection carries none, so they head the next one.
   */
  private stopped: string[] = [];
  /** Each call the program began and has not reported done, as it named it, for the after-call hooks. */
  private readonly calls = new Map<string, Json>();

  constructor(
    /** The session's spec, with the program's conversation id, which a person's hook reads as its session. */
    private readonly spec: () => Pick<
      SessionSpec,
      "cwd" | "approval" | "actionGate" | "tools" | "hooks" | "edits"
    > & {
      sessionId?: string;
    },
  ) {}

  private hooks(): CrewHooks | undefined {
    const hooks = this.spec().hooks;
    return hooks ? { ...hooks, sessionId: () => this.spec().sessionId ?? "" } : undefined;
  }

  private actionOf(call: Json, tool: string) {
    const spec = this.spec();
    return gateAction(
      "antigravity",
      tool,
      call.rawInput ?? {},
      acpPass(spec.cwd, call, appToolCall(call, new Set(spec.tools.map((each) => each.name)))),
    );
  }

  async answer(toolCall: unknown, options: readonly Json[]): Promise<Answer> {
    const call = typeof toolCall === "object" && toolCall !== null ? (toolCall as Json) : {};
    const tool = toolOf(call);
    const spec = this.spec();
    const action = this.actionOf(call, tool);
    // The person's hooks read the call whole, by the protocol's kind and locations.
    const ran = await beforeCall(this.hooks(), "antigravity", spec.cwd, tool, call);
    const verdict = await gateCall(
      spec.approval?.(),
      spec.actionGate,
      ran.stop
        ? {
            ...action,
            hook: hookAction(ran.stop.answer, ran.stop),
          }
        : action,
    );
    // The protocol's answer carries no words, so a hook's words lead the next prompt.
    const said = beforeWords(ran.notes);
    if (said) this.stopped.push(said);
    if (verdict.run) {
      if (action.pass === "edit")
        for (const path of editedPaths("antigravity", spec.cwd, tool, call)) spec.edits?.(path);
      return pickOption(options, "allow_once");
    }
    if (verdict.text) this.stopped.push(verdict.text);
    return pickOption(options, "reject_once");
  }

  /**
   * The person's after-call hooks on a call the program reported done
   * (docs/hooks.md, "Antigravity"). The program's own after-call hook fails
   * open and cannot reach the app, so the app runs them here: their words
   * lead the next prompt, and `fails` is true when a hook failed the
   * result, which ends the turn so the crewmate reads them before it goes
   * on.
   */
  async after(call: Json, result: string): Promise<{ fails: boolean }> {
    const hooks = this.hooks();
    if (!hooks) return { fails: false };
    const spec = this.spec();
    const tool = toolOf(call);
    const ran = await afterCall(hooks, "antigravity", spec.cwd, tool, call, result);
    const words = afterWords(ran);
    if (words) this.stopped.push(words);
    if (ran.fail)
      void spec
        .actionGate?.({
          ...this.actionOf(call, tool),
          hook: hookAction("fail-result", ran.fail),
        })
        .catch(() => {});
    return { fails: ran.fail !== undefined };
  }

  /** A call the program began, kept while the person's hooks are on. */
  began(id: string, call: Json): void {
    if (this.spec().hooks) this.calls.set(id, call);
  }

  /**
   * A call the program reported done: its after-call hooks run, and `fail`
   * runs when one failed it, which ends the turn so their words lead the next prompt.
   */
  ended(id: string, result: string, fail: () => unknown): void {
    const call = this.calls.get(id);
    this.calls.delete(id);
    if (call)
      void this.after(call, result).then(({ fails }) => {
        if (fails) fail();
      });
  }

  /**
   * The next prompt's block of the words held since the last one. The
   * program joins a prompt's text blocks with nothing between them
   * (agy 1.5.26), so the words end with a blank line of their own.
   */
  words(): Json[] {
    const stopped = this.stopped.splice(0);
    return stopped.length > 0 ? [{ type: "text", text: `${stopped.join("\n\n")}\n\n` }] : [];
  }
}
