import { describe, expect, it } from "vitest";
import { runsOnDoneSaid } from "./actions";
import type { FmEvent } from "./events";
import { changesFeed, FEED_EVENT_TYPES, feedLineFrom, feedRelativeAge, feedRunOf } from "./feed";
import { englishOf, said } from "./i18n/said";
import { FIRSTMATE_SESSION_ID } from "./observe";
import type { RepoView } from "./repos";

/**
 * A line's English as Activity saved it, without the fact it keeps beside
 * it (docs/i18n.md, "Saved facts"; INF-3674's piece 3): the fact is
 * `src/shared/i18n/said.test.ts`'s, the words are this test's.
 */
const english = (line: ReturnType<typeof feedLineFrom>) => {
  if (!line) return line;
  const { said: _said, ...words } = line;
  return words;
};

describe("feedRelativeAge", () => {
  const now = 1_700_000_000_000;

  it("prints the same buckets the activity trail uses", () => {
    expect(feedRelativeAge(now, now)).toBe("now");
    expect(feedRelativeAge(now - 59_000, now)).toBe("now");
    expect(feedRelativeAge(now - 60_000, now)).toBe("1m");
    expect(feedRelativeAge(now - 3 * 60_000, now)).toBe("3m");
    expect(feedRelativeAge(now - 59 * 60_000, now)).toBe("59m");
    expect(feedRelativeAge(now - 60 * 60_000, now)).toBe("1h");
    expect(feedRelativeAge(now - 5 * 60 * 60_000, now)).toBe("5h");
    expect(feedRelativeAge(now - 24 * 60 * 60_000, now)).toBe("1d");
  });

  it("does not go negative when the clock is behind the line", () => {
    expect(feedRelativeAge(now + 10_000, now)).toBe("now");
  });
});

describe("authored Activity text", () => {
  it.each([
    "fm/task-42 is the branch to keep.",
    "src/index.ts contains the fix.",
    "pnpm test passed.",
    "iOS is the target.",
  ])("keeps deliberate lowercase names rather than applying a display transform: %s", (text) => {
    expect(english(feedLineFrom({ type: "firstmate_note", text }))?.text).toBe(text);
  });

  it("preserves a device's lowercase name", () => {
    expect(
      english(feedLineFrom({ type: "device_left", deviceId: "d1", name: "mini", kind: "work" }))
        ?.text,
    ).toBe("mini left.");
  });
});

describe("catalog action actor trail", () => {
  it("names whoever made the change, without claiming a captain click was Firstmate's", () => {
    expect(
      english(feedLineFrom({ type: "personalized", actor: "captain", text: "notifications off" })),
    ).toEqual({ kind: "info", text: "Captain · notifications off" });
    expect(
      english(feedLineFrom({ type: "personalized", actor: "firstmate", text: "notifications on" })),
    ).toEqual({ kind: "info", text: "First mate · notifications on" });
    expect(
      english(feedLineFrom({ type: "personalized", text: "switched to the light theme" }))?.text,
    ).toBe("First mate · personalized: switched to the light theme");
  });

  it("writes a settled run's step as a line and its withdrawal as none, and both change the feed", () => {
    const step = {
      type: "personalized" as const,
      actor: "captain" as const,
      text: "window wash 48% → 76%",
      run: { id: "run-1" },
    };
    expect(english(feedLineFrom(step))).toEqual({
      kind: "info",
      text: "Captain · window wash 48% → 76%",
    });
    expect(changesFeed(step)).toBe(true);
    const withdrawn = { ...step, run: { id: "run-1", withdrawn: true } };
    expect(english(feedLineFrom(withdrawn))).toBeNull();
    expect(changesFeed(withdrawn)).toBe(true);
    expect(changesFeed({ type: "past_card_shown", cardId: "card-1" })).toBe(false);
  });
});

