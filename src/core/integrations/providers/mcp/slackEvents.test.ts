import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { mcpOwnAppReturn } from "@shared/integrations";
import { SLACK_MCP_ADDRESS } from "@shared/slack";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claimedPort } from "../../../../../tests/helpers/claimedPort";
import { integrationKeys } from "../../../../../tests/helpers/integrationKeys";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../../../tests/helpers/seededRandom";
import { SLACK_ME, serveSlack } from "../../../../../tests/helpers/slackStandIn";
import { hostEnv } from "../../../hostEnv";
import { Scheduler } from "../../../orchestrator/scheduler";
import { renderWake } from "../../../orchestrator/wakes";
import { openInMemoryDatabase } from "../../../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../../../storage/inboxStore";
import { ScheduleStore } from "../../../storage/scheduleStore";
import { atUtilityQos } from "../../../utilityQos";
import { IntegrationSettingsStore, IntegrationsService } from "../../index";
import { McpAddressError } from "./guardedFetch";
import { mcpIntegration } from "./mcpIntegration";
import { slackApiFetch, tsOf } from "./slackEvents";

/**
 * Slack's three events (INF-8274's approved plan, part slack-events): a
 * reply in a thread, a message in a conversation and a mention, which
 * Automation rules, task holds and plan parts wait on. These drive a rule
 * through the real Scheduler, the integrations service and the Slack row
 * of the MCP binding, signed in with the team's own app, against the
 * stand-in Slack's Web API (`tests/helpers/slackStandIn.ts`), which
 * answers in the shapes Slack's documents give for each method.
 */

vi.setConfig({ testTimeout: 15_000 });

vi.mock("../../../utilityQos", async (importOriginal) =>
  (await import("../../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const APP_ID = "30783181203.12823211213939";
const APP_SECRET = "slack-app-secret-7d41c0";
const GENERAL = "C0GENERAL01";
const DIRECT = "D0DIRECT001";
const ADA = "U0ADA00001";
const GRACE = "U0GRACE001";
const BOT = "B0DEPLOY01";
/** Words only a message holds, which no summary may carry. */
const WORDS = "the launch codes are 0000";

const closing: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function slackEvents() {
  const port = await claimedPort();
  const root = scratchDir("mcp-slack-events-");
  const secrets = integrationKeys();
  const slack = await serveSlack({
    id: APP_ID,
    redirect: mcpOwnAppReturn(port),
    secret: APP_SECRET,
  });
  const web = slack.notes.web;
  web.users.set(ADA, "Ada Lovelace");
  web.users.set(GRACE, "Grace Hopper");
  web.channels.set(GENERAL, { name: "general" });
  web.channels.set(DIRECT, { is_im: true });
  let now = Date.parse("2026-12-09T10:00:00Z");
  let browsed: Promise<string> | undefined;
  let service: IntegrationsService | undefined;
  const binding = mcpIntegration({
    root,
    env: () => hostEnv(),
    belowUi: (file, args) => atUtilityQos(file, args),
    cwd: () => root,
    version: "0.0.0-test",
    changed: () => service?.changed(),
    keys: secrets.keys,
    open: async (page) => {
      browsed = slack.browse(page);
    },
    ownAppPort: port,
    now: () => now,
    slackReach: slack.url,
  });
  const integrations = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(join(root, "integrations")),
  });
  service = integrations;
  await integrations.add("mcp", { name: "Slack", runs: SLACK_MCP_ADDRESS }, true, undefined, {
    clientId: APP_ID,
    clientSecret: APP_SECRET,
  });
  await browsed;
  const db = openInMemoryDatabase();
  const inbox = new InboxStore(db);
  const store = new ScheduleStore(db);
  const scheduler = new Scheduler({
    store,
    notify: (wake, origin) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin),
    inbox,
    broadcastEvent: () => {},
    now: () => now,
    events: {
      find: (integration, event) => integrations.listenable(integration, event),
      look: (integration, event, cursor, filter, connection) =>
        integrations.look(integration, event, cursor, filter, connection),
    },
  });
  closing.push(
    () => slack.close(),
    () => integrations.dispose(),
    () => {
      db.close();
    },
  );
  /** A message `seconds` after now in Slack's clock. */
  const post = (seconds: number, message: Parameters<typeof web.post>[0]) =>
    web.post({ ...message, ts: tsOf(now + seconds * 1000).replace(/000$/, "042") });
  /** The app's tick, `minutes` on, a minute at a time, with its looks answered. */
  const tick = async (minutes: number) => {
    for (let minute = 0; minute < minutes; minute += 1) {
      now += 60_000;
      scheduler.tick(now);
      await scheduler.settled();
    }
  };
  const served = () => inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => renderWake(row));
  const rule = (event: string, filter?: Record<string, string>, task?: string) =>
    scheduler.create(
      { kind: "event", integration: "Slack", event, ...(filter ? { filter } : {}) },
      "Slack said something: {{events}}",
      true,
      "Slack",
      undefined,
      task ? { task } : {},
    );
  return { slack, web, integrations, scheduler, store, post, tick, served, rule, at: () => now };
}

