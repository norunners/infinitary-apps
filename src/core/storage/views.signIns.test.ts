import { readFileSync } from "node:fs";
import { join } from "node:path";
import { said, saidLine } from "@shared/i18n/said";
import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { CreditsWatch, stampSnapshot } from "../quota/creditsSwitch";
import { panelSignInNames, stampPanelAccountLabels } from "../quota/panelAccountLabels";
import { parseClaudeUsage } from "../quota/providers/claude";
import { seedTask } from "../tasks/seedTask";
import { recentFeed } from "../tasks/taskFeed";
import { TaskService } from "../tasks/taskService";
import { ActivityStore } from "./activityStore";
import { type AppDatabase, openInMemoryDatabase } from "./db";
import { QuotaSnapshotStore } from "./quotaSnapshotStore";

/**
 * The ask: a panel or a card reading `v_feed_v1` never receives a Claude
 * account's sign-in email in a feed line, while the line still says which
 * account it means. `v_task_events_v1` carries the same timeline text, so it
 * keeps the same rule. The vault labels a Claude account with that email, so
 * every line the app writes about one holds it.
 *
 * Bounded check over every vault of up to four accounts, each a Claude
 * account on this computer (on or paused), on a computer that runs work, or
 * removed since the reading before, or a Codex account: 781 vaults. Each
 * writes its lines through the app's own writers (the credits watch, a
 * crewmate's run-out move, the first mate's way back), lays the names the
 * home lays on a reading, and reads the published views on one database.
 */

const NOW = Date.parse("2026-11-13T21:00:00Z");

const KINDS = ["claude", "claude-paused", "claude-there", "claude-removed", "codex"] as const;
type Kind = (typeof KINDS)[number];
const MOST_ACCOUNTS = 4;

function* vaults(prefix: Kind[] = []): Generator<Kind[]> {
  yield prefix;
  if (prefix.length === MOST_ACCOUNTS) return;
  for (const kind of KINDS) yield* vaults([...prefix, kind]);
}

// A live Max reading (tests/fixtures/quota-credits), with extra usage on and
// its plan windows at `used` percent.
const usage = JSON.parse(
  readFileSync(join(__dirname, "../../../tests/fixtures/quota-credits/claude-usage.json"), "utf8"),
) as Record<string, unknown>;

function claudeRow(accountId: string, email: string, used: number): QuotaProviderView {
  const parsed = parseClaudeUsage(
    {
      ...usage,
      limits: (usage.limits as Record<string, unknown>[]).map((limit) => ({
        ...limit,
        percent: used,
      })),
      extra_usage: {
        ...(usage.extra_usage as Record<string, unknown>),
        is_enabled: true,
        monthly_limit: 5000,
        currency: "USD",
        used_credits: 600,
        utilization: 12,
      },
    },
    NOW,
  );
  return {
    provider: "claude",
    label: "Claude",
    accountId,
    accountLabel: email,
    account: email,
    status: "ok",
    stale: false,
    windows: parsed.windows,
    ...(parsed.credits ? { credits: parsed.credits } : {}),
  };
}

/** The line the credits watch says when this account starts spending credits. */
function spendingLine(email: string, where?: string): string {
  const watch = new CreditsWatch(() => true, where);
  const reading = (used: number): QuotaSnapshotView =>
    stampSnapshot(
      { generatedAt: "", fetchedAt: NOW, providers: [claudeRow("acct", email, used)] },
      () => true,
    );
  watch.observe(reading(40), NOW);
  const [line] = watch.observe(reading(100), NOW).lines;
  if (line === undefined) throw new Error("the credits watch said nothing");
  return line;
}

const isHere = (kind: Kind) => kind === "claude" || kind === "claude-paused";

