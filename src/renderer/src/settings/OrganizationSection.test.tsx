import * as m from "@shared/i18n/messages.generated";
import {
  type ManagedPolicy,
  NO_POLICY,
  POLICY_KEY_RULES,
  type PolicySource,
  type PolicySourceOf,
  policyOf,
} from "@shared/managedPolicy";
import type { RunbookView } from "@shared/runbooks";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LIST_RULES } from "../../../../tests/fixtures/policyListRules";
import { keyWords, OrganizationRows, PolicyKeyRows, PolicySourceRows } from "./OrganizationSection";

/**
 * Settings' rows Set by your organization for list keys (docs/managed-policy.md,
 * "In Settings", from the approved enterprise plan's policy lists part):
 * a list is a read-only row saying what it allows only or blocks and which
 * sources set it, an unreadable source is named, and an item the key does
 * not know gets a row naming its source. No shipped key is a list yet, so
 * the rows draw `LIST_RULES`.
 */

type Source = PolicySourceOf<typeof LIST_RULES>;

const WORDS = {
  disableBrowser: { title: () => "Task browsers", off: () => "Off." },
  allowRemoteAccess: { title: () => "Remote access" },
  blockedSites: { title: () => "Blocked sites" },
};

const FILE = "/Library/Application Support/Infinitary/managed-policy.json";
const DROP_IN = "/Library/Application Support/Infinitary/managed-policy.d/20-team.json";

function source(location: string, values: Source["values"], more: Partial<Source> = {}): Source {
  return {
    kind: location === FILE ? "file" : "drop-in",
    location,
    state: "read",
    values,
    unknownKeys: [],
    unknownValues: [],
    ...more,
  };
}

function render(sources: Source[]) {
  const policy = policyOf(sources, LIST_RULES);
  return renderToStaticMarkup(
    <>
      <PolicyKeyRows policy={policy} rules={LIST_RULES} words={WORDS} />
      <PolicySourceRows policy={policy} rules={LIST_RULES} />
    </>,
  );
}

/** Each row's id and its text, in order: the rows are siblings, so each runs to the next. */
function rows(markup: string): [string, string][] {
  return markup
    .split('data-setting="')
    .slice(1)
    .map((row) => [
      row.slice(0, row.indexOf('"')),
      row
        .slice(row.indexOf(">") + 1)
        .replace(/<[^>]+>/g, "")
        // The next row's opening tag, cut at its attribute.
        .replace(/<[^>]*$/, "")
        .replaceAll("&#x27;", "'")
        .replaceAll("&amp;", "&"),
    ]);
}

describe("the rows Set by your organization for list keys", () => {
  it("draws what an allow list allows only and what a block list blocks, from the sources behind each", () => {
    const markup = render([
      source(FILE, {
        allowRemoteAccess: ["phones", "work-computers"],
        blockedSites: ["ads.example.com"],
      }),
      source(DROP_IN, {
        allowRemoteAccess: ["work-computers"],
        blockedSites: ["*.tracker.example"],
      }),
    ]);
    expect(rows(markup)).toEqual([
      [
        "policy-allowRemoteAccess",
        `Remote access${m.settingsPolicyListAllowedOnly({ items: "work-computers" })}${m.settingsPolicyFrom({ sources: `${FILE}, ${DROP_IN}` })}`,
      ],
      [
        "policy-blockedSites",
        `Blocked sites${m.settingsPolicyListBlocked({ items: "*.tracker.example, ads.example.com" })}${m.settingsPolicyFrom({ sources: `${FILE}, ${DROP_IN}` })}`,
      ],
    ]);
    // Read-only: nothing to press, type or switch.
    expect(markup).not.toMatch(/<(input|button|select)\b|role="switch"|tabindex/);
  });

  it("draws an allow list an unreadable source emptied, and names that source", () => {
    const markup = render([
      source(FILE, { allowRemoteAccess: ["phones"] }),
      source(DROP_IN, {}, { state: "unreadable" }),
    ]);
    expect(rows(markup)).toEqual([
      [
        "policy-disableBrowser",
        `Task browsersOff.${m.settingsPolicyFrom({ sources: DROP_IN })}${m.settingsPolicyOff()}`,
      ],
      [
        "policy-allowRemoteAccess",
        `Remote access${m.settingsPolicyListAllowedNone()}${m.settingsPolicyFrom({ sources: `${FILE}, ${DROP_IN}` })}`,
      ],
      [
        "policy-unreadable",
        `${m.settingsPolicyUnreadable()}${m.settingsPolicyUnreadableDescription()}${DROP_IN}`,
      ],
    ]);
  });

  it("names the source of a list item the key does not know", () => {
    const markup = render([
      source(
        FILE,
        { allowRemoteAccess: ["phones"] },
        { unknownValues: [{ key: "allowRemoteAccess", value: "tablets" }] },
      ),
    ]);
    expect(rows(markup).at(-1)).toEqual([
      "policy-unknown-values",
      `${m.settingsPolicyUnknownValues()}${m.settingsPolicyUnknownValuesDescription({ values: "allowRemoteAccess: tablets" })}${FILE}`,
    ]);
  });

  it("draws no row for a list no source names", () => {
    expect(rows(render([source(FILE, { disableBrowser: false })])).map(([id]) => id)).toEqual([
      "policy-disableBrowser",
    ]);
  });
});

