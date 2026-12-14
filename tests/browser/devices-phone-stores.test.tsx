import * as m from "@shared/i18n/messages.generated";
import { phoneAppStores } from "@shared/sitePages";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { PhoneStores } from "../../src/renderer/src/settings/DevicesLinks";
import "../../src/renderer/src/design/styles.css";
import "../../src/renderer/src/settings/devices.css";

/**
 * Get the app on the phone panel (`src/shared/contract-changes/android-system.md`;
 * design skill components/devices/PhoneView): the plan's android-contract part
 * offers Google Play beside the App Store, and the captain chose to show it
 * only once the listing is live, so this draws the panel with a listing
 * address passed in.
 */

const PLAY = "https://play.google.com/store/apps/details?id=com.example.app";

function draw(stores: ReturnType<typeof phoneAppStores>) {
  const mount = document.createElement("div");
  mount.style.width = "900px";
  document.body.append(mount);
  const root = createRoot(mount);
  act(() => root.render(<PhoneStores stores={stores} />));
  return {
    mount,
    close: () => {
      act(() => root.unmount());
      mount.remove();
    },
  };
}

test("with a Google Play listing, Get the app shows both stores' codes side by side, App Store first", () => {
  const { mount, close } = draw(phoneAppStores(PLAY));
  try {
    expect(mount.textContent).toContain(
      "Scan a code with your phone’s camera to get Infinitary: the App Store for an iPhone or iPad, Google Play for an Android phone.",
    );
    const stores = [...mount.querySelectorAll<HTMLElement>("[data-phone-store]")];
    expect(
      stores.map((store) => ({
        store: store.dataset.phoneStore,
        label: store.querySelector("[data-phone-code]")?.getAttribute("aria-label"),
        caption: store.querySelector("figcaption")?.textContent,
      })),
    ).toEqual([
      { store: "app-store", label: m.settingsDevicesPhoneAppCodeLabel(), caption: "App Store" },
      {
        store: "google-play",
        label: m.settingsDevicesPhonePlayCodeLabel(),
        caption: "Google Play",
      },
    ]);
    const [apple, play] = stores.map((store) =>
      (store.querySelector("[data-phone-code]") as HTMLElement).getBoundingClientRect(),
    );
    if (!apple || !play) throw new Error("two codes were not drawn");
    expect(play.top).toBe(apple.top);
    expect(play.left).toBeGreaterThanOrEqual(apple.right);
  } finally {
    close();
  }
});

test("with no Google Play listing, Get the app shows the App Store's code alone, as before", () => {
  const { mount, close } = draw(phoneAppStores(null));
  try {
    expect(mount.textContent).toContain(m.settingsDevicesPanelPhoneAppScan());
    expect(mount.querySelector("[data-phone-store]")).toBeNull();
    expect(
      [...mount.querySelectorAll("[data-phone-code]")].map((code) =>
        code.getAttribute("aria-label"),
      ),
    ).toEqual([m.settingsDevicesPhoneAppCodeLabel()]);
  } finally {
    close();
  }
});
