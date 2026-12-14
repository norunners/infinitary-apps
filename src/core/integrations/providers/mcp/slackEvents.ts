import type { CustomNetworkMode } from "../../../pi/customApiPolicy";
import type { IntegrationEventItem, IntegrationEventSpec, IntegrationLook } from "../../binding";
import {
  guardedMcpFetch,
  holdMcpDestination,
  McpAddressError,
  type McpFetch,
  type McpResolver,
} from "./guardedFetch";
import { retryAfterMs } from "./slack";

/**
 * What a Slack row tells (docs/integrations.md, "Slack's events"): a reply
 * in a thread, a message in a conversation and a mention of the person
 * signed in, looked for through Slack's Web API with the row's own sign-in,
 * the key Slack's MCP server takes. Slack's Events API would need an
 * address on the internet that Slack sends to, so the events would pass
 * through someone else's server; a look from this computer needs none.
 *
 * Each item is one message by its conversation and timestamp, told once.
 * Its summary names the conversation, the author, the time, the message's
 * link and its thread, never its words: whoever reads it reads the message
 * through Slack's own tools, under their rules. The person's own messages
 * are left out, since every send of the crew is the person's too, and a
 * rule that answers in the conversation it listens to would otherwise hear
 * its own answer.
 */

export const SLACK_THREAD_REPLIED = "thread_replied";
export const SLACK_MESSAGE_POSTED = "message_posted";
export const SLACK_MENTIONED = "mentioned";

/** Slack's Web API; the looks reach nothing else there. */
export const SLACK_WEB_API = "https://slack.com/api/";

/** How long a look waits for one answer from Slack. */
const ANSWER_MS = 30_000;
/** Pages one look reads of a conversation or a thread, 200 messages each. */
const PAGES = 10;
const PAGE_SIZE = 200;
/** Pages one search reads, 20 results each, Slack's most. */
const SEARCH_PAGES = 3;
const SEARCH_SIZE = 20;
/**
 * Slack's search finds a message some time after it is posted, so each
 * mention look searches again this far back and tells only what it has not
 * told; a message the search finds later than this is not told.
 */
export const SEARCH_LATE_MS = 10 * 60_000;
/** Names kept in memory per row before the oldest is forgotten. */
const NAMES_KEPT = 500;

/**
 * Message kinds a person writes: a plain message (no subtype), one a bot
 * or an app posts, a reply also sent to the conversation, a shared file and
 * a /me message. Joins, leaves, topic changes, pins and the like are left out.
 */
const WRITTEN = new Set(["bot_message", "thread_broadcast", "file_share", "me_message"]);

/** Slack's answers that say the key no longer works there. */
const SIGNED_OUT = new Set([
  "invalid_auth",
  "not_authed",
  "token_expired",
  "token_revoked",
  "account_inactive",
]);

// i18n-exempt: the agents' names and words for the events and fields; Settings shows the catalog's words
export const SLACK_EVENTS: readonly IntegrationEventSpec[] = [
  {
    name: SLACK_THREAD_REPLIED,
    label: "Someone replies in a thread",
    description:
      "Someone other than the person signed in replies in the thread a Slack message link names (thread: the link of the thread's first message or of any reply in it). With from (a person's Slack member ID, such as U0123ABCD), only that person's replies. Told once per reply. The summary names the conversation, the author, the time, the reply's link and the thread, never the reply's words: read the thread with slack_read_thread.",
    every: 2,
    filters: [
      {
        name: "thread",
        label: "Thread (a Slack message link)",
        required: true,
      },
      { name: "from", label: "From (a person's Slack member ID, empty for anyone)" },
    ],
    checkFilter: (filter) =>
      threadOf(filter?.thread ?? "")
        ? personProblem(filter)
        : "thread takes a Slack message link, such as https://example.slack.com/archives/C0123ABCD/p1712345678123456.",
  },
  {
    name: SLACK_MESSAGE_POSTED,
    label: "A message is posted in a conversation",
    description:
      "Someone other than the person signed in posts a message in the conversation named (channel: its ID, such as C0123ABCD, or a Slack link to it): a new message, or a thread reply also sent to the conversation; joins, leaves and topic changes are left out. With from (a person's Slack member ID, such as U0123ABCD), only that person's messages. Told once per message. The summary names the conversation, the author, the time and the message's link, never its words: read it with slack_read_channel.",
    every: 2,
    filters: [
      {
        name: "channel",
        label: "Conversation (its ID, such as C0123ABCD, or a Slack link to it)",
        required: true,
      },
      { name: "from", label: "From (a person's Slack member ID, empty for anyone)" },
    ],
    checkFilter: (filter) =>
      conversationOf(filter?.channel ?? "")
        ? personProblem(filter)
        : "channel takes a conversation's ID, such as C0123ABCD, or a Slack link to it.",
  },
  {
    name: SLACK_MENTIONED,
    label: "Someone mentions you",
    description:
      "Someone mentions the person signed in, or, with no channel, writes to them in a direct or group direct message. With channel (an ID or a Slack link), only mentions in that conversation. Found through Slack's search, which can take a few minutes to find a message; one it finds more than ten minutes after its post is not told, and a look that comes late catches up from where the last one stopped. Told once per message. The summary names the conversation, the author, the time and the message's link, never its words: read a reply with slack_read_thread and any other message with slack_read_channel.",
    every: 5,
    filters: [{ name: "channel", label: "Conversation (empty for every one)" }],
    checkFilter: (filter) => {
      const channel = filter?.channel?.trim() ?? "";
      return channel === "" || conversationOf(channel)
        ? undefined
        : // i18n-exempt: a refusal served to the agent saving the rule, which reads English
          "channel takes a conversation's ID, such as C0123ABCD, or a Slack link to it, or nothing for every one.";
    },
  },
];

