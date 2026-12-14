import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { catalogRefreshesSettled } from "./modelRuntime";
import { PiAccountBackend } from "./piAccountBackend";

/**
 * A Pi account's health on a real Pi runtime. The vault keeps the health read
 * right after a sign-in for 30 seconds, and when a catalog pass started during
 * the sign-in's own availability pass, Pi dropped the sign-in's result until
 * that catalog pass landed: the read found the runtime's snapshot without the
 * key just stored, and a new Grok account read as needing to sign in again
 * (seen as a failed first mate account change in `core.projects.test.ts`).
 * That ordering is a race, so this builds the same lag without one: a second
 * runtime signs in to the store after the first runtime's last pass.
 */

const KEY_BRIDGE = {
  prompt: async () => "disposable-test-key",
  notify: () => {},
  openExternal: async () => {},
};

afterEach(async () => {
  await catalogRefreshesSettled();
  vi.unstubAllEnvs();
});

describe("PiAccountBackend health on a real runtime", () => {
  it("reads a key its store holds as signed in before the runtime's availability pass has seen it", async () => {
    // Offline: no pi.dev catalog request for the key's provider.
    vi.stubEnv("PI_OFFLINE", "1");
    const dir = join(scratchDir("infinitary-pi-health-"), "xai", "acct_health");
    const account = { providerId: "xai", accountId: "acct_health", dir };
    const reader = new PiAccountBackend();
    const runtime = await reader.runtimeFor(account);
    await catalogRefreshesSettled();
    expect(await reader.health(account)).toEqual({ state: "unsigned" });

    await new PiAccountBackend().login({ ...account, type: "api_key", bridge: KEY_BRIDGE });
    await catalogRefreshesSettled();
    // The lag itself: this runtime's snapshot still holds no key for the provider.
    expect(runtime.hasConfiguredAuth("xai")).toBe(false);

    expect(await reader.health(account)).toEqual({ state: "healthy", authType: "api_key" });
  });
});
