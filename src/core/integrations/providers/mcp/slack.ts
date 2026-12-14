import type { IntegrationEffect } from "@shared/integrations";
import type { IntegrationScope } from "@shared/writeAsk";
import type { IntegrationAnswer } from "../../binding";
import type { McpFetch } from "./guardedFetch";

/**
 * What the MCP binding knows of Slack's own MCP server (docs/integrations.md,
 * "Slack"), which it tells by the server's address: what each of Slack's
 * tools does to the world, the one channel a send's yes covers, how a Slack
 * link names a message, and how long Slack asked a tool to wait.
 */

/**
 * What each of Slack's tools does, by the name Slack gives it: searching,
 * listing and reading read; sending or scheduling a message and finishing a
 * file upload, which can share the file in a conversation, send; and
 * everything else Slack lists - a draft, a reaction, a canvas, a list, an
 * upload's address, a new conversation, a to-do - changes. A tool this table does not name changes,
 * whatever Slack marks it, so a tool Slack adds asks as a change until the
 * table names it.
 */
export const SLACK_TOOL_EFFECTS: Readonly<Record<string, IntegrationEffect>> = {
  slack_search_public: "reads",
  slack_search_public_and_private: "reads",
  slack_search_channels: "reads",
  slack_search_users: "reads",
  slack_search_emojis: "reads",
  slack_read_channel: "reads",
  slack_read_thread: "reads",
  slack_read_canvas: "reads",
  slack_read_file: "reads",
  slack_read_list: "reads",
  slack_read_list_comments: "reads",
  slack_read_user_profile: "reads",
  slack_list_channel_members: "reads",
  slack_list_user_channels: "reads",
  slack_list_todos: "reads",
  slack_get_reactions: "reads",
  slack_send_message: "sends",
  slack_schedule_message: "sends",
  slack_complete_file_upload: "sends",
};

export function slackEffect(tool: string): IntegrationEffect {
  return (Object.hasOwn(SLACK_TOOL_EFFECTS, tool) && SLACK_TOOL_EFFECTS[tool]) || "changes";
}

/**
 * The conversation a send or a file share names, which one yes covers (INF-8274's part 1:
 * Allow for this task and Always allow here cover one channel). Slack names
 * it `channel_id`; a call that names it as `channel` reaches the same place.
 * A call that names no conversation in either is covered only as exactly
 * that call, so a yes never stretches past what the captain read. So is a
 * call that names `channels`, the list Slack's file share takes beside
 * `channel_id`: a yes for one conversation must not run a share to others.
 */
export function slackChannelScope(input: unknown): IntegrationScope {
  const fields = (input ?? {}) as Record<string, unknown>;
  if (fields.channels !== undefined) {
    const exact = JSON.stringify(input);
    // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
    return {
      key: `exact ${exact}`,
      words: `exactly this call, which names a list of conversations`,
    };
  }
  const named = fields.channel_id ?? fields.channel;
  if (typeof named === "string" && named.trim() !== "") {
    const channel = named.trim();
    // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
    return { key: `channel ${channel}`, words: `messages in the Slack conversation ${channel}` };
  }
  const exact = JSON.stringify(input ?? null);
  // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
  return { key: `exact ${exact}`, words: `exactly this call, which names no conversation` };
}

/** The tools whose yes covers one conversation. */
export function slackScoped(tool: string): boolean {
  return slackEffect(tool) === "sends";
}

/**
 * What the crew reads about a Slack row before its actions: how a link a
 * person pastes names its conversation and message, which tool reads it,
 * and that every action acts as the person who signed in.
 */
// i18n-exempt: words served to the crew, which stay English
export const SLACK_ABOUT =
  "Slack, through the team's own Slack app: every action acts in Slack as the person who signed in. " +
  "A Slack message link, https://<workspace>.slack.com/archives/<conversation>/p<16 digits>, names the conversation id (C… a channel, G… a private one, D… a direct message) and the message's timestamp: put a dot before the last six digits (p1712345678123456 is 1712345678.123456). " +
  "A link with ?thread_ts=<timestamp> is a reply in the thread that timestamp starts. " +
  "Read a thread with slack_read_thread, the conversation id and the thread's first timestamp; read a conversation with slack_read_channel. " +
  "A send names its conversation by id, and a yes to send covers that one conversation.";

/** The wait when Slack says 429 with no Retry-After it can be read from. */
export const SLACK_WAIT_UNSAID_MS = 60_000;

/** How long to wait, in milliseconds, from Slack's Retry-After (seconds, or an HTTP date). */
export function retryAfterMs(header: string | null, now: number): number {
  const said = header?.trim() ?? "";
  if (/^\d+$/.test(said)) return Number(said) * 1000;
  const at = said ? Date.parse(said) : Number.NaN;
  if (Number.isFinite(at)) return Math.max(at - now, 0);
  return SLACK_WAIT_UNSAID_MS;
}

/** The tool a request to an MCP server calls, read from its JSON-RPC body; undefined for anything else. */
export function calledTool(body: RequestInit["body"]): string | undefined {
  if (typeof body !== "string") return undefined;
  try {
    const message = JSON.parse(body) as { method?: unknown; params?: { name?: unknown } };
    return message.method === "tools/call" && typeof message.params?.name === "string"
      ? message.params.name
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * When each tool of each Slack server runs again after Slack answered it
 * 429: Slack limits each tool on its own, so one waits while the others run.
 * The waits live in memory, so a restart forgets them and Slack says again.
 */
export function slackRateWaits(now: () => number) {
  const until = new Map<string, number>();
  const keyOf = (id: string, tool: string) => JSON.stringify([id, tool]);
  /** The refusal a call before the tool's wait ends answers; undefined once it ended. */
  const refusal = (id: string, tool: string): IntegrationAnswer | undefined => {
    const key = keyOf(id, tool);
    const at = until.get(key);
    if (at === undefined) return undefined;
    if (at <= now()) {
      until.delete(key);
      return undefined;
    }
    return {
      // i18n-exempt: words served to the crew, which stay English
      text: `Slack asked ${tool} to wait: it runs again after ${new Date(at).toISOString()}. Nothing ran; call it again after then.`,
      refused: "refused",
    };
  };
  return {
    refusal,
    /** Server `id`'s fetch, which keeps the wait a 429 names in its Retry-After. */
    watch:
      (id: string, reached: McpFetch): McpFetch =>
      async (url, init) => {
        const response = await reached(url, init);
        const tool = response.status === 429 ? calledTool(init?.body) : undefined;
        if (tool)
          until.set(
            keyOf(id, tool),
            now() + retryAfterMs(response.headers.get("retry-after"), now()),
          );
        return response;
      },
    /** A call Slack refused 429: the wait its fetch kept, or the unsaid minute when it kept none. */
    limited: (id: string, tool: string): IntegrationAnswer | undefined => {
      const key = keyOf(id, tool);
      if (!((until.get(key) ?? 0) > now())) until.set(key, now() + retryAfterMs(null, now()));
      return refusal(id, tool);
    },
  };
}
