import type {
  CallToolResult,
  Client,
  ReadResourceResult,
  Resource,
  Tool,
} from "@modelcontextprotocol/client";
import { cutText, cutTextEnd } from "@shared/textCut";
import { z } from "zod";
import type { IntegrationActionSpec, IntegrationAnswer, IntegrationEventSpec } from "../../binding";
import { slackChannelScope, slackEffect, slackScoped } from "./slack";
import { SLACK_EVENTS } from "./slackEvents";
import type { McpSavedResource, McpSavedServer, McpSavedTool } from "./store";

/** What an MCP server's lists, tools and resources become as an integration's actions, events and answers. */

export const MCP_RESOURCE_EVENT = "resource_changed";
/** The action that reads a resource, beside the server's own tools. */
export const MCP_READ_RESOURCE = "read_resource";
/** What the read of a resource does, the same whatever the server offers. */
// i18n-exempt: words served to the crew, which stay English
export const READ_RESOURCE_DESCRIPTION = "Read one of the server's resources by its address.";
/** Resources the read action's offer names; the event's items name every one. */
const RESOURCES_NAMED = 20;

export async function listed(client: Client): Promise<{
  tools: Tool[];
  resources: Resource[];
  /** The server declares resources (`capabilities.resources`), whether or not it lists any now. */
  declared: boolean;
  subscribe: boolean;
}> {
  const capabilities = client.getServerCapabilities() ?? {};
  const tools: Tool[] = [];
  if (capabilities.tools) {
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
  }
  const resources: Resource[] = [];
  if (capabilities.resources) {
    let cursor: string | undefined;
    do {
      const page = await client.listResources(cursor ? { cursor } : undefined);
      resources.push(...page.resources);
      cursor = page.nextCursor;
    } while (cursor);
  }
  return {
    tools,
    resources,
    declared: capabilities.resources !== undefined,
    subscribe: capabilities.resources?.subscribe === true,
  };
}

/**
 * The lists a row keeps: each tool with its action's name - the one it had
 * before, so an action turned off stays off - and each resource.
 */
export function savedLists(
  lists: { tools: Tool[]; resources: Resource[]; declared: boolean; subscribe: boolean },
  before?: McpSavedServer,
): Pick<McpSavedServer, "tools" | "resources" | "subscribe" | "noResources"> {
  const taken = new Set<string>(lists.declared ? [MCP_READ_RESOURCE] : []);
  const earlier = new Map((before?.tools ?? []).map((tool) => [tool.tool, tool.action]));
  const names = new Map<string, string>();
  for (const tool of lists.tools) {
    const name = earlier.get(tool.name);
    if (name && !taken.has(name)) {
      taken.add(name);
      names.set(tool.name, name);
    }
  }
  for (const tool of lists.tools)
    if (!names.has(tool.name)) names.set(tool.name, actionName(tool.name, taken));
  return {
    tools: lists.tools.map(
      (tool): McpSavedTool => ({
        tool: tool.name,
        action: names.get(tool.name) as string,
        ...((tool.title ?? tool.annotations?.title)
          ? { title: (tool.title ?? tool.annotations?.title) as string }
          : {}),
        ...(tool.description ? { description: tool.description } : {}),
        readOnly: tool.annotations?.readOnlyHint === true,
        schema: tool.inputSchema as Record<string, unknown>,
      }),
    ),
    resources: lists.resources.map(
      (resource): McpSavedResource => ({
        uri: resource.uri,
        name: resource.name,
        ...(resource.title ? { title: resource.title } : {}),
      }),
    ),
    subscribe: lists.subscribe,
    // Set only while it says more than `resources` does: an empty list alone cannot tell
    // a server that lists none from one that declares no resources.
    noResources: lists.declared && lists.resources.length === 0 ? true : undefined,
  };
}

/** A tool's name as an action's: lowercase words joined by underscores, never one already taken. */
export function actionName(tool: string, taken: Set<string>): string {
  let base = tool
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(base)) base = `tool_${base}`.replace(/_+$/, "");
  base = base.slice(0, 48).replace(/_+$/, "");
  let name = base;
  for (let count = 2; taken.has(name); count++) {
    const suffix = `_${count}`;
    name = `${base.slice(0, 48 - suffix.length)}${suffix}`;
  }
  taken.add(name);
  return name;
}

