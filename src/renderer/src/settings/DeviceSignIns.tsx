import type { AccountView } from "@shared/accounts";
import { isCustomApiProvider } from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import {
  type DeviceSignInFlow,
  type DeviceSignIns,
  REMOTE_SIGN_IN_UPDATE_NOTE,
  signInPlace,
  wordedPlace,
} from "@shared/signIns";
import { useEffect, useState } from "react";
import { CONNECT_CHIP_NOTES } from "../accounts/ConnectChips";
import {
  ComputerCustomConnection,
  useHomeCustomDefinitions,
} from "../accounts/CustomApiConnections";
import { CustomApiDialog, CustomApiForm } from "../accounts/CustomApiForm";
import { deviceCustomClient } from "../accounts/customApiClient";
import { computerFlow, type SignInView } from "../accounts/signInFlow";
import { choicesForUseOn, type UseOnProject, useUseOnProjects } from "../accounts/UseOnPanel";
import "../accounts/customApi.css";
import { useShellStore } from "../app/store";
import { useFirstMatePlace } from "../devices/useFirstMatePlace";
import { type AccountActions, AccountGroup, ArrivalWait, LABEL_STYLE } from "./AccountGroup";
import type { ArrivalReach } from "./accountArrival";
import { awayNote, DEVICE_SIGN_INS_WORDS } from "./accountRows";
import { DeviceSignInWait, deviceSignInWaitLine } from "./DeviceSignInWait";
import { LABEL_GAP, ROW_GAP, SECTION_GAP } from "./settingRows";
import { useDeviceSignIns } from "./useDeviceSignIns";

/**
 * Settings -> Intelligence, grouped by computer (design skill
 * `components/devices/SignInOnAMac`; docs/helper.md, "Its own sign-ins"):
 * under this computer's own list, one group per computer that runs work,
 * drawn by the same account group (`AccountGroup`), with its own sign-ins,
 * the allowance it read, and an "Add account" foot whose chips start the
 * sign-in there. The flow runs on that computer and is drawn here, under the
 * row or foot that started it; what the captain types goes to that computer
 * once and this window keeps it only while the box shows it.
 *
 * A computer that controls the first mate draws it the same way, for that
 * first mate's computers (docs/view.md, "Settings on a view").
 */

const LINE_STYLE = { fontSize: "var(--text-sm)", color: "var(--fg-2)" } as const;
const MONO_NOTE_STYLE = {
  fontFamily: "var(--font-mono)",
  fontSize: "var(--text-xs)",
  color: "var(--fg-3)",
} as const;

/** Under a computer's label while it is not in reach: out of reach, or connecting while its connection is being made. */
export function OutOfReachNote({ device }: { device: DeviceSignIns }) {
  const note = awayNote(device);
  if (note === null) return null;
  return (
    <div
      style={{ ...MONO_NOTE_STYLE, marginBottom: "var(--space-2)" }}
      data-device-out-of-reach={device.reach === "connecting" ? "connecting" : ""}
    >
      {note}
    </div>
  );
}

/** Where a computer stands for a sign-in landed on its group: a home too old to carry one reads older. */
function reachOf(device: DeviceSignIns): ArrivalReach {
  if (!device.flows) return "older";
  if (device.reach === "in-reach") return "in-reach";
  return device.reach === "connecting" ? "connecting" : "away";
}

/** One computer's own accounts, carried to it through the home (`AccountActions`). */
function computerActions(
  device: DeviceSignIns,
  flowOf: (flow: SignInView) => DeviceSignInFlow | undefined,
  useOnProjects: readonly (UseOnProject & { archived: boolean })[],
): AccountActions {
  const { deviceId } = device;
  const stop = (flow: SignInView) => {
    const own = flowOf(flow);
    if (own) void window.infinitary.auth.cancel(own.signInId).catch(() => {});
  };
  return {
    signIn: (account, options) =>
      window.infinitary.accounts.signIn(account.id, { ...options, deviceId }),
    add: (provider, type) => window.infinitary.accounts.add(provider.id, type, { deviceId }),
    answer: (flow, value) => {
      const own = flowOf(flow);
      if (!own?.prompt) return;
      void window.infinitary.auth
        .replyPrompt(own.prompt.promptId, value, own.signInId)
        .catch(() => {});
    },
    cancel: stop,
    close: stop,
    newCode: (flow) =>
      flow.accountId
        ? window.infinitary.accounts.signIn(flow.accountId, { deviceId })
        : window.infinitary.accounts.add(flow.providerId, "oauth", { deviceId }),
    rename: (account, label) => window.infinitary.accounts.rename(account.id, label, deviceId),
    setEnabled: (account, enabled) =>
      window.infinitary.accounts.setEnabled(account.id, enabled, deviceId),
    pin: (account: AccountView) =>
      window.infinitary.accounts.pin(
        account.providerId,
        account.pinned ? null : account.id,
        deviceId,
      ),
    keepGoing: (account) =>
      window.infinitary.accounts.keepGoing(account.id, !account.keepGoingOnCredits, deviceId),
    remove: (account) => window.infinitary.accounts.remove(account.id, deviceId),
    savedReset: (account) => applySavedReset(deviceId, account.id),
    savedResets: (account) =>
      applyAutoResets(deviceId, account.id, account.useSavedResets !== true),
    offerUseOn: (account) => ({
      projects: choicesForUseOn(useOnProjects, account.useOn),
      onSave: (projects) => window.infinitary.accounts.setUseOn(account.id, projects, deviceId),
      ...(device.useOn ? {} : { off: m.settingsDevicesSignInsKeepGoingUpdate() }),
    }),
    checkReader: (command) => window.infinitary.accounts.checkAllowanceReader(command, deviceId),
    saveReader: (account, command) =>
      window.infinitary.accounts.setAllowanceReader(account.id, command, deviceId),
  };
}

