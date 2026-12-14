import { describe, expect, it } from "vitest";
import { slackChannelScope } from "./slack";

/**
 * The approved plan's part 1: a yes to send in Slack - Allow for this task
 * or Always allow here - covers the one conversation the send named. The
 * service runs a later send on a kept yes only when its scope key is the
 * yes's (`slack.test.ts` drives that through the service); this bounded
 * check runs every ordered pair of the sends below through the real scope
 * and holds the rule: two sends share a key exactly when they name the same
 * conversation, or, naming none, are the same call.
 */

/** Each send's input, with the conversation it names as Slack reads it, typed by hand; null names none. */
const SENDS: readonly { input: unknown; conversation: string | null }[] = [
  { input: { channel_id: "C0SUMMARY", message: "Hi" }, conversation: "C0SUMMARY" },
  { input: { channel_id: "C0SUMMARY", message: "Another" }, conversation: "C0SUMMARY" },
  { input: { channel_id: " C0SUMMARY ", message: "Hi" }, conversation: "C0SUMMARY" },
  { input: { channel: "C0SUMMARY", message: "Hi" }, conversation: "C0SUMMARY" },
  { input: { channel_id: "C0ELSEWHERE", message: "Hi" }, conversation: "C0ELSEWHERE" },
  { input: { channel_id: "c0summary", message: "Hi" }, conversation: "c0summary" },
  { input: { channel_id: "D0SELF", channel: "C0SUMMARY", message: "Hi" }, conversation: "D0SELF" },
  {
    input: { channel_id: "C0SUMMARY C0ELSEWHERE", message: "Hi" },
    conversation: "C0SUMMARY C0ELSEWHERE",
  },
  // Slack's file share also takes `channels`, a list: a call naming it is only itself.
  { input: { channel_id: "C0SUMMARY", channels: "C0SUMMARY,C0ELSEWHERE" }, conversation: null },
  { input: { channel_id: "C0SUMMARY", channels: "C0ELSEWHERE" }, conversation: null },
  { input: { channels: "C0SUMMARY" }, conversation: null },
  { input: { message: "Hi" }, conversation: null },
  { input: { message: "Another" }, conversation: null },
  { input: { channel_id: "", message: "Hi" }, conversation: null },
  { input: { channel_id: "   ", message: "Hi" }, conversation: null },
  { input: { channel_id: 42, message: "Hi" }, conversation: null },
  { input: {}, conversation: null },
  { input: null, conversation: null },
];

describe("a yes to send in Slack covers one conversation", () => {
  it(`shares a scope between two sends exactly when they name one conversation, for all ${SENDS.length ** 2} ordered pairs`, () => {
    for (const [i, first] of SENDS.entries())
      for (const [j, second] of SENDS.entries()) {
        const covered = slackChannelScope(first.input).key === slackChannelScope(second.input).key;
        const sameCall = JSON.stringify(first.input) === JSON.stringify(second.input);
        const expected =
          first.conversation !== null || second.conversation !== null
            ? first.conversation === second.conversation
            : sameCall;
        expect(covered, `send ${i} then send ${j}`).toBe(expected);
      }
  });

  it("names the conversation a yes covers in its words, and a call naming none as exactly that call", () => {
    expect(slackChannelScope({ channel_id: "C0SUMMARY" }).words).toBe(
      "messages in the Slack conversation C0SUMMARY",
    );
    expect(slackChannelScope({ message: "Hi" }).words).toBe(
      "exactly this call, which names no conversation",
    );
  });
});
