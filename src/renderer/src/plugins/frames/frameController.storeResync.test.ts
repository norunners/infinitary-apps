import type { StoreValue } from "@shared/personal/contracts";
import type { PersonalStoreChange, PersonalStoreRequest } from "@shared/personal/manifest";
import type { HostMessage } from "@shared/plugins/bridge";
import { describe, expect, it, vi } from "vitest";
import { ReadExecutor } from "../reads/executor";
import { FrameController, type FrameStoreDeps } from "./frameController";

/**
 * INF-10410: a view that read everything again after a gap (docs/view.md,
 * "A gap"; docs/ios.md, "Panels") missed the store's pushes meanwhile, so a
 * drawn panel kept its old data until its server next wrote the key.
 */

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A panel frame bound to `rolling-alpha`'s slice, whose saved values are `rows`. */
function resyncHarness(rows: Map<string, StoreValue>) {
  const posted: HostMessage[] = [];
  const requests: PersonalStoreRequest[] = [];
  const changes: ((change: PersonalStoreChange) => void)[] = [];
  const resyncs: (() => void)[] = [];
  const store: FrameStoreDeps = {
    request: async (request) => {
      requests.push(request);
      if (request.op === "get") return { value: rows.get(request.key) };
      if (request.op === "list") {
        return { entries: [...rows].map(([key, value]) => ({ key, value, updatedAt: 1 })) };
      }
      return {};
    },
    onChange: (listener) => {
      changes.push(listener);
      return () => changes.splice(changes.indexOf(listener), 1);
    },
    onResync: (listener) => {
      resyncs.push(listener);
      return () => resyncs.splice(resyncs.indexOf(listener), 1);
    },
  };
  const executor = new ReadExecutor({
    read: async () => null,
    onEvent: () => () => {},
    onPush: () => () => {},
  });
  const controller = new FrameController(
    {
      pluginId: "personal-rolling-alpha",
      reads: [],
      actions: [],
      onAction: vi.fn(),
      store: { extensionId: "rolling-alpha" },
    },
    "dark",
    { executor, fetch: vi.fn(), store },
    { post: (message) => posted.push(message) },
  );
  const change = (key: string) => {
    for (const listener of changes) listener({ extensionId: "rolling-alpha", key });
  };
  const resync = () => {
    for (const listener of [...resyncs]) listener();
  };
  const notices = () =>
    posted.flatMap((message) => (message.type === "store" ? [message.key] : []));
  return { controller, posted, requests, resyncs, change, resync, notices };
}

describe("a frame's store after its view reads everything again", () => {
  it("tells the frame each key of its slice, and each it was told of that is gone", async () => {
    const rows = new Map<string, StoreValue>([
      ["now", { version: "0.8.16-alpha.139", readAt: 1796677200000 }],
      ["ios", { build: "0.27", readAt: 1796677200000 }],
    ]);
    const { controller, posted, requests, resyncs, change, resync, notices } = resyncHarness(rows);
    controller.receive({ fm: 2, type: "ready" });
    change("pending");
    posted.length = 0;

    resync();
    await flush();
    expect(requests).toEqual([{ op: "list", extensionId: "rolling-alpha" }]);
    expect(notices()).toEqual(["now", "ios", "pending"]);
    controller.dispose();
    expect(resyncs).toHaveLength(0);
  });

  it("tells no key whose value the frame already read, and each changed key once for a burst", async () => {
    const rows = new Map<string, StoreValue>([
      ["now", { version: "0.8.16-alpha.138", readAt: 1796677200000 }],
      ["ios", { build: "0.27", readAt: 1796677200000 }],
      ["live", { visitors: 41 }],
    ]);
    const { controller, posted, requests, resync, notices } = resyncHarness(rows);
    controller.receive({ fm: 2, type: "ready" });
    controller.receive({ fm: 2, type: "request", id: 1, verb: "store", op: "get", key: "now" });
    controller.receive({ fm: 2, type: "request", id: 2, verb: "store", op: "list" });
    await flush();
    rows.set("now", { version: "0.8.16-alpha.139", readAt: 1796677260000 });
    rows.delete("live");
    posted.length = 0;
    requests.length = 0;

    resync();
    resync();
    resync();
    await flush();
    expect(notices()).toEqual(["now", "live"]);
    // The two resyncs asked during the first listing share one more listing, which tells nothing new.
    expect(requests).toEqual([
      { op: "list", extensionId: "rolling-alpha" },
      { op: "list", extensionId: "rolling-alpha" },
    ]);
  });

  it("lists nothing for a frame whose document has not said it is ready", async () => {
    const rows = new Map<string, StoreValue>([["now", { build: "0.27" }]]);
    const { controller, requests, resync, notices } = resyncHarness(rows);
    controller.receive({ fm: 2, type: "ready" });
    controller.expectDocument();
    resync();
    await flush();
    expect(requests).toEqual([]);
    expect(notices()).toEqual([]);
  });
});
