import { describe, expect, it } from "vitest";
import { registerBuiltinPlugin } from "../plugins/builtin";
import { pluginHost } from "../plugins/host";
import { settingsPlaceWords } from "./placeWords";

// Outside request #385: a card's Open Settings button said nothing of where the
// setting it asked for lives, so its label on rest and focus names the place.
describe("a card's Settings button names its place", () => {
  it("names the section and the row the shared list holds, the section alone otherwise, and nothing for a button with no section of its own", () => {
    const remove = registerBuiltinPlugin(pluginHost);
    try {
      expect(
        settingsPlaceWords({
          effect: { kind: "open", target: "settings", section: "integrations", item: "inbox" },
        }),
      ).toBe("Settings › Integrations › Infinitary command");
      expect(
        settingsPlaceWords({
          effect: { kind: "open", target: "settings", section: "general", item: "show-in-dock" },
        }),
      ).toBe("Settings › General › Show in dock");
      // A section's own item, such as a project's id, names the section.
      expect(
        settingsPlaceWords({
          effect: { kind: "open", target: "projects", section: "projects", item: "meter" },
        }),
      ).toBe("Settings › Projects");
      expect(settingsPlaceWords({ effect: { kind: "open", target: "subscriptions" } })).toBe(
        "Settings › Intelligence",
      );
      expect(settingsPlaceWords({ effect: { kind: "open", target: "settings" } })).toBeUndefined();
      expect(
        settingsPlaceWords({ effect: { kind: "open", target: "projects", folder: true } }),
      ).toBeUndefined();
      expect(settingsPlaceWords({ effect: { kind: "open", target: "wrapped" } })).toBeUndefined();
      expect(settingsPlaceWords({})).toBeUndefined();
    } finally {
      remove();
    }
  });
});
