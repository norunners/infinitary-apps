import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { integrationRowSub } from "../../src/renderer/src/settings/IntegrationRow";
import { inLanguage } from "../../src/shared/i18n/current";
import * as m from "../../src/shared/i18n/messages.generated";
import type { IntegrationView } from "../../src/shared/integrations";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// Issue #240: with the app set to Simplified Chinese, Settings' Intelligence
// (its Decisions uses), Runbooks, Integrations and Secrets pages still showed
// these words in English, and three translated lines had an English blank
// filled in. Each list is the English a person reported or the reproduction
// found on that page.
type Tab = "subscriptions" | "runbooks" | "integrations" | "secrets";

const ENGLISH_LEFT: Record<Tab, readonly string[]> = {
  subscriptions: [
    "Task classification",
    "Propose standing direction",
    "When you tell your first mate",
    "Choose a computer for new work",
    "When more than one computer",
    "Choose a model for reviews",
    "When an independent review starts",
    "Screen automation events",
    "When an automation sets an Only if condition",
    "Reader check on cards",
    "When a crewmate shows you a card",
    "Extra high",
    "Medium",
    // The global instructions line's {computer} and {computers} blanks.
    "computer",
    "computers",
  ],
  runbooks: [
    "Common workflows",
    "How the first mate approaches planning",
    "Delivery judgment",
    "Testing rules",
    "Rigor levels",
    "Commit and PR naming",
    "Programs",
    "Casual projects",
    "Lessons",
    "Batched pull requests",
    "Batches",
    "Pull request comments",
    "Outside work items",
    "Heartbeat",
    "Computer cleanup",
    "Moving secrets in",
    "Feedback",
    "Advanced architecture",
    "Formal verification",
    "Give every crewmate a skill",
    "Make a runbook that tells the first mate",
    "and make it always plan before building",
    "Add the runbook at a web address",
  ],
  integrations: [
    "Integrations",
    "What your first mate and your crew reach outside your projects",
    "Where your projects live",
    "Connections",
    "Nothing connected yet.",
    "MCP server",
    "Infinitary command",
    "Programs on this computer",
    "Turn it on to see the line to run.",
    "Private sites",
    "Sites on your office, home or VPN network",
    "None listed.",
    "Site",
    "Data",
    "Delete Google content",
    "Replaces the Google content",
  ],
  secrets: [
    "Secrets",
    "Protected secrets",
    "Add secret",
    "No secrets added yet.",
    "Access, history & recovery",
    "Signed-in sites",
    // The Remove all line's {computer} blank.
    "this computer",
  ],
};

