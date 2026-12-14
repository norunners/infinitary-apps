import { COMPUTER } from "@shared/deviceNames";
import { ownComputerName } from "../devices/computerName";
import type { CoreEventSink } from "../events";
import type { HostCapabilities } from "../host";
import { createLocalYes, type LocalYes } from "./localYes";
import { localYesNotices } from "./localYesNotices";
import type { ManagedPolicyOwner } from "./managedPolicy";

/**
 * The yes at this computer (docs/managed-policy.md, "A yes on this
 * computer"): a window or phone controlling this first mate waits for its
 * person while this computer's own policy asks; only this run writes it.
 */
export function startLocalYes(options: {
  paths: { userData: string };
  host: HostCapabilities;
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">;
  /** The paired devices, which name this computer once they know it; read late, as they start after the yes. */
  devices: () => { names: { own(): string | undefined } };
  emit: CoreEventSink;
}): { localYes: LocalYes; stop: () => void } {
  const { host, policy, emit } = options;
  let ownName: string = COMPUTER.One;
  void ownComputerName({ packaged: host.app.packaged, env: process.env })
    .then((named) => {
      ownName = named;
    })
    .catch(() => undefined);
  const localYes = createLocalYes({
    folder: options.paths.userData,
    required: () => policy.current().effective.requireLocalApproval === true,
    computer: () => options.devices().names.own() ?? ownName,
  });
  const stopPolicy = policy.subscribe(() => localYes.policyChanged());
  // Its notification asks the person here too, with Allow and Not now, where the host draws one.
  const stopNotices = host.notifications.ask
    ? localYes.addAsker(localYesNotices(localYes, host.notifications.ask))
    : undefined;
  // This computer's window shows its asks; a view never shows another computer's (`VIEW_PUSHES`).
  const stopPush = localYes.subscribe(() => emit("inf:local-yes", localYes.state()));
  return {
    localYes,
    stop: () => {
      stopPolicy();
      stopNotices?.();
      stopPush();
      localYes.stop();
    },
  };
}
