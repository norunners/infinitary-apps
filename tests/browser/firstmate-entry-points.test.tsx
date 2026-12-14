import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome, subscribed } from "./freshHome";
import { messageBoxLocator } from "./prompt";
import { openSize, openWindow } from "./window";

/**
 * INF-9424 part 3: Settings -> Projects gains a fourth Add project pill
 * ("Migrate a kunchenguid/firstmate setup") and a command with no default key.
 * Each opens the folder picker on the first mate's computer and goes home
 * with the migration ask drafted in the message box without sending; Cancel
 * changes nothing; in a view it drafts the words alone; while the message box
 * is held, both button and command refuse.
 */
test("Settings -> Projects button and command draft the kunchenguid/firstmate migration ask", async () => {
  let picked: string | null = "/Users/captain/firstmate";
  const bridge = fakeBridge(subscribed(await freshHome()));
  bridge.answer("inf:app:choose-folder", () => picked);

  await openSize();
  await openWindow(bridge);

  // Open Settings -> Projects and verify the fourth Add project pill.
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Projects", exact: true }));
  const addRow = await shown("[data-add-project]");
  const migrateBtn = page
    .elementLocator(addRow)
    .getByRole("button", { name: m.settingsAddProjectFirstmate(), exact: true });
  await expect.element(migrateBtn).toBeVisible();

  // Cancel changes nothing and stays in Settings.
  picked = null;
  await userEvent.click(migrateBtn);
  await expect.poll(() => bridge.requests("inf:app:choose-folder").length).toBe(1);
  expect(document.querySelector("[data-add-project]")).not.toBeNull();

  // Picking a folder goes home, drafts with the path, focuses the box, and sends nothing.
  picked = "/Users/captain/firstmate";
  await userEvent.click(migrateBtn);
  await expect.poll(() => bridge.requests("inf:app:choose-folder").length).toBe(2);
  await expect
    .element(messageBoxLocator())
    .toHaveValue(
      "Move my projects over from the kunchenguid/firstmate folder at /Users/captain/firstmate",
    );
  await expect.element(messageBoxLocator()).toHaveFocus();
  expect(bridge.requests("inf:converse")).toHaveLength(0);

  // Command search lists it with no default key and runs the same flow.
  await userEvent.clear(messageBoxLocator());
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  bridge.push("inf:keyboard:command", { command: "commands.search" });
  const search = page.getByRole("combobox", { name: m.shellCommandSearchLabel() });
  await expect.element(search).toBeVisible();
  await userEvent.fill(search, "kunchenguid/firstmate");
  const option = page.getByRole("option", { name: /Migrate a kunchenguid\/firstmate setup/ });
  await expect.element(option).toBeVisible();
  picked = "/Users/captain/other-fm";
  await userEvent.click(option);
  await expect.poll(() => bridge.requests("inf:app:choose-folder").length).toBe(3);
  await expect
    .element(messageBoxLocator())
    .toHaveValue(
      "Move my projects over from the kunchenguid/firstmate folder at /Users/captain/other-fm",
    );
  expect(bridge.requests("inf:converse")).toHaveLength(0);

  // On a view, pressing the button goes home and drafts the words alone without opening the picker.
  await userEvent.clear(messageBoxLocator());
  bridge.push("inf:devices:this-mac", {
    role: "view",
    name: "Mac mini",
    address: "192.168.1.30",
    joinedAt: 0,
    contact: "in-reach",
    readOnly: null,
    heardAt: null,
    caughtUp: 1,
  });
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Projects", exact: true }));
  const addRowView = await shown("[data-add-project]");
  const migrateBtnView = page
    .elementLocator(addRowView)
    .getByRole("button", { name: m.settingsAddProjectFirstmate(), exact: true });
  await userEvent.click(migrateBtnView);
  await expect
    .element(messageBoxLocator())
    .toHaveValue("Move my projects over from the kunchenguid/firstmate folder at ");
  expect(bridge.requests("inf:app:choose-folder")).toHaveLength(3);
});