// Intent: the approved plan's "run as the captain with the panel named on
// the feed" (docs/ui-plugins.md, "Changing settings"): a project's change
// made in a panel leads with who and the panel, even where the line is the
// change's own words.
describe("a project's change made in a panel", () => {
  const inPanel = (text: string) =>
    englishOf(said("feedCaptainSetInPanel", { text, panel: "Look" }));

  it("names the panel before a project setting's own description", () => {
    const event = {
      type: "repo_configured" as const,
      repoId: "site",
      name: "site",
      delivery: "direct-pr" as const,
      autonomy: false,
      rigor: null,
      actor: "captain" as const,
      description: "site · cost limit $5",
    };
    expect(feedLineFrom({ ...event, panel: "Look" })?.text).toBe(inPanel(event.description));
    expect(feedLineFrom(event)?.text).toBe(event.description);
  });

  it("names the panel before where a project runs, worded as its fact", () => {
    const fact = runsOnDoneSaid({
      repo: { name: "site", runsOn: "mini" } as RepoView,
      where: "mini",
    });
    const event = {
      type: "repo_runs_on" as const,
      repoId: "site",
      name: "site",
      runsOn: "mini",
      text: englishOf(fact),
      said: fact,
      actor: "captain" as const,
    };
    const line = feedLineFrom({ ...event, panel: "Look" });
    expect(line?.text).toBe(inPanel(englishOf(fact)));
    expect(line?.said).toMatchObject({ m: "feedCaptainSetInPanel", a: { panel: "Look" } });
    expect(feedLineFrom(event)?.text).toBe(englishOf(fact));
  });
});

describe("project setup actor trail", () => {
  it("attributes new setup and preserves historical un-attributed feed lines", () => {
    const event = {
      type: "repo_setup" as const,
      repoId: "site",
      name: "site",
      path: "/site",
      kind: "adopt" as const,
    };
    expect(english(feedLineFrom({ ...event, actor: "captain" }))?.text).toBe(
      "Captain · Project site · linked",
    );
    expect(english(feedLineFrom({ ...event, actor: "firstmate", kind: "clone" }))?.text).toBe(
      "First mate · Project site · cloned",
    );
    expect(english(feedLineFrom(event))?.text).toBe("Project site · linked");
  });
});

describe("a computer signed out of one of its own subscriptions", () => {
  const signedOut = { type: "device_signed_out", deviceId: "d1", who: "Mac mini" } as const;

  it("says so, and for Claude whether Firstmate signed out the login it made there", () => {
    expect(english(feedLineFrom({ ...signedOut, provider: "Codex" }))).toEqual({
      kind: "info",
      text: "Mac mini is signed out of Codex.",
    });
    expect(
      english(feedLineFrom({ ...signedOut, provider: "Claude", login: "signed-out" })),
    ).toEqual({
      kind: "info",
      text: "Infinitary signed Mac mini out of the Claude login it made.",
    });
    expect(english(feedLineFrom({ ...signedOut, provider: "Claude", login: "kept" }))).toEqual({
      kind: "info",
      text: "Infinitary stopped using Mac mini's Claude login. It stays, since Infinitary did not make it.",
    });
    expect(
      english(feedLineFrom({ ...signedOut, provider: "Claude", login: "not-signed-out" })),
    ).toEqual({
      kind: "warn",
      text: "Infinitary stopped using Mac mini's Claude login, but could not sign it out.",
    });
  });
});