// The plan's part (5): Settings > General's organization rows name the host
// an organization's managed Claude Code settings send usage and errors to.
describe("Settings > General's rows set by your organization", () => {
  const HOST = "otel.corp.example:4318";
  const markupOf = (...args: Parameters<typeof OrganizationRows>) =>
    renderToStaticMarkup(<OrganizationRows {...args[0]} />);
  const browserOff: ManagedPolicy = {
    sources: [
      {
        kind: "file",
        location: "/Library/Application Support/Infinitary/policy.json",
        state: "read",
        values: { disableBrowser: true },
        unknownKeys: [],
        unknownValues: [],
      },
    ],
    effective: { ...NO_POLICY, disableBrowser: true },
  };

  it("names the managed collector's host on a computer with no other policy", () => {
    const markup = markupOf({
      policy: { sources: [], effective: NO_POLICY },
      reporting: { host: HOST, managed: true },
    });
    expect(markup).toContain("data-policy-section");
    expect(markup).toContain(m.settingsPolicyReporting());
    expect(markup).toContain(m.settingsPolicyReportingTo({ host: HOST }));
  });

  it("names it beside the policy's own rows", () => {
    const markup = markupOf({ policy: browserOff, reporting: { host: HOST, managed: true } });
    expect(markup).toContain(m.settingsPolicyReportingTo({ host: HOST }));
    expect(markup).toContain(m.settingsPolicyBrowserOff());
  });

  it("names no host the person's own Claude Code settings chose", () => {
    const markup = markupOf({ policy: browserOff, reporting: { host: HOST } });
    expect(markup).not.toContain(m.settingsPolicyReporting());
    expect(markup).toContain(m.settingsPolicyBrowserOff());
  });

  // disableBrowser wins over disableBuiltInBrowserEngine (docs/managed-policy.md),
  // so with both on the engine row must not say an installed Chrome or Edge
  // still opens while Task browsers reads Off beside it.
  const engineRow = (sources: ManagedPolicy["sources"]) =>
    rows(markupOf({ policy: policyOf(sources), reporting: null })).find(
      ([id]) => id === "policy-disableBuiltInBrowserEngine",
    )?.[1];
  const read = (values: ManagedPolicy["sources"][number]["values"]) => ({
    kind: "file" as const,
    location: "/Library/Application Support/Infinitary/managed-policy.json",
    state: "read" as const,
    values,
    unknownKeys: [],
    unknownValues: [],
  });

  it("says the crew opens no browser at all when task browsers are off too", () => {
    const row = engineRow([read({ disableBrowser: true, disableBuiltInBrowserEngine: true })]);
    expect(row).toContain(m.settingsPolicyBrowserEngineOffBrowserOff());
    expect(row).not.toContain(m.settingsPolicyBrowserEngineOff());
  });

  it("says the same when an unreadable source turns both off", () => {
    const row = engineRow([{ ...read({}), state: "unreadable" }]);
    expect(row).toContain(m.settingsPolicyBrowserEngineOffBrowserOff());
    expect(row).not.toContain(m.settingsPolicyBrowserEngineOff());
  });

  it("says an installed Chrome or Edge still opens when only the engine is off", () => {
    const row = engineRow([read({ disableBuiltInBrowserEngine: true })]);
    expect(row).toContain(m.settingsPolicyBrowserEngineOff());
    expect(row).not.toContain(m.settingsPolicyBrowserEngineOffBrowserOff());
  });

  it("is not drawn on a computer nobody manages", () => {
    expect(
      markupOf({ policy: { sources: [], effective: NO_POLICY }, reporting: { host: HOST } }),
    ).toBe("");
    expect(markupOf({ policy: null, reporting: null })).toBe("");
  });
});

