import { allowedApprovalModes, autoReviewOverLimit } from "@shared/approvalMode";
import { headerClashes, headerRuleOf } from "@shared/browserRules";
import { formatDateTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { EffectivePolicy } from "@shared/managedPolicy";
import {
  allSources,
  type ManagedPolicy,
  type ManagedPolicyKey,
  type ManagedPolicyOf,
  POLICY_KEY_RULES,
  type PolicyAddressProblem,
  type PolicyAddressSourceOf,
  type PolicyKeyRule,
  type PolicyLocks,
  type PolicyRules,
  setBy,
} from "@shared/managedPolicy";
import { allowedWords, entryWords } from "@shared/mcpPolicy";
import { allowedRemoteKinds, type RemotePolicy } from "@shared/remoteAccess";
import { remoteAllowsWords } from "@shared/remoteAccessWords";
import type { RunbookView } from "@shared/runbooks";
import { runbookName } from "@shared/runbookWords";
import { UPDATE_CHANNEL_NAMES } from "@shared/updateWords";
import type { UsageReporting } from "@shared/usage";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useLocalYes } from "../app/useLocalYes";
import { Button } from "../design/core/Button";
import { appReadExecutor } from "../plugins/reads/appExecutor";
import { approvalModeWords } from "./crewActionsWords";
import { policySourceWords, useManagedPolicy } from "./policyLock";
import { ROW_GAP, SECTION_GAP, SETTINGS_QUIET_TEXT, SectionLabel, SettingRow } from "./settingRows";

/**
 * Settings -> General's rows Set by your organization (docs/managed-policy.md,
 * "In Settings"): what the first mate's computer's administrator policy turns
 * off or limits, and from where. Shown only on a computer some source manages, as
 * read-only rows with no switch (the captain's answer "person-switch":
 * managed computers only); a person changes nothing here. A computer whose
 * organization's managed Claude Code settings name a collector also has a
 * row naming its host, where usage and errors go (docs/usage-report.md).
 */

/** A row's source line; `mono` for a bare path, never for words a person reads. */
function Detail({ children, mono = false }: { children: ReactNode; mono?: boolean }) {
  return (
    <div
      data-policy-source=""
      style={{
        fontSize: "var(--text-sm)",
        color: SETTINGS_QUIET_TEXT,
        overflowWrap: "anywhere",
        ...(mono ? { fontFamily: "var(--font-mono)" } : {}),
      }}
    >
      {children}
    </div>
  );
}

/**
 * A key's words in its rows: a switch also says what it turns off, given the
 * whole effective policy so it can name a key that overrides it, and
 * `limits` marks a switch that narrows its part rather than turning it off,
 * so its row says Limited. A list may say what it comes to itself
 * (`describe`, given the whole effective policy), and a key of named lists
 * always does. A choice names the value it came to and says what that
 * means; a set of locks says what it keeps on and off.
 */
export type PolicyKeyWords<R extends PolicyKeyRule> = R extends { kind: "switch" }
  ? { title: () => string; off: (effective: Record<string, unknown>) => string; limits?: boolean }
  : R extends { kind: "lists" }
    ? { title: () => string; describe: (effective: Record<string, unknown>) => string }
    : R extends { kind: "choice" }
      ? { title: () => string; name: (choice: string) => string; means: (choice: string) => string }
      : R extends { kind: "locks" }
        ? { title: () => string; locks: (locks: PolicyLocks) => string }
        : R extends { kind: "records" }
          ? { title: () => string; describe: (effective: Record<string, unknown>) => string }
          : { title: () => string; describe?: (effective: Record<string, unknown>) => string };

/**
 * What the runbooks key keeps on and off, by each runbook's name, and the
 * ones it names that are not installed here, by their ids.
 */
