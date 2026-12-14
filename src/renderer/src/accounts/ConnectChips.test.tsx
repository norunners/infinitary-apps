import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProviderChips } from "./ConnectChips";

/**
 * Intent: the captain's ask after a person could not add Antigravity with
 * Google's Antigravity app installed - the greyed-out Antigravity chip names
 * Antigravity CLI (agy), links Google's install page beside it, and says so
 * when the app or IDE is there without the program, also for a computer that
 * runs work, whose chip the home words with that computer's name.
 */

const noop = () => {};

const antigravity = (appFound: boolean) => ({
  id: "google-antigravity",
  name: "Antigravity",
  tier: "subscription" as const,
  authTypes: [],
  unavailable: {
    note: "install Antigravity CLI first",
    detail: "Antigravity CLI (agy) isn't installed on this computer.",
    link: {
      label: "Install Antigravity CLI",
      url: "https://antigravity.google/docs/getting-started/?tab=cli",
    },
    ...(appFound ? { appFound } : {}),
  },
  connected: false,
  billedPerToken: false,
});

function chips(appFound: boolean) {
  return renderToStaticMarkup(
    <ProviderChips
      providers={[antigravity(appFound)]}
      accounts={[]}
      busyProviderId={null}
      onConnect={noop}
      variant="foot"
      place="there"
      placeName="Mac mini"
    />,
  );
}

describe("the Antigravity chip without Antigravity CLI", () => {
  it("draws Google's install page as a link beside the chip, never inside it", () => {
    const html = chips(false);
    expect(html).toContain("install Antigravity CLI first");
    expect(html).toMatch(
      /<\/button><a href="https:\/\/antigravity.google\/docs\/getting-started\/\?tab=cli"[^>]*data-connect-install="google-antigravity"[^>]*>Install Antigravity CLI<\/a>/,
    );
    expect(html).toContain(
      'aria-description="Antigravity CLI (agy) isn&#x27;t installed on Mac mini. Install it to use your Google AI plan here. Google&#x27;s Antigravity app and IDE don&#x27;t include it."',
    );
  });

  it("says Google's Antigravity app or IDE is there without Antigravity CLI", () => {
    expect(chips(true)).toContain(
      'aria-description="Google&#x27;s Antigravity app or IDE is on Mac mini, but Antigravity CLI (agy), which Infinitary runs, isn&#x27;t. Install it to use your Google AI plan here."',
    );
  });
});