export const looseInput = z.record(z.string(), z.unknown());

/**
 * The server's tools as actions: each reads when the server marks it
 * read-only and changes otherwise, except at Slack's address, where the
 * binding's own table says what each does and a send's yes covers one
 * conversation (`./slack.ts`).
 */
export function actionsOf(server: McpSavedServer, slack: boolean): IntegrationActionSpec[] {
  const actions: IntegrationActionSpec[] = server.tools.map((tool) => ({
    name: tool.action,
    label: clip(tool.title ?? tool.tool, 64),
    effect: slack ? slackEffect(tool.tool) : tool.readOnly ? "reads" : "changes",
    description: tool.description ?? `The server's ${tool.tool} tool.`,
    input: looseInput,
    schema: tool.schema,
    mcpTool: tool.tool,
    ...(slack && slackScoped(tool.tool) ? { scope: slackChannelScope } : {}),
  }));
  if (server.resources.length > 0 || server.noResources) {
    const named = server.resources
      .slice(0, RESOURCES_NAMED)
      .map((resource) => `${resource.uri} (${titleOf(resource)})`);
    const more = server.resources.length - named.length;
    const list = `${named.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
    actions.push({
      name: MCP_READ_RESOURCE,
      label: "Read a resource",
      effect: "reads",
      // The addresses stay out of the description, which every yes binds, so a
      // resource the server adds or drops keeps Always allow (INF-8365 part 2).
      description: READ_RESOURCE_DESCRIPTION,
      // i18n-exempt: words served to the crew, which stay English
      offers: `Its resources now: ${named.length > 0 ? list : "none"}.`,
      // An earlier build offered no read while the server listed none.
      ...(named.length > 0
        ? {
            // i18n-exempt: an earlier build's served words, matched against kept yeses
            earlier: `Read one of the server's resources by its address: ${list}.`,
          }
        : {}),
      input: z.strictObject({ uri: z.string().min(1).max(2048) }),
    });
  }
  return actions;
}

export function eventsOf(
  server: McpSavedServer,
  slack: boolean,
): { events?: IntegrationEventSpec[] } {
  const events = [...(slack ? SLACK_EVENTS : [])];
  if (server.subscribe && server.resources.length > 0)
    events.push({
      name: MCP_RESOURCE_EVENT,
      label: "A resource changed",
      description: `Fires when the server says one of its resources changed; each item names the resource's address, and ${MCP_READ_RESOURCE} reads what it holds now.`,
      every: 1,
    });
  return events.length > 0 ? { events } : {};
}

export function titleOf(resource: Pick<McpSavedResource, "name" | "title">): string {
  return resource.title ?? resource.name;
}

/** The end of `text`, when what matters is how it ended. */
export function clipStart(text: string, length: number): string {
  return text.length <= length ? text : `…${cutTextEnd(text, length - 1)}`;
}

export function clip(text: string, length: number): string {
  return text.length <= length ? text : `${cutText(text, length - 1)}…`;
}

export function toolAnswer(result: CallToolResult | { toolResult: unknown }): IntegrationAnswer {
  if ("toolResult" in result) return { text: JSON.stringify(result.toolResult) };
  const parts = (result.content ?? []).map((block) => {
    switch (block.type) {
      case "text":
        return block.text;
      case "resource":
        return "text" in block.resource
          ? block.resource.text
          : `[${block.resource.mimeType ?? "binary"} at ${block.resource.uri}]`;
      case "resource_link":
        return `[${block.name}: ${block.uri}]`;
      case "image":
      case "audio":
        return `[${block.type} ${block.mimeType}, not shown]`;
      default:
        return `[${(block as { type: string }).type}]`;
    }
  });
  const text =
    parts.length > 0
      ? parts.join("\n")
      : result.structuredContent
        ? JSON.stringify(result.structuredContent)
        : "The tool answered with nothing.";
  return result.isError ? { text: `The tool failed: ${text}`, refused: "refused" } : { text };
}

export function resourceAnswer(result: ReadResourceResult): string {
  const parts = result.contents.map((content) =>
    "text" in content && typeof content.text === "string"
      ? content.text
      : `[${content.mimeType ?? "binary"} at ${content.uri}, not shown]`,
  );
  return parts.length > 0 ? parts.join("\n") : "The resource is empty.";
}