function runbookLockWords(locks: PolicyLocks, installed: readonly RunbookView[] | null): string {
  const named = new Map((installed ?? []).map((book) => [book.id, runbookName(book)]));
  // A personal runbook the policy also keeps out with the person's own
  // resources is off whatever its lock says, as its own row reads.
  const personalOff = new Set((installed ?? []).filter((book) => book.policyOff).map((b) => b.id));
  const ids = Object.keys(locks);
  const here = installed ? ids.filter((id) => named.has(id)) : ids;
  const missing = installed ? ids.filter((id) => !named.has(id)) : [];
  const names = (on: boolean) =>
    here
      .filter((id) => (locks[id] === true && !personalOff.has(id)) === on)
      .map((id) => named.get(id) ?? id);
  const kept = names(true);
  const off = names(false);
  return [
    kept.length ? m.settingsPolicyRunbooksOn({ items: kept.join(", ") }) : null,
    off.length ? m.settingsPolicyRunbooksOff({ items: off.join(", ") }) : null,
    missing.length ? m.settingsPolicyRunbooksMissing({ items: missing.join(", ") }) : null,
  ]
    .filter((line): line is string => line !== null)
    .join(" ");
}

export const keyWords = (
  installed: readonly RunbookView[] | null,
): {
  [K in ManagedPolicyKey]: PolicyKeyWords<(typeof POLICY_KEY_RULES)[K]>;
} => ({
  disableBrowser: { title: m.settingsPolicyBrowser, off: m.settingsPolicyBrowserOff },
  disableRemoteAccess: { title: m.settingsPolicyRemote, off: m.settingsPolicyRemoteOff },
  // What every list leaves open together, the switch and an unreadable source counted.
  allowRemoteAccess: {
    title: m.settingsPolicyRemoteAllow,
    describe: (effective) =>
      remoteAllowsWords(allowedRemoteKinds(effective as unknown as RemotePolicy)),
  },
  requireLocalApproval: {
    title: m.settingsPolicyLocalApproval,
    off: m.settingsPolicyLocalApprovalOn,
    limits: true,
  },
  restrictLoopbackMcp: {
    title: m.settingsPolicyLoopbackMcp,
    off: m.settingsPolicyLoopbackMcpLimited,
    limits: true,
  },
  disableDiagnostics: { title: m.settingsPolicyDiagnostics, off: m.settingsPolicyDiagnosticsOff },
  disableUsageConnection: {
    title: m.settingsPolicyUsageConnection,
    off: m.settingsPolicyUsageConnectionOff,
  },
  disablePersonalResources: { title: m.settingsPolicyPersonal, off: m.settingsPolicyPersonalOff },
  disableClaudePluginSkills: {
    title: m.settingsPolicyPluginSkills,
    off: m.settingsPolicyPluginSkillsOff,
  },
  disableRepositorySkills: {
    title: m.settingsPolicyRepositorySkills,
    off: m.settingsPolicyRepositorySkillsOff,
  },
  disableBuiltInBrowserEngine: {
    title: m.settingsPolicyBrowserEngine,
    // disableBrowser wins when both are on, so no installed Chrome or Edge opens either.
    off: (effective) =>
      effective.disableBrowser === true
        ? m.settingsPolicyBrowserEngineOffBrowserOff()
        : m.settingsPolicyBrowserEngineOff(),
  },
  disableBrowserDownloads: {
    title: m.settingsPolicyBrowserDownloads,
    off: m.settingsPolicyBrowserDownloadsOff,
  },
  disableBrowserHttpOverride: {
    title: m.settingsPolicyBrowserHttp,
    off: m.settingsPolicyBrowserHttpOff,
  },
  browserAllowedUrls: { title: m.settingsPolicyBrowserAllowed },
  browserBlockedUrls: { title: m.settingsPolicyBrowserBlocked },
  browserRequestHeaders: {
    title: m.settingsPolicyBrowserHeaders,
    describe: (effective) => headerWords((effective as EffectivePolicy).browserRequestHeaders),
  },
  allowedApprovalModes: {
    title: m.settingsCrewActions,
    // What the crew may run under, an unreadable source and review rules past their caps counted.
    describe: (effective) =>
      m.settingsPolicyListAllowedOnly({
        items: allowedApprovalModes(effective as EffectivePolicy)
          .map(approvalModeWords)
          .join(", "),
      }),
  },
  autoReview: {
    title: m.settingsPolicyAutoReview,
    describe: (effective) => {
      const rules = (effective as EffectivePolicy).autoReview;
      if (autoReviewOverLimit(rules)) return m.settingsPolicyAutoReviewOverLimit();
      return m.settingsPolicyAutoReviewRules({
        environment: String(rules.environment.length),
        allow: String(rules.allow.length),
        softDeny: String(rules.soft_deny.length),
        hardDeny: String(rules.hard_deny.length),
      });
    },
  },
  updateChannel: {
    title: m.settingsPolicyUpdateChannel,
    name: (choice) =>
      choice === "alpha" ? UPDATE_CHANNEL_NAMES.alpha : UPDATE_CHANNEL_NAMES.stable,
    means: (choice) =>
      choice === "alpha"
        ? m.settingsPolicyUpdateChannelAlpha()
        : m.settingsPolicyUpdateChannelStable(),
  },
  runbooks: {
    title: m.settingsPolicyRunbooks,
    locks: (locks) => runbookLockWords(locks, installed),
  },
  hooks: { title: m.settingsPolicyHooks, describe: () => m.settingsPolicyHooksRun() },
  allowManagedHooksOnly: {
    title: m.settingsPolicyManagedHooksOnly,
    off: m.settingsPolicyManagedHooksOnlyOff,
  },
  allowedMcpServers: {
    title: m.settingsPolicyMcpServers,
    describe: (effective) =>
      mcpServersWords((effective as EffectivePolicy).allowedMcpServers ?? []),
  },
  deniedMcpTools: {
    title: m.settingsPolicyMcpTools,
    describe: (effective) =>
      listWords("block", (effective as EffectivePolicy).deniedMcpTools.map(entryWords)),
  },
});

