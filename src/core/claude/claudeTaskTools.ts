import {
  type HookCallback,
  type McpSdkServerConfigWithInstance,
  tool,
} from "@anthropic-ai/claude-agent-sdk";
import type {
  BashInput,
  FileEditInput,
  FileReadInput,
  FileWriteInput,
} from "@anthropic-ai/claude-agent-sdk/sdk-tools";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { crewmateToolsFor } from "../pi/crewmateTaskTools";
import { type JsonSchema, validateToolArgs, zodShapeOf } from "../session/toolArgs";
import {
  type BoundTool,
  bindTools,
  type CrewmateTool,
  type CrewmateToolDelegate,
  toolContent,
} from "../session/tools";
import { CLAUDE_SEAT_TOOL_PREFIX, CLAUDE_SEAT_TOOL_SERVER } from "../storage/sessionReader";

/**
 * The tool spec (primitives P7) over Claude's in-process tool server. Every
 * tool a Claude model gets - a crewmate's or the Firstmate's - is generated
 * here from the same bound tool the Pi side generates its tool from - the
 * name, the description, the parameters and the run - so a card, a
 * follow-up or a report reads and behaves the same whichever subscription
 * produced it, and a new tool reaches this runtime without a line here.
 */

/**
 * A call of one of the Claude client's own coding tools a coding crewmate
 * holds beside ours, typed by the arguments the SDK declares for it.
 */
export type ClaudeCodingBuiltinCall =
  | { name: "Bash"; args: BashInput }
  | { name: "Read"; args: FileReadInput }
  | { name: "Edit"; args: FileEditInput }
  | { name: "Write"; args: FileWriteInput };

export { zodShapeOf };

export function claudeToolOf(bound: BoundTool) {
  return tool(
    bound.name,
    bound.description,
    zodShapeOf(bound.parameters as JsonSchema),
    async (params, extra) => {
      const signal =
        extra !== null &&
        typeof extra === "object" &&
        "signal" in extra &&
        extra.signal instanceof AbortSignal
          ? extra.signal
          : undefined;
      if (!signal) return { content: toolContent(await bound.run(params)) };
      // Only Claude's typed MCP timeout is the give-up backstop. Ordinary
      // turn cancellation is not Claude giving up; on a computer that runs
      // work, the home's stop order ends a waiting request itself.
      const giveUp = new AbortController();
      const abort = () => {
        const reason = signal.reason;
        // MCP cancellation notifications serialize their error as String(error).
        // Read only its protocol-code prefix, never the human timeout message.
        const timedOut =
          typeof reason === "string"
            ? reason.startsWith(String(new McpError(ErrorCode.RequestTimeout, "")))
            : reason !== null &&
              typeof reason === "object" &&
              "code" in reason &&
              reason.code === ErrorCode.RequestTimeout;
        if (timedOut) giveUp.abort(reason);
      };
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
      try {
        return { content: toolContent(await bound.run(params, giveUp.signal)) };
      } finally {
        signal.removeEventListener("abort", abort);
      }
    },
  );
}

export function claudeToolsOf(tools: readonly BoundTool[]) {
  return tools.map(claudeToolOf);
}

/**
 * The app's in-process tool server for a session's bound tools, under the
 * app's one server name. Registered always-load (contract v2.0, captain
 * ruling D2): the client defers MCP tools behind ToolSearch by default,
 * which left the card contract out of context until the model asked for it
 * (22 ToolSearch calls for emit_card across the Sep 15 transcripts); these
 * tools are the session's outputs, so they are present on turn 1.
 *
 * The server is the app's own copy of the MCP server, not the SDK's
 * `createSdkMcpServer`: that one writes a tool's schema with the zod the SDK
 * bundles, an older copy that reads each schema the app's zod builds with a
 * check (`.int()`, `.min()`, `.regex()`) as the bare type beneath it, so a
 * Claude seat was served no integer, minimum, maximum, pattern, item count or
 * length (INF-744). Its list serves each tool's own JSON Schema, the one Pi
 * serves, and a call is still checked against the zod built from it.
 *
 * The transport guard (`claudeToolSurface.test.ts`) captures what this exact
 * server serves, rather than a lookalike built beside it: the client
 * truncates a tool description at 2,048 characters, and nothing noticed for
 * weeks.
 *
 * `wholeResultCharacters`, when given, is declared on every tool as the
 * client's `anthropic/maxResultSizeChars`: a longer result is the one the
 * client saves to a file and serves as a preview, in place of its own
 * 50,000-character default (docs/claude-client.md).
 */
