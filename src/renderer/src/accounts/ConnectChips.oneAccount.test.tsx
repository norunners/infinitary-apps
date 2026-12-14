import type { AccountView } from "@shared/accounts";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { ProviderView } from "@shared/providers";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProviderChips } from "./ConnectChips";

// The captain's words: "disable the multi-account feature all together".
// A provider kept to one account (`ProviderView.oneAccount`, Antigravity on
// agy's own sign-in) offers no second account once one is there, here or
// on a computer that runs work.

const noop = () => {};

const ANTIGRAVITY: ProviderView = {
  id: ANTIGRAVITY_PROVIDER_ID,
  name: "Antigravity",
  tier: "subscription",
  authTypes: ["oauth"],
  connected: true,
  billedPerToken: false,
  oneAccount: true,
};

const KEPT = {
  id: "acct_agy",
  providerId: ANTIGRAVITY_PROVIDER_ID,
  kind: "subscription_oauth",
  label: "Personal",
  enabled: true,
  pinned: true,
  connected: true,
  createdAt: 1,
} as AccountView;

function chip(html: string): string {
  const match = html.match(
    /<button[^>]*data-connect-provider="google-antigravity"[^>]*>.*?<\/button>/,
  );
  if (!match) throw new Error(`no Antigravity chip in ${html}`);
  return match[0];
}

describe("the Antigravity chip while Antigravity keeps one account", () => {
  it("cannot add a second account here, saying it uses Antigravity CLI's sign-in", () => {
    const html = renderToStaticMarkup(
      <ProviderChips
        providers={[ANTIGRAVITY]}
        accounts={[KEPT]}
        busyProviderId={null}
        onConnect={noop}
        variant="foot"
      />,
    );
    const antigravity = chip(html);
    expect(antigravity).toContain('aria-disabled="true"');
    expect(antigravity).toContain(
      "Antigravity uses Antigravity CLI&#x27;s sign-in on this computer",
    );
    expect(html).not.toContain("Add another");
  });

  it("names the computer that runs work on its chip there", () => {
    const html = renderToStaticMarkup(
      <ProviderChips
        providers={[ANTIGRAVITY]}
        accounts={[{ ...KEPT, antigravityLogin: "own-folder" } as AccountView]}
        busyProviderId={null}
        onConnect={noop}
        variant="foot"
        place="there"
        placeName="Mac mini"
      />,
    );
    const antigravity = chip(html);
    expect(antigravity).toContain('aria-disabled="true"');
    expect(antigravity).toContain("Antigravity uses Antigravity CLI&#x27;s sign-in on Mac mini");
  });

  it("still connects the first account", () => {
    const html = renderToStaticMarkup(
      <ProviderChips
        providers={[{ ...ANTIGRAVITY, connected: false }]}
        accounts={[]}
        busyProviderId={null}
        onConnect={noop}
        variant="foot"
      />,
    );
    expect(chip(html)).not.toContain('aria-disabled="true"');
  });
});
