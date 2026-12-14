import { formatDateTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { POLICY_KEY_RULES, type PolicyAddressSource, policyOf } from "@shared/managedPolicy";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PolicyAddressRows } from "./OrganizationSection";

/**
 * Settings' row for a policy address (docs/managed-policy.md, "In
 * Settings", from the approved policy address plan): it names the address,
 * the serial of the copy applied and when the address last answered, and,
 * while it is unreadable, why and that every setting above stays off.
 */

const ADDRESS = "https://policy.example.test/infinitary.json";
const ANSWERED = "2026-12-09T17:05:00.000Z";

function address(more: Partial<PolicyAddressSource>): PolicyAddressSource {
  return {
    kind: "address",
    location: ADDRESS,
    state: "read",
    values: { disableBrowser: true },
    unknownKeys: [],
    unknownValues: [],
    serial: 12,
    answeredAt: ANSWERED,
    ...more,
  };
}

function rowText(source: PolicyAddressSource): string {
  const policy = policyOf([], POLICY_KEY_RULES, [source]);
  return renderToStaticMarkup(<PolicyAddressRows policy={policy} />)
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ")
    .trim();
}

describe("the policy address row", () => {
  it("names the address, the applied serial and the last answer", () => {
    expect(rowText(address({}))).toBe(
      [
        m.settingsPolicyAddress(),
        `Serial 12. Last answered ${formatDateTime(Date.parse(ANSWERED))}.`,
        ADDRESS,
        m.settingsPolicyAddressApplied(),
      ].join(" "),
    );
  });

  it("says why it is unreadable and that every setting above stays off", () => {
    const text = rowText(address({ state: "unreadable", values: {}, problem: "signature" }));
    expect(text).toContain("Its answer is not signed by a key this computer's policy pins.");
    expect(text).toContain(m.settingsPolicyAddressLocked());
    expect(text).toContain("Serial 12.");
    expect(text).toContain(m.settingsPolicyAddressUnreadable());
  });

  it("says it has not answered and has no copy before its first answer", () => {
    const text = rowText(
      address({
        state: "unreadable",
        values: {},
        problem: "no-copy",
        serial: null,
        answeredAt: null,
      }),
    );
    expect(text).toContain("Infinitary has no signed copy of it yet.");
    expect(text).toContain("Not answered yet.");
    expect(text).not.toContain("Serial");
  });
});
