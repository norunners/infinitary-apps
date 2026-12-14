import { mcpOwnAppReturn } from "./integrations";

/**
 * Slack through the team's own Slack app (docs/integrations.md, "Slack"):
 * Slack's MCP server lets no app register itself and serves only a
 * workspace's internal apps and Marketplace apps, so each team makes one
 * app of its own from the manifest below and signs in with it as an MCP
 * server at Slack's address.
 */

/** Slack's MCP server, which the setup connects and the binding knows by this address. */
export const SLACK_MCP_ADDRESS = "https://mcp.slack.com/mcp";

/** Whether an MCP server's address is Slack's, however its case or a trailing slash is written. */
export function isSlackAddress(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  const slack = new URL(SLACK_MCP_ADDRESS);
  return (
    url.protocol === slack.protocol &&
    url.host === slack.host &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === "" &&
    url.pathname.replace(/\/+$/, "") === slack.pathname
  );
}

/** The name a Slack row takes from the setup; a second workspace's row takes another. */
// i18n-exempt: a name, Slack's own in every language
export const SLACK_NAME = "Slack";

/**
 * The user scopes Slack's MCP server names in its sign-in documents
 * (`scopes_supported` at `https://mcp.slack.com/.well-known/oauth-protected-resource`),
 * which the app the person makes declares. The sign-in asks only for those of
 * them the server still names, since Slack refuses a scope the app lacks, and
 * Slack lists a tool only when its scopes were granted.
 */
export const SLACK_USER_SCOPES: readonly string[] = [
  "canvases:read",
  "canvases:write",
  "channels:history",
  "channels:read",
  "channels:write",
  "chat:write",
  "emoji:read",
  "files:read",
  "files:write",
  "groups:history",
  "groups:read",
  "groups:write",
  "im:history",
  "im:read",
  "im:write",
  "lists:read",
  "lists:write",
  "mpim:history",
  "mpim:read",
  "mpim:write",
  "reactions:read",
  "reactions:write",
  "search:read.files",
  "search:read.im",
  "search:read.mpim",
  "search:read.private",
  "search:read.public",
  "search:read.users",
  "todos:read",
  "todos:write",
  "users:read",
  "users:read.email",
];

/**
 * The app the setup asks Slack to make: user scopes only and no bot, since
 * Slack's MCP server takes only a person's sign-in; the one return address
 * an app of the person's own names; renewal keys that rotate; and the app's
 * MCP switch on, without which Slack's server answers every request 400.
 */
export function slackManifest(): Record<string, unknown> {
  return {
    _metadata: { major_version: 1, minor_version: 1 },
    display_information: {
      name: "Infinitary",
      // i18n-exempt: Slack shows the app's description to the workspace, in the project's language
      description:
        "Lets Infinitary's first mate and crew read and post in Slack as you, each action asking you first.",
    },
    oauth_config: {
      redirect_urls: [mcpOwnAppReturn()],
      scopes: { user: [...SLACK_USER_SCOPES] },
    },
    settings: {
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: true,
      is_mcp_enabled: true,
    },
  };
}

/** Slack's page that makes a new app from the manifest, filled in, for the person to create in their workspace. */
export function slackCreateAppPage(): string {
  const page = new URL("https://api.slack.com/apps");
  page.searchParams.set("new_app", "1");
  page.searchParams.set("manifest_json", JSON.stringify(slackManifest()));
  return page.href;
}
