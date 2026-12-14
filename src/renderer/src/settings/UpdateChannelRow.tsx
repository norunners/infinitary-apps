import * as m from "@shared/i18n/messages.generated";
import type { UpdateChannel } from "@shared/update";
import { UPDATE_CHANNEL_NAMES, UPDATE_WORDS } from "@shared/updateWords";
import { useEffect } from "react";
import {
  channelLocked,
  chooseUpdateChannel,
  refreshUpdateStatus,
  useUpdateState,
} from "../app/updateState";
import { GroupedPills } from "../design";
import { PolicyLockedValue, PolicySourcesLine } from "./policyLock";
import { SETTINGS_QUIET_TEXT, SettingRow } from "./settingRows";

/**
 * INF-640: one installed app remembers Stable or Alpha, beside Version.
 * What the last check found, and every install or restart problem, is the
 * Version row's update line (UpdateCheck.tsx); this row shows only its own
 * problem, a failed channel change.
 */
const LOCK_DETAIL = {
  display: "block",
  marginTop: 4,
  fontSize: "var(--text-sm)",
  color: SETTINGS_QUIET_TEXT,
  overflowWrap: "anywhere",
} as const;

export function UpdateChannelRow() {
  const state = useUpdateState();
  const { status, channelProblem } = state;
  // A policy that locks or lets go of the channel shows here at once.
  useEffect(() => window.infinitary.policy.onChange(() => void refreshUpdateStatus()), []);
  const lock = status?.channelLock;
  // A channel the organization locks shows on every kind of copy, a
  // Homebrew or Linux one too, with what that copy follows.
  if (status && lock)
    return (
      <SettingRow
        id="update-channel"
        title={UPDATE_WORDS.channel}
        description={
          status.channel === "stable"
            ? m.settingsPolicyUpdateChannelStable()
            : m.settingsPolicyUpdateChannelAlpha()
        }
        detail={
          <>
            <PolicySourcesLine policyKey="updateChannel" sources={lock.sources} />
            {lock.cask ? (
              <span style={LOCK_DETAIL}>{m.settingsUpdateChannelCask({ cask: lock.cask })}</span>
            ) : null}
            {!status.channelChoice && status.upgradeCommand ? (
              <span style={LOCK_DETAIL}>
                {m.settingsUpdateChannelCommand()}{" "}
                <code style={{ fontFamily: "var(--font-mono)", overflowWrap: "anywhere" }}>
                  {status.upgradeCommand}
                </code>
              </span>
            ) : null}
          </>
        }
        control={<PolicyLockedValue>{UPDATE_CHANNEL_NAMES[status.channel]}</PolicyLockedValue>}
      />
    );
  if (!status?.channelChoice) return null;
  return (
    <SettingRow
      id="update-channel"
      title={UPDATE_WORDS.channel}
      description="Stable follows published releases. Alpha includes early releases. Changing channels never installs an older version."
      error={channelProblem}
      control={
        <GroupedPills<UpdateChannel>
          name={UPDATE_WORDS.channel}
          htmlName="update-channel"
          value={status.channel}
          disabled={channelLocked(state)}
          options={[
            { value: "stable", label: UPDATE_CHANNEL_NAMES.stable },
            { value: "alpha", label: UPDATE_CHANNEL_NAMES.alpha },
          ]}
          onChange={(next) => {
            void chooseUpdateChannel(next);
          }}
        />
      }
    />
  );
}
