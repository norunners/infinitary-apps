import { page } from "vitest/browser";
import type { FakeBridge } from "./bridge";

/** The size the app's window opens at (src/main/mainWindow.ts), as a journey's window first draws. */
export const APP_WINDOW = { width: 1200, height: 800 } as const;

export async function openSize(): Promise<void> {
  await page.viewport(APP_WINDOW.width, APP_WINDOW.height);
}

/**
 * Opens the real window in this test file's page: the bridge's API stands
 * where the preload puts it, then the renderer's own entry runs, exactly as
 * it does in the app. A browser test file draws one window, as a journey
 * launched one app; each file starts from a fresh page (./freshPage.ts).
 */
export async function openWindow(bridge: FakeBridge): Promise<void> {
  const api = Object.freeze(bridge.api);
  Object.defineProperty(window, "infinitary", { value: api, configurable: false });
  Object.defineProperty(window, "firstmate", { value: api, configurable: false });
  const root = document.createElement("div");
  root.id = "root";
  document.body.replaceChildren(root);
  await import("../../src/renderer/src/main");
}
