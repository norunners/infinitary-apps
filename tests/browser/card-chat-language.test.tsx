import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { inLanguage } from "../../src/shared/i18n/current";
import * as m from "../../src/shared/i18n/messages.generated";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, shownEntry } from "./stack";
import { openSize, openWindow } from "./window";

// INF-6737: with Arabic saved as the app's language, every word under a card
// read Arabic but the Chat button at the end of its choices, which read the
// English "Chat" in every language.
const LANGUAGE = "ar";
const WORDS = {
  title: "خطة الوصول جاهزة",
  body: "لم يبق شيء لتقرره. اكتب في الحقل إن أردت إضافة شيء.",
};

test("a card's Chat button reads in the language the captain saved", async () => {
  const seeded = subscribed(await seededHome(WORDS));
  const prefs = seeded["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const home = {
    ...seeded,
    "inf:shell:preferences": { ...prefs, appearance: { ...prefs.appearance, language: LANGUAGE } },
  };
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await openSize();
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: WORDS.title, exact: true })).toBeVisible();

  const chat = inLanguage(LANGUAGE, () => m.cardChat());
  // The Arabic word must differ from the English, or this test could not see the defect.
  expect(chat).not.toBe(inLanguage("en", () => m.cardChat()));
  await expect
    .element(
      page.elementLocator(shownEntry() as HTMLElement).getByRole("button", {
        name: chat,
        exact: true,
      }),
    )
    .toBeVisible();
});