describe("Slack's events (INF-8274 part slack-events)", () => {
  it("a Slack row tells a thread reply and a channel message every 2 minutes and a mention every 5", async () => {
    const { integrations } = await slackEvents();
    const listed = ["thread_replied", "message_posted", "mentioned"].map((event) => {
      const found = integrations.listenable("Slack", event);
      return [
        event,
        found?.every,
        found?.filters?.map((field) => [field.name, field.required ?? false]),
      ];
    });
    expect(listed).toEqual([
      [
        "thread_replied",
        2,
        [
          ["thread", true],
          ["from", false],
        ],
      ],
      [
        "message_posted",
        2,
        [
          ["channel", true],
          ["from", false],
        ],
      ],
      ["mentioned", 5, [["channel", false]]],
    ]);
  });

  it("refuses a rule that could never look, and takes a Slack link or an ID", async () => {
    const { rule } = await slackEvents();
    expect(() => rule("thread_replied")).toThrow(/Name the Thread/);
    expect(() =>
      rule("thread_replied", { thread: `https://example.slack.com/archives/${GENERAL}` }),
    ).toThrow(/thread takes a Slack message link/);
    expect(() =>
      rule("thread_replied", {
        thread: "https://example.com/archives/C0GENERAL01/p1796810000000100",
      }),
    ).toThrow(/thread takes a Slack message link/);
    expect(() => rule("message_posted")).toThrow(/Name the Conversation/);
    expect(() => rule("message_posted", { channel: "#general" })).toThrow(/channel takes/);
    expect(() => rule("mentioned", { channel: "general" })).toThrow(/channel takes/);
    expect(
      rule("thread_replied", {
        thread: `https://example.slack.com/archives/${GENERAL}/p1796810000000100?thread_ts=1796809000.000100&cid=${GENERAL}`,
      }).id,
    ).toBeTruthy();
    expect(
      rule("message_posted", { channel: `https://example.slack.com/archives/${GENERAL}` }).id,
    ).toBeTruthy();
    expect(rule("message_posted", { channel: GENERAL }).id).toBeTruthy();
    expect(() => rule("message_posted", { channel: GENERAL, from: "ada" })).toThrow(/from takes/);
    expect(rule("message_posted", { channel: GENERAL, from: `<@${ADA}>` }).id).toBeTruthy();
    expect(
      rule("thread_replied", {
        thread: `https://example.slack.com/archives/${GENERAL}/p1796810000000100`,
        from: ADA,
      }).id,
    ).toBeTruthy();
    expect(rule("mentioned").id).toBeTruthy();
  });

  it("tells each message someone else posts in the conversation once, by where, who, when and its link, never its words", async () => {
    const h = await slackEvents();
    h.post(-600, { channel: GENERAL, user: ADA, text: `before the rule: ${WORDS}` });
    h.rule("message_posted", { channel: GENERAL });
    await h.tick(2);
    expect(h.served()).toEqual([]);
    const posted = h.post(10, { channel: GENERAL, user: ADA, text: WORDS });
    h.post(11, { channel: GENERAL, user: SLACK_ME, text: `my own: ${WORDS}` });
    h.post(12, { channel: GENERAL, user: ADA, subtype: "channel_join", text: "joined" });
    h.post(13, { channel: GENERAL, user: ADA, thread_ts: posted, text: `a reply: ${WORDS}` });
    const broadcast = h.post(14, {
      channel: GENERAL,
      user: ADA,
      thread_ts: posted,
      subtype: "thread_broadcast",
      text: `a reply sent to the channel too: ${WORDS}`,
    });
    const deployed = h.post(15, {
      channel: GENERAL,
      bot_id: BOT,
      username: "Deploy bot",
      subtype: "bot_message",
      text: WORDS,
    });
    await h.tick(2);
    const told = h.served().join("\n");
    const at = (ts: string) => new Date(Number(ts.split(".")[0]) * 1000).toISOString();
    expect(told).toContain(
      `A message in #general (${GENERAL}) by Ada Lovelace (${ADA}) at ${at(posted)}: https://standin.slack.com/archives/${GENERAL}/p${posted.replace(".", "")}`,
    );
    expect(told).toContain(
      `A message in #general (${GENERAL}) by Ada Lovelace (${ADA}) at ${at(broadcast)}, in the thread ${posted}: https://standin.slack.com/archives/${GENERAL}/p${broadcast.replace(".", "")}?thread_ts=${posted}&cid=${GENERAL}`,
    );
    expect(told).toContain(
      `A message in #general (${GENERAL}) by Deploy bot (${BOT}) at ${at(deployed)}`,
    );
    expect(told.match(/A message in /g)).toHaveLength(3);
    expect(told).not.toContain(WORDS);
    await h.tick(2);
    expect(
      h
        .served()
        .join("\n")
        .match(/A message in /g),
    ).toHaveLength(3);
  });

  it("tells only the named person's messages when the rule names who they are from", async () => {
    const h = await slackEvents();
    h.rule("message_posted", { channel: GENERAL, from: `<@${ADA}>` });
    await h.tick(2);
    const ada = h.post(10, { channel: GENERAL, user: ADA, text: WORDS });
    const grace = h.post(11, { channel: GENERAL, user: GRACE, text: WORDS });
    h.post(12, { channel: GENERAL, bot_id: BOT, subtype: "bot_message", text: WORDS });
    await h.tick(2);
    const told = h.served().join("\n");
    expect(told).toContain(`/p${ada.replace(".", "")}`);
    expect(told).not.toContain(`/p${grace.replace(".", "")}`);
    expect(told.match(/A message in /g)).toHaveLength(1);
  });

  it("listens from Slack's newest message, so a computer clock ahead of Slack's skips nothing", async () => {
    const h = await slackEvents();
    const started = h.post(-600, { channel: GENERAL, user: SLACK_ME, text: WORDS });
    h.rule("thread_replied", {
      thread: `https://standin.slack.com/archives/${GENERAL}/p${started.replace(".", "")}`,
    });
    h.rule("message_posted", { channel: GENERAL });
    await h.tick(1);
    // Written after both first looks, but stamped 30 seconds before them by a Slack clock behind this one.
    const reply = h.post(-30, { channel: GENERAL, user: ADA, thread_ts: started, text: WORDS });
    const posted = h.post(-29, { channel: GENERAL, user: ADA, text: WORDS });
    await h.tick(2);
    const told = h.served().join("\n");
    expect(told).toContain(`/p${reply.replace(".", "")}`);
    expect(told).toContain(`/p${posted.replace(".", "")}`);
  });

  it("ends a task's hold on the first reply someone else writes in the thread, not on the person's own", async () => {
    const h = await slackEvents();
    const started = h.post(-60, { channel: GENERAL, user: SLACK_ME, text: `a question: ${WORDS}` });
    const hold = h.rule(
      "thread_replied",
      { thread: `https://standin.slack.com/archives/${GENERAL}/p${started.replace(".", "")}` },
      "task-1",
    );
    await h.tick(2);
    h.post(10, {
      channel: GENERAL,
      user: SLACK_ME,
      thread_ts: started,
      text: `a follow-up: ${WORDS}`,
    });
    h.post(11, { channel: GENERAL, user: ADA, text: `elsewhere in the channel: ${WORDS}` });
    await h.tick(2);
    expect(h.store.get(hold.id)?.state).toBe("enabled");
    expect(h.served()).toEqual([]);
    const reply = h.post(20, { channel: GENERAL, user: ADA, thread_ts: started, text: WORDS });
    await h.tick(2);
    expect(h.store.get(hold.id)?.state).toBe("completed");
    const told = h.store
      .runs(hold.id)
      .flatMap((run) => run.events ?? [])
      .map((item) => item.summary)
      .join("\n");
    expect(told).toContain(
      `A reply in #general (${GENERAL}) by Ada Lovelace (${ADA}) at ${new Date(Number(reply.split(".")[0]) * 1000).toISOString()}, in the thread ${started}: https://standin.slack.com/archives/${GENERAL}/p${reply.replace(".", "")}?thread_ts=${started}&cid=${GENERAL}`,
    );
    expect(told).not.toContain(WORDS);
  });

  it("tells a mention and a direct message once, even when Slack's search finds one a few minutes late", async () => {
    const h = await slackEvents();
    h.rule("mentioned");
    await h.tick(5);
    const mention = h.post(10, { channel: GENERAL, user: ADA, text: `<@${SLACK_ME}> ${WORDS}` });
    const late = h.post(11, {
      channel: GENERAL,
      user: ADA,
      text: `<@${SLACK_ME}> found late: ${WORDS}`,
      unindexed: true,
    });
    const direct = h.post(12, { channel: DIRECT, user: ADA, text: WORDS });
    h.post(13, { channel: GENERAL, user: SLACK_ME, text: `<@${SLACK_ME}> to myself: ${WORDS}` });
    h.post(14, { channel: DIRECT, user: SLACK_ME, text: `my answer: ${WORDS}` });
    await h.tick(5);
    const first = h.served().join("\n");
    expect(first).toContain(`Ada Lovelace (${ADA}) mentioned you in #general (${GENERAL})`);
    expect(first).toContain(`/p${mention.replace(".", "")}`);
    expect(first).toContain(
      `A message to you in a direct message (${DIRECT}) from Ada Lovelace (${ADA})`,
    );
    expect(first).toContain(`/p${direct.replace(".", "")}`);
    expect(first).not.toContain(`/p${late.replace(".", "")}`);
    expect(first.match(/mentioned you|A message to you/g)).toHaveLength(2);
    // The search finds it now, within ten minutes of its post: told once, and nothing else twice.
    const found = h.web.messages.find((message) => message.ts === late);
    if (found) found.unindexed = false;
    await h.tick(5);
    await h.tick(5);
    const all = h.served().join("\n");
    expect(all).toContain(`/p${late.replace(".", "")}`);
    expect(all.match(/mentioned you|A message to you/g)).toHaveLength(3);
    expect(all).not.toContain(WORDS);
  });

  it("does not tell a mention Slack's search finds more than ten minutes after its post", async () => {
    const h = await slackEvents();
    h.rule("mentioned", { channel: GENERAL });
    await h.tick(5);
    const lost = h.post(10, {
      channel: GENERAL,
      user: ADA,
      text: `<@${SLACK_ME}> ${WORDS}`,
      unindexed: true,
    });
    await h.tick(15);
    const found = h.web.messages.find((message) => message.ts === lost);
    if (found) found.unindexed = false;
    await h.tick(5);
    expect(h.served()).toEqual([]);
  });

  it("catches up on mentions posted while no look ran for more than ten minutes", async () => {
    const h = await slackEvents();
    h.rule("mentioned", { channel: GENERAL });
    await h.tick(5);
    const missed = h.post(10, { channel: GENERAL, user: ADA, text: `<@${SLACK_ME}> ${WORDS}` });
    h.web.limitNext("assistant.search.context", "1500");
    // Slack holds the search for 25 minutes; the first look after it is 20 minutes past the post.
    await h.tick(20);
    expect(h.served()).toEqual([]);
    await h.tick(10);
    expect(h.served().join("\n")).toContain(`/p${missed.replace(".", "")}`);
    await h.tick(10);
    expect(
      h
        .served()
        .join("\n")
        .match(/mentioned you/g),
    ).toHaveLength(1);
  });

  it("waits out Slack's Retry-After without asking again, then reads, and renews a refused key once", async () => {
    const h = await slackEvents();
    const listening = h.rule("message_posted", { channel: GENERAL });
    await h.tick(2);
    const placed = h.store.get(listening.id)?.cursor;
    h.web.limitNext("conversations.history", "300");
    const posted = h.post(10, { channel: GENERAL, user: ADA, text: WORDS });
    await h.tick(2);
    expect(h.store.get(listening.id)?.cursor).toBe(placed);
    const asked = h.web.calls.filter((method) => method === "conversations.history").length;
    await h.tick(2);
    expect(h.web.calls.filter((method) => method === "conversations.history").length).toBe(asked);
    expect(h.served()).toEqual([]);
    await h.tick(4);
    expect(h.served().join("\n")).toContain(`/p${posted.replace(".", "")}`);
    const renewed = h.slack.renewals.length;
    h.web.refuseNext("conversations.history", "invalid_auth");
    const again = h.post(400, { channel: GENERAL, user: ADA, text: WORDS });
    await h.tick(2);
    expect(h.slack.renewals.length).toBe(renewed + 1);
    expect(h.served().join("\n")).toContain(`/p${again.replace(".", "")}`);
  });

  it("turns the row signed out when Slack refuses even a key just renewed", async () => {
    const h = await slackEvents();
    h.rule("message_posted", { channel: GENERAL });
    await h.tick(2);
    const renewed = h.slack.renewals.length;
    h.web.refuseNext("conversations.history", "token_revoked", 2);
    await h.tick(2);
    expect(h.slack.renewals.length).toBe(renewed + 1);
    expect(h.integrations.view().integrations.find((row) => row.name === "Slack")?.health).toBe(
      "needs_reauth",
    );
  });

  it("turns the row signed out when Slack will not renew its key", async () => {
    const h = await slackEvents();
    h.rule("message_posted", { channel: GENERAL });
    await h.tick(2);
    h.slack.signOutThere();
    await h.tick(2);
    expect(h.integrations.view().integrations.find((row) => row.name === "Slack")?.health).toBe(
      "needs_reauth",
    );
    // Signed out, the row asks Slack for nothing, not even a renewal, until the person signs in again.
    const asked = h.web.calls.length;
    const renewing = h.slack.renewalsAsked.length;
    await h.tick(10);
    expect(h.web.calls.length).toBe(asked);
    expect(h.slack.renewalsAsked.length).toBe(renewing);
  });
});

