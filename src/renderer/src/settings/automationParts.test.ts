import { inLanguage } from "@shared/i18n/current";
import { describe, expect, it } from "vitest";
import { listenableOf } from "./automationParts";

// The release event's row as the core lists it, its labels in English for the agents
// (src/core/integrations/providers/githubReleases.ts).
const RELEASE_EVENT = {
  name: "release_published",
  label: "A release is published",
  every: 5,
  filters: [
    { name: "repository", label: "Repository (owner/name)" },
    { name: "at_least", label: "Lowest version (empty for any new release)" },
  ],
};

// AGENTS.md, "Every change", item 2: every word a person reads is in the catalog with all its
// translations; a GitHub Enterprise row tells GitHub's events under its own id.
describe("the When choice's release event", () => {
  it.each([
    { id: "github", kind: "github", name: "GitHub" },
    { id: "github-enterprise", kind: "github-enterprise", name: "GitHub Enterprise" },
  ])("speaks the person's language on a $kind row", (row) => {
    const [event] = inLanguage("de", () => listenableOf([{ ...row, events: [RELEASE_EVENT] }]));
    expect(event?.value).toBe(`${row.id}/release_published`);
    expect(event?.label).toContain("Ein Release wird veröffentlicht");
    expect(event?.filters?.map((field) => field.label)).toEqual([
      "Repository (Besitzer/Name)",
      "Niedrigste Version (leer für jedes neue Release)",
    ]);
  });
});

// Slack's events as the core lists them on a Slack row, which has the id of the MCP server it
// is (src/core/integrations/providers/mcp/slackEvents.ts; INF-8274 part slack-events).
const SLACK_EVENTS = [
  {
    name: "thread_replied",
    label: "Someone replies in a thread",
    every: 2,
    filters: [{ name: "thread", label: "Thread (a Slack message link)" }],
  },
  {
    name: "message_posted",
    label: "A message is posted in a conversation",
    every: 2,
    filters: [
      { name: "channel", label: "Conversation (its ID, such as C0123ABCD, or a Slack link to it)" },
    ],
  },
  {
    name: "mentioned",
    label: "Someone mentions you",
    every: 5,
    filters: [{ name: "channel", label: "Conversation (empty for every one)" }],
  },
];

describe("the When choice's Slack events", () => {
  it("speaks the person's language on a Slack row", () => {
    const events = inLanguage("de", () =>
      listenableOf([{ id: "mcp-7f3a", kind: "mcp", name: "Slack", events: SLACK_EVENTS }]),
    );
    expect(events.map((event) => [event.value, event.label, event.filters?.[0]?.label])).toEqual([
      [
        "mcp-7f3a/thread_replied",
        "Jemand antwortet in einem Thread in Slack",
        "Thread (ein Slack-Nachrichtenlink)",
      ],
      [
        "mcp-7f3a/message_posted",
        "Eine Nachricht wird in einer Unterhaltung gepostet in Slack",
        "Unterhaltung (ihre ID, etwa C0123ABCD, oder ein Slack-Link dorthin)",
      ],
      ["mcp-7f3a/mentioned", "Jemand erwähnt dich in Slack", "Unterhaltung (leer für alle)"],
    ]);
  });
});
