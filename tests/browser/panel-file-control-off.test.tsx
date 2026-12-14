import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A window whose Can control your first mate goes off shows none of the
 * first mate's board, only the note saying why (docs/view.md, "A computer
 * that cannot control"). A file a panel showed in the app's viewer is the
 * first mate's too: it closes at the cut and does not come back when control
 * is turned on again.
 */

const viewer = () => document.querySelectorAll("[data-file-viewer]").length;

const VIEW = {
  role: "view",
  name: "Mac Studio",
  address: "192.168.1.30",
  joinedAt: 0,
  contact: "in-reach",
  readOnly: null,
  heardAt: null,
  caughtUp: 1,
} as const;

test("a panel's shown file closes when this window's control goes off and stays closed when it comes back", async () => {
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:plugins:view-kept-file", () => ({
    id: "0123456789abcdef0123456789abcdef",
    url: "app-frame://view-0123456789abcdef0123456789abcdef/",
    kind: "picture",
    type: "image/png",
    name: "Boiler service.png",
    bytes: 2048,
  }));
  bridge.answer("inf:cards:view-close", () => ({ ok: true }));
  await openSize();
  await openWindow(bridge);
  bridge.push("inf:devices:this-mac", VIEW);

  const { showPanelFile } = await import("../../src/renderer/src/personal/PanelFileViewer");
  expect(await showPanelFile("reports", "fedcba9876543210fedcba9876543210", null)).toBe(true);
  await expect.poll(viewer).toBe(1);

  bridge.push("inf:devices:this-mac", { ...VIEW, contact: "lost", controlOff: true });
  await expect.poll(viewer).toBe(0);

  bridge.push("inf:devices:this-mac", VIEW);
  await expect
    .poll(() => document.querySelector("[data-prompt-dock], [data-screen-label]") !== null)
    .toBe(true);
  expect(viewer()).toBe(0);
});
