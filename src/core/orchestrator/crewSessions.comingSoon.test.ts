import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { runComingSoonProviders, setComingSoonProviders } from "@shared/providers";
import { afterEach, beforeEach, expect, it } from "vitest";
import { retiredResumeText } from "./crewSessions";

// An earlier ask, kept for the next provider turned off (these cases turn
// Antigravity off themselves): turn Antigravity off for now. A task whose conversation Antigravity
// holds cannot be reopened anywhere else, and the first mate is told why in
// the words of the switch, never that the subscription is gone for good.
beforeEach(() => {
  setComingSoonProviders([ANTIGRAVITY_PROVIDER_ID]);
  runComingSoonProviders(false);
});
afterEach(() => {
  setComingSoonProviders([]);
  runComingSoonProviders(true);
});

it("tells the first mate an Antigravity task stays shut while Antigravity is off", () => {
  expect(retiredResumeText("INF-9458", ANTIGRAVITY_PROVIDER_ID)).toBe(
    "Task INF-9458 ran on Antigravity, which Infinitary has turned off for now, so its session cannot be resumed. Spawn a follow-up crewmate instead.",
  );
});

it("keeps a retired subscription's words", () => {
  expect(retiredResumeText("INF-12", "cursor")).toBe(
    "Task INF-12 ran on a subscription Infinitary no longer offers, so its session cannot be resumed. Spawn a follow-up crewmate instead.",
  );
});