/** The computer groups, below this computer's own list; nothing while there are none. */
export function ComputerAccountGroups({
  onGroups,
}: {
  /** Whether any group draws, so this computer's list takes its own label. */
  onGroups?: (any: boolean) => void;
}) {
  const home = useFirstMatePlace();
  const groups = useDeviceSignIns();
  const useOnProjects = useUseOnProjects();
  // The home's own connections, read only while a computer has a connection approved from one of them.
  const homeDefinitions = useHomeCustomDefinitions(
    groups.some((device) => device.signIns?.custom?.some((view) => view.home)),
  );
  const [customFor, setCustomFor] = useState<string | null>(null);

  useEffect(() => {
    onGroups?.(groups.length > 0);
  }, [groups.length, onGroups]);

  // A card's Use a saved reset lands here with that computer's account (`accountId@deviceId`).
  const pendingUse = useShellStore((s) => s.pendingUseSavedReset);
  useEffect(() => {
    const at = pendingUse?.lastIndexOf("@") ?? -1;
    if (!pendingUse || at <= 0) return;
    const deviceId = pendingUse.slice(at + 1);
    const device = groups.find((entry) => entry.deviceId === deviceId);
    if (!device) return;
    useShellStore.getState().clearPendingUseSavedReset();
    // One that cannot start (an older or unreachable computer) ends under the row, saying why.
    if (device.flows) applySavedReset(deviceId, pendingUse.slice(0, at));
  }, [pendingUse, groups]);

  // A run-out card's Use saved resets on their own lands here with that computer's account.
  const pendingAuto = useShellStore((s) => s.pendingUseSavedResets);
  useEffect(() => {
    const at = pendingAuto?.lastIndexOf("@") ?? -1;
    if (!pendingAuto || at <= 0) return;
    const deviceId = pendingAuto.slice(at + 1);
    const device = groups.find((entry) => entry.deviceId === deviceId);
    if (!device) return;
    useShellStore.getState().clearPendingUseSavedResets();
    if (device.reach === "in-reach" && device.autoSavedResets && device.flows)
      applyAutoResets(deviceId, pendingAuto.slice(0, at), true);
  }, [pendingAuto, groups]);

  // A card's sign-in for a computer that has not reported yet waits above its group, which takes it once it does.
  const arrival = useShellStore((s) => s.accountArrival);

  if (groups.length === 0) return null;
  const now = Date.now();
  return (
    <>
      {groups.map((device) => {
        const place = wordedPlace(signInPlace(device));
        // A saved reset's use runs beside a sign-in there, each under its own account's row.
        const own = device.flows?.filter((entry) => entry.target === "account") ?? [];
        const drawn = own.flatMap((flow) => {
          const step = computerFlow(flow, now);
          return step ? [{ step, flow }] : [];
        });
        const flowOf = (step: SignInView) =>
          drawn.find((entry) => entry.step.key === step.key)?.flow;
        const busy = own.find((entry) => !entry.ended);
        const accounts = device.signIns?.accounts ?? [];
        const providers = device.signIns?.providers ?? [];
        const placeWords = { who: place.who, on: place.where };
        const customClient = deviceCustomClient(device.deviceId);
        const quotaRow = (account: AccountView) =>
          device.signIns?.quota?.providers.find((row) => row.accountId === account.id);
        const customAccount = (accountId: string | undefined) => {
          const account = device.signIns?.accounts?.find((entry) => entry.id === accountId);
          const row = account && quotaRow(account);
          return { ...(account ? { account } : {}), ...(row ? { quotaRow: row } : {}) };
        };
        const update = m.settingsDevicesSignInsKeepGoingUpdate();
        const custom = device.signIns?.custom ?? [];
        const listedAccounts = accounts.filter(
          (account) => !isCustomApiProvider(account.providerId),
        );
        return (
          <section
            key={device.deviceId}
            data-device-sign-ins={device.deviceId}
            style={{ marginTop: SECTION_GAP }}
          >
            <div style={LABEL_STYLE}>{place.label}</div>
            <div style={{ ...LINE_STYLE, margin: `${LABEL_GAP} 0 ${ROW_GAP}` }}>
              {DEVICE_SIGN_INS_WORDS.own(place.where)}
            </div>
            {device.signIns ? (
              <OutOfReachNote device={device} />
            ) : (
              <DeviceSignInWait device={device} line={deviceSignInWaitLine(device, home.this)} />
            )}
            {!device.signIns && arrival?.group === device.deviceId && (
              <ArrivalWait
                reach={reachOf(device) === "in-reach" ? "connecting" : reachOf(device)}
                who={place.who}
                land
                onCancel={() => useShellStore.getState().clearAccountArrival()}
              />
            )}
            {device.signIns || drawn.length > 0 ? (
              <AccountGroup
                group={device.deviceId}
                accounts={accounts}
                providers={providers}
                quotaRow={quotaRow}
                flows={drawn.map((entry) => entry.step)}
                busyProviderId={busy ? busy.providerId : null}
                actions={computerActions(device, flowOf, useOnProjects)}
                place={{ ...place, onThisMac: device.onThisMac }}
                reach={reachOf(device)}
                off={{
                  ...(device.flows ? {} : { signIn: REMOTE_SIGN_IN_UPDATE_NOTE }),
                  ...(device.accountSettings ? {} : { settings: update }),
                  ...(device.keepGoing ? {} : { keepGoing: update }),
                  ...(device.savedReset && device.flows ? {} : { savedReset: update }),
                  ...(device.autoSavedResets && device.flows ? {} : { autoResets: update }),
                  ...(device.allowanceReader ? {} : { reader: update }),
                }}
                {...(device.signIns
                  ? {
                      foot: {
                        providers: device.reach === "in-reach" ? providers : [],
                        ...(device.flows ? {} : { signInOff: REMOTE_SIGN_IN_UPDATE_NOTE }),
                        place: "there" as const,
                        ...(device.reach === "in-reach"
                          ? {
                              custom: device.customApi
                                ? { onOpen: () => setCustomFor(device.deviceId) }
                                : { note: CONNECT_CHIP_NOTES.updateThere },
                            }
                          : {}),
                      },
                    }
                  : {})}
              >
                {custom.map((view) => (
                  <ComputerCustomConnection
                    key={view.accountId}
                    view={view}
                    {...customAccount(view.accountId)}
                    views={custom}
                    {...(view.home && homeDefinitions.has(view.home.name)
                      ? { homeDefinition: homeDefinitions.get(view.home.name) }
                      : {})}
                    client={customClient}
                    place={placeWords}
                    onDisconnect={(accountId) =>
                      window.infinitary.accounts.remove(accountId, device.deviceId)
                    }
                    onSetEnabled={(accountId, enabled) =>
                      window.infinitary.accounts.setEnabled(accountId, enabled, device.deviceId)
                    }
                    useOn={{
                      current: customAccount(view.accountId).account?.useOn,
                      offer: {
                        projects: choicesForUseOn(
                          useOnProjects,
                          customAccount(view.accountId).account?.useOn,
                        ),
                        onSave: (projects) =>
                          window.infinitary.accounts.setUseOn(
                            view.accountId ?? "",
                            projects,
                            device.deviceId,
                          ),
                        ...(device.useOn ? {} : { off: update }),
                      },
                    }}
                    {...(device.accountSettings ? {} : { pauseOff: update })}
                  />
                ))}
                {device.signIns && listedAccounts.length === 0 && custom.length === 0 && (
                  <div
                    className="fm-subs-row"
                    data-device-no-sign-ins=""
                    style={{
                      display: "block",
                      minHeight: 0,
                      color: "var(--fg-3)",
                      fontSize: "var(--text-sm)",
                    }}
                  >
                    {DEVICE_SIGN_INS_WORDS.none}
                  </div>
                )}
              </AccountGroup>
            ) : null}
            {device.signIns && !device.flows && <SignInNeedsUpdate />}
            {customFor === device.deviceId && (
              <CustomApiDialog
                label={m.settingsDevicesSignInsCustomApi({ where: place.where })}
                onClose={() => setCustomFor(null)}
              >
                <CustomApiForm
                  client={customClient}
                  place={placeWords}
                  onClose={() => setCustomFor(null)}
                />
              </CustomApiDialog>
            )}
          </section>
        );
      })}
    </>
  );
}

/** A newer view does not fall back to reconstructing steps from an older home. */
export function SignInNeedsUpdate() {
  return (
    <p style={{ ...LINE_STYLE, paddingInline: "var(--space-4)" }}>{REMOTE_SIGN_IN_UPDATE_NOTE}</p>
  );
}

/**
 * Uses one saved reset of that computer's own account there
 * (docs/codex-client.md). Codex there signs in on the row first when it
 * must; a refusal stays under the row as the flow's end, and the feed says
 * what it came to.
 */
function applySavedReset(deviceId: string, accountId: string): void {
  void window.infinitary.accounts
    .redeemSavedReset(accountId, { deviceId, signIn: true })
    .catch(() => {});
}

/**
 * Turns that computer's own account's Use saved resets on their own on or
 * off there (docs/quota.md). Turning it on lets Codex there sign in on the
 * row first when it must; a refusal stays under the row as the flow's end.
 */
function applyAutoResets(deviceId: string, accountId: string, on: boolean): void {
  void window.infinitary.accounts
    .setUseSavedResets(accountId, on, { deviceId, ...(on ? { signIn: true } : {}) })
    .catch(() => {});
}