// Intent: Activity is read again exactly when an event writes or rewrites
// one of its lines, or withdraws a run's line (docs/orchestrator-contract.md,
// "Settled runs"). `changesFeed` answers that without wording a line, so the
// read catalog the preload bundles carries no message catalog. This bounded
// check gives each feed event type, and every branch that writes no line, its
// own answer, and holds `changesFeed` to `feedLineFrom` so the two cannot drift.
describe("whether an event changes Activity", () => {
  // Each writes or rewrites an Activity line, a withdrawn run included.
  const writesLine: FmEvent[] = [
    {
      type: "task_event",
      taskId: "t1",
      key: "INF-12",
      kind: "report",
      text: "Fixed the footer.",
      at: 1,
      feed: true,
    },
    { type: "firstmate_note", text: "Started INF-12." },
    { type: "memory_noted", text: "prefers short replies" },
    { type: "personalized", actor: "captain", text: "window wash 48% → 76%", run: { id: "run-1" } },
    {
      type: "personalized",
      actor: "captain",
      text: "window wash 48%",
      run: { id: "run-1", withdrawn: true },
    },
    { type: "personalized", text: "switched to the light theme" },
    { type: "user_turn", text: "Fix the footer on the pricing page." },
    { type: "repo_setup", repoId: "r1", name: "site", path: "/work/site", kind: "clone" },
    {
      type: "repo_configured",
      repoId: "r1",
      name: "site",
      delivery: "direct-pr",
      autonomy: false,
      rigor: null,
    },
    {
      type: "repo_runs_on",
      repoId: "r1",
      name: "site",
      runsOn: null,
      text: "site runs on any computer",
    },
    { type: "repo_unregistered", repoId: "r1", name: "site" },
    { type: "device_joined", deviceId: "air", name: "MacBook Air", kind: "mac" },
    {
      type: "device_setup",
      address: "studio.local",
      doing: "add",
      stage: "reaching",
      text: "Reaching studio.local",
      tone: "info",
    },
    {
      type: "device_update",
      deviceId: "air",
      name: "MacBook Air",
      stage: "done",
      text: "MacBook Air is up to date.",
      tone: "info",
    },
    {
      type: "device_connection",
      deviceId: "air",
      name: "MacBook Air",
      state: "connected",
      text: "MacBook Air is connected.",
      tone: "info",
    },
    { type: "device_left", deviceId: "air", name: "MacBook Air", kind: "mac" },
    { type: "device_ability", deviceId: "air", name: "MacBook Air", ability: "work", on: false },
    { type: "device_reset_removal", deviceId: "air", name: "MacBook Air", outcome: "stayed" },
    { type: "device_signed_in", deviceId: "air", who: "Sam", provider: "Claude" },
    { type: "device_signed_out", deviceId: "air", who: "Sam", provider: "Claude" },
    { type: "turn_failed", taskId: FIRSTMATE_SESSION_ID, error: "overloaded" },
  ];
  // The task event kept off Activity, the first mate's paused failure, a
  // crewmate's failure (its line comes from its timeline) and a past card.
  const writesNoLine: FmEvent[] = [
    {
      type: "task_event",
      taskId: "t1",
      key: "INF-12",
      kind: "progress",
      text: "Reading the footer.",
      at: 1,
      feed: false,
    },
    {
      type: "turn_failed",
      taskId: FIRSTMATE_SESSION_ID,
      error: "usage limit reached",
      paused: true,
    },
    { type: "turn_failed", taskId: "t1", error: "overloaded" },
    { type: "past_card_shown", cardId: "card-1" },
  ];
  const events = [...writesLine, ...writesNoLine];

  it("covers every feed event type", () => {
    expect(new Set(events.map((event) => event.type))).toEqual(
      new Set([...FEED_EVENT_TYPES, "past_card_shown"]),
    );
  });

  it.each(writesLine.map((event) => [JSON.stringify(event).slice(0, 80), event]))(
    "changes Activity: %s",
    (_name, event) => {
      expect(changesFeed(event)).toBe(true);
    },
  );

  it.each(writesNoLine.map((event) => [JSON.stringify(event).slice(0, 80), event]))(
    "leaves Activity alone: %s",
    (_name, event) => {
      expect(changesFeed(event)).toBe(false);
    },
  );

  it.each(events.map((event) => [JSON.stringify(event).slice(0, 80), event]))(
    "agrees with the line it writes: %s",
    (_name, event) => {
      const writes = feedLineFrom(event) !== null || feedRunOf(event)?.withdrawn === true;
      expect(changesFeed(event)).toBe(writes);
    },
  );
});