/**
 * What the MCP allowlists come to: a server runs only where every list
 * names it, so one empty list allows none, and several lists are named
 * together with that rule rather than as what all of them allow.
 */
function mcpServersWords(lists: readonly (readonly string[])[]): string {
  if (lists.length === 0 || lists.some((list) => list.length === 0))
    return m.settingsPolicyListAllowedNone();
  const items = allowedWords(lists).join(", ");
  return lists.length === 1
    ? m.settingsPolicyListAllowedOnly({ items })
    : m.settingsPolicyMcpServersEvery({ items });
}

/**
 * What the header rules add, each header by its name and the sites it goes
 * to, then each header two rules give different values on one site, whose
 * sites the browser refuses to open.
 */
function headerWords(items: readonly string[]): string {
  const rules = items.flatMap((text) => headerRuleOf(text) ?? []);
  if (rules.length === 0) return m.settingsPolicyBrowserHeadersNone();
  const added = rules.map((rule) =>
    m.settingsPolicyBrowserHeadersAdded({ name: rule.name, sites: rule.urls.join(", ") }),
  );
  const clashes = headerClashes(rules).map((clash) =>
    m.settingsPolicyBrowserHeadersClash({ name: clash.name, sites: clash.urls.join(", ") }),
  );
  return [...added, ...clashes].join(" ");
}

/** What a list comes to, in words: what it allows only, that it allows nothing, or what it blocks. */
function listWords(kind: "allow" | "block", items: readonly string[]): string {
  if (kind === "block")
    return items.length === 0
      ? m.settingsPolicyListBlockedNone()
      : m.settingsPolicyListBlocked({ items: items.join(", ") });
  return items.length === 0
    ? m.settingsPolicyListAllowedNone()
    : m.settingsPolicyListAllowedOnly({ items: items.join(", ") });
}

