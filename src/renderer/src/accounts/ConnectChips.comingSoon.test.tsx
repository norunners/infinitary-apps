import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import {
  type ProviderView,
  runComingSoonProviders,
  setComingSoonProviders,
} from "@shared/providers";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProviderChips } from "./ConnectChips";

// An earlier ask, kept for the next provider turned off (these cases turn
// Antigravity off themselves): turn Antigravity off for now; a new install sees Antigravity
// greyed out with a message saying coming soon. The window never turns
// Antigravity on, so it draws from what the core sends.
beforeEach(() => {
  setComingSoonProviders([ANTIGRAVITY_PROVIDER_ID]);
  runComingSoonProviders(false);
});
afterEach(() => {
  setComingSoonProviders([]);
  runComingSoonProviders(true);
});

const noop = () => {};

const DETAIL =
  "Infinitary has turned Antigravity off for now. It is coming back soon; until then, use another subscription.";

/** The Antigravity row a computer sends while Antigravity is off (`buildProviderViews`). */
const ANTIGRAVITY: ProviderView = {
  id: "google-antigravity",
  name: "Antigravity",
  tier: "subscription",
  authTypes: [],
  unavailable: { note: "coming soon", detail: DETAIL, comingSoon: true },
  connected: false,
  billedPerToken: false,
};

const CLAUDE: ProviderView = {
  id: "anthropic-claude",
  name: "Claude",
  tier: "subscription",
  authTypes: ["oauth"],
  connected: false,
  billedPerToken: false,
};

function chip(html: string): string {
  const match = html.match(
    /<button[^>]*data-connect-provider="google-antigravity"[^>]*>.*?<\/button>/,
  );
  if (!match) throw new Error(`no Antigravity chip in ${html}`);
  return match[0];
}

describe("the Antigravity chip while Antigravity is off", () => {
  it("is greyed out on the first screen, saying coming soon, with nothing to install", () => {
    const html = renderToStaticMarkup(
      <ProviderChips
        providers={[CLAUDE, ANTIGRAVITY]}
        accounts={[]}
        busyProviderId={null}
        onConnect={noop}
        variant="stage"
      />,
    );
    const antigravity = chip(html);
    expect(antigravity).toContain('aria-disabled="true"');
    expect(antigravity).toContain("coming soon");
    expect(antigravity).toContain(
      'aria-description="Infinitary has turned Antigravity off for now. It is coming back soon; until then, use another subscription."',
    );
    expect(html).not.toContain("data-connect-install");
  });

  it("keeps the computer's own words on another computer's chip, never the install sentence", () => {
    const html = renderToStaticMarkup(
      <ProviderChips
        providers={[ANTIGRAVITY]}
        accounts={[]}
        busyProviderId={null}
        onConnect={noop}
        variant="foot"
        place="there"
        placeName="Mac mini"
      />,
    );
    expect(chip(html)).toContain(`aria-description="${DETAIL}"`);
    expect(html).not.toContain("Antigravity CLI");
  });

  // Its catalog roles are crewmates only now, so the greyed chip keeps that group.
  it("stays in its catalog group, under crew only, while greyed out", () => {
    const html = renderToStaticMarkup(
      <ProviderChips
        providers={[CLAUDE, ANTIGRAVITY]}
        accounts={[]}
        busyProviderId={null}
        onConnect={noop}
        variant="foot"
      />,
    );
    const crew = html.indexOf('data-connect-group="crew"');
    expect(crew).toBeGreaterThan(-1);
    expect(html.indexOf('data-connect-provider="google-antigravity"')).toBeGreaterThan(crew);
    expect(html.indexOf('data-connect-provider="anthropic-claude"')).toBeLessThan(crew);
  });
});