export function claudeToolServer(
  tools: readonly BoundTool[],
  wholeResultCharacters?: number,
): McpSdkServerConfigWithInstance {
  const meta = {
    "anthropic/alwaysLoad": true,
    ...(wholeResultCharacters === undefined
      ? {}
      : { "anthropic/maxResultSizeChars": wholeResultCharacters }),
  };
  const server = new McpServer(
    { name: CLAUDE_SEAT_TOOL_SERVER, version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  const handlers = new Map<
    string,
    {
      bound: BoundTool;
      handler: (
        args: Record<string, unknown>,
        extra: unknown,
      ) => Promise<{ content: ReturnType<typeof toolContent> }>;
    }
  >();
  for (const bound of tools) {
    const served = claudeToolOf(bound);
    server.registerTool(
      served.name,
      { description: served.description, inputSchema: served.inputSchema, _meta: meta },
      served.handler,
    );
    handlers.set(bound.name, {
      bound,
      handler: served.handler as (
        args: Record<string, unknown>,
        extra: unknown,
      ) => Promise<{ content: ReturnType<typeof toolContent> }>,
    });
  }
  // Replaces the list registerTool installed, which writes each schema back
  // from its zod, and replaces its call handler so schema refusals use
  // `validateToolArgs` rather than the SDK's "Input validation error" text.
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map((bound) => ({
      name: bound.name,
      description: bound.description,
      inputSchema: bound.parameters,
      _meta: meta,
    })),
  }));
  server.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const toolName = request.params.name;
    const entry = handlers.get(toolName);
    if (!entry) {
      return {
        content: [{ type: "text" as const, text: `Tool ${toolName} not found.` }],
        isError: true,
      };
    }
    const checked = validateToolArgs(entry.bound, request.params.arguments ?? {});
    if (!checked.ok) {
      return {
        content: [{ type: "text" as const, text: checked.message }],
        isError: true,
      };
    }
    try {
      return await entry.handler(checked.data, extra);
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: error instanceof Error ? error.message : String(error),
          },
        ],
        isError: true,
      };
    }
  });
  return { type: "sdk", name: CLAUDE_SEAT_TOOL_SERVER, instance: server };
}

/**
 * The line a call of one of the app's tools by its own name comes back
 * with: the name the client serves it under (`mcp__infinitary__<name>`).
 */
export function claudeFullToolNameLine(name: string): string {
  return `There is no tool named ${name}: the app's ${name} tool is ${CLAUDE_SEAT_TOOL_PREFIX}${name}, so call it by that full name.`;
}

/**
 * The full name back for a call of one of the session's own tools by its
 * own name. Every served instruction names the app's tools as Pi serves
 * them (`report`, `note_progress`), while the client serves each under the
 * app's server (`mcp__infinitary__report`), so a model that calls the name
 * it read gets the client's bare refusal, "No such tool available", and
 * often moves on without the call (INF-2835: ten lost in a day). The client
 * asks no per-call hook about a tool it does not have, but it does ask the
 * batch's (`PostToolBatch`), with the refused call's name, and that hook's
 * context reaches the model inside the same tool result, so the refusal
 * carries the full name and the next call can be the right one
 * (`claudeToolNames.integration.test.ts`). Only a name that is exactly one
 * of the session's own tools is answered: the client names none of its own
 * tools that way.
 */
export function claudeToolNameHint(tools: readonly BoundTool[]): HookCallback {
  const own = new Set(tools.map((bound) => bound.name));
  return async (input) => {
    if (input.hook_event_name !== "PostToolBatch") return {};
    const named = [...new Set(input.tool_calls.map((call) => call.tool_name))].filter((name) =>
      own.has(name),
    );
    if (named.length === 0) return {};
    return {
      hookSpecificOutput: {
        hookEventName: "PostToolBatch",
        additionalContext: named.map(claudeFullToolNameLine).join("\n"),
      },
    };
  };
}

export function claudeCrewmateTools(
  delegate: CrewmateToolDelegate,
  tools: readonly CrewmateTool[] = crewmateToolsFor(),
) {
  return claudeToolsOf(bindTools(tools, delegate));
}
