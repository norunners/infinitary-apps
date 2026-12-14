import * as m from "@shared/i18n/messages.generated";
import {
  type ManagedPolicy,
  type ManagedPolicyKey,
  type PolicySourceKind,
  setBy,
} from "@shared/managedPolicy";
import type React from "react";
import { useEffect, useState } from "react";
import { SETTINGS_QUIET_TEXT } from "./settingRows";

/**
 * A setting the administrator's policy locks (docs/managed-policy.md, "In
 * Settings"): its row shows the value in place of its control, with the
 * sources that set it under it, as a value a repository's own settings file
 * sets reads (ProjectFileSettings.tsx). Every row a policy key locks uses
 * these pieces, so the organization's rows read alike wherever they are.
 */

/** The first mate's computer's policy, read once and followed on every push; null before the read. */
export function useManagedPolicy(): ManagedPolicy | null {
  const [policy, setPolicy] = useState<ManagedPolicy | null>(null);
  useEffect(() => {
    let live = true;
    void window.infinitary.policy
      .get()
      .then((read) => {
        if (live) setPolicy(read);
      })
      // A home without the policy read locks nothing a window can show.
      .catch(() => {});
    const stop = window.infinitary.policy.onChange((pushed) => setPolicy(pushed));
    return () => {
      live = false;
      stop();
    };
  }, []);
  return policy;
}

/** A source as a person finds it: its kind in words, or a file by its path. */
export function policySourceWords(source: {
  kind: PolicySourceKind | string;
  location: string;
}): string {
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

/** A locked setting's value, in place of its control; text only, so the keyboard passes it by. */
export function PolicyLockedValue({ children }: { children: React.ReactNode }) {
  return (
    <span
      data-policy-locked-value=""
      style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)", whiteSpace: "nowrap" }}
    >
      {children}
    </span>
  );
}

/** The line under a locked setting: set by the organization, and from which sources. */
export function PolicyLockedLine({
  policy,
  policyKey,
}: {
  policy: ManagedPolicy | null;
  policyKey: ManagedPolicyKey;
}) {
  const value = policy?.effective[policyKey];
  if (
    !policy ||
    !value ||
    (typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length)
  )
    return null;
  return <PolicySourcesLine policyKey={policyKey} sources={setBy(policy, policyKey)} />;
}

/**
 * The same line for sources read where the setting is applied, as an
 * update status carries them for the computer that updates.
 */
export function PolicySourcesLine({
  policyKey,
  sources,
}: {
  policyKey: ManagedPolicyKey;
  sources: readonly { kind: PolicySourceKind | string; location: string }[];
}) {
  return (
    <span
      data-policy-locked={policyKey}
      style={{
        display: "block",
        marginTop: 4,
        fontSize: "var(--text-sm)",
        color: SETTINGS_QUIET_TEXT,
        overflowWrap: "anywhere",
      }}
    >
      {m.settingsPolicyLockedFrom({ sources: sources.map(policySourceWords).join(", ") })}
    </span>
  );
}
