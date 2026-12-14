import { type McpPolicy, serverAllowed, toolDenied } from "@shared/mcpPolicy";
import type { IntegrationActionSpec, IntegrationConnection } from "./binding";
import { serverBlockedWords, toolDeniedWords } from "./heldWords";

/**
 * The administrator's MCP limits on one connection (docs/managed-policy.md,
 * "MCP servers"), for the service's call, ask and listing paths. A connection
 * that is not one MCP server, or an action that is not one MCP tool, has none.
 */

/** Whether the policy denies this action's MCP tool on its server. */
export function mcpToolDenied(
  policy: McpPolicy,
  connection: Pick<IntegrationConnection, "mcpServer">,
  spec: Pick<IntegrationActionSpec, "mcpTool">,
): boolean {
  const server = connection.mcpServer;
  if (!server || spec.mcpTool === undefined) return false;
  return toolDenied(policy.deniedMcpTools, server, spec.mcpTool);
}

/**
 * Why the policy refuses a call on this connection, named `name`: its server
 * is not on every allowlist, or, given an action, its tool is denied.
 * Undefined for a call the policy allows.
 */
export function mcpRefusal(
  policy: McpPolicy,
  connection: Pick<IntegrationConnection, "mcpServer">,
  name: string,
  spec?: Pick<IntegrationActionSpec, "mcpTool">,
): string | undefined {
  const server = connection.mcpServer;
  if (!server) return undefined;
  if (!serverAllowed(policy.allowedMcpServers, server)) return serverBlockedWords(name);
  if (spec && mcpToolDenied(policy, connection, spec))
    return toolDeniedWords(name, spec.mcpTool ?? "");
  return undefined;
}
