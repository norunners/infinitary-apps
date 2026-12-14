import { APPROVAL_MODES, type ApprovalMode, type CrewActionsView } from "@shared/approvalMode";
import * as m from "@shared/i18n/messages.generated";
import { useCallback, useEffect, useState } from "react";
import { approvalModeWords } from "./crewActionsWords";
import { FIRSTMATE_SELECT_STYLE } from "./GeneralTab";
import { PolicyLockedLine, useManagedPolicy } from "./policyLock";
import { SETTINGS_QUIET_TEXT, SettingRow } from "./settingRows";

/**
 * Settings → General's Crew actions (docs/managed-policy.md, "Approval
 * modes"): how much the crew does without the person's yes, for everyone,
 * Full access by default (the captain's answer "everyone-full"). A mode the
 * administrator's policy does not allow is offered but cannot be picked,
 * the organization's line names where it is set, and the row says the mode
 * the crew runs under when the pick is not allowed. A window controlling a
 * home without the setting shows no row.
 */
export function CrewActionsRow() {
  const policy = useManagedPolicy();
  const [view, setView] = useState<CrewActionsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Read again whenever the policy changes, so what it allows shows at once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: policy is the trigger, not an input.
  useEffect(() => {
    let live = true;
    void window.infinitary.settings
      .getCrewActions()
      .then((read) => {
        if (live) setView(read);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [policy]);

  const pick = useCallback((mode: ApprovalMode) => {
    setSaving(true);
    setError(null);
    void window.infinitary.settings
      .setCrewActions(mode)
      .then(setView)
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : String(caught)),
      )
      .finally(() => setSaving(false));
  }, []);

  if (!view) return null;
  const limited = view.allowed.length < APPROVAL_MODES.length;
  return (
    <SettingRow
      id="crew-actions"
      error={error}
      title={m.settingsCrewActions()}
      description={m.settingsCrewActionsDescription()}
      detail={
        view.mode !== view.pick || limited ? (
          <div style={{ fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT }}>
            {view.mode !== view.pick ? (
              <span data-crew-actions-runs={view.mode} style={{ display: "block" }}>
                {m.settingsCrewActionsRunsAs({ mode: approvalModeWords(view.mode) })}
              </span>
            ) : null}
            {limited ? <PolicyLockedLine policy={policy} policyKey="allowedApprovalModes" /> : null}
          </div>
        ) : null
      }
      control={
        <select
          aria-label={m.settingsCrewActions()}
          value={view.pick}
          disabled={saving}
          onChange={(event) => pick(event.target.value as ApprovalMode)}
          style={FIRSTMATE_SELECT_STYLE}
        >
          {APPROVAL_MODES.map((mode) => (
            <option key={mode} value={mode} disabled={!view.allowed.includes(mode)}>
              {approvalModeWords(mode)}
            </option>
          ))}
        </select>
      }
    />
  );
}