export function isSlackEvent(event: string): boolean {
  return SLACK_EVENTS.some((spec) => spec.name === event);
}

/** A conversation's ID as Slack writes it: C a channel, G an older private one, D a direct message. */
const CONVERSATION = /^[CDG][A-Z0-9]{6,}$/;

/**
 * What a Slack link or a bare ID names: the conversation, and for a
 * message link its timestamp and the thread it is in (`thread_ts`).
 */
export function slackPlace(
  text: string,
): { channel: string; ts?: string; thread?: string } | undefined {
  const said = text.trim();
  if (CONVERSATION.test(said)) return { channel: said };
  let url: URL;
  try {
    url = new URL(said);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".slack.com")) return undefined;
  const path = /^\/archives\/([A-Z0-9]+)(?:\/p(\d{10})(\d{6}))?\/?$/.exec(url.pathname);
  if (!path?.[1] || !CONVERSATION.test(path[1])) return undefined;
  const ts = path[2] && path[3] ? `${path[2]}.${path[3]}` : undefined;
  const thread = url.searchParams.get("thread_ts") ?? undefined;
  if (thread !== undefined && !TS.test(thread)) return undefined;
  return {
    channel: path[1],
    ...(ts ? { ts } : {}),
    ...(thread ? { thread } : {}),
  };
}

/** The thread a link names: its own `thread_ts`, or the message itself as a thread's start. */
function threadOf(text: string): { channel: string; thread: string } | undefined {
  const place = slackPlace(text);
  const thread = place?.thread ?? place?.ts;
  return place && thread ? { channel: place.channel, thread } : undefined;
}

function conversationOf(text: string): string | undefined {
  return slackPlace(text)?.channel;
}

/** A person's Slack member ID, bare or as Slack writes a mention of them (<@U0123ABCD>). */
export function personOf(text: string): string | undefined {
  return /^(?:<@)?([UW][A-Z0-9]{6,})(?:\|[^>]*)?>?$/.exec(text.trim())?.[1];
}

function personProblem(filter: Record<string, string> | undefined): string | undefined {
  const from = filter?.from?.trim() ?? "";
  return from === "" || personOf(from)
    ? undefined
    : // i18n-exempt: a refusal served to the agent saving the rule, which reads English
      "from takes a person's Slack member ID, such as U0123ABCD, or nothing for anyone.";
}

/** A Slack timestamp: seconds, a dot, and six digits. */
const TS = /^\d{1,12}\.\d{6}$/;

/** Two Slack timestamps in order, compared exactly, since a double cannot hold sixteen digits. */
export function tsAfter(a: string, b: string): boolean {
  const key = (ts: string) => {
    const [seconds = "0", micro = "0"] = ts.split(".");
    return `${seconds.padStart(12, "0")}${micro.padEnd(6, "0")}`;
  };
  return key(a) > key(b);
}

