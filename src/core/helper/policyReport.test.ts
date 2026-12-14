import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NO_POLICY } from "@shared/managedPolicy";
import { describe, expect, it, vi } from "vitest";
import { joined } from "../../../tests/helpers/helperSignIns";
import { scratchDir } from "../../../tests/helpers/scratchDirs";

// The approved enterprise controls plan (docs/managed-policy.md, "On every
// computer"): a computer that runs work says its administrator's policy to
// its home when it reaches it and on every change, so the home reads each
// computer's policy through the computer port. Here a real helper says it
// over the real connection to a home's own dispatcher.

describe("a computer that runs work tells its home its policy", () => {
  it("on reaching the home, at once on a change, and again after the home restarts", async () => {
    const policyDir = scratchDir("infinitary-helper-policy-");
    writeFileSync(join(policyDir, "managed-policy.json"), '{"disableBrowser": true}');
    vi.stubEnv("INFINITARY_MANAGED_POLICY_DIR", policyDir);
    const world = await joined();
    const heard = () => world.policies().of(world.deviceId)?.effective ?? null;

    await expect.poll(heard, { timeout: 5_000 }).toEqual({
      ...NO_POLICY,
      disableBrowser: true,
      disableRemoteAccess: false,
    });

    writeFileSync(join(policyDir, "managed-policy.json"), '{"disableBrowser": false}');
    await expect.poll(heard, { timeout: 5_000 }).toEqual(NO_POLICY);
    mkdirSync(join(policyDir, "managed-policy.d"));
    writeFileSync(
      join(policyDir, "managed-policy.d", "20-browser.json"),
      '{"disableBrowser": true}',
    );
    await expect.poll(heard, { timeout: 5_000 }).toEqual({ ...NO_POLICY, disableBrowser: true });

    // A home that restarted heard nothing yet; the computer says it whole on reaching it again.
    await world.restartHome();
    expect(world.policies().of(world.deviceId)).toBeNull();
    await expect.poll(heard, { timeout: 5_000 }).toEqual({ ...NO_POLICY, disableBrowser: true });

    writeFileSync(
      join(policyDir, "managed-policy.d", "20-remote.json"),
      '{"disableRemoteAccess": true}',
    );
    await expect.poll(() => world.work.inReach(world.deviceId), { timeout: 5_000 }).toBe(false);
    expect(heard()).toEqual({ ...NO_POLICY, disableBrowser: true });
  }, 20_000);
});
