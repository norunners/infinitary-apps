import { HERE } from "@shared/deviceNames";
import { firewallWords, type HomeFirewall } from "@shared/devices";
import { type HomeDialWhy, homeMoveText } from "@shared/homeMove";
import { formatList, formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { isTailscaleDialTarget } from "@shared/tailscale";
import type { ReachResult, ReachWhy } from "./reach";

/** A size as the Ready list writes it: gigabytes of 1024 cubed bytes to one place, megabytes below one. */
function size(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1)
    return `${formatNumber(gb, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} GB`;
  return `${formatNumber(Math.max(1, Math.round(bytes / 1024 ** 2)))} MB`;
}

function spaceFigures(free: number, needs: number) {
  return { free: size(free), needs: size(needs), short: size(needs - free) };
}

function list(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function reachWhy(name: string, why: ReachWhy): string {
  switch (why.kind) {
    case "no-answer":
      return m.devicesMoveReachNoAnswer();
    case "refused":
      return m.devicesMoveReachRefused();
    case "other-key":
      return m.devicesMoveReachOtherKey();
    case "listen":
      return why.failure === "not-here"
        ? m.devicesMoveReachNotHere({ computer: name })
        : why.failure === "in-use"
          ? m.devicesMoveReachInUse({ computer: name })
          : m.devicesMoveReachFailed({ computer: name });
  }
}

/** The firewall's two lines, as Devices says them of a computer the first mate started on (`homeConnectLines`), and its command. */
function reachFirewall(name: string, firewall: HomeFirewall): { lines: string; way: string } {
  const said = firewallWords(firewall);
  return { lines: `${m.devicesHomeFirewall({ computer: name })} ${said.lines[1]}`, way: said.way };
}

/**
 * The Ready list's line when the destination answered at none of its
 * addresses (docs/devices.md, "The Ready list"): what it means, then what to
 * allow on this Mac when macOS kept this app off the local network, then the
 * firewall that may keep devices out when it reported one; each address with
 * why, and the firewall's command, go beside it in mono.
 */
function reachNone(name: string, reach: Omit<ReachResult, "answered">) {
  const firewall = reach.firewall ? reachFirewall(name, reach.firewall) : null;
  return {
    text: homeMoveText(
      [
        m.devicesMoveReachNone({ computer: name }),
        ...(reach.localNetworkRefused ? [m.devicesMoveReachLocalNetwork({ computer: name })] : []),
        ...(firewall ? [firewall.lines] : []),
      ].join(" "),
    ),
    tried: reach.tried.map(({ address, why }) => ({ address, why: reachWhy(name, why) })),
    ...(firewall ? { way: firewall.way } : {}),
  };
}

/**
 * The same words in one line, as a move that fails before the stop says
 * them: the firewall and its command before the addresses, so a line cut to
 * what a window reads loses addresses, never the command.
 */
function reachNoneSaid(name: string, reach: Omit<ReachResult, "answered">): string {
  const said = reachNone(name, reach);
  return [
    said.text,
    ...(said.way ? [said.way] : []),
    ...said.tried.map(({ address, why }) => m.devicesMoveReachAt({ address, why })),
  ].join(" ");
}

/** A device's line when it reached none of the destination's addresses, each address with why beside it. */
function deviceReachNone(
  device: string,
  name: string,
  tried: readonly { address: string; why: HomeDialWhy }[],
) {
  return {
    text: homeMoveText(m.devicesMoveReachDeviceNone({ device, computer: name })),
    tried: tried.map(({ address, why }) => ({ address, why: reachWhy(name, { kind: why }) })),
  };
}

/**
 * What moving the first mate says (docs/devices.md, "Moving the first
 * mate", "The Ready list"): each line of the Ready list, and each step of
 * the move as Settings -> Devices shows it.
 */
export const HOME_MOVE_WORDS = {
  notWork: (name: string) =>
    `${name} does not run work for your first mate, so your first mate cannot move there. Add it as a computer that runs work first.`,
  outOfReach: (name: string) =>
    `${name} is out of reach or runs an older Infinitary that cannot take your first mate. Open Infinitary there and update it.`,
  alreadyMoving: "Your first mate is already moving.",
  notMoving: "Your first mate is not moving.",
  version: (name: string, there: string | null, here: string | null) =>
    `${name} runs Infinitary ${there ?? "of an unknown version"} and ${HERE.this} runs ${here ?? "an unknown version"}. Update both to the same version first.`,
  firstMateThere: (name: string) =>
    `A first mate of its own already runs on ${name}. Quit Infinitary there first, or open it there as a window of this one.`,
  noBackground: (name: string) =>
    `${name} cannot start your first mate in the background. Open Infinitary there once and try again.`,
  noAddresses: (name: string) =>
    `${name} has no network address your other devices could reach it at.`,
  /** The destination answered at none of its addresses: the Ready list's line, and its tried addresses and firewall command. */
  reachNone,
  /** The same, said in one line by a move that fails before the stop. */
  reachNoneSaid,
  /**
   * The destination answered with its key: the Ready list's note naming the
   * address devices try first after the move, and whether it answered over Tailscale.
   */
  reached: (name: string, address: string) =>
    isTailscaleDialTarget(address)
      ? m.devicesMoveReachedTailscale({ computer: name, address })
      : m.devicesMoveReached({ computer: name, address }),
  givenAddressFailed: (name: string, address: string, result?: string) =>
    result === "other-key"
      ? m.settingsControllingReachOtherKey({ name, address })
      : m.settingsControllingReachNoAnswer({ address }),
  /** Your other devices that reached the destination, as their rows name them. */
  devicesReached: (name: string, devices: readonly string[]) =>
    homeMoveText(m.devicesMoveReachDevices({ devices: formatList(devices), computer: name })),
  /** A device that reached none of its addresses: the line, and each address with why. */
  deviceReachNone,
  /** Your other devices not checked: not connected now, a phone, or an older Infinitary. */
  devicesUnchecked: (name: string, devices: readonly string[]) =>
    homeMoveText(m.devicesMoveReachUnchecked({ devices: formatList(devices), computer: name })),
  space: (name: string, free: number, needs: number) =>
    m.devicesMoveSpace({ computer: name, ...spaceFigures(free, needs) }),
  /** `name` is this computer's own, which stages the move. */
  spaceHere: (name: string, free: number, needs: number) =>
    m.devicesMoveSpaceHere({ computer: name, ...spaceFigures(free, needs) }),
  /** The destination stopped answering while each started task was read against it. */
  stoppedAnswering: (name: string) => m.devicesMoveStoppedAnswering({ computer: name }),
  /** The destination went out of reach before the stop: the copy waits for it (docs/devices.md, "Out of reach before the stop"). */
  waitingInCopy: (name: string) => m.devicesMoveWaitingInCopy({ computer: name }),
  lookStarted: (name: string) => m.devicesMoveLookStarted({ computer: name }),
  lookRoom: (name: string) => m.devicesMoveLookRoom({ computer: name }),
  lookOff: () => m.devicesMoveLookOff(),
  /** `refusal` is the task's own reason it cannot move, which names it. */
  taskStays: (refusal: string) =>
    `${refusal} Let it finish or stop it before moving your first mate.`,
  tasksMoveFirst: (count: number, name: string) =>
    `${count === 1 ? "One started task moves" : `${count} started tasks move`} to ${name} first, keeping ${count === 1 ? "its" : "their"} key, branch, files and record.`,
  ownRecord: (name: string) =>
    `${name} keeps a first mate's record of its own. The move sets it aside there and deletes nothing.`,
  signInAgain: (name: string, signIns: readonly string[]) =>
    `You sign in to ${list(signIns)} again on ${name}. The move copies no sign-in, and your first mate there asks you for each one.`,
  destinationSsh: (computer: string) => m.devicesMoveDestinationSsh({ computer }),
  overSsh: (computer: string, name: string) =>
    `${computer} reaches your first mate only through ${HERE.this}'s SSH connection, so it is out of reach once your first mate runs on ${name}. Add it again from there after the move.`,
  secrets: (name: string) =>
    `Your Secrets stay on ${HERE.this}, sealed by its own keychain. Add them again on ${name} after the move.`,
  secretsGo: (name: string) =>
    `Your Secrets go along, sealed with ${name}'s own lock. Saved choices and approving devices start empty there, as after a restore.`,
  /**
   * Secrets sealed for the move once the captain confirms here, and what
   * goes along of who may approve a use (docs/devices.md, "Secrets in a
   * move" and "Approving devices in a move").
   */
  secretsMove: (name: string, own: boolean, approvers: "devices" | "here") =>
    own
      ? m.settingsDevicesMoveSecretsGoOwn({ device: name })
      : approvers === "here"
        ? m.settingsDevicesMoveSecretsGoApproversHere({ device: name })
        : m.settingsDevicesMoveSecretsGoApprovers({ device: name }),
  get secretsRefused() {
    return m.settingsDevicesMoveSecretsRefused();
  },
  /** What this computer's own confirmation dialog says before the Secrets go. */
  secretsReason: (name: string) => m.secretsMoveReasonApprovers({ device: name }),
  startedSecretsStay: (name: string) => m.settingsDevicesMoveStartedSecretsStay({ device: name }),
  movedSecretsStayed: (name: string) => m.settingsDevicesMoveMovedSecretsStayed({ device: name }),
  movedSecretsWent: (name: string) => m.settingsDevicesMoveMovedSecretsWent({ device: name }),
  /** Why the Secrets stay, when the Ready list cannot send them along. */
  secretsStay: (name: string, why: "older" | "no-lock" | "closed" | "no-confirm") =>
    why === "older"
      ? m.settingsDevicesMoveSecretsStayOlder({ device: name })
      : why === "no-lock"
        ? m.settingsDevicesMoveSecretsStayNoLock({ device: name })
        : why === "closed"
          ? m.settingsDevicesMoveSecretsStayClosed()
          : m.settingsDevicesMoveSecretsStayNoConfirm({ device: name }),
  integrations: (name: string, kinds: readonly string[]) =>
    `${list(kinds)} ${kinds.length === 1 ? "is" : "are"} signed in on ${HERE.this} only. Connect ${kinds.length === 1 ? "it" : "them"} again on ${name} after the move.`,
  /** A path longer than the line has room for keeps its end, which names the program. */
  programMissing: (server: string, program: string, computer: string) =>
    m.devicesMoveProgramMissing({
      server,
      program: program.length > 300 ? `…${program.slice(-299)}` : program,
      computer,
    }),
  uncommitted: (path: string) =>
    `${path} has changes that are not committed. The move carries every commit and branch, and leaves these changes in the folder here.`,
  dictation: (name: string) =>
    `Dictation stays off in ${HERE.this}'s window once your first mate runs on ${name}. Dictate from ${name}'s own window.`,
  started: (name: string) => `Moving your first mate to ${name}.`,
  cancelling: "Cancelling the move.",
  cancelled: "The move was cancelled. Your first mate stays here.",
  tooLate: (name: string) =>
    `Your first mate has already stopped to move to ${name}, so the move can no longer be cancelled.`,
  /**
   * Started tasks moving first: how many of those asked have moved, said in
   * words so it never reads as the move's own step number.
   */
  tasks: (done: number, total: number, name: string) =>
    total === 1
      ? m.devicesMoveTask({ computer: name })
      : m.devicesMoveTasks({
          computer: name,
          done: formatNumber(done),
          total: formatNumber(total),
        }),
  /** `index` counts from 1: the project being bundled and sent now. */
  projects: (index: number, count: number, name: string) =>
    count === 1
      ? m.devicesMoveProject({ computer: name })
      : m.devicesMoveProjects({
          computer: name,
          index: formatNumber(index),
          count: formatNumber(count),
        }),
  /** The record's walk into the move's list, with the files found so far once it has a count to say. */
  listing: (name: string, found?: number) =>
    found === undefined
      ? m.devicesMoveListing({ computer: name })
      : m.devicesMoveListed({ computer: name, count: formatNumber(found) }),
  copying: (name: string) => `Copying your first mate's record to ${name}.`,
  stopping: "Your first mate stopped for the last copy.",
  holding: (name: string) => `Your first mate is moving to ${name}. Try again once it has.`,
  arriving: (name: string) => `Starting your first mate on ${name}.`,
  moved: (name: string) => `Your first mate now runs on ${name}.`,
  failed: (name: string, why: string) =>
    `Your first mate could not move to ${name}, and stays here. ${why}`,
  waitingFor: (name: string) =>
    `Waiting for ${name} to answer. Your first mate starts again on one computer only, once ${name} says where it is.`,
  notDropped: (name: string, why: string) =>
    `${name} has not dropped the move yet, so your first mate stays stopped here and asks again. ${why}`,
  stillAsking: (name: string) =>
    `${HERE.This} is still asking ${name}. Your first mate can start here again only once ${name} has been out of reach for a while.`,
  startedHere: (name: string) =>
    `Your first mate starts here again. If ${name} comes back running it too, your devices stay with ${HERE.this} and refuse ${name}.`,
  notStarted: (name: string) => `${name} could not start your first mate.`,
  taskStopped: (handle: string) =>
    `The move of ${handle} stopped before it reached the other computer.`,
  failedAfterStop: (name: string, why: string) =>
    `Your first mate could not move to ${name}. It starts again here with nothing lost. ${why}`,
};
