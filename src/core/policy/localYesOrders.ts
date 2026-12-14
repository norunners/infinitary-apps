import { FILE_ORDER_CHANNELS } from "@shared/files";
import type { LocalYesKind, LocalYesVersions } from "@shared/localYes";
import {
  WORK_DOWNLOAD_ORDER,
  WORK_PACKAGE_ORDER,
  WORK_SOURCE_ORDER,
  WORK_UPDATE_ORDER,
} from "@shared/workUpdate";
import { type LocalYes, LocalYesRefusal } from "./localYes";

/**
 * Which of a home's orders wait for a yes at a computer that runs work
 * (docs/managed-policy.md, "A yes on this computer"), and as what: opening a
 * conversation and giving it words, every file order but letting a copy go,
 * and each way of replacing Infinitary there. Every other order runs as it
 * did: what it does stays on this computer or only reads its state.
 */
export const LOCAL_YES_ORDERS: Readonly<Record<string, LocalYesKind>> = {
  "inf:session:open": "session",
  "inf:session:prompt": "session",
  "inf:session:steer": "session",
  ...Object.fromEntries(
    FILE_ORDER_CHANNELS.filter((channel) => channel !== "inf:files:release").map((channel) => [
      channel,
      "files" as const,
    ]),
  ),
  [WORK_UPDATE_ORDER]: "update",
  [WORK_DOWNLOAD_ORDER]: "update",
  [WORK_SOURCE_ORDER]: "update",
  [WORK_PACKAGE_ORDER]: "update",
};

export function localYesKindOf(channel: string): LocalYesKind | null {
  return Object.hasOwn(LOCAL_YES_ORDERS, channel) ? (LOCAL_YES_ORDERS[channel] ?? null) : null;
}

/**
 * Holds a home's order to the yes at this computer: returns when it may run,
 * and throws `LocalYesRefusal` when it waits or was refused, so its answer
 * carries the typed refusal back (`local-yes`). An update names this
 * computer's version and the home's.
 */
export function gateHomeOrder(
  yes: LocalYes,
  channel: string,
  home: { deviceId: string; name: string; versions: LocalYesVersions },
): void {
  const kind = localYesKindOf(channel);
  if (!kind) return;
  const verdict = yes.gate({
    deviceId: home.deviceId,
    device: home.name,
    kind,
    ...(kind === "update" ? { versions: home.versions } : {}),
  });
  if (!verdict.allowed) throw new LocalYesRefusal(verdict.refusal);
}
