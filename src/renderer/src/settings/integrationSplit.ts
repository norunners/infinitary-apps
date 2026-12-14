import type { IntegrationView } from "@shared/integrations";

/**
 * A connection that is a code host's sign-in: GitHub, or a server sign-in
 * such as GitHub Enterprise, GitLab or Bitbucket, which names its host.
 */
export function isCodeHost(integration: Pick<IntegrationView, "kind" | "host">): boolean {
  return integration.kind === "github" || integration.host !== undefined;
}

/**
 * Where each connection draws in Settings -> Integrations (docs/integrations.md,
 * "Settings -> Integrations"): a code host's sign-in in the first mate's
 * computer's group, since it clones and pushes there and carries the actions
 * the crew uses from every computer; every other connection in Connections;
 * and the inbox in its own box. Each connection lands in exactly one place.
 */
export function splitIntegrations<T extends Pick<IntegrationView, "kind" | "host">>(
  integrations: readonly T[],
): { codeHosts: T[]; connections: T[]; inbox: T | undefined } {
  const codeHosts: T[] = [];
  const connections: T[] = [];
  let inbox: T | undefined;
  for (const integration of integrations) {
    if (integration.kind === "inbox") inbox ??= integration;
    else if (isCodeHost(integration)) codeHosts.push(integration);
    else connections.push(integration);
  }
  return { codeHosts, connections, inbox };
}