/**
 * The shipped choice and locks keys (docs/managed-policy.md, "The update
 * channel" and "The runbooks key", from the approved enterprise plan's
 * locked values part): the Update channel row shows the channel it locks,
 * what that means and its source, and the Runbooks row names what the policy
 * keeps on and off and the runbooks it names that are not installed here.
 */
describe("the rows Set by your organization for the update channel and runbooks", () => {
  const PROFILE = "/Library/Managed Preferences/com.getinfinitary.infinitary.plist";
  const installed: RunbookView[] = [
    {
      id: "formal-verification",
      name: "formal-verification",
      description: "",
      enabled: true,
      source: "builtin",
    },
    { id: "lessons", name: "lessons", description: "", enabled: false, source: "builtin" },
  ];
  function shipped(values: PolicySource["values"], books: RunbookView[] | null) {
    const policy = policyOf([
      {
        kind: "mac-profile",
        location: PROFILE,
        state: "read",
        values,
        unknownKeys: [],
        unknownValues: [],
      },
    ]);
    return rows(
      renderToStaticMarkup(
        <PolicyKeyRows policy={policy} rules={POLICY_KEY_RULES} words={keyWords(books)} />,
      ),
    );
  }

  it("draws the locked channel with what it means, its source and its value", () => {
    expect(shipped({ updateChannel: "stable" }, null)).toEqual([
      [
        "policy-updateChannel",
        `Update channel${m.settingsPolicyUpdateChannelStable()}${m.settingsPolicyFrom({ sources: m.settingsPolicySourceProfile() })}Stable`,
      ],
    ]);
    expect(shipped({ updateChannel: "alpha" }, null)).toEqual([
      [
        "policy-updateChannel",
        `Update channel${m.settingsPolicyUpdateChannelAlpha()}${m.settingsPolicyFrom({ sources: m.settingsPolicySourceProfile() })}Alpha`,
      ],
    ]);
  });

  it("names the runbooks kept on and off by name, and the ones not installed here by id", () => {
    expect(
      shipped(
        { runbooks: { lessons: false, "formal-verification": true, "studio-workflows": false } },
        installed,
      ),
    ).toEqual([
      [
        "policy-runbooks",
        `Runbooks${m.settingsPolicyRunbooksOn({ items: "Formal verification" })} ${m.settingsPolicyRunbooksOff({ items: "Lessons" })} ${m.settingsPolicyRunbooksMissing({ items: "studio-workflows" })}${m.settingsPolicyFrom({ sources: m.settingsPolicySourceProfile() })}`,
      ],
    ]);
  });
  // A personal runbook the policy locks on is off while the policy also keeps
  // out the person's own resources, as its own row says (docs/managed-policy.md).
  it("names a personal runbook kept out with the person's own resources as kept off", () => {
    const personal: RunbookView = {
      id: "my-workflows",
      name: "My workflows",
      description: "",
      enabled: false,
      source: "personal",
      policyOff: true,
    };
    expect(
      shipped({ runbooks: { "my-workflows": true, "formal-verification": true } }, [
        ...installed,
        personal,
      ]),
    ).toEqual([
      [
        "policy-runbooks",
        `Runbooks${m.settingsPolicyRunbooksOn({ items: "Formal verification" })} ${m.settingsPolicyRunbooksOff({ items: "My workflows" })}${m.settingsPolicyFrom({ sources: m.settingsPolicySourceProfile() })}`,
      ],
    ]);
  });

  // A channel this version does not know counts as Stable, so its row says it
  // reads as the strictest choice, not that it allows and blocks nothing.
  it("says a channel this version does not know reads as the strictest choice", () => {
    const policy = policyOf([
      {
        kind: "mac-profile",
        location: PROFILE,
        state: "read",
        values: { updateChannel: "stable" },
        unknownKeys: [],
        unknownValues: [{ key: "updateChannel", value: "beta" }],
      },
    ]);
    expect(
      rows(renderToStaticMarkup(<PolicySourceRows policy={policy} rules={POLICY_KEY_RULES} />)),
    ).toEqual([
      [
        "policy-unknown-choices",
        `Choices this version does not know${m.settingsPolicyUnknownChoicesDescription({ values: "updateChannel: beta" })}${PROFILE}`,
      ],
    ]);
  });
});