/** A moment in milliseconds as a Slack timestamp. */
export function tsOf(ms: number): string {
  const whole = Math.floor(ms);
  return `${Math.floor(whole / 1000)}.${String(whole % 1000).padStart(3, "0")}000`;
}

function msOf(ts: string): number {
  const [seconds = "0", micro = "0"] = ts.split(".");
  return Number(seconds) * 1000 + Math.floor(Number(micro.padEnd(6, "0")) / 1000);
}

/**
 * The fetch the looks reach Slack's Web API through: the guarded fetch of
 * an MCP server's address, held to the network class the row was added
 * under, which refuses any address outside `base` before it is sent.
 */
export function slackApiFetch(
  base: string,
  network: CustomNetworkMode,
  resolve?: McpResolver,
): McpFetch {
  const guarded = guardedMcpFetch(holdMcpDestination(base, network), resolve);
  return (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.href);
    if (!url.href.startsWith(base) || url.username || url.password)
      throw new McpAddressError(`Infinitary reaches only ${base} for Slack's events.`);
    return guarded(url, init);
  };
}

/**
 * Where row `id`'s looks reach Slack's Web API: Slack's own, or beside the
 * stand-in Slack an unpackaged run names in Slack's place.
 */
export function slackApiReach(
  standIn: string | undefined,
  network: (id: string) => CustomNetworkMode,
  resolve?: McpResolver,
): SlackLookOptions["reach"] {
  const base = standIn ? new URL("/api/", standIn).href : SLACK_WEB_API;
  return (id) => ({ base, fetch: slackApiFetch(base, network(id), resolve) });
}

/** A look could not read Slack; the words say why, and the rule keeps its place. */
export class SlackLookError extends Error {}

export type SlackLookOptions = {
  now: () => number;
  /** The row's name, for the words a refusal says. */
  name: (id: string) => string;
  /** The Web API fetch for row `id`, and where the API is. */
  reach: (id: string) => { fetch: McpFetch; base: string };
  /**
   * The row's key: `token` renews it near its end, `onUnauthorized` once
   * Slack refused it. Undefined for a row with no sign-in, and for one
   * already signed out, which asks for nothing, not even a renewal, until
   * the person signs in again.
   */
  auth: (id: string) =>
    | {
        token: () => Promise<string | undefined>;
        // Its argument is the MCP client's context, which a renewal here does not read.
        onUnauthorized?: (...context: never[]) => Promise<void>;
      }
    | undefined;
  /** The row's sign-in ended: its error, the row turned signed out. */
  signedOut: (id: string) => Error;
};

type SlackMessage = {
  ts?: string;
  thread_ts?: string;
  user?: string;
  bot_id?: string;
  username?: string;
  subtype?: string;
  bot_profile?: { name?: string };
};

type Found = {
  channel: string;
  channelName?: string;
  ts: string;
  thread?: string;
  author: string;
  authorName?: string;
  link: string;
  direct?: boolean;
};

/** Who the row signed in as, read with the key it was read with. */
type Me = { token: string; user: string; url: string };