/**
 * One read-only row per key a source names, by the key's kind: a switch
 * says whether it turned its part off, and a list what it allows or blocks.
 * Each names the sources behind it (`setBy`). A key no source names gets a
 * row only where an unreadable source turned it on or emptied it.
 */
export function PolicyKeyRows<T extends PolicyRules>({
  policy,
  rules,
  words,
}: {
  policy: ManagedPolicyOf<T>;
  rules: T;
  words: { [K in keyof T]: PolicyKeyWords<T[K]> };
}) {
  const effective = policy.effective as Record<string, unknown>;
  return Object.entries(rules).map(([key, rule]) => {
    const value = effective[key];
    const named = allSources(policy).some(
      (source) => (source.values as Record<string, unknown>)[key] !== undefined,
    );
    // An unreadable source turns a switch on, empties an allow list and
    // chooses the strictest choice, so those show with no source naming them.
    if (
      !named &&
      !(rule.kind === "switch"
        ? value
        : (rule.kind === "allow" || rule.kind === "choice" || rule.kind === "match") &&
          value !== null)
    )
      return null;
    const keyWords = words[key as keyof T] as {
      title: () => string;
      off?: (effective: Record<string, unknown>) => string;
      limits?: boolean;
      describe?: (effective: Record<string, unknown>) => string;
      name?: (choice: string) => string;
      means?: (choice: string) => string;
      locks?: (locks: PolicyLocks) => string;
    };
    const on = rule.kind === "switch" && value === true;
    const behind =
      rule.kind !== "switch" || on
        ? setBy(policy, key as keyof T & string, rules)
        : allSources(policy).filter(
            (source) => (source.values as Record<string, unknown>)[key] !== undefined,
          );
    return (
      <SettingRow
        key={key}
        id={`policy-${key}`}
        title={keyWords.title()}
        description={
          rule.kind === "switch"
            ? on
              ? keyWords.off?.(effective)
              : m.settingsPolicyAllowed()
            : keyWords.describe
              ? keyWords.describe(effective)
              : rule.kind === "choice"
                ? keyWords.means?.(typeof value === "string" ? value : "")
                : rule.kind === "locks"
                  ? keyWords.locks?.(isLockMap(value) ? value : {})
                  : rule.kind === "lists" ||
                      rule.kind === "hooks" ||
                      rule.kind === "match" ||
                      rule.kind === "records"
                    ? null
                    : listWords(rule.kind, Array.isArray(value) ? value : [])
        }
        detail={
          <Detail>
            {m.settingsPolicyFrom({ sources: behind.map(policySourceWords).join(", ") })}
          </Detail>
        }
        control={
          rule.kind === "switch" ? (
            <span
              data-policy-value={on ? (keyWords.limits ? "limited" : "off") : "allowed"}
              style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)", whiteSpace: "nowrap" }}
            >
              {on
                ? keyWords.limits
                  ? m.settingsPolicyLimited()
                  : m.settingsPolicyOff()
                : m.settingsPolicyOn()}
            </span>
          ) : rule.kind === "choice" && typeof value === "string" ? (
            <span
              data-policy-value={value}
              style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)", whiteSpace: "nowrap" }}
            >
              {keyWords.name?.(value)}
            </span>
          ) : null
        }
      />
    );
  });
}

