import * as m from "@shared/i18n/messages.generated";
import type { UpdateStatus } from "@shared/update";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { UpdateChannelRow } from "./UpdateChannelRow";

/**
 * Settings → General → Update channel under an administrator's policy that
 * locks it (docs/managed-policy.md, "The update channel", the approved
 * enterprise plan's locked values part): the row shows the channel and its
 * sources in place of its choice, on every kind of copy, a Homebrew copy
 * naming the cask it follows and a recipe copy the command that updates it.
 */

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replaceAll("&#x27;", "'")
    .trim();

const PROFILE = { kind: "mac-profile", location: "/Library/Managed Preferences/x.plist" };

// A server render reads a zustand store's first state, so the row's state is
// handed in here; the row's own drawing is what each test reads.
const shown = vi.hoisted(() => ({ status: null as UpdateStatus | null }));
vi.mock("../app/updateState", async (load) => ({
  ...(await load<typeof import("../app/updateState")>()),
  useUpdateState: () => ({ status: shown.status, installing: false }),
}));

function row(status: UpdateStatus): string {
  shown.status = status;
  return renderToStaticMarkup(<UpdateChannelRow />);
}

const base: UpdateStatus = {
  currentVersion: "0.5.1-alpha.9",
  channel: "stable",
  latestVersion: "0.5.0",
  updateAvailable: false,
  releaseUrl: null,
  upgradeCommand: "",
};

describe("the Update channel row under a policy that locks it", () => {
  it("shows the locked channel, what it means and where it comes from, with no choice", () => {
    const html = row({ ...base, channelChoice: true, channelLock: { sources: [PROFILE] } });
    expect(text(html)).toBe(
      `Update channel ${m.settingsPolicyUpdateChannelStable()} ${m.settingsPolicyLockedFrom({ sources: m.settingsPolicySourceProfile() })} Stable`,
    );
    expect(html).not.toMatch(/<(input|button|select)\b|role="radio"/);
  });

  it("names the cask a Homebrew copy follows", () => {
    const html = row({
      ...base,
      channel: "alpha",
      channelChoice: true,
      channelLock: { sources: [PROFILE], cask: "infinitary@alpha" },
    });
    expect(text(html)).toBe(
      `Update channel ${m.settingsPolicyUpdateChannelAlpha()} ${m.settingsPolicyLockedFrom({ sources: m.settingsPolicySourceProfile() })} ${m.settingsUpdateChannelCask({ cask: "infinitary@alpha" })} Alpha`,
    );
  });

  it("shows a recipe copy the command that updates it", () => {
    const html = row({
      ...base,
      upgradeCommand: "yay -S infinitary-bin",
      channelLock: { sources: [PROFILE] },
    });
    expect(text(html)).toBe(
      `Update channel ${m.settingsPolicyUpdateChannelStable()} ${m.settingsPolicyLockedFrom({ sources: m.settingsPolicySourceProfile() })} ${m.settingsUpdateChannelCommand()} yay -S infinitary-bin Stable`,
    );
  });

  it("keeps the choice with no lock, and draws nothing for a copy with no choice", () => {
    expect(row({ ...base, channelChoice: true })).toMatch(/role="radio"|<input\b|<button\b/);
    expect(row(base)).toBe("");
  });
});