test("Settings' Intelligence, Runbooks, Integrations and Secrets pages speak Simplified Chinese", async () => {
  await openSize();
  const home = freshHome();
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge({
    ...home,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, language: "zh-Hans" },
    },
    // One model listed, as once a subscription is connected, so the Models
    // disclosure and the Decisions group inside it draw.
    "inf:models:slots": {
      models: [
        {
          provider: "anthropic",
          providerLabel: "Anthropic",
          id: "claude-sonnet-4-5",
          label: "Claude Sonnet 4.5",
          slots: ["medium"],
        },
      ],
      byName: [],
      usingDefaults: true,
    },
    // A Mac whose protected storage is open with nothing added yet, where task
    // browsers can run, so the signed-in sites and private sites lists show.
    "inf:secrets:shown": { shown: true },
    "inf:secrets:view": {
      ...(home["inf:secrets:view"] as InvokeResponse<"inf:secrets:view">),
      availability: "available",
    },
    "inf:browser:sign-ins": {
      ...(home["inf:browser:sign-ins"] as InvokeResponse<"inf:browser:sign-ins">),
      available: true,
    },
    "inf:browser:private-sites": {
      ...(home["inf:browser:private-sites"] as InvokeResponse<"inf:browser:private-sites">),
      available: true,
    },
  });
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "设置", exact: true }));

  const left: Partial<Record<Tab, string[]>> = {};
  for (const tab of Object.keys(ENGLISH_LEFT) as Tab[]) {
    const english = ENGLISH_LEFT[tab];
    await userEvent.click(page.getByRole("tab", { name: tabLabel(tab), exact: true }));
    await expect.element(page.getByRole("tabpanel")).toBeVisible();
    await expect.element(page.getByRole("tabpanel")).toHaveTextContent(firstWords(tab));
    const text = (page.getByRole("tabpanel").element() as HTMLElement).innerText;
    // Headings are drawn in capitals, which innerText keeps.
    const found = english.filter((words) =>
      [words, words.toUpperCase()].some((form) =>
        new RegExp(`${edge(form[0])}${asPattern(form)}${edge(form.at(-1))}`).test(text),
      ),
    );
    if (found.length) left[tab] = found;
  }
  expect(left).toEqual({});

  // GitHub signed in: the first mate's computer's group draws its row and its Commits as row.
  bridge.answer("inf:integrations:list", {
    ...(home["inf:integrations:list"] as InvokeResponse<"inf:integrations:list">),
    integrations: [GITHUB_THROUGH_CLI],
  });
  bridge.answer("inf:forges:list", {
    ...(home["inf:forges:list"] as InvokeResponse<"inf:forges:list">),
    signIns: [
      {
        host: "github.com",
        name: "GitHub",
        login: "octo",
        state: "ok",
        // Git's own settings, as a sign-in with no name saved for its commits reads.
        commitIdentity: null,
        identityRevision: "0".repeat(64),
        projects: 1,
        since: 1,
        way: "cli",
      },
    ],
  });
  await userEvent.click(page.getByRole("tab", { name: tabLabel("secrets"), exact: true }));
  await userEvent.click(page.getByRole("tab", { name: tabLabel("integrations"), exact: true }));
  const commitsAs = inLanguage("zh-Hans", () => m.settingsForgeCommitsAs());
  await expect.element(page.getByRole("tabpanel")).toHaveTextContent(commitsAs);
  const signedIn = (page.getByRole("tabpanel").element() as HTMLElement).innerText;
  expect(signedIn).toContain(inLanguage("zh-Hans", () => m.settingsForgeDeviceRole()));
  for (const english of ["Commits as", "clones and pushes"])
    expect(signedIn).not.toContain(english);

  const sub = integrationRowSub(GITHUB_THROUGH_CLI, "cli", { codeHost: true });
  expect(sub).not.toContain("through GitHub CLI");
  expect(sub).not.toContain("clones and pushes");
  expect(sub).toContain(inLanguage("zh-Hans", () => m.settingsIntegrationsThroughCli()));
  expect(sub).toContain(inLanguage("zh-Hans", () => m.settingsForgeDeviceRole()));
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});

/** A GitHub sign-in kept through GitHub CLI, as Settings lists it. */
const GITHUB_THROUGH_CLI: IntegrationView = {
  id: "github",
  kind: "github",
  name: "GitHub",
  account: "octo",
  health: "ok",
  paused: false,
  actions: [
    { name: "read", label: "Read from GitHub", effect: "reads", enabled: true, rule: "allow" },
  ],
};

function tabLabel(tab: Tab): string {
  return inLanguage("zh-Hans", () =>
    ({
      subscriptions: m.panelSettingsIntelligence,
      runbooks: m.panelSettingsRunbooks,
      integrations: m.panelSettingsIntegrations,
      secrets: m.panelSettingsSecrets,
    })[tab](),
  );
}

/** Words each page draws once it has loaded, so the check reads a drawn page. */
function firstWords(tab: Tab): string {
  if (tab === "integrations") return "GitHub";
  return inLanguage("zh-Hans", () =>
    ({
      subscriptions: m.settingsDecisionsHeading,
      runbooks: m.settingsRunbooksBuiltIn,
      secrets: m.settingsSecretsMove,
    })[tab](),
  );
}

/** A whole-word edge where the words start or end in a letter, so "Site" never matches inside "Sites". */
function edge(char: string | undefined): string {
  return char && /\w/.test(char) ? "\\b" : "";
}

function asPattern(words: string): string {
  return words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
