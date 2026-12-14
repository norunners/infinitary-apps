import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { said, saidLine } from "@shared/i18n/said";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type Core, startCore } from "./index";
import { appPathsFor } from "./paths";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { ActivityStore } from "./storage/activityStore";
import { openDatabase } from "./storage/db";
import { seedTask } from "./tasks/seedTask";
import { TaskService } from "./tasks/taskService";

/**
 * The ask (INF-11605): a panel or a card your first mate builds that reads
 * `feed.recent` or `tasks.detail` never receives a Claude account's sign-in
 * email, while its line still says which account it means, as `v_feed_v1`
 * does; the app's own Activity and task record keep the email. The vault
 * labels a Claude account with the email its client reports, so the app's
 * own writers put it in every line about the account.
 */

const HOME = "sam@example.com";
const WORK = "sam@work.example.org";
const ADDRESS = /[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/gi;

describe("the feed and a task's record as a panel reads them", () => {
  let core: Core | undefined;
  let userDataDir = "";
  let quotaDir = "";

  afterEach(async () => {
    await core?.dispose();
    core = undefined;
    await catalogRefreshesSettled();
    vi.unstubAllEnvs();
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
    rmSync(quotaDir, { recursive: true, force: true });
    rmSync(userDataDir, { recursive: true, force: true });
  });

  it("names each Claude account without its sign-in email for a panel, and keeps it for the app's own", async () => {
    vi.stubEnv("PI_OFFLINE", "1");
    userDataDir = scratchDir("core-panel-reads-");
    const { accountsDir } = appPathsFor(userDataDir);
    const accounts = [
      { id: "acct-claude-home", label: HOME },
      { id: "acct-claude-work", label: WORK },
    ];
    for (const { id } of accounts)
      mkdirSync(join(accountsDir, "anthropic-claude", id), { recursive: true, mode: 0o700 });
    writeFileSync(
      join(accountsDir, "registry.json"),
      JSON.stringify({
        version: 1,
        accounts: accounts.map(({ id, label }, place) => ({
          id,
          providerId: "anthropic-claude",
          kind: "subscription_oauth",
          label,
          enabled: true,
          createdAt: place + 1,
        })),
        pins: {},
      }),
    );
    quotaDir = quotaFixture(
      "core-panel-reads-quota-",
      accounts.map(({ id, label }) => ({
        provider: "claude",
        label: "Claude",
        accountId: id,
        accountLabel: label,
        account: label,
        status: "ok",
        stale: false,
        windows: [],
      })),
    );
    const db = openDatabase(userDataDir);
    const tasks = new TaskService({ db });
    seedTask(tasks, {
      id: "panel-reads-task",
      title: "Tidy the release checklist",
      intent: { goal: "The checklist is tidy.", userWords: "tidy the release checklist" },
      status: "completed",
    });
    const moved = saidLine(said("crewmateClaudeRanOutMoved", { from: HOME, account: WORK }));
    tasks.placement.recordMove("panel-reads-task", {
      model: { provider: "anthropic-claude", id: "claude-sonnet-4-5" },
      accountId: "acct-claude-work",
      actor: "host",
      text: moved.text,
      data: { said: moved.said },
    });
    const activity = new ActivityStore(db);
    activity.record({ kind: "info", text: `Your first mate is answering again on ${WORK}.` });
    activity.record({
      kind: "you",
      ...saidLine(said("feedCaptainSaid", { preview: "Send the summary to alex@example.net" })),
    });
    db.close();

    core = await startCore(fakeHost(userDataDir).host);
    await core.dispatch("inf:quota:refresh", []);
    const addresses = (value: unknown) => [...new Set(JSON.stringify(value).match(ADDRESS))];

    const ownFeed = await core.dispatch("inf:feed:recent", []);
    const panelFeed = await core.dispatch("inf:feed:recent", [{ panel: true }]);
    expect(addresses(ownFeed).sort()).toEqual(["alex@example.net", HOME, WORK].sort());
    expect(addresses(panelFeed)).toEqual(["alex@example.net"]);
    expect(panelFeed.map((line) => line.text)).toEqual(
      expect.arrayContaining([
        "Your first mate is answering again on Account 2.",
        expect.stringMatching(
          /^Noted: Account 1 ran out of allowance, so this task moved by itself to the Claude account Account 2;/,
        ),
      ]),
    );

    const ownRecord = await core.dispatch("inf:tasks:detail", ["panel-reads-task"]);
    const panelRecord = await core.dispatch("inf:tasks:detail", [
      "panel-reads-task",
      { panel: true },
    ]);
    expect(addresses(ownRecord).sort()).toEqual([HOME, WORK].sort());
    expect(addresses(panelRecord)).toEqual([]);
    expect(panelRecord.activityLog.map((row) => row.text)).toContainEqual(
      expect.stringMatching(
        /^Account 1 ran out of allowance, so this task moved by itself to the Claude account Account 2;/,
      ),
    );
  }, 60_000);
});
