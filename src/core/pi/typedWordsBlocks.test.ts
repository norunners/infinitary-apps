// The approved plan's harness-fit part: the captain's typed words reach the
// model as a text block of their own, whichever backend serves the session.
import type { Message } from "@earendil-works/pi-ai";
import { typedWords } from "@shared/servedFrame";
import { describe, expect, it } from "vitest";
import { userMessage } from "../claude/claudeQueryCore";
import { typedWordsBlocks } from "./typedWordsBlocks";

const LEAD =
  "The captain typed this to you in your task's Crewmate tab.\nThe captain's words, verbatim:\n";

describe("a Pi request's user text", () => {
  it("carries the typed words as their own text block, before the message's pictures", () => {
    const image = { type: "image" as const, data: "AAAA", mimeType: "image/png" };
    const messages: Message[] = [
      {
        role: "user",
        content: [{ type: "text", text: `${LEAD}${typedWords("Skip the iOS part.")}` }, image],
        timestamp: 1,
      },
    ];
    expect(typedWordsBlocks(messages)[0]).toEqual({
      role: "user",
      content: [{ type: "text", text: LEAD }, { type: "text", text: "Skip the iOS part." }, image],
      timestamp: 1,
    });
  });

  it("leaves a message with no typed words as it was", () => {
    const messages: Message[] = [{ role: "user", content: "[fm-op] a report", timestamp: 1 }];
    expect(typedWordsBlocks(messages)).toBe(messages);
  });
});

describe("a Claude client's user message", () => {
  it("carries the typed words as their own text block", () => {
    expect(userMessage(`${LEAD}${typedWords("Skip the iOS part.")}`).message.content).toEqual([
      { type: "text", text: LEAD },
      { type: "text", text: "Skip the iOS part." },
    ]);
  });

  it("stays one string when the text holds no typed words", () => {
    expect(userMessage("[fm-op] a report").message.content).toBe("[fm-op] a report");
  });
});