export function slackEventLooks(
  now: SlackLookOptions["now"],
  name: SlackLookOptions["name"],
  signedOut: SlackLookOptions["signedOut"],
  ways: Pick<SlackLookOptions, "reach" | "auth">,
) {
  const options: SlackLookOptions = { now, name, signedOut, ...ways };
  /** When each Web API method of each row runs again after Slack answered it 429. */
  const waits = new Map<string, number>();
  const me = new Map<string, Me>();
  const names = new Map<string, string>();

  const waitKey = (id: string, method: string) => JSON.stringify([id, method]);
  const waitWords = (id: string, method: string, until: number) =>
    // i18n-exempt: words served to the agents, which stay English
    `Slack asked ${options.name(id)}'s ${method} to wait: it is read again after ${new Date(until).toISOString()}.`;

  const call = async (
    id: string,
    method: string,
    params: Record<string, string | number | boolean | readonly string[]>,
    post = false,
  ): Promise<Record<string, unknown>> => {
    const held = waits.get(waitKey(id, method));
    if (held !== undefined && held > options.now())
      throw new SlackLookError(waitWords(id, method, held));
    for (let attempt = 0; ; attempt += 1) {
      const token = await options.auth(id)?.token();
      if (!token) throw options.signedOut(id);
      const { fetch, base } = options.reach(id);
      const url = new URL(method, base);
      const headers: Record<string, string> = {
        // i18n-exempt: the HTTP authorization scheme's own name
        authorization: `Bearer ${token}`,
      };
      let body: string | undefined;
      if (post) {
        // i18n-exempt: a media type
        headers["content-type"] = "application/json; charset=utf-8";
        body = JSON.stringify(params);
      } else
        for (const [field, value] of Object.entries(params))
          url.searchParams.set(field, Array.isArray(value) ? value.join(",") : String(value));
      const response = await fetch(url.href, {
        method: post ? "POST" : "GET",
        headers,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(ANSWER_MS),
      });
      const answer = (await response.json().catch(() => undefined)) as
        | Record<string, unknown>
        | undefined;
      if (response.status === 429 || answer?.error === "ratelimited") {
        const until =
          options.now() + retryAfterMs(response.headers.get("retry-after"), options.now());
        waits.set(waitKey(id, method), until);
        throw new SlackLookError(waitWords(id, method, until));
      }
      const error =
        response.status === 401
          ? "invalid_auth"
          : typeof answer?.error === "string"
            ? answer.error
            : "";
      if (SIGNED_OUT.has(error)) {
        if (attempt > 0) throw options.signedOut(id);
        me.delete(id);
        await options.auth(id)?.onUnauthorized?.();
        continue;
      }
      if (response.ok && answer?.ok === true) return answer;
      throw new SlackLookError(
        refusalWords(options.name(id), method, error, answer, response.status),
      );
    }
  };

  const whoAmI = async (id: string): Promise<Me> => {
    const token = await options.auth(id)?.token();
    const known = me.get(id);
    if (known && known.token === token) return known;
    const answer = await call(id, "auth.test", {});
    const user = typeof answer.user_id === "string" ? answer.user_id : "";
    const page = typeof answer.url === "string" ? answer.url : "";
    if (!user || !page)
      throw new SlackLookError(`Slack did not say who ${options.name(id)} is signed in as.`);
    const found = {
      token: token ?? "",
      user,
      url: page.endsWith("/") ? page : `${page}/`,
    };
    me.set(id, found);
    return found;
  };

  const remember = (key: string, name: string) => {
    names.set(key, name);
    if (names.size > NAMES_KEPT) names.delete(names.keys().next().value as string);
  };

  const userName = async (id: string, user: string): Promise<string | undefined> => {
    const key = JSON.stringify([id, "user", user]);
    const known = names.get(key);
    if (known !== undefined) return known;
    const answer = await call(id, "users.info", { user }).catch(() => undefined);
    const found = answer?.user as
      | {
          name?: string;
          real_name?: string;
          profile?: { display_name?: string };
        }
      | undefined;
    const name = found?.profile?.display_name || found?.real_name || found?.name;
    if (name) remember(key, name);
    return name;
  };

  const conversationName = async (id: string, channel: string): Promise<string | undefined> => {
    const key = JSON.stringify([id, "conversation", channel]);
    const known = names.get(key);
    if (known !== undefined) return known;
    const answer = await call(id, "conversations.info", { channel }).catch(() => undefined);
    const found = answer?.channel as
      | { name?: string; is_im?: boolean; is_mpim?: boolean; user?: string }
      | undefined;
    // i18n-exempt: summary words served to the agents, which stay English
    const name = found?.is_im
      ? "a direct message"
      : found?.is_mpim
        ? "a group direct message"
        : found?.name
          ? `#${found.name}`
          : undefined;
    if (name) remember(key, name);
    return name;
  };

  /** The messages of a conversation or thread after `oldest`, every page up to `PAGES`. */
  const pages = async (
    id: string,
    method: "conversations.history" | "conversations.replies",
    params: Record<string, string | number | boolean>,
  ): Promise<SlackMessage[]> => {
    const messages: SlackMessage[] = [];
    let next = "";
    for (let page = 0; page < PAGES; page += 1) {
      const answer = await call(id, method, {
        ...params,
        limit: PAGE_SIZE,
        ...(next ? { cursor: next } : {}),
      });
      messages.push(...((answer.messages as SlackMessage[] | undefined) ?? []));
      next = (answer.response_metadata as { next_cursor?: string } | undefined)?.next_cursor ?? "";
      if (!next || answer.has_more === false) break;
    }
    return messages;
  };

  /** The messages others wrote, as items, with names read for those told. */
  const told = async (
    id: string,
    mine: Me,
    channel: string,
    messages: SlackMessage[],
    after: string,
    keep: (message: SlackMessage) => boolean,
    filter: Record<string, string> | undefined,
  ): Promise<Found[]> => {
    const from = personOf(filter?.from ?? "");
    const found: Found[] = [];
    const written = messages.filter(
      (message) =>
        typeof message.ts === "string" &&
        TS.test(message.ts) &&
        tsAfter(message.ts, after) &&
        (message.subtype === undefined || WRITTEN.has(message.subtype)) &&
        message.user !== mine.user &&
        (from === undefined || message.user === from) &&
        keep(message),
    );
    const channelName = written.length > 0 ? await conversationName(id, channel) : undefined;
    for (const message of written) {
      const ts = message.ts as string;
      const author = message.user ?? message.bot_id ?? "";
      const thread = message.thread_ts && message.thread_ts !== ts ? message.thread_ts : undefined;
      const authorName = message.user
        ? await userName(id, message.user)
        : (message.bot_profile?.name ?? message.username);
      found.push({
        channel,
        ...(channelName ? { channelName } : {}),
        ts,
        ...(thread ? { thread } : {}),
        author,
        ...(authorName ? { authorName } : {}),
        link: linkOf(mine.url, channel, ts, thread),
      });
    }
    return found.sort((a, b) => (tsAfter(a.ts, b.ts) ? 1 : -1));
  };

  const newest = (messages: SlackMessage[], from: string): string =>
    messages.reduce(
      (latest, message) =>
        typeof message.ts === "string" && TS.test(message.ts) && tsAfter(message.ts, latest)
          ? message.ts
          : latest,
      from,
    );

  /**
   * Where a first look listens from: the newest message Slack lists, never
   * this computer's clock, which may run ahead of Slack's and so skip a
   * message written just after; the clock only when there is none.
   */
  const placeOf = (messages: SlackMessage[]): string => {
    const found = newest(messages, "");
    return found === "" ? tsOf(options.now()) : found;
  };

  const lookThread = async (
    id: string,
    cursor: string | null,
    filter: Record<string, string> | undefined,
  ): Promise<IntegrationLook> => {
    const place = threadOf(filter?.thread ?? "");
    if (!place) throw new SlackLookError("thread takes a Slack message link.");
    const mine = await whoAmI(id);
    const params = { channel: place.channel, ts: place.thread };
    if (cursor === null || !TS.test(cursor)) {
      // The thread's newest message is where it listens from: it must exist, and Slack's clock counts.
      const messages = await pages(id, "conversations.replies", params);
      const at = placeOf(messages);
      return {
        cursor: at,
        items: [],
        ...(cursor !== null ? { resynced: true } : {}),
      };
    }
    const messages = await pages(id, "conversations.replies", {
      ...params,
      oldest: cursor,
      inclusive: false,
    });
    const items = await told(
      id,
      mine,
      place.channel,
      messages,
      cursor,
      (message) => message.ts !== place.thread,
      filter,
    );
    return {
      cursor: newest(messages, cursor),
      items: items.map(itemOf("reply")),
    };
  };

  const lookChannel = async (
    id: string,
    cursor: string | null,
    filter: Record<string, string> | undefined,
  ): Promise<IntegrationLook> => {
    const channel = conversationOf(filter?.channel ?? "");
    if (!channel)
      throw new SlackLookError("channel takes a conversation's ID or a Slack link to it.");
    const mine = await whoAmI(id);
    if (cursor === null || !TS.test(cursor)) {
      const answer = await call(id, "conversations.history", {
        channel,
        limit: 1,
      });
      const messages = (answer.messages as SlackMessage[] | undefined) ?? [];
      const at = placeOf(messages);
      return {
        cursor: at,
        items: [],
        ...(cursor !== null ? { resynced: true } : {}),
      };
    }
    const messages = await pages(id, "conversations.history", {
      channel,
      oldest: cursor,
      inclusive: false,
    });
    // A reply reaches the conversation's own list only when it was also sent there.
    const items = await told(
      id,
      mine,
      channel,
      messages,
      cursor,
      (message) =>
        message.thread_ts === undefined ||
        message.thread_ts === message.ts ||
        message.subtype === "thread_broadcast",
      filter,
    );
    return {
      cursor: newest(messages, cursor),
      items: items.map(itemOf("message")),
    };
  };

  type SearchResult = {
    channel_id?: string;
    channel_name?: string;
    message_ts?: string;
    thread_ts?: string;
    author_user_id?: string;
    author_name?: string;
    permalink?: string;
  };

  const search = async (
    id: string,
    query: string,
    types: readonly string[],
    after: number,
  ): Promise<SearchResult[]> => {
    const results: SearchResult[] = [];
    let next = "";
    for (let page = 0; page < SEARCH_PAGES; page += 1) {
      const answer = await call(
        id,
        "assistant.search.context",
        {
          query,
          channel_types: types,
          content_types: ["messages"],
          include_bots: true,
          sort: "timestamp",
          sort_dir: "desc",
          limit: SEARCH_SIZE,
          after: Math.floor(after / 1000) - 1,
          disable_semantic_search: true,
          ...(next ? { cursor: next } : {}),
        },
        true,
      );
      const found = (
        (answer.results as { messages?: SearchResult[] } | undefined)?.messages ?? []
      ).filter((result) => typeof result.message_ts === "string" && TS.test(result.message_ts));
      results.push(...found);
      next = (answer.response_metadata as { next_cursor?: string } | undefined)?.next_cursor ?? "";
      const oldest = found.at(-1)?.message_ts;
      if (!next || !oldest || !tsAfter(oldest, tsOf(after))) break;
    }
    return results;
  };

  const lookMentions = async (
    id: string,
    cursor: string | null,
    filter: Record<string, string> | undefined,
  ): Promise<IntegrationLook> => {
    const said = filter?.channel?.trim() ?? "";
    const channel = said ? conversationOf(said) : undefined;
    if (said && !channel)
      throw new SlackLookError("channel takes a conversation's ID or a Slack link to it.");
    const mine = await whoAmI(id);
    const now = options.now();
    const held = mentionCursor(cursor);
    if (!held) {
      const at = JSON.stringify({ from: tsOf(now), seen: [] });
      return {
        cursor: at,
        items: [],
        ...(cursor !== null ? { resynced: true } : {}),
      };
    }
    const all = ["public_channel", "private_channel", "im", "mpim"];
    // A late look searches from where the last one stopped; the next starts no earlier than the late window.
    const since = msOf(held.from);
    const mention = `<@${mine.user}>${channel ? ` in:<#${channel}>` : ""}`;
    const results = [
      ...(await search(id, mention, all, since)).map((result) => ({
        result,
        direct: false,
      })),
      ...(channel
        ? []
        : (await search(id, "is:dm", ["im", "mpim"], since)).map((result) => ({
            result,
            direct: true,
          }))),
    ];
    const seen = new Set(held.seen);
    const items = new Map<string, Found>();
    for (const { result, direct } of results) {
      const ts = result.message_ts as string;
      const conversation = result.channel_id ?? "";
      const key = `${conversation}/${ts}`;
      if (
        !CONVERSATION.test(conversation) ||
        !tsAfter(ts, held.from) ||
        seen.has(key) ||
        items.has(key) ||
        result.author_user_id === mine.user ||
        (channel !== undefined && conversation !== channel)
      )
        continue;
      const thread = result.thread_ts && result.thread_ts !== ts ? result.thread_ts : undefined;
      items.set(key, {
        channel: conversation,
        ...(result.channel_name
          ? { channelName: channelNameOf(result.channel_name, conversation) }
          : {}),
        ts,
        ...(thread ? { thread } : {}),
        author: result.author_user_id ?? "",
        ...(result.author_name ? { authorName: result.author_name } : {}),
        link: result.permalink?.startsWith("https://")
          ? result.permalink
          : linkOf(mine.url, conversation, ts, thread),
        ...(direct ? { direct: true } : {}),
      });
    }
    // Every message found inside the window is kept as seen, so a later look in it tells none twice.
    const from = msOf(held.from) >= now - SEARCH_LATE_MS ? held.from : tsOf(now - SEARCH_LATE_MS);
    const keep = [...held.seen, ...items.keys()].filter((key) => {
      const ts = key.split("/")[1] ?? "";
      return TS.test(ts) && !tsAfter(from, ts);
    });
    const ordered = [...items.values()].sort((a, b) => (tsAfter(a.ts, b.ts) ? 1 : -1));
    return {
      cursor: JSON.stringify({ from, seen: [...new Set(keep)] }),
      items: ordered.map((found) => itemOf(found.direct ? "direct" : "mention")(found)),
    };
  };

  return {
    events: SLACK_EVENTS,
    look: (
      id: string,
      event: string,
      cursor: string | null,
      filter?: Record<string, string>,
    ): Promise<IntegrationLook> => {
      if (event === SLACK_THREAD_REPLIED) return lookThread(id, cursor, filter);
      if (event === SLACK_MESSAGE_POSTED) return lookChannel(id, cursor, filter);
      if (event === SLACK_MENTIONED) return lookMentions(id, cursor, filter);
      throw new SlackLookError(`${options.name(id)} tells of nothing called ${event}.`);
    },
  };
}