function all<T>(db: AppDatabase, sql: string, ...params: unknown[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

describe("every vault of up to four accounts", () => {
  it("never hands a Claude sign-in email in a feed or timeline line, and names each account as its quota row does", () => {
    const db = openInMemoryDatabase();
    let at = NOW;
    const tick = () => (at += 1_000);
    const tasks = new TaskService({ db, strict: true, now: tick });
    const activity = new ActivityStore(db, tick);
    const snapshots = new QuotaSnapshotStore(db);
    let cases = 0;
    for (const kinds of vaults()) {
      cases++;
      const label = `vault ${JSON.stringify(kinds)}`;
      const from = at + 1;
      const emailOf = (place: number) => `person${place}@example.com`;
      const places = (test: (kind: Kind) => boolean) =>
        kinds.flatMap((kind, place) => (test(kind) ? [place] : []));
      const here = places(isHere);
      const there = places((kind) => kind === "claude-there");
      const removed = places((kind) => kind === "claude-removed");
      const signIn = (place: number) => ({ label: emailOf(place), identity: emailOf(place) });

      // Worked out from the ask, not from the code: this computer's Claude
      // accounts in the order Settings lists them, then the computers'
      // that run work, then the ones no longer listed, each named once.
      const expectedName = new Map(
        [...here, ...there, ...removed].map((place, index) => [place, `Account ${index + 1}`]),
      );
      const named = (text: string) =>
        [...expectedName].reduce(
          (line, [place, name]) => line.split(emailOf(place)).join(name),
          text,
        );

      // The reading before this one listed the removed accounts in place.
      const earlier = panelSignInNames(
        places((kind) => isHere(kind) || kind === "claude-removed").map(signIn),
        there.map(signIn),
      );
      const rows = kinds.flatMap((kind, place): QuotaProviderView[] =>
        kind === "claude" ? [claudeRow(`acct-${place}`, emailOf(place), 40)] : [],
      );
      snapshots.record({
        ...stampPanelAccountLabels(
          { generatedAt: "", fetchedAt: NOW, providers: rows },
          here.map((place) => `acct-${place}`),
        ),
        panelSignInNames: panelSignInNames(here.map(signIn), there.map(signIn), earlier),
      });

      const { key } = seedTask(tasks, {
        id: `case-${cases}`,
        title: "Tidy the release checklist",
        intent: { goal: "The checklist is tidy.", userWords: "tidy the release checklist" },
        status: "idle",
      });
      const moves: string[] = [];
      for (const group of [[...here, ...removed].sort((a, b) => a - b), there]) {
        for (let index = 1; index < group.length; index++) {
          const fromPlace = group[index - 1] ?? 0;
          const toPlace = group[index] ?? 0;
          const moved = saidLine(
            said("crewmateClaudeRanOutMoved", {
              from: emailOf(fromPlace),
              account: emailOf(toPlace),
            }),
          );
          tasks.placement.recordMove(`case-${cases}`, {
            model: { provider: "anthropic-claude", id: "claude-sonnet-4-5" },
            accountId: `acct-${toPlace}`,
            actor: "host",
            text: moved.text,
            data: { said: moved.said },
          });
          moves.push(moved.text);
        }
      }
      kinds.forEach((kind, place) => {
        if (kind === "codex") {
          activity.record({
            kind: "info",
            text: `Your first mate is answering again on Team ${place}.`,
          });
          return;
        }
        const where = kind === "claude-there" ? "on Mac mini" : undefined;
        activity.record({ kind: "warn", text: spendingLine(emailOf(place), where) });
        if (kind !== "claude-there")
          activity.record({
            kind: "info",
            text: `Your first mate is answering again on ${emailOf(place)}.`,
          });
      });
      activity.record({
        kind: "you",
        ...saidLine(said("feedCaptainSaid", { preview: "Send the summary to alex@example.net" })),
      });

      const feed = all<{ text: string }>(
        db,
        "SELECT text FROM v_feed_v1 WHERE at >= ? ORDER BY at, text",
        from,
      ).map((row) => row.text);
      const appFeed = recentFeed(tasks, activity, 200)
        .filter((line) => line.at >= from)
        .sort((a, b) => a.at - b.at || a.text.localeCompare(b.text))
        .map((line) => line.text);
      const timeline = all<{ text: string }>(
        db,
        "SELECT text FROM v_task_events_v1 WHERE key = ? ORDER BY at, text",
        key,
      ).map((row) => row.text);
      const windows = all<{ account_label: string | null }>(
        db,
        "SELECT DISTINCT account_label FROM v_quota_windows_v1 ORDER BY account_label",
      ).map((row) => row.account_label);

      for (const place of expectedName.keys())
        expect(JSON.stringify({ feed, timeline, windows }), label).not.toContain(emailOf(place));
      // What the app's own feed says, with each sign-in written as its name.
      expect(feed, label).toEqual(appFeed.map(named));
      expect(
        timeline.filter((text) => text.includes("ran out of allowance")),
        label,
      ).toEqual(moves.map(named));
      // A line names an account of this computer as its quota row does.
      expect(windows, label).toEqual(
        places((kind) => kind === "claude")
          .map((place) => expectedName.get(place))
          .sort(),
      );
    }
    expect(cases).toBe(781);
    db.close();
  });
});