function isLockMap(value: unknown): value is PolicyLocks {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The installed runbooks, read only while a policy names some, to name them and find the missing. */
function useRunbooksNamed(names: boolean): readonly RunbookView[] | null {
  const [books, setBooks] = useState<readonly RunbookView[] | null>(null);
  useEffect(() => {
    if (!names) return;
    let live = true;
    void window.infinitary.settings
      .getRunbooks()
      .then((read) => {
        if (live) setBooks(read);
      })
      // Unread, the row names each runbook by its id and lists none as missing.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [names]);
  return books;
}

/** The rows that name a source rather than a key: unreadable, unknown keys, unknown list items, unknown choices. */
export function PolicySourceRows<T extends PolicyRules>({
  policy,
  rules,
}: {
  policy: ManagedPolicyOf<T>;
  /** The key table, so a choice's unknown value reads as the strictest choice it counts as. */
  rules: T;
}) {
  const isChoice = (key: string) => rules[key]?.kind === "choice";
  const listed = (values: readonly { key: string; value: string }[], choices: boolean) =>
    values.filter(({ key }) => isChoice(key) === choices);
  const said = (values: readonly { key: string; value: string }[]) =>
    values.map(({ key, value }) => `${key}: ${value}`).join(", ");
  return (
    <>
      {policy.sources
        .filter((source) => source.state === "unreadable")
        .map((source) => (
          <SettingRow
            key={`unreadable-${source.location}`}
            id="policy-unreadable"
            title={m.settingsPolicyUnreadable()}
            description={m.settingsPolicyUnreadableDescription()}
            detail={<Detail mono>{source.location}</Detail>}
            control={null}
          />
        ))}
      {allSources(policy)
        .filter((source) => source.unknownKeys.length > 0)
        .map((source) => (
          <SettingRow
            key={`unknown-${source.location}`}
            id="policy-unknown"
            title={m.settingsPolicyUnknown()}
            description={m.settingsPolicyUnknownDescription({
              keys: source.unknownKeys.join(", "),
            })}
            detail={<Detail mono>{source.location}</Detail>}
            control={null}
          />
        ))}
      {allSources(policy)
        .filter((source) => listed(source.unknownValues, false).length > 0)
        .map((source) => (
          <SettingRow
            key={`unknown-values-${source.location}`}
            id="policy-unknown-values"
            title={m.settingsPolicyUnknownValues()}
            description={m.settingsPolicyUnknownValuesDescription({
              values: said(listed(source.unknownValues, false)),
            })}
            detail={<Detail mono>{source.location}</Detail>}
            control={null}
          />
        ))}
      {allSources(policy)
        .filter((source) => listed(source.unknownValues, true).length > 0)
        .map((source) => (
          <SettingRow
            key={`unknown-choices-${source.location}`}
            id="policy-unknown-choices"
            title={m.settingsPolicyUnknownChoices()}
            description={m.settingsPolicyUnknownChoicesDescription({
              values: said(listed(source.unknownValues, true)),
            })}
            detail={<Detail mono>{source.location}</Detail>}
            control={null}
          />
        ))}
    </>
  );
}

/** Why a policy address is unreadable, in words its administrator can act on. */
function problemWords(problem: PolicyAddressProblem | undefined): string {
  switch (problem) {
    case "signature":
      return m.settingsPolicyAddressSignature();
    case "older-serial":
      return m.settingsPolicyAddressOlderSerial();
    case "expired":
      return m.settingsPolicyAddressExpired();
    case "redirect":
      return m.settingsPolicyAddressRedirect();
    case "not-policy":
      return m.settingsPolicyAddressNotPolicy();
    default:
      return m.settingsPolicyAddressNoCopy();
  }
}

/**
 * One row per policy address a source names: its address, the serial of
 * the last copy accepted and when it last answered, and, while it is unreadable,
 * why, and that every setting above stays off until it answers well.
 */
export function PolicyAddressRows<T extends PolicyRules>({
  policy,
}: {
  policy: ManagedPolicyOf<T>;
}) {
  return (policy.addresses ?? []).map((address: PolicyAddressSourceOf<T>) => {
    const status = [
      ...(address.serial !== null
        ? [m.settingsPolicyAddressSerial({ serial: String(address.serial) })]
        : []),
      address.answeredAt
        ? m.settingsPolicyAddressAnswered({ when: formatDateTime(Date.parse(address.answeredAt)) })
        : m.settingsPolicyAddressNotAnswered(),
    ];
    const words =
      address.state === "unreadable"
        ? [problemWords(address.problem), m.settingsPolicyAddressLocked(), ...status]
        : status;
    return (
      <SettingRow
        key={`address-${address.location}`}
        id="policy-address"
        title={m.settingsPolicyAddress()}
        description={words.join(" ")}
        detail={<Detail mono>{address.location}</Detail>}
        control={
          <span
            data-policy-address-state={address.state}
            style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)", whiteSpace: "nowrap" }}
          >
            {address.state === "read"
              ? m.settingsPolicyAddressApplied()
              : m.settingsPolicyAddressUnreadable()}
          </span>
        }
      />
    );
  });
}

export function OrganizationSection() {
  const policy = useManagedPolicy();
  const [reporting, setReporting] = useState<UsageReporting | null>(null);
  useEffect(
    () =>
      appReadExecutor().subscribe(
        "usage.reporting",
        {},
        {
          onValue: (value) => setReporting(value as UsageReporting),
          // An older home has no such read: no row.
          onError: () => setReporting(null),
        },
      ),
    [],
  );
  const installed = useRunbooksNamed(Object.keys(policy?.effective.runbooks ?? {}).length > 0);
  return (
    <OrganizationRows
      policy={policy}
      reporting={reporting}
      installed={installed}
      localYes={<LocalYesRows />}
    />
  );
}

/**
 * Each yes standing at this computer, with when it ends, and End every yes
 * (docs/managed-policy.md, "A yes on this computer"), while one stands.
 */
function LocalYesRows() {
  const { home, work, setHome, setWork } = useLocalYes();
  const yeses = [...(home?.yeses ?? []), ...(work?.state?.yeses ?? [])];
  if (yeses.length === 0) return null;
  const endAll = () => {
    const api = window.infinitary.localYes;
    if (home?.required) void api.end().then(setHome, () => undefined);
    if (work?.state?.required) void api.work.end().then(setWork, () => undefined);
  };
  return (
    <SettingRow
      id="policy-local-yes"
      title={m.settingsPolicyLocalYeses()}
      description={yeses
        .map((yes) =>
          m.settingsPolicyLocalYesStanding({
            device: yes.device,
            time: formatDateTime(yes.until),
          }),
        )
        .join(" ")}
      control={
        <Button variant="ghost" size="sm" onClick={endAll}>
          {m.settingsPolicyLocalYesEnd()}
        </Button>
      }
    />
  );
}

/** The section's rows from what the home last answered; nothing on a computer nobody manages. */
export function OrganizationRows({
  policy,
  reporting,
  installed = null,
  localYes = null,
}: {
  policy: ManagedPolicy | null;
  reporting: UsageReporting | null;
  /** The yes this computer's own policy asks for, as its own rows. */
  localYes?: ReactNode;
  /** The runbooks installed here, which name the runbooks the policy locks; null until read. */
  installed?: readonly RunbookView[] | null;
}) {
  const words = useMemo(() => keyWords(installed), [installed]);
  const managedHost = reporting?.managed ? reporting.host : null;
  if ((!policy || policy.sources.length === 0) && !managedHost) return null;
  return (
    <section data-policy-section="" style={{ marginTop: SECTION_GAP }}>
      <SectionLabel>{m.settingsPolicyHeading()}</SectionLabel>
      <div
        style={{ fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT, marginBottom: ROW_GAP }}
      >
        {m.settingsPolicyIntro()}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}>
        {managedHost && (
          <SettingRow
            id="policy-reporting"
            title={m.settingsPolicyReporting()}
            description={m.settingsPolicyReportingTo({ host: managedHost })}
            control={null}
          />
        )}
        {policy && <PolicyKeyRows policy={policy} rules={POLICY_KEY_RULES} words={words} />}
        {localYes}
        {policy && <PolicyAddressRows policy={policy} />}
        {policy && <PolicySourceRows policy={policy} rules={POLICY_KEY_RULES} />}
      </div>
    </section>
  );
}