/** A mention look's cursor: where it listens from, and what it found since inside the search's late window. */
function mentionCursor(cursor: string | null): { from: string; seen: string[] } | undefined {
  if (cursor === null) return undefined;
  try {
    const held = JSON.parse(cursor) as { from?: unknown; seen?: unknown };
    if (typeof held.from !== "string" || !TS.test(held.from) || !Array.isArray(held.seen))
      return undefined;
    return {
      from: held.from,
      seen: held.seen.filter((key) => typeof key === "string"),
    };
  } catch {
    return undefined;
  }
}

/** Slack's search names a direct message's conversation by the other person's ID. */
function channelNameOf(name: string, channel: string): string {
  // i18n-exempt: summary words served to the agents, which stay English
  if (channel.startsWith("D")) return "a direct message";
  // i18n-exempt: summary words served to the agents, which stay English
  if (name.startsWith("mpdm-")) return "a group direct message";
  return name.startsWith("#") ? name : `#${name}`;
}

/** A message's link, as Slack writes one: a reply's names its thread. */
function linkOf(workspace: string, channel: string, ts: string, thread?: string): string {
  const link = `${workspace}archives/${channel}/p${ts.replace(".", "")}`;
  return thread ? `${link}?thread_ts=${thread}&cid=${channel}` : link;
}

