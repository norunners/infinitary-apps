import type { AuthNotice } from "@shared/providers";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { SignInStep } from "../../src/renderer/src/accounts/SignInStep";
import { fakeBridge } from "./bridge";
import { button, shown } from "./devicesTab";

// Intent: a user's bug report - after choosing Grok's browser sign-in by
// mistake they found no button to cancel it and had to quit to reach API key
// entry. A sign-in that waits on the person's browser or code shows Cancel,
// reached from the keyboard too (docs/keyboard.md, "A new feature"), and
// Cancel stops it through the same call the code step's Cancel makes.

// Grok's device-code notice as src/core/pi/piAuthInteraction.ts builds it
// from xAI's answer.
const GROK_CODE: AuthNotice = {
  providerId: "xai",
  kind: "device_code",
  message: "Enter code at https://accounts.x.ai/oauth2/device?user_code=GROK-STND",
  url: "https://accounts.x.ai/oauth2/device?user_code=GROK-STND",
  userCode: "GROK-STND",
  expiresAt: Date.now() + 900_000,
};

test("a pending Grok browser sign-in offers Cancel, by click and by keyboard", async () => {
  const bridge = fakeBridge({ "inf:app:open-external": undefined });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  let cancelled = 0;
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(
    <SignInStep
      framed
      flow={{ key: "grok", providerId: "xai", notice: GROK_CODE, link: GROK_CODE.url }}
      providerName="Grok"
      onAnswer={() => {}}
      onCancel={() => {
        cancelled += 1;
      }}
    />,
  );
  try {
    const aside = await shown("[data-connect-aside]");
    expect(aside.innerText).toContain("GROK-STND");
    const cancel = button(aside, "Cancel");
    await userEvent.click(cancel);
    expect(cancelled).toBe(1);

    // Copy address sits just before Cancel, as on the address step.
    button(aside, "Copy address").focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(cancel);
    await userEvent.keyboard("{Enter}");
    expect(cancelled).toBe(2);
    expect(bridge.requests("inf:app:open-external")).toEqual([]);
  } finally {
    root.unmount();
    mount.remove();
  }
});
