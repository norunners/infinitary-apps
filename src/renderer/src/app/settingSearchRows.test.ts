import type { ThisMac } from "@shared/devices";
import { inLanguage, setCurrentLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { SETTINGS_SECTION_NAMES } from "@shared/showActions";
import { afterEach, expect, it } from "vitest";
import { type SettingSearchFacts, settingSearchRows } from "./settingSearchRows";

// The window's own section names, as Settings' tabs read them in English.
const SECTIONS: Readonly<Record<string, string>> = SETTINGS_SECTION_NAMES;

const HOME: ThisMac = { role: "home", left: null };
const VIEW: ThisMac = {
  role: "view",
  name: "MacBook Pro",
  address: "192.168.1.20",
  joinedAt: 0,
  contact: "in-reach",
  readOnly: null,
  heardAt: 0,
  caughtUp: 0,
};

function facts(over: Partial<SettingSearchFacts> = {}): SettingSearchFacts {
  return {
    thisMac: HOME,
    dock: true,
    material: true,
    tmux: true,
    projects: true,
    presence: true,
    sectionLabel: (id) => SECTIONS[id],
    ...over,
  };
}

const items = (query: string, given: SettingSearchFacts = facts()) =>
  settingSearchRows(query, given).map((row) => row.setting.item);

afterEach(() => setCurrentLanguage("en"));

// #385's plan, part 3: "inbox" finds the Inbox switch, which Settings titles
// Infinitary command, with its section on a second line.
it("finds a row by the extra words its title lacks, naming its section", () => {
  expect(settingSearchRows("inbox", facts())).toEqual([
    {
      setting: { section: "integrations", item: "inbox" },
      label: "Infinitary command",
      context: "Integrations",
      refusal: null,
    },
  ]);
  expect(items("spending")).toEqual(["cost-limit"]);
  expect(items("voice")).toEqual(["dictation"]);
  expect(items("quantum")).toEqual([]);
});

// #385's plan, part 3: found by its row's title and its section's name together.
it("requires every typed word across the title and the section", () => {
  expect(items("appearance theme")).toEqual(["theme"]);
  expect(items("general theme")).toEqual([]);
});

// #385's plan, part 3: a row this computer does not draw is not listed (Show in dock away from a Mac).
it("lists only the rows this kind of window draws", () => {
  expect(items("dock")).toEqual(["show-in-dock"]);
  expect(items("dock", facts({ dock: false }))).toEqual([]);
  expect(items("wash")).toEqual(["window-wash"]);
  expect(items("wash", facts({ material: false }))).toEqual([]);
  expect(items("prefix")).toEqual(["keyboard-prefix"]);
  expect(items("prefix", facts({ tmux: false }))).toEqual([]);
  expect(items("crew animation by project")).toEqual(["crew-grouping"]);
  expect(items("crew animation by project", facts({ projects: false }))).toEqual([]);
  expect(items("away")).toEqual(["ambient-away"]);
  expect(items("away", facts({ presence: false }))).toEqual([]);
  // Drawn only while something Settings reads holds, which no window knows before Settings draws.
  for (const query of ["delete inbox notes", "contribution", "local model", "channel", "overlay"])
    expect(items(query)).toEqual([]);
  // Intelligence draws it, so it lands there.
  expect(settingSearchRows("first mate model", facts())[0]?.setting).toEqual({
    section: "subscriptions",
    item: "firstmate-model",
  });

  const onAView = items("", facts({ thisMac: VIEW }));
  for (const item of ["start-at-login", "show-in-dock", "dictation", "your-panels"])
    expect(onAView).not.toContain(item);
  expect(onAView).toContain("notifications");
  expect(onAView).not.toContain("reset-infinitary");
  expect(items("", facts({ thisMac: { ...VIEW, homeResets: true } }))).toContain(
    "reset-infinitary",
  );

  expect(items("")).not.toContain("stop-command");
  expect(items("", facts({ thisMac: { ...HOME, byCommand: true } }))).toContain("stop-command");
});

// #385's plan, part 3: offered only where its section shows.
it("lists no row of a section the window does not show", () => {
  const shown = facts({ sectionLabel: (id) => (id === "appearance" ? undefined : SECTIONS[id]) });
  expect(items("theme", shown)).toEqual([]);
  expect(items("inbox", shown)).toEqual(["inbox"]);
});

// docs/i18n.md: words in every catalog language; an English name still finds the row.
it("finds a row by its words in the window's language and by its English ones", () => {
  setCurrentLanguage("de");
  const title = m.settingsIntegrationsCommandTitle();
  const german = inLanguage("de", () => m.settingsPlaceWordsInbox().split(",")[0]?.trim() ?? "");
  expect(german).not.toBe("inbox");
  for (const query of ["inbox", german]) {
    const [row] = settingSearchRows(query, facts({ sectionLabel: () => "Integrationen" }));
    expect(row?.setting.item).toBe("inbox");
    expect(row?.label).toBe(title);
    expect(row?.context).toBe("Integrationen");
  }
  expect(items("integrations command", facts({ sectionLabel: () => "Integrationen" }))).toContain(
    "inbox",
  );
});
