import { z } from "zod";
import { englishOf, type Said, type SaidPart, said, wordSaid } from "./i18n/said";

/**
 * Restart (docs/devices.md, "Restarting"): what Settings → Devices and the
 * first mate's `device-restart` get back from `inf:devices:restart`, as
 * typed data. `restarted` once it was asked to restart there, with `back`
 * when it said hello again within the wait; `letGo` when Restart later let
 * it go while its work was being saved, with nothing restarted; `refused`
 * with why and its two lines, which the feed said too.
 */
export const DEVICE_RESTART_REFUSALS = [
  /** Neither its connection nor this computer's SSH reaches it. */
  "out-of-reach",
  /** It runs an Infinitary without the restart, which updating starts again anyway. */
  "update-instead",
  /** Nobody is logged in there as the user its work runs as, so nothing could start it. */
  "not-logged-in",
  /** An update, a move, a removal or another restart settles it now. */
  "busy",
  /** It left for another first mate. */
  "other-firstmate",
  /** It was reached and the restart did not happen: its service manager refused, or the answer was lost. */
  "failed",
] as const;
export type DeviceRestartRefusal = (typeof DEVICE_RESTART_REFUSALS)[number];

export const deviceRestartResultSchema = z.union([
  z.strictObject({ restarted: z.literal(true), back: z.boolean() }),
  z.strictObject({ letGo: z.literal(true) }),
  z.strictObject({
    refused: z.enum(DEVICE_RESTART_REFUSALS),
    lines: z.tuple([z.string().max(400), z.string().max(400)]),
  }),
]);
export type DeviceRestartResult = z.infer<typeof deviceRestartResultSchema>;

/** How a restart reaches a computer: over this computer's SSH, or by an order over its connection. */
export type DeviceRestartRoute = "ssh" | "connection";

/** A refusal's two lines as saved facts, naming the computer, for the feed (docs/i18n.md, "Saved facts"). */
export function restartRefusalSaid(
  refusal: DeviceRestartRefusal,
  device: string | SaidPart,
): [Said, Said] {
  switch (refusal) {
    case "out-of-reach":
      return [said("devicesRestartOutOfReach", { device }), said("devicesRestartOutOfReachNext")];
    case "update-instead":
      return [
        said("devicesRestartUpdateInstead", { device }),
        said("devicesRestartUpdateInsteadNext"),
      ];
    case "not-logged-in":
      return [said("devicesRestartNotLoggedIn", { device }), said("devicesRestartNotLoggedInNext")];
    case "busy":
      return [said("devicesRestartBusy", { device }), said("devicesRestartBusyNext")];
    case "other-firstmate":
      return [
        said("devicesRestartOtherFirstmate", { device }),
        said("devicesRestartOtherFirstmateNext"),
      ];
    case "failed":
      return [said("devicesRestartFailed", { device }), said("devicesRestartFailedNext")];
  }
}

/** A refusal's two lines in the reader's language, naming the computer. */
export function restartRefusalLines(
  refusal: DeviceRestartRefusal,
  device: string | SaidPart,
): [string, string] {
  const [first, next] = restartRefusalSaid(refusal, device);
  const word = (fact: Said) => wordSaid(fact) ?? englishOf(fact);
  return [word(first), word(next)];
}
