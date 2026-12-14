import * as m from "@shared/i18n/messages.generated";
import {
  type ManagedPolicy,
  type ManagedPolicyKey,
  type PolicySource,
  setBy,
} from "@shared/managedPolicy";
import { type ReactNode, useEffect, useState } from "react";
import { ROW_GAP, SECTION_GAP, SETTINGS_QUIET_TEXT, SectionLabel, SettingRow } from "./settingRows";

/**
 * Settings -> General's rows Set by your organization (docs/managed-policy.md,
 * "In Settings"): what the first mate's computer's administrator policy turns
 * off, and from where. Shown only on a computer some source manages, as
 * read-only rows with no switch (the captain's answer "person-switch":
 * managed computers only); a person changes nothing here.
 */

/** A source as a person finds it: its kind in words, or a file by its path. */
function sourceWords(source: PolicySource): string {
  switch (source.kind) {
    case "mac-profile":
      return m.settingsPolicySourceProfile();
    case "mac-profile-user":
      return m.settingsPolicySourceProfileUser();
    case "windows-machine":
      return m.settingsPolicySourceWindowsMachine();
    case "windows-user":
      return m.settingsPolicySourceWindowsUser();
    default:
      return source.location;
  }
}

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

function KeyRow({
  policy,
  policyKey,
  title,
  off,
}: {
  policy: ManagedPolicy;
  policyKey: ManagedPolicyKey;
  title: string;
  off: string;
}) {
  const on = policy.effective[policyKey];
  const named = on
    ? setBy(policy, policyKey)
    : policy.sources.filter((source) => source.values[policyKey] !== undefined);
  return (
    <SettingRow
      id={`policy-${policyKey}`}
      title={title}
      description={on ? off : m.settingsPolicyAllowed()}
      detail={
        <Detail>{m.settingsPolicyFrom({ sources: named.map(sourceWords).join(", ") })}</Detail>
      }
      control={
        <span
          data-policy-value={on ? "off" : "allowed"}
          style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)", whiteSpace: "nowrap" }}
        >
          {on ? m.settingsPolicyOff() : m.settingsPolicyOn()}
        </span>
      }
    />
  );
}

export function OrganizationSection() {
  const [policy, setPolicy] = useState<ManagedPolicy | null>(null);

  useEffect(() => {
    let live = true;
    void window.infinitary.policy
      .get()
      .then((read) => {
        if (live) setPolicy(read);
      })
      .catch(() => {});
    const stop = window.infinitary.policy.onChange((pushed) => setPolicy(pushed));
    return () => {
      live = false;
      stop();
    };
  }, []);

  if (!policy || policy.sources.length === 0) return null;
  const named = (key: ManagedPolicyKey) =>
    policy.effective[key] || policy.sources.some((source) => source.values[key] !== undefined);
  const unreadable = policy.sources.filter((source) => source.state === "unreadable");
  const unknown = policy.sources.filter((source) => source.unknownKeys.length > 0);
  return (
    <section data-policy-section="" style={{ marginTop: SECTION_GAP }}>
      <SectionLabel>{m.settingsPolicyHeading()}</SectionLabel>
      <div
        style={{ fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT, marginBottom: ROW_GAP }}
      >
        {m.settingsPolicyIntro()}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}>
        {named("disableBrowser") && (
          <KeyRow
            policy={policy}
            policyKey="disableBrowser"
            title={m.settingsPolicyBrowser()}
            off={m.settingsPolicyBrowserOff()}
          />
        )}
        {named("disableRemoteAccess") && (
          <KeyRow
            policy={policy}
            policyKey="disableRemoteAccess"
            title={m.settingsPolicyRemote()}
            off={m.settingsPolicyRemoteOff()}
          />
        )}
        {unreadable.map((source) => (
          <SettingRow
            key={`unreadable-${source.location}`}
            id="policy-unreadable"
            title={m.settingsPolicyUnreadable()}
            description={m.settingsPolicyUnreadableDescription()}
            detail={<Detail mono>{source.location}</Detail>}
            control={null}
          />
        ))}
        {unknown.map((source) => (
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
      </div>
    </section>
  );
}