/**
 * The rule, from the approved plan's three events: each message someone
 * other than the signed-in person writes after a rule starts listening is
 * told exactly once by each event it belongs to (by the named person only,
 * when the rule names one), and none of the person's own is told, given
 * that Slack's search finds a mention within ten minutes of its post. Each
 * case is one conversation with a thread, looked at by all three events in
 * turns 1 to 4 minutes apart, or 11 to 30 when the computer slept or Slack
 * held the look, while two people, a bot and the person write top-level
 * messages, replies, replies in another thread, broadcast replies, joins
 * and mentions between looks, some mentions found by the search up to ten
 * minutes late. The events' own cursors carry from look to look, as the
 * Scheduler keeps them.
 */
describe("each message someone else writes after a rule starts listening is told exactly once", () => {
  const SEED = 8274;
  const CASES = 40;
  const EVENTS = ["thread_replied", "message_posted", "mentioned"] as const;

  it(`holds in ${CASES} generated conversations (seed ${SEED})`, { timeout: 120_000 }, async () => {
    const h = await slackEvents();
    const row =
      h.integrations.view().integrations.find((entry) => entry.name === "Slack")?.id ?? "";
    const next = seededRandom(SEED);
    const used = new Set<string>();
    const stamp = (ms: number) => {
      let ts = "";
      do ts = `${Math.floor(ms / 1000)}.${String(Math.floor(next() * 1e6)).padStart(6, "0")}`;
      while (used.has(ts));
      used.add(ts);
      return ts;
    };
    for (let n = 0; n < CASES; n += 1) {
      const channel = `C0CASE${String(n).padStart(4, "0")}`;
      h.web.channels.set(channel, { name: `case-${n}` });
      const thread = h.web.post({ channel, user: ADA, ts: stamp(h.at() - 3_600_000), text: WORDS });
      const other = h.web.post({ channel, user: ADA, ts: stamp(h.at() - 3_000_000), text: WORDS });
      const fromAda = next() < 0.5;
      const from: Record<string, string> = fromAda ? { from: `<@${ADA}>` } : {};
      const filters = {
        thread_replied: {
          thread: `https://standin.slack.com/archives/${channel}/p${thread.replace(".", "")}`,
          ...from,
        },
        message_posted: { channel, ...from },
        mentioned: { channel },
      };
      const cursors: Record<string, string | null> = {};
      const told: Record<string, string[]> = {
        thread_replied: [],
        message_posted: [],
        mentioned: [],
      };
      const expected: Record<string, string[]> = {
        thread_replied: [],
        message_posted: [],
        mentioned: [],
      };
      const late: { ts: string; found: number }[] = [];
      const look = async () => {
        for (const found of late)
          if (found.found <= h.at()) {
            const message = h.web.messages.find((one) => one.ts === found.ts);
            if (message) message.unindexed = false;
          }
        for (const event of EVENTS) {
          const looked = await h.integrations.look(
            row,
            event,
            cursors[event] ?? null,
            filters[event],
          );
          cursors[event] = looked.cursor;
          told[event]?.push(...looked.items.map((item) => item.id));
        }
      };
      await look();
      const rounds = 1 + Math.floor(next() * 5);
      for (let round = 0; round < rounds; round += 1) {
        const from = h.at();
        await h.tick(next() < 0.25 ? 11 + Math.floor(next() * 20) : 1 + Math.floor(next() * 4));
        const count = Math.floor(next() * 5);
        for (let i = 0; i < count; i += 1) {
          const ms = from + 1000 + Math.floor(next() * (h.at() - from - 1000));
          const author = pickFrom(next, [ADA, GRACE, SLACK_ME, BOT]);
          const kind = pickFrom(
            next,
            author === BOT
              ? (["top", "reply", "elsewhere"] as const)
              : (["top", "reply", "elsewhere", "broadcast", "join"] as const),
          );
          const mention = author !== BOT && kind !== "join" && next() < 0.5;
          const lag = mention && next() < 0.5 ? Math.floor(next() * 600_000) : 0;
          const ts = stamp(ms);
          h.web.post({
            channel,
            ts,
            text: mention ? `<@${SLACK_ME}> ${WORDS}` : WORDS,
            ...(author === BOT
              ? { bot_id: BOT, username: "Deploy bot", subtype: "bot_message" }
              : { user: author }),
            ...(kind === "reply" || kind === "broadcast" ? { thread_ts: thread } : {}),
            ...(kind === "elsewhere" ? { thread_ts: other } : {}),
            ...(kind === "broadcast" ? { subtype: "thread_broadcast" } : {}),
            ...(kind === "join" ? { subtype: "channel_join" } : {}),
            ...(lag > 0 ? { unindexed: true } : {}),
          });
          if (lag > 0) late.push({ ts, found: ms + lag });
          if (author === SLACK_ME) continue;
          const id = `${channel}/${ts}`;
          const named = !fromAda || author === ADA;
          if (named && (kind === "top" || kind === "broadcast")) expected.message_posted?.push(id);
          if (named && (kind === "reply" || kind === "broadcast"))
            expected.thread_replied?.push(id);
          if (mention) expected.mentioned?.push(id);
        }
        await look();
      }
      for (let drain = 0; drain < 2; drain += 1) {
        await h.tick(10);
        await look();
      }
      for (const event of EVENTS)
        expect(told[event]?.toSorted(), `case ${n}, ${event}`).toEqual(expected[event]?.toSorted());
    }
  });
});

describe("the fetch Slack's events reach Slack through", () => {
  it("sends nothing outside Slack's Web API", async () => {
    let reached = 0;
    const server = createServer((request, reply) => {
      reached += 1;
      request.resume();
      reply.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closing.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const fetch = slackApiFetch(`${origin}/api/`, "local");
    await expect(async () => fetch(`${origin}/mcp`)).rejects.toThrow(McpAddressError);
    await expect(async () => fetch(`${origin}/apix/auth.test`)).rejects.toThrow(McpAddressError);
    await expect(async () => fetch("http://127.0.0.2/api/auth.test")).rejects.toThrow(
      McpAddressError,
    );
    expect(reached).toBe(0);
    await fetch(`${origin}/api/auth.test`);
    expect(reached).toBe(1);
    expect(() => slackApiFetch("https://slack.com/api/", "public")).not.toThrow();
  });
});
