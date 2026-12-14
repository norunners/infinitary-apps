import type { ClaudeCrewMode } from "@shared/claudeCrewMode";
import * as m from "@shared/i18n/messages.generated";
import { useEffect, useState } from "react";
import { ROW_GAP, SECTION_GAP, SETTINGS_QUIET_TEXT, SectionLabel, SettingRow } from "./settingRows";

/**
 * Settings -> General's rows on a Claude Code policy (docs/harness-policies.md,
 * "In Settings"): the mode such a policy on the first mate's computer leaves
 * Claude crewmates and a Claude first mate there. Shown only when the policy
 * turns permission bypass off, as read-only rows: Infinitary works within the
 * policy and never loosens it, so a person changes nothing here.
 */

function ModeValue({ value, words }: { value: string; words: string }) {
  return (
    <span
      data-claude-policy-value={value}
      style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)", whiteSpace: "nowrap" }}
    >
      {words}
    </span>
  );
}

export function ClaudePolicySection() {
  const [mode, setMode] = useState<ClaudeCrewMode | null>(null);

  useEffect(() => {
    let live = true;
    void window.infinitary.claudePolicy
      .get()
      .then((read) => {
        if (live) setMode(read);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!mode || mode.crew === "bypass") return null;
  return (
    <section data-claude-policy-section="" style={{ marginTop: SECTION_GAP }}>
      <SectionLabel>{m.settingsClaudePolicyHeading()}</SectionLabel>
      <div
        style={{ fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT, marginBottom: ROW_GAP }}
      >
        {m.settingsClaudePolicyIntro()}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}>
        <SettingRow
          id="claude-policy-crew"
          title={m.settingsClaudePolicyCrew()}
          description={
            mode.crew === "auto"
              ? m.settingsClaudePolicyCrewAuto()
              : m.settingsClaudePolicyCrewAskFirst()
          }
          control={
            <ModeValue
              value={mode.crew}
              words={
                mode.crew === "auto"
                  ? m.settingsClaudePolicyAutoMode()
                  : m.settingsClaudePolicyAskFirstMode()
              }
            />
          }
        />
        {mode.firstMate === "stopped" && (
          <SettingRow
            id="claude-policy-first-mate"
            title={m.settingsClaudePolicyFirstMate()}
            description={m.settingsClaudePolicyFirstMateStopped()}
            control={<ModeValue value="stopped" words={m.settingsClaudePolicyStopped()} />}
          />
        )}
      </div>
    </section>
  );
}
