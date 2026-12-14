import type { IntegrationView } from "@shared/integrations";

/** Why a row is listed and never started: its view's `held`, or `server-policy` for its `blocked`. */
export type HeldReason = NonNullable<IntegrationView["held"]> | "server-policy";

/** A view's reason, as the crew's list and `show` name it. */
export const heldReason = (
  view: Pick<IntegrationView, "held" | "blocked">,
): HeldReason | undefined => (view.blocked ? "server-policy" : view.held);

/**
 * What the first mate and crew read about a row the administrator's policy
 * holds (docs/managed-policy.md): without it a held server reads as healthy
 * until a call is refused.
 */
export const HELD_ROSTER_WORDS: Record<HeldReason, string> = {
  // i18n-exempt: words served to the crew, which stay English
  "loopback-policy":
    "held by the administrator's policy, which allows an MCP server on this computer only at localhost or 127.0.0.1 with a port from 1024 to 65535; the captain removes it in Settings → Integrations",
  // i18n-exempt: words served to the crew, which stay English
  "server-policy":
    "blocked by the administrator's policy, which does not allow this MCP server; it does not start, and the captain removes it in Settings → Integrations",
};

/** An action's mark in the crew's list and `show` while the administrator's policy denies its tool. */
// i18n-exempt: words served to the crew, which stay English
export const DENIED_TOOL_WORDS = "denied by the administrator's policy; a call is refused";

/** The refusal of a call to a server the administrator's policy does not allow for this caller. */
export const serverBlockedWords = (name: string): string =>
  // i18n-exempt: words served to the crew, which stay English
  `${name} is blocked by the administrator's policy, which does not allow this MCP server, so nothing was sent. The captain can remove it in Settings → Integrations.`;

/** The refusal of a call to a tool the administrator's policy denies. */
export const toolDeniedWords = (name: string, tool: string): string =>
  // i18n-exempt: words served to the crew, which stay English
  `${name}'s tool ${tool} is denied by the administrator's policy, so nothing was sent. Its other tools still run.`;

/** What the crew's list and `show` say of a row listed and never started, and why. */
export function heldFacts(view: Pick<IntegrationView, "held" | "blocked">): {
  held?: HeldReason;
  heldWhy?: string;
} {
  const held = heldReason(view);
  return held ? { held, heldWhy: HELD_ROSTER_WORDS[held] } : {};
}
