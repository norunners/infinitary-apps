import type { FeedLine } from "@shared/feed";
import type { StoreValue } from "@shared/personal/contracts";
import type { PersonalStoreRequest } from "@shared/personal/manifest";
import type { HostMessage } from "@shared/plugins/bridge";
import type { QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import {
  type PhoneAsk,
  phonePanelStore,
  phoneReads,
} from "../../../../../ios/Infinitary/CardRuntime/phoneReads";
import { FrameController } from "../frames/frameController";

/**
 * A panel or a card on the phone reads through this folder's executor, under
 * the phone's own read api (docs/ios.md, "Panels"). Its `quota.snapshot` is
 * handed the panel contract's fields as a desktop window hands them, never
 * the account's id or the identity the provider reported.
 */
describe("the phone's quota read for a panel", () => {
  it("hands the page the panel contract's fields only", async () => {
    const reading: QuotaSnapshotView = {
      generatedAt: "2026-11-26T00:00:00.000Z",
      fetchedAt: 1_795_000_000_000,
      providers: [
        {
          provider: "codex",
          label: "Codex",
          accountId: "acct-codex-21aa",
          accountLabel: "Work",
          panelAccountLabel: "Work",
          account: "Example Org",
          status: "rate_limited",
          reason: "vendor_429",
          retryAfter: "120",
          stale: true,
          measuredAt: 1_794_990_000_000,
          savedResets: { available: 2, applicable: 1 },
          detail: "Couldn't read this allowance just now.",
          windows: [],
        },
      ],
    };
    const asked: string[] = [];
    const reads = phoneReads(async (channel) => {
      asked.push(channel);
      return reading;
    });
    const seen: unknown[] = [];
    const stop = reads.executor.subscribe(
      "quota.snapshot",
      {},
      { onValue: (value) => seen.push(value), onError: () => {} },
    );
    await expect.poll(() => seen.length).toBe(1);
    expect(asked).toEqual(["inf:quota:snapshot"]);
    expect(seen[0]).toStrictEqual({
      fetchedAt: 1_795_000_000_000,
      providers: [
        {
          provider: "codex",
          label: "Codex",
          accountLabel: "Work",
          status: "rate_limited",
          stale: true,
          measuredAt: 1_794_990_000_000,
          detail: "Couldn't read this allowance just now.",
          windows: [],
        },
      ],
    });
    stop();
  });
});

/**
 * INF-10410: a phone that comes back after a long gap often reads everything
 * again instead of hearing the pushes it missed, and a drawn panel's store
 * changes come only as pushes. The panel page's store hears that reload.
 */
describe("a panel page's store on the phone", () => {
  it("tells the panel's frame each key of its slice when the phone reads everything again", async () => {
    const rows: Record<string, StoreValue> = {
      now: { version: "0.8.16-alpha.139", readAt: 1_796_677_260_000 },
      ios: { build: "0.27", readAt: 1_796_677_260_000 },
    };
    const asked: unknown[][] = [];
    const ask = async (channel: string, args: unknown[]) => {
      asked.push([channel, ...args]);
      const request = args[0] as PersonalStoreRequest;
      if (channel !== "inf:plugins:db" || request.op !== "list") return {};
      return {
        entries: Object.entries(rows).map(([key, value]) => ({ key, value, updatedAt: 1 })),
      };
    };
    const reads = phoneReads(ask);
    const posted: HostMessage[] = [];
    const controller = new FrameController(
      {
        pluginId: "personal-rolling-alpha",
        reads: [],
        actions: [],
        onAction: async () => undefined,
        store: { extensionId: "rolling-alpha" },
      },
      "dark",
      {
        executor: reads.executor,
        fetch: async () => ({ ok: false }) as never,
        store: phonePanelStore(ask, reads),
      },
      { post: (message) => posted.push(message) },
    );
    const notices = () =>
      posted.flatMap((message) => (message.type === "store" ? [message.key] : []));
    controller.receive({ fm: 2, type: "ready" });
    reads.push("inf:plugins:db", { extensionId: "rolling-alpha", key: "now" });
    expect(notices()).toEqual(["now"]);
    posted.length = 0;

    reads.resync();
    await expect.poll(() => notices()).toEqual(["now", "ios"]);
    expect(asked).toEqual([["inf:plugins:db", { op: "list", extensionId: "rolling-alpha" }]]);
    controller.dispose();
  });
});

/**
 * The ask (INF-11605): a panel or a card is never handed a Claude account's
 * sign-in email in its feed or a task's record, while the app's own panels
 * keep it. Every frame host reads through `FrameSubscriptions`, so a page on
 * the phone asks as the desktop window does; a home without the change
 * refuses the argument and is asked again without it.
 */
describe("a frame's feed read on the phone", () => {
  const LINE: FeedLine = {
    kind: "info",
    text: "Noted: Account 1 ran out of allowance, so this task moved by itself to the Claude account Account 2; it keeps its conversation",
    at: 1_796_950_000_000,
    taskKey: "INF-12",
    event: "note",
  };

  function subscribed(pluginId: string, ask: PhoneAsk) {
    const reads = phoneReads(ask);
    const posted: HostMessage[] = [];
    const controller = new FrameController(
      { pluginId, reads: ["feed.recent"], actions: [], onAction: async () => undefined },
      "dark",
      { executor: reads.executor, fetch: async () => ({ ok: false }) as never },
      { post: (message) => posted.push(message) },
    );
    controller.receive({ fm: 2, type: "ready" });
    controller.receive({
      fm: 2,
      type: "request",
      id: 1,
      verb: "subscribe",
      sub: 1,
      read: "feed.recent",
    });
    const values = () =>
      posted.flatMap((message) =>
        message.type === "data" && "value" in message ? [message.value] : [],
      );
    return { controller, values };
  }

  it("asks the home for named lines for every frame but the app's own", async () => {
    for (const [pluginId, asks] of [
      ["personal-crew-reports", [{ panel: true }]],
      ["installed-standup", [{ panel: true }]],
      ["host", [{ panel: true }]],
      ["firstmate", []],
      ["firstmate-gated-batches", []],
    ] as const) {
      const asked: unknown[][] = [];
      const { controller, values } = subscribed(pluginId, async (channel, args) => {
        asked.push([channel, ...args]);
        return [LINE];
      });
      await expect.poll(() => values()).toEqual([[LINE]]);
      expect(asked, pluginId).toEqual([["inf:feed:recent", ...asks]]);
      controller.dispose();
    }
  });

  it("reads the lines as recorded from a home that refuses the argument", async () => {
    const asked: unknown[][] = [];
    const { controller, values } = subscribed("personal-crew-reports", async (channel, args) => {
      asked.push([channel, ...args]);
      if (args.length > 0) throw new Error("inf:feed:recent: too many arguments");
      return [LINE];
    });
    await expect.poll(() => values()).toEqual([[LINE]]);
    expect(asked).toEqual([["inf:feed:recent", { panel: true }], ["inf:feed:recent"]]);
    controller.dispose();
  });
});
