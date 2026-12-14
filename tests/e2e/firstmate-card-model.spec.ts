import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { type LaunchedApp, launchApp } from "./launch";
import { minimumWindowSize, resizeWindow } from "./layout";
import { MOCK_MODEL_LABEL, MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { regionShot } from "./pictures";
import { promptInput } from "./prompt";
import {
  FM_SIGN_OFF_CARD_TITLE,
  FM_SIGN_OFF_PROMPT_MARKER,
  firstmateSignOff,
} from "./scenarios/firstmateSignOff";
import { expectNoCard, shownCard } from "./stack";

// The approved header shows the writing request on every window, including a view joining after the write.
test("the first mate's decision shows its model and applied effort on the home and a paired desktop", async () => {
  test.setTimeout(120_000);
  const home = await launchApp({
    withMockProvider: true,
    scenarios: [firstmateSignOff],
    modelsJson(port) {
      const catalog = JSON.parse(mockModelsJson(port));
      catalog.providers[MOCK_PROVIDER_ID].models[0].reasoning = true;
      return JSON.stringify(catalog);
    },
  });
  let guest: LaunchedApp | undefined;
  try {
    const field = promptInput(home.page);
    await field.fill(FM_SIGN_OFF_PROMPT_MARKER);
    await field.press("Enter");
    const label = m.cardModelAndEffort({
      model: MOCK_MODEL_LABEL,
      level: m.settingsReasoningMedium(),
    });
    const homeCard = shownCard(home.page, FM_SIGN_OFF_CARD_TITLE);
    await expect(homeCard.locator("[data-model-chip]")).toHaveText(label);
    await regionShot(homeCard, test.info().outputPath("evidence", "home-card.png"));
    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    guest = await launchApp({ env: { INFINITARY_DEVICE_NAME: "Studio" } });
    await guest.page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    await expect(guest.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    await resizeWindow(guest.app, guest.page, await minimumWindowSize(guest.app));
    const pairedCard = shownCard(guest.page, FM_SIGN_OFF_CARD_TITLE);
    await expect(pairedCard.locator("[data-model-chip]")).toHaveText(label);
    const author = pairedCard.locator("[data-card-meta]");
    expect(await author.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await regionShot(pairedCard, test.info().outputPath("evidence", "paired-card.png"));
    const id = await guest.page.evaluate(
      async (title) =>
        (await window.infinitary.cards.list()).find((card) => card.title === title)?.id,
      FM_SIGN_OFF_CARD_TITLE,
    );
    if (!id) throw new Error("The paired stage did not identify its card");
    await pairedCard.getByRole("button", { name: "That's what I meant", exact: true }).click();
    await expectNoCard(guest.page, FM_SIGN_OFF_CARD_TITLE);
    await guest.page.evaluate((cardId) => window.infinitary.cards.showPast(cardId), id);
    const past = guest.page.locator("[data-response-card]").filter({
      has: guest.page.locator(`[data-past-card="${id}"]`),
    });
    await expect(past.locator("[data-model-chip]")).toHaveText(label);
    await regionShot(past, test.info().outputPath("evidence", "paired-card-reopened.png"));
  } finally {
    await guest?.close();
    await home.close();
  }
});
