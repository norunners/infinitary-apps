import { type EffectivePolicy, NO_POLICY, PolicyLocked } from "@shared/managedPolicy";
import { expect, it, vi } from "vitest";
import type { CoreServices } from "./coreServices";
import { plainSettingsChannels } from "./settingsChannels";
import { openInMemoryDatabase } from "./storage/db";
import { SettingsStore } from "./storage/settingsStore";

// The approved plan for organizations adopting the app (docs/managed-policy.md):
// under disablePersonalResources, Global instructions and skills reads off
// whatever was saved, and turning it on - from Settings or the first mate's
// personal-resources action, which sends this channel - is refused with the
// policy's typed reason, leaving the saved switch alone.
it("reads Global instructions and skills off under the policy and refuses turning it on", () => {
  const settings = new SettingsStore(openInMemoryDatabase());
  settings.setPersonalResourcesEnabled(true);
  let effective: EffectivePolicy = { ...NO_POLICY, disablePersonalResources: true };
  const bringPersonal = vi.fn(async () => {});
  const channels = plainSettingsChannels({
    settings,
    policy: { current: () => ({ sources: [], effective }) },
    placed: { bringPersonal },
  } as unknown as Parameters<typeof plainSettingsChannels>[0] & Partial<CoreServices>);
  const get = channels["inf:settings:personal-resources:get"];
  const set = channels["inf:settings:personal-resources:set"];

  expect(get()).toBe(false);
  let refusal: unknown;
  try {
    set(true);
  } catch (caught) {
    refusal = caught;
  }
  expect(refusal).toBeInstanceOf(PolicyLocked);
  expect(refusal).toMatchObject({
    key: "disablePersonalResources",
    message:
      "Your organization's policy turns off global instructions and skills on this computer, so they stay off.",
  });
  expect(bringPersonal).not.toHaveBeenCalled();
  expect(set(false)).toBe(false);
  expect(settings.getPersonalResourcesEnabled()).toBe(false);

  effective = NO_POLICY;
  expect(set(true)).toBe(true);
  expect(bringPersonal).toHaveBeenCalledOnce();
  expect(get()).toBe(true);
});