/** One item: its id is its conversation and timestamp; its summary says where, who, when and the link. */
function itemOf(kind: "reply" | "message" | "mention" | "direct") {
  return (found: Found): IntegrationEventItem => {
    // i18n-exempt: summary words served to the agents, which stay English
    const where = found.channelName
      ? `${found.channelName} (${found.channel})`
      : `the conversation ${found.channel}`;
    const who = found.authorName
      ? `${found.authorName} (${found.author})`
      : found.author || "someone";
    const when = new Date(msOf(found.ts)).toISOString();
    // i18n-exempt: summary words served to the agents, which stay English
    const thread = found.thread ? `, in the thread ${found.thread}` : "";
    // i18n-exempt: a summary served to the agents, which stays English
    const what =
      kind === "reply"
        ? `A reply in ${where} by ${who}`
        : kind === "message"
          ? `A message in ${where} by ${who}`
          : kind === "direct"
            ? `A message to you in ${where} from ${who}`
            : `${who} mentioned you in ${where}`;
    return {
      id: `${found.channel}/${found.ts}`,
      summary: `${what} at ${when}${thread}: ${found.link}`,
    };
  };
}

/** Why Slack refused a look, in words that say what to do. */
function refusalWords(
  name: string,
  method: string,
  error: string,
  answer: Record<string, unknown> | undefined,
  status: number,
): string {
  // i18n-exempt: words served to the agents, which stay English
  if (error === "missing_scope")
    return `${name}'s sign-in lacks Slack's ${String(answer?.needed ?? "")} permission for ${method}. Sign in again in Settings → Integrations.`;
  if (error === "channel_not_found")
    // i18n-exempt: words served to the agents, which stay English
    return `Slack finds no conversation by that ID that ${name}'s sign-in can read.`;
  if (error === "thread_not_found" || error === "message_not_found")
    // i18n-exempt: words served to the agents, which stay English
    return "Slack finds no message at that link.";
  // i18n-exempt: words served to the agents, which stay English
  if (error) return `Slack refused ${method}: ${error}.`;
  // i18n-exempt: words served to the agents, which stay English
  return `Slack answered ${method} with status ${status}.`;
}
