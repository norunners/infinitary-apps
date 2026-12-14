import {
  ANTIGRAVITY_FAQ_URL,
  ANTIGRAVITY_PROVIDER_ID,
  ANTIGRAVITY_SIGN_IN_WORDS,
  ANTIGRAVITY_TERMS_REPLY_URL,
  ANTIGRAVITY_TERMS_URL,
} from "@shared/antigravity";
import type { ProviderView } from "@shared/providers";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import {
  AuthMethodChoice,
  asksFirst,
  ProviderChips,
} from "../../src/renderer/src/accounts/ConnectChips";
import { fakeBridge } from "./bridge";
import { button, shown } from "./devicesTab";

// Intent: INF-3776's approved plan, its words rewritten by INF-7957's for
// Google's rewritten terms - before an Antigravity sign-in starts, the
// person reads what Google's terms and FAQ say, and chooses "Sign in with
// Google" or "Not now"; nothing starts until the first. INF-11256's approved
// plan adds a third link, Google's reply on agy issue 2065, which allows the
// crew-only use. Every control is reached from the keyboard
// (docs/keyboard.md, "A new feature").

const ANTIGRAVITY: ProviderView = {
  id: ANTIGRAVITY_PROVIDER_ID,
  name: "Antigravity",
  tier: "subscription",
  authTypes: ["oauth"],
  connected: false,
  billedPerToken: false,
};

test("an Antigravity chip shows Google's terms first, and only Sign in with Google starts the sign-in", async () => {
  const bridge = fakeBridge({ "inf:app:open-external": undefined });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const picks: string[] = [];
  let cancelled = 0;
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  expect(asksFirst(ANTIGRAVITY)).toBe(true);
  root.render(
    <AuthMethodChoice
      provider={ANTIGRAVITY}
      onPick={(type) => picks.push(type)}
      onCancel={() => {
        cancelled += 1;
      }}
    />,
  );
  try {
    const step = await shown(`[data-sign-in-warning="${ANTIGRAVITY_PROVIDER_ID}"]`);
    expect(step.innerText).toContain(ANTIGRAVITY_SIGN_IN_WORDS.title);
    for (const sentence of ANTIGRAVITY_SIGN_IN_WORDS.sentences) {
      expect(step.innerText).toContain(sentence);
    }
    const links = [...step.querySelectorAll("a")].map((link) => [link.innerText, link.href]);
    expect(links).toEqual([
      [ANTIGRAVITY_SIGN_IN_WORDS.terms, ANTIGRAVITY_TERMS_URL],
      [ANTIGRAVITY_SIGN_IN_WORDS.faq, ANTIGRAVITY_FAQ_URL],
      [ANTIGRAVITY_SIGN_IN_WORDS.reply, ANTIGRAVITY_TERMS_REPLY_URL],
    ]);

    // The links open in the browser, from the keyboard too, and start nothing.
    (step.querySelector("a") as HTMLAnchorElement).focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(step.querySelectorAll("a")[1] as HTMLAnchorElement);
    await userEvent.click(step.querySelectorAll("a")[2] as HTMLAnchorElement);
    await expect
      .poll(() => bridge.requests("inf:app:open-external"))
      .toEqual([[ANTIGRAVITY_TERMS_URL], [ANTIGRAVITY_FAQ_URL], [ANTIGRAVITY_TERMS_REPLY_URL]]);
    expect(picks).toEqual([]);

    // Tab reaches the two buttons in order after the links.
    await userEvent.tab();
    expect(document.activeElement).toBe(button(step, ANTIGRAVITY_SIGN_IN_WORDS.go));
    await userEvent.tab();
    expect(document.activeElement).toBe(button(step, ANTIGRAVITY_SIGN_IN_WORDS.notNow));
    await userEvent.keyboard("{Enter}");
    expect(cancelled).toBe(1);
    expect(picks).toEqual([]);

    await userEvent.click(button(step, ANTIGRAVITY_SIGN_IN_WORDS.go));
    expect(picks).toEqual(["oauth"]);
  } finally {
    root.unmount();
    mount.remove();
  }
});

// Intent: INF-9071 part 3 — Add account offers Antigravity again after one
// account is connected here; an older work computer without `antigravityLogin`
// keeps the chip disabled.
test("Add account offers Antigravity again here when one account is connected, and disables it on older work computers", async () => {
  const bridge = fakeBridge({});
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const connectedRow = {
    id: "acct_agy_1",
    providerId: ANTIGRAVITY_PROVIDER_ID,
    kind: "subscription_oauth" as const,
    label: "Personal",
    enabled: true,
    connected: true,
    pinned: true,
    createdAt: 1_700_000_000_000,
    antigravityLogin: "own-folder" as const,
  };
  const clicked: string[] = [];
  try {
    root.render(
      <ProviderChips
        providers={[ANTIGRAVITY]}
        accounts={[connectedRow]}
        busyProviderId={null}
        variant="foot"
        place="here"
        onConnect={(provider) => clicked.push(provider.id)}
      />,
    );
    const chip = (await shown(
      `[data-connect-provider="${ANTIGRAVITY_PROVIDER_ID}"]`,
    )) as HTMLButtonElement;
    expect(chip.getAttribute("aria-disabled")).toBeNull();
    expect(chip.getAttribute("aria-label")).toBe("Add another Antigravity account");
    await userEvent.click(chip);
    expect(clicked).toEqual([ANTIGRAVITY_PROVIDER_ID]);

    // Older work computer whose row omits `antigravityLogin` keeps the chip disabled.
    const { antigravityLogin: _omitted, ...legacyRow } = connectedRow;
    root.render(
      <ProviderChips
        providers={[ANTIGRAVITY]}
        accounts={[legacyRow]}
        busyProviderId={null}
        variant="foot"
        place="there"
        onConnect={(provider) => clicked.push(provider.id)}
      />,
    );
    await expect.poll(() => chip.getAttribute("aria-disabled")).toBe("true");
  } finally {
    root.unmount();
    mount.remove();
  }
});
