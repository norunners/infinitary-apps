import { approvesSecretUses, type DeviceView, isControllingComputer } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { saidLine } from "@shared/i18n/said";
import type { HomeDevices } from "../devices/homeDevices";
import type { CoreEventSink } from "../events";
import type { HostCapabilities } from "../host";
import type { AppPaths } from "../paths";
import type { PlacedSessions } from "../placed/placedSessions";
import { SECRET_APPROVER_FROM_CONTROLLER, SIGNED_SECRET_REMOVALS } from "./fromAWindow";
import { hostSecretsInstall, startSecrets } from "./wiring";

type SecretsOptions = Parameters<typeof startSecrets>[0];

/**
 * The home's Secrets (docs/secrets.md), built once the crew it raises cards
 * through holds the stack, with which paired devices may approve a use.
 */
export function startHomeSecrets({
  host,
  paths,
  placed,
  beforeAct,
  supervisor,
  tasks,
  emit,
  homeName,
  deviceById,
  workDevices,
  devices,
  broadcastEvent,
}: {
  host: Pick<HostCapabilities, "secrets" | "app">;
  paths: Pick<AppPaths, "userData" | "worktreesDir">;
  placed: Pick<PlacedSessions, "copyFolder">;
  beforeAct: SecretsOptions["beforeUse"];
  supervisor: SecretsOptions["supervisor"];
  tasks: SecretsOptions["tasks"];
  emit: CoreEventSink;
  homeName: () => string;
  deviceById: (id: string) => DeviceView | undefined;
  workDevices: HomeDevices["work"];
  devices: HomeDevices["pairing"];
  broadcastEvent: (event: FmEvent) => void;
}) {
  const { secrets, secretBrings } = startSecrets({
    host: host.secrets,
    install: hostSecretsInstall(host.app),
    userData: paths.userData,
    worktreesDir: paths.worktreesDir,
    placedCopyFolder: (computer, task) => placed.copyFolder(computer, task),
    beforeUse: beforeAct,
    supervisor,
    tasks,
    emit,
    homeName,
    computerName: (device) => deviceById(device)?.name,
    approvingMac: (id) =>
      workDevices.viewSupports(id, SIGNED_SECRET_REMOVALS) &&
      devices
        .list()
        .some(
          (device) =>
            device.id === id && (device.system === "macos" || device.system === "windows"),
        ),
    approves: (id) => {
      const device = devices.list().find((listed) => listed.id === id);
      return !device || approvesSecretUses(device);
    },
    // Never a phone or a computer that only runs work (docs/secrets.md, "Setting up from a computer that controls it").
    controller: (id) =>
      workDevices.viewSupports(id, SECRET_APPROVER_FROM_CONTROLLER) &&
      devices.list().some((device) => device.id === id && isControllingComputer(device)),
    note: (line) => broadcastEvent({ type: "firstmate_note", ...saidLine(line), tone: "info" }),
  });
  workDevices.onViewDevice(() => emit("inf:secrets:changed", {}));
  return { secrets, secretBrings };
}
