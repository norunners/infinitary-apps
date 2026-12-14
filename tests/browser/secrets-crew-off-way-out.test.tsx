import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import * as m from "../../src/shared/i18n/messages.generated";
import type { SecretsDesktop, SecretsView } from "../../src/shared/secrets";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// Intent: #479, after INF-11736's reproduction - on a deb, rpm or Arch install
// whose own desktop polkit cannot reach (no seat that can show one, or only a
// remote login), Settings -> Secrets' notice that no new secret use can be
// allowed names setting up an approving phone, Mac or Windows PC, the route
// that works there, instead of a desktop session at that computer.
test("the crew-off notice on a package install names the way out its desktop allows", async () => {
  await openSize();
  const home = freshHome();
  const crewOff = (desktop?: SecretsDesktop): SecretsView => ({
    ...(home["inf:secrets:view"] as SecretsView),
    availability: "available",
    allows: "nowhere",
    install: "package",
    ...(desktop ? { desktop } : {}),
  });
  const bridge = fakeBridge({
    ...home,
    "inf:secrets:shown": { shown: true },
    "inf:secrets:view": crewOff("none"),
  });
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: m.shellTopBarSettings(), exact: true }));
  await userEvent.click(page.getByRole("tab", { name: m.panelSettingsSecrets(), exact: true }));
  const notice = () => document.querySelector("[data-secrets-crew-off]")?.textContent ?? "";

  await expect.poll(notice).toContain(m.settingsSecretsCrewOffNoDesktop());
  expect(notice()).toContain(m.settingsSecretsCrewOffBody());
  expect(notice()).not.toContain(m.settingsSecretsCrewOffPackage());

  bridge.answer("inf:secrets:view", crewOff("remote"));
  bridge.push("inf:secrets:changed", {});
  await expect.poll(notice).toContain(m.settingsSecretsCrewOffRemote());
  expect(notice()).not.toContain(m.settingsSecretsCrewOffPackage());

  bridge.answer("inf:secrets:view", crewOff());
  bridge.push("inf:secrets:changed", {});
  await expect.poll(notice).toContain(m.settingsSecretsCrewOffPackage());
  expect(notice()).not.toContain(m.settingsSecretsCrewOffRemote());
});
