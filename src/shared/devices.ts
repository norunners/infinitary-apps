import { z } from "zod";
import { appFollowReportSchema } from "./appFollow";
import { shortCommit } from "./buildIdentity";
import {
  abilityGrantSchema,
  type DeviceAbilities,
  deviceAbilitiesSchema,
  deviceAbilitySchema,
  kindHasControl,
  kindHasWork,
} from "./deviceAbilities";
import { COMPUTER, HERE, isPhoneSystem } from "./deviceNames";
import { dialAddressSchema, splitDialAddress } from "./dialAddress";
import { inLanguage } from "./i18n/current.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import * as m from "./i18n/messages.generated.ts";
import { phoneTailscaleSchema } from "./tailscale";
import { updateLetGoSchema, updateWorkSchema } from "./update";
import { deviceWorkSetupSchema } from "./workSetup";

export { deviceJoinedLine } from "./deviceJoined";
export { dialAddressSchema, splitDialAddress, typedDialAddress } from "./dialAddress";

/**
 * Devices and pairing (docs/devices.md): what a device is, the link that
 * pairs one, and the grant a device keeps afterwards. The home writes the
 * list (`src/core/devices/pairing.ts`); a device reads a link and dials with
 * its grant (`src/core/devices/dial.ts`). Both read these shapes, so a link
 * one side writes is the link the other parses.
 */

/**
 * What a device is, set at the home and never by the device
 * (docs/devices.md, "The shape"): `mac` is another Mac, which can control
 * this Firstmate while Firstmate is open there and can run work; `work`
 * runs work only - another macOS user on this Mac, or another Mac added
 * before a Mac could do both; `view` only controls - a Mac that joined with
 * a link before then, or a second app on this Mac. A device keeps its kind
 * until it is added again.
 */
export const deviceKindSchema = z.enum(["mac", "work", "view"]);
export type DeviceKind = z.infer<typeof deviceKindSchema>;

/** Whether a device of this kind may control this Firstmate. */
export function deviceControls(kind: DeviceKind): boolean {
  return kindHasControl(kind);
}

/**
 * Whether a device of this kind has the background part that runs work:
 * what updating, restarting, sign-ins, kept files and keeping a copy read.
 * Whether the first mate may give it a task is `deviceTakesWork`.
 */
export function deviceRunsWork(kind: DeviceKind): boolean {
  return kindHasWork(kind);
}

/**
 * Whether the first mate may place a new task on a device (docs/devices.md,
 * "What a computer can do"): it has the background part and its Can take
 * work is on. A row with no switches, from a home before them, reads on.
 */
export function deviceTakesWork(device: {
  kind: DeviceKind;
  abilities?: DeviceAbilities | undefined;
}): boolean {
  return deviceRunsWork(device.kind) && device.abilities?.work.on !== false;
}

/**
 * Whether a computer can build Infinitary from its home's source
 * (docs/devices.md, "Matching the home's build"): a Mac, or one that never
 * said its system; never a Linux computer or a Windows PC.
 */
export function buildsSourceThere(system: DeviceSystem | undefined): boolean {
  return system === undefined || system === "macos";
}

/**
 * What one connection of a device does (docs/connection.md, "Hello"): a
 * `view` is Firstmate open on it, controlling this one; `work` is its work,
 * which runs with no window. A Mac that does both holds one of each.
 */
export const deviceRoleSchema = z.enum(["view", "work"]);
export type DeviceRole = z.infer<typeof deviceRoleSchema>;

/** Whether a device of this kind may hold a connection in this role. */
export function deviceMayBe(kind: DeviceKind, role: DeviceRole): boolean {
  return role === "view" ? deviceControls(kind) : deviceRunsWork(kind);
}

/**
 * What system a device runs (docs/devices.md, "What a device is"): the
 * device's own word, said in each hello and kept beside its kind, never a
 * kind of its own. A phone is a view whose system is `ios` or `android`. The words a
 * person reads name the device by it (`src/shared/deviceNames.ts`); a
 * device that never said one is a computer.
 */
export const deviceSystemSchema = z.enum(["macos", "linux", "windows", "ios", "android"]);
export type DeviceSystem = z.infer<typeof deviceSystemSchema>;

export { isPhoneSystem };

/** Whether a device is a phone: its system is a phone's (docs/devices.md, "What a device is"). */
export function isPhone(device: { system?: DeviceSystem | undefined }): boolean {
  return isPhoneSystem(device.system);
}

/**
 * Whether a paired device is a computer that controls the first mate: never a
 * phone or a computer that only runs work. Reset and setting up an approving
 * device from another computer both ask this (docs/reset.md, docs/secrets.md).
 */
export function isControllingComputer(device: {
  system?: DeviceSystem | undefined;
  kind: DeviceKind;
}): boolean {
  return !isPhone(device) && deviceControls(device.kind);
}

/**
 * Whether a device of this system may run a home's work (docs/devices.md,
 * "Joining"): a phone never does, so it joins as a device that only
 * controls, whichever link it used. A Mac, a Linux computer and a Windows
 * PC may, and so may a device that never said its system.
 */
export function systemRunsWork(system: DeviceSystem | undefined): boolean {
  return !isPhoneSystem(system);
}

/**
 * Whether a computer that runs work gets a newer Infinitary only by an
 * install there (docs/devices.md, "Updating"): a Windows PC, which no home
 * sends a build and which has no updater of its own yet. Its home says to
 * install the newer Infinitary on that PC rather than offer Update.
 */
export function installedThere(device: { system?: DeviceSystem | undefined }): boolean {
  return device.system === "windows";
}

/** What a home says of a computer it cannot update, on another version. */
export function installItThereWords(label: string): string {
  return `Infinitary cannot update ${label} from here yet. Install the newer Infinitary on ${label}, and it carries on with the new version.`;
}

/**
 * Whether a device may approve Secrets uses with a key of its own
 * (docs/secrets.md, "Remote decisions"): a phone or a controlling Mac or
 * Windows PC. A desktop signs with Touch ID, a password or Windows Hello;
 * it cannot sign here when Can control your first mate is off. Linux Secret
 * Service does not bind the key to a confirmation of the person.
 */
export function approvesSecretUses(device: {
  kind: DeviceKind;
  system?: DeviceSystem | undefined;
  abilities?: DeviceAbilities | undefined;
}): boolean {
  if (device.abilities?.control.on === false) return false;
  return (
    isPhone(device) ||
    ((device.system === "macos" || device.system === "windows") && deviceControls(device.kind))
  );
}

/** The chip a device runs on, as its system names it: Apple silicon and Arm are `arm64`. */
export const deviceChipSchema = z.enum(["arm64", "x64"]);
export type DeviceChip = z.infer<typeof deviceChipSchema>;

/** How long a link stays good after the home makes it. */
export const PAIRING_LINK_TTL_MS = 10 * 60 * 1000;

/**
 * How long the link inside a command for another Mac stays good when that
 * command downloads this computer's version there first (INF-369 N1, the
 * captain's choice: such links last longer from the start). Both the
 * download and the copy from here it falls back to must fit on a slow
 * network, at the 1 MB a second its reserve assumes (`joinCommand`): for
 * today's 401 MB app that is about 6.7 minutes each, and a minute to join,
 * about 14.4 minutes. Thirty minutes leaves the person about 15 minutes to
 * carry the command to that Mac and type yes, more than the 2.3 a ten-minute
 * link left them at that rate, and keeps both fitting, with five minutes to
 * run it, until the app passes about 700 MB. A command that gets Infinitary from here alone keeps
 * `PAIRING_LINK_TTL_MS`.
 */
export const DOWNLOAD_COMMAND_LINK_TTL_MS = 30 * 60 * 1000;

/** The link's scheme and path, as this build writes it; nothing in a browser answers it. */
export const PAIRING_LINK_PREFIX = "infinitary://join?";

/**
 * Every scheme a pasted link may carry: Infinitary's, which this build
 * writes, and Firstmate 3000's, which a computer from before the Infinitary
 * rename wrote and still shows. Both read the same link.
 */
export const PAIRING_LINK_PREFIXES = [PAIRING_LINK_PREFIX, "firstmate3000://join?"] as const;

/**
 * 32 bytes as base64url, unpadded: a link's random code, and a pin (SHA-256
 * of a public key) both have this shape.
 */
export const KEY_TEXT_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const keyTextSchema = z.string().regex(KEY_TEXT_PATTERN);

/**
 * A device's own label, such as its computer name: the device's words, so it
 * is bounded and may carry no control or formatting character that could
 * reorder the text drawn around it.
 */
export const deviceNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u);

/**
 * How a device reaches its home (docs/devices.md, "Through the home's SSH"):
 * `ssh` when it reaches the home only through the private socket the home's
 * own SSH connection forwards to it, and never at the address its link or
 * grant names. The home decides it when it makes the link; a device whose
 * link or grant says nothing dials that address itself.
 */
export const homeViaSchema = z.literal("ssh");
export type HomeVia = z.infer<typeof homeViaSchema>;

/** Where one dial address sits, for the words a person reads. A name ending in `.local` is this network. */
export function dialNetwork(at: string): "local" | "private" | "name" | "other" {
  const host = splitDialAddress(at)?.host ?? at;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return "private";
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return "local";
  if (/\.local$/i.test(host)) return "name";
  return "other";
}

/** Every address a link names, first to last, with no repeat (docs/devices.md, "The link"). */
export function linkAddresses(link: {
  at: string;
  also?: readonly string[] | undefined;
}): string[] {
  return [...new Set([link.at, ...(link.also ?? [])])];
}

/**
 * A link that dials `host` first, at the port the link names, then each of
 * its own addresses (docs/view.md, "Joining by its address"): the computer
 * its SSH reached, which the link may not name. A link that reaches its home
 * another way, or a host that is no dial address, stays as it is.
 */
export function linkDialingFirst(text: string, host: string | null): string {
  if (!host) return text;
  const link = parsePairingLink(text);
  const port = splitDialAddress(link.at)?.port;
  if (link.via || port === undefined) return text;
  const at = host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
  if (!splitDialAddress(at)) return text;
  const also = linkAddresses(link)
    .filter((each) => each !== at)
    .slice(0, PAIRING_LINK_ALSO_MAX);
  return buildPairingLink({ ...link, at, also });
}

/** Whether a link names a private-network address besides the first, so the confirm question says so. */
export function linkNamesPrivateToo(link: {
  at: string;
  also?: readonly string[] | undefined;
}): boolean {
  return (link.also ?? []).some((at) => dialNetwork(at) === "private");
}

/**
 * The most other addresses a link carries after `at`: every installed reader,
 * on a computer and on the phone, refuses a link with more.
 */
export const PAIRING_LINK_ALSO_MAX = 8;

/** A link's parts (docs/devices.md, "The link"). */
export const pairingLinkSchema = z.strictObject({
  /** The kind the home made the link for. */
  kind: deviceKindSchema,
  /** Where to dial, unless `via` says the device reaches the home another way. */
  at: dialAddressSchema,
  /** The home's pin: SHA-256 of its public key, base64url. */
  key: keyTextSchema,
  /** The one-use code. */
  code: keyTextSchema,
  /** How the device reaches the home; absent, at `at`. */
  via: homeViaSchema.optional(),
  /**
   * The other addresses to try, after `at`, when the first does not answer.
   * One optional part, so a link without it reads as before.
   */
  also: z.array(dialAddressSchema).max(PAIRING_LINK_ALSO_MAX).optional(),
  /**
   * The one switch the link grants alone, when its add form turned the
   * other off (docs/devices.md, "Choosing what it can do"); absent, both.
   * Only words read it: the home keeps what the form allowed with the link
   * and grants no more, whatever a device says.
   */
  can: deviceAbilitySchema.optional(),
});
export type PairingLink = z.infer<typeof pairingLinkSchema>;

const LINK_PARTS = {
  as: "kind",
  at: "at",
  key: "key",
  code: "code",
  via: "via",
  also: "also",
  can: "can",
} as const;

export function buildPairingLink(link: PairingLink): string {
  const parsed = pairingLinkSchema.parse(link);
  const query = new URLSearchParams({
    as: parsed.kind,
    at: parsed.at,
    key: parsed.key,
    code: parsed.code,
    ...(parsed.via ? { via: parsed.via } : {}),
    ...(parsed.also?.length ? { also: parsed.also.join(",") } : {}),
    ...(parsed.can ? { can: parsed.can } : {}),
  });
  return `${PAIRING_LINK_PREFIX}${query.toString()}`;
}

/**
 * Reads a link a person pasted. Throws a reason that never repeats the link,
 * because the link carries its code.
 */
export function parsePairingLink(text: string): PairingLink {
  const trimmed = text.trim();
  const prefix = PAIRING_LINK_PREFIXES.find((known) => trimmed.startsWith(known));
  if (!prefix) throw new Error(`This is not a link to join Infinitary on another ${COMPUTER.one}.`);
  const query = new URLSearchParams(trimmed.slice(prefix.length));
  const parts: Record<string, string> = {};
  for (const [name, value] of query) {
    const part = LINK_PARTS[name as keyof typeof LINK_PARTS];
    if (!part || part in parts)
      throw new Error(`This link to join Infinitary on another ${COMPUTER.one} is damaged.`);
    parts[part] = value;
  }
  const parsed = pairingLinkSchema.safeParse({
    ...parts,
    ...(parts.also ? { also: parts.also.split(",").filter((at) => at.length > 0) } : {}),
  });
  if (!parsed.success)
    throw new Error(`This link to join Infinitary on another ${COMPUTER.one} is damaged.`);
  return parsed.data;
}

/**
 * The user a computer joins as, such as `builder` (docs/helper.md): a
 * macOS or Linux short name, or a Windows user name, which may hold a space,
 * such as `Kun Chen`. The device's words, bounded to the characters those
 * names carry, never starting or ending with a space.
 */
export const deviceUserNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_](?:[A-Za-z0-9_.@ -]*[A-Za-z0-9_.@-])?$/);

/** Where the removal of a computer that runs work stands (docs/devices.md, "Remove"). */
export const deviceRemovalStageSchema = z.enum(["when-back", "bringing-work", "cleaning-up"]);
export type DeviceRemovalStage = z.infer<typeof deviceRemovalStageSchema>;

/**
 * One computer, one row (docs/devices.md, "One computer, one entry"): a
 * Mac's window, connected with the key of the entry it holds, asks its home
 * to fold that entry into `into`, the entry its work keeps. `cert` is that
 * entry's certificate (PEM) and `signature` its key's signature (base64url,
 * SHA-256, DER) over `deviceFoldText`, which proves the window's computer
 * holds both keys. The home keeps `into` and answers it.
 */
export const deviceFoldSchema = z.strictObject({
  into: z.string().min(1).max(64),
  cert: z.string().min(1).max(8192),
  signature: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .max(512),
});
export type DeviceFold = z.infer<typeof deviceFoldSchema>;

/** The feed's one line once a Mac's two entries are one (`inf:devices:fold`). */
export function deviceFoldedLine(device: {
  name: string;
  user?: string;
  onThisMac?: boolean;
}): string {
  return `${deviceLabel(device)} was on your list twice, once for its window and once for its work. It has one row now, the one that runs its work.`;
}

/** What a fold's signature covers: the home's pin, the entry that goes and the one kept. */
export function deviceFoldText(homePin: string, from: string, into: string): string {
  return `infinitary-fold\n${homePin}\n${from}\n${into}`;
}

/**
 * Remove for a computer that runs work out of reach: `when-back` removes it
 * the next time it is in reach, once its work is here; `now` removes it at
 * once and leaves its unmerged work there.
 */
export const deviceRemoveWhenSchema = z.enum(["when-back", "now"]);
export type DeviceRemoveWhen = z.infer<typeof deviceRemoveWhenSchema>;

/**
 * What a computer that runs work has when it joins (docs/helper.md,
 * "Joining"): git and Claude Code, as it looked for them. The home's feed
 * line names them; it is the device's own word, and decides nothing.
 */
export const foundToolsSchema = z.strictObject({
  git: z.boolean(),
  claudeCode: z.boolean(),
});
export type FoundTools = z.infer<typeof foundToolsSchema>;

/**
 * How this Mac brings a computer that runs work to its own version of
 * Firstmate (docs/devices.md, "Updating"): over Remote Login for one added
 * by its address, over the connection for one that takes the update order
 * (`takesUpdate`, src/shared/contractFeatures.ts), or by a new command run there for one
 * too old to take it.
 */
export const deviceUpdateBySchema = z.enum(["remote-login", "connection", "command"]);
export type DeviceUpdateBy = z.infer<typeof deviceUpdateBySchema>;

/**
 * A computer that runs work, connected now, on another version of Firstmate
 * than this Mac's (docs/devices.md, "Another version"): the version it said
 * it runs, when it said one; whether that is older or newer than this Mac's,
 * when both read as versions; whether it still takes new work; and how this
 * Mac brings it to its own version. `downloads`, updated over the
 * connection: a Mac elsewhere that keeps its own copy and takes the
 * download order (`takesDownload`), so it downloads this Mac's published
 * version itself first, with this Mac's own copy as the fallback.
 */
export const deviceOtherVersionSchema = z.strictObject({
  app: z.string().min(1).max(64).optional(),
  than: z.enum(["older", "newer"]).optional(),
  takesWork: z.boolean(),
  updateBy: deviceUpdateBySchema,
  downloads: z.literal(true).optional(),
  /**
   * This computer runs source at a commit, and Match builds that commit there
   * (docs/devices.md, "Matching the home's build"); absent when Match brings
   * it to this computer's installed version.
   */
  source: z.strictObject({ commit: z.string().regex(/^[a-f0-9]{40,64}$/) }).optional(),
});
export type DeviceOtherVersion = z.infer<typeof deviceOtherVersionSchema>;

/**
 * The Infinitary app open on a device now, as its connection's hello said it
 * (docs/devices.md, "Each copy's version"): the version it runs, absent when
 * the app is too old to say one; for a computer, `than` when that version is
 * older or newer than this computer's and `same` when it is this computer's.
 * A phone's app has versions of its own, so its version is never compared.
 */
export const deviceAppVersionSchema = z.strictObject({
  app: z.string().min(1).max(64).optional(),
  than: z.enum(["older", "newer"]).optional(),
  same: z.literal(true).optional(),
  /**
   * Where that app stands in catching up with this computer's version, as
   * it last told it (docs/view.md, "Following the home's version";
   * `app-follows-home`): absent while it said nothing for this version.
   */
  follow: appFollowReportSchema.optional(),
});
export type DeviceAppVersion = z.infer<typeof deviceAppVersionSchema>;

/**
 * Whether the app open on a device is behind this computer's: older, or too
 * old to say its version. A phone's never is, since its versions are its own.
 */
export function appBehind(
  device: { system?: DeviceSystem | undefined },
  version: DeviceAppVersion,
): boolean {
  return !isPhone(device) && (version.than === "older" || version.app === undefined);
}

/**
 * Whether Settings -> Devices offers Update for the app open on a device
 * (docs/devices.md, "Updating the app open there"): it is behind this
 * computer's, it told this computer it follows its version, and it is not
 * already starting again or unable to install it by itself.
 */
export function appUpdateOffered(
  device: { system?: DeviceSystem | undefined },
  version: DeviceAppVersion,
): boolean {
  const step = version.follow?.step;
  return (
    appBehind(device, version) && step !== undefined && step !== "cannot" && step !== "restarting"
  );
}

/**
 * Why this Mac stopped trying its SSH connection to a computer until the
 * captain's Try again: something only a person can mend.
 *
 * - `host-unknown`: this Mac has not checked that address, and the check could not be asked.
 * - `host-changed`: it answers unlike the Mac this Mac reached before.
 * - `key-refused`: it did not accept the captain's SSH key.
 * - `key-locked`: it accepted the key, but it is locked with a passphrase, or its app did not answer.
 * - `agent-declined`: it accepted the key, but the app that holds it did not approve signing in.
 * - `agent-not-running`: the app that holds the key is not open, so nothing answered for it.
 * - `forwarding-refused`: its Remote Login does not let the connection through.
 * - `not-set-up`: Firstmate is not set up there any more.
 * - `other-home`: the address reaches a Mac whose Firstmate runs work for
 *   another home, or as another computer: it no longer runs work as this
 *   one, so it is removed here. Nothing there is touched.
 */
export const sshStopReasonSchema = z.enum([
  "host-unknown",
  "host-changed",
  "key-refused",
  "key-locked",
  "agent-declined",
  "agent-not-running",
  "forwarding-refused",
  "not-set-up",
  "other-home",
]);
export type SshStopReason = z.infer<typeof sshStopReasonSchema>;

/**
 * Where this Mac's SSH connection to a computer stands, as Settings ->
 * Devices says it (design skill `components/devices/DevicesTab`, "Reached
 * over your SSH"):
 *
 * - `connected`: the connection is up and the computer's work said hello
 *   through it. Never before that welcome.
 * - `connecting`: the first attempt since this Mac started, the attempt
 *   right after an operation held the connection or its work's folder moved
 *   (until one fails), or the connection is up and the work there has not
 *   said hello yet, including after a connected work stopped answering. It
 *   reads reconnecting once five minutes have passed since it began
 *   (`CONNECTING_MS`). Devices says "connecting" for it, not "out of reach"
 *   (`deviceConnecting`).
 * - `reconnecting`: it dropped or could not be made, and this Mac tries
 *   again on its own.
 * - `at-login`: the connection is up, and nobody is logged in there as the
 *   user it runs work as, so the work starts when they log in.
 * - `not-started`: the connection is up, and that user's session there
 *   holds no background work, which no login mends.
 * - `stopped`: this Mac stopped trying until Try again, with why.
 */
/** Automatic startup capability is independent of whether the worker is reachable. */
export const automaticStartupSchema = z.enum([
  "available",
  "at-login",
  "failed",
  "unavailable",
  "unknown",
]);
export type AutomaticStartup = z.infer<typeof automaticStartupSchema>;

export const deviceSshSchema = z.strictObject({
  state: z.enum(["connected", "connecting", "reconnecting", "at-login", "not-started", "stopped"]),
  reason: sshStopReasonSchema.optional(),
  automaticStartup: automaticStartupSchema.optional(),
});
export type DeviceSsh = z.infer<typeof deviceSshSchema>;

/**
 * A computer's reach, worked out once from the facts the home already holds
 * (`inReach`, and the SSH state `SshConnections.state` reads, whose connecting
 * limit is that read). Every reader takes this value, including published task places, sign-ins and placement explanations.
 *
 * - `in-reach`: its work said hello, so it takes work.
 * - `connecting`: out of reach only because its connection is being made.
 * - `reconnecting`: it dropped or a try failed, and this Mac tries again.
 *   A computer never seen still says "connecting using SSH…" on its line
 *   (design skill `components/devices/DevicesTab`, "Reached over your SSH").
 * - `out-of-reach`: stopped, not started, waiting for a login, or not reached over SSH.
 */
export const computerReachSchema = z.enum([
  "in-reach",
  "connecting",
  "reconnecting",
  "out-of-reach",
]);
export type ComputerReach = z.infer<typeof computerReachSchema>;

/** The one reach value. A reader injects `reachOf(deviceId)`, which calls this. */
export function reachFrom(device: {
  inReach?: boolean | undefined;
  ssh?: Pick<DeviceSsh, "state"> | undefined;
}): ComputerReach {
  if (device.inReach) return "in-reach";
  switch (device.ssh?.state) {
    case "connecting":
      return "connecting";
    case "reconnecting":
      return "reconnecting";
    default:
      return "out-of-reach";
  }
}

/**
 * Whether a computer is out of reach only because its connection is being
 * made, such as one just updated: every surface that names a computer out of
 * reach says "connecting" for it instead. One whose connection stopped, failed
 * or dropped is out of reach. The published flag, read from `reachFrom`.
 */
export function deviceConnecting(device: {
  inReach?: boolean | undefined;
  ssh?: Pick<DeviceSsh, "state"> | undefined;
}): boolean {
  return reachFrom(device) === "connecting";
}

/**
 * What a computer not in reach reads as, the one home of its words:
 * restarting while the home follows its restart (`restarting`,
 * `computer-restarting.md`), updating while it follows its update
 * (`updating`, `computer-updating.md`), connecting while its connection is
 * being made (`deviceConnecting`), out of reach otherwise.
 */
export function awayWord(
  connecting: boolean | undefined,
  updating?: boolean | undefined,
  restarting?: boolean | undefined,
): string {
  if (updating && restarting) return m.devicesAwayRestarting();
  if (updating) return m.devicesAwayUpdating();
  return connecting ? "connecting" : "out of reach";
}

/** `awayWord` in English, for words saved on the record or served to a model. */
export function servedAwayWord(
  connecting: boolean | undefined,
  updating?: boolean | undefined,
  restarting?: boolean | undefined,
): string {
  return inLanguage(SOURCE_LANGUAGE, () => awayWord(connecting, updating, restarting));
}

/**
 * How long after Infinitary starts on the home a computer that runs work,
 * not heard from since, reads connecting rather than out of reach: each one
 * dials the home again every few seconds (docs/devices.md, "Updating").
 */
export const STARTUP_CONNECTING_MS = 60_000;

/**
 * The reach a reader takes in the first minute after the home started
 * (`STARTUP_CONNECTING_MS`): out of reach reads connecting for a computer
 * on the list before that start and not heard from since, so an update
 * round that restarts the home never flashes out of reach; one that joined
 * since has nothing to come back from. Every other reading is kept.
 */
export function reachAfterStart(
  reach: ComputerReach,
  at: { startedAt: number; now: number; seenAt: number | undefined; pairedAt: number | undefined },
): ComputerReach {
  if (reach !== "out-of-reach" || at.now - at.startedAt >= STARTUP_CONNECTING_MS) return reach;
  if (at.pairedAt === undefined || at.pairedAt >= at.startedAt) return reach;
  return at.seenAt !== undefined && at.seenAt >= at.startedAt ? reach : "connecting";
}

/** One device on the home's list, as every reader sees it: never its secret. */
export const deviceViewSchema = z.strictObject({
  id: z.string().min(1).max(64),
  kind: deviceKindSchema,
  /**
   * The name every place shows: the one the person chose for it
   * (docs/devices.md, "A name the person chooses"), or its own.
   */
  name: deviceNameSchema,
  /**
   * The device's own name, only while the person chose another (`name`):
   * either word still selects it (`deviceNamed`). A view that does not list
   * `device-saved-names` is sent the list without it.
   */
  ownName: deviceNameSchema.optional(),
  /** When it joined, in milliseconds since the epoch. */
  pairedAt: z.number().int().nonnegative(),
  /**
   * What the captain allows it (docs/devices.md, "What a computer can do"):
   * Can control your first mate and Can take work. A view that does not
   * list `device-abilities` is sent the row without it, with the narrower
   * kind the saved list keeps.
   */
  abilities: deviceAbilitiesSchema.optional(),
  /**
   * The macOS user a computer that runs work runs as, as it said when it
   * joined; absent for a view.
   */
  user: deviceUserNameSchema.optional(),
  automaticStartup: automaticStartupSchema.optional(),
  /**
   * Whether it joined from this Mac itself - another macOS user here, or a
   * second app on this Mac - as the home saw where it dialed from. Absent on
   * a device that joined before the home recorded it.
   */
  onThisMac: z.boolean().optional(),
  /** This paired work service runs beside its own home, which represents it in the map. */
  homeWork: z.literal(true).optional(),
  /**
   * The address its person added it at over Remote Login, such as
   * `sam@mini.local` (docs/devices.md, "Adding a computer by its address"): the
   * home updates Firstmate there, and removes what it set up there, the same
   * way. Absent on a device added by a link or a command.
   */
  remoteLogin: z.string().min(1).max(255).optional(),
  /** A verified address used only for an Ubuntu package update, not for pairing. */
  packageUpdateAt: z.string().min(1).max(255).optional(),
  /**
   * The system it runs and its chip, as its last hello said them
   * (docs/devices.md, "What a device is"); absent on a device that has not
   * said them since the home began keeping them.
   */
  system: deviceSystemSchema.optional(),
  chip: deviceChipSchema.optional(),
  // What the home reads of each device right now, for Settings -> Devices
  // (docs/devices.md, "Your devices"); never saved in the list.
  /** It is in reach: a computer that runs work takes work, a Mac that controls this Firstmate is connected. */
  inReach: z.boolean().optional(),
  /**
   * Connected now on another version of Firstmate than this Mac's, whether
   * or not it takes work; absent while it runs this Mac's version, and while
   * it is out of reach, when the home cannot tell.
   */
  otherVersion: deviceOtherVersionSchema.optional(),
  /**
   * The version of Infinitary its work runs, while connected on this
   * computer's version; one on another version says it in `otherVersion`.
   */
  workVersion: z.string().min(1).max(64).optional(),
  /**
   * The Infinitary app open on it now, while it controls this computer:
   * its version, and how it compares with this computer's. Absent while no
   * app is open there, when this computer cannot tell.
   */
  appVersion: deviceAppVersionSchema.optional(),
  /** When it was last in reach, in milliseconds since the epoch. */
  seenAt: z.number().int().nonnegative().optional(),
  /**
   * When the connection the row calls connected began, in milliseconds
   * since the epoch. Absent while it is not connected. A "could not reach"
   * line goes when this is newer than the line (protocol 8.17).
   */
  connectedAt: z.number().int().nonnegative().optional(),
  /** Firstmate is open on it, controlling this Firstmate now. */
  controlling: z.boolean().optional(),
  /** Another user on this Mac, out of reach since this Mac restarted: nobody has logged in as it since. */
  restartedSince: z.boolean().optional(),
  /**
   * What its crew's work is doing around its update (docs/devices.md,
   * "Saving work before an update"): `saving` before anything there stops,
   * naming the tasks it waits for, while Update later can let the update
   * go; `resuming` after it, until each turn it stopped has started again.
   */
  updateWork: updateWorkSchema.optional(),
  /** Sent only by an older home (`updateLetGoSchema`); nothing reads it. */
  updateLetGo: updateLetGoSchema.optional(),
  /**
   * The home follows its update now (docs/devices.md, "Updating"): from its
   * crew's pause until the update ends, while it was heard from in the last
   * `UPDATE_RETURN_MS`. Every place that names it says updating rather than
   * out of reach. A view that does not list `computer-updating` is sent the
   * list without it.
   */
  updating: z.literal(true).optional(),
  /**
   * The update the home follows (`updating`) is a restart (docs/devices.md,
   * "Restarting"): every place that names it says restarting, except the
   * center crew animation, which says updating. A view that does not list
   * `computer-restarting` is sent the list without it, and reads this
   * computer updating.
   */
  restarting: z.literal(true).optional(),
  /**
   * The update order over its connection may meet a Linux system package
   * with no copy of its own to replace (docs/devices.md, "Updating";
   * `system-package-hello`). `true`: its work said so, so only the package
   * route over Remote Login updates it, on Ubuntu, with the password of its
   * account there. `"maybe"`: its Linux work is older than that hello and
   * could run either, so nothing updates it before a click. Said while its
   * work is connected over a joined connection. A view that does not list
   * `system-package-hello` is sent the list without it.
   */
  systemPackage: z.union([z.literal(true), z.literal("maybe")]).optional(),
  /** The joined Linux worker runs the AppImage kept for its home. */
  keepsOwnCopy: z.literal(true).optional(),
  /**
   * Its system package takes the package install order over its connection
   * (`package-install-order`; docs/devices.md, "Updating a package over the
   * connection"): Update asks its account's password in its row and installs
   * this Mac's version there, with no Remote Login. Said beside
   * `systemPackage: true`. A view that does not list the change is sent the
   * list without it.
   */
  packageOrder: z.literal(true).optional(),
  /**
   * The one line that updates its package by hand there, for this Mac's
   * version and its package kind, beside `systemPackage` where it does not
   * take the package install order and this Mac knows its published
   * package. A view that does not list `package-install-order` is sent the
   * list without it.
   */
  packageLine: z.string().min(1).max(2048).optional(),
  /**
   * `packageLine` is a guess: its hello is older than the package kind's
   * and names none, so the line updates Infinitary's Ubuntu package, which
   * it may not run. Sent beside `packageLine` alone.
   */
  packageLineUbuntu: z.literal(true).optional(),
  /**
   * Out of reach, and this Mac's address changed since it was last in
   * reach: it still looks for this Mac where it found it then, until it
   * hears where this Mac is now (docs/devices.md, "Finding the home again").
   */
  addressChanged: z.boolean().optional(),
  /**
   * Out of reach, never in reach since it joined from another Mac, and it
   * dials this Mac itself on the local network, where macOS there holds its
   * work's dial until someone at that Mac allows it; adding it by its
   * address reaches it over this Mac's own SSH instead (docs/devices.md,
   * "Held on the local network").
   */
  heldOnLocalNetwork: z.boolean().optional(),
  /**
   * Where it last reached this computer, from what pairing keeps: on this
   * network, or on the private network. Absent when it has not, or it
   * reached this computer itself.
   */
  reachedOn: z.enum(["local", "private"]).optional(),
  /**
   * Caller Tailscale device name when this device reached the home over the
   * computer's built-in Tailscale device. Display-only; never decides admission.
   */
  tailscaleCaller: z.string().min(1).max(255).optional(),
  /**
   * A phone's own Tailscale, as it last said it while connected since this
   * computer started (`phone-tailscale`; docs/devices.md, "Who is on
   * Tailscale"); absent from a phone that has not said it, such as one on an
   * older app, and from every other device. A view that does not list
   * `phone-tailscale` is sent the list without it.
   */
  phoneTailscale: phoneTailscaleSchema.optional(),
  /** How many tasks run there now. */
  tasks: z.number().int().nonnegative().optional(),
  /** The projects whose Runs on names it. */
  runs: z.array(z.string()).optional(),
  /**
   * Where this Mac's own SSH connection to it stands, for a computer added
   * by its address (docs/devices.md, "Through the home's SSH"); absent for
   * every other device, and while this Mac keeps no such connection.
   */
  ssh: deviceSshSchema.optional(),
  /**
   * Where its removal stands: waiting until it is back, bringing its
   * unmerged work here, then taking it off the list so it removes what
   * Firstmate set up there.
   */
  removal: deviceRemovalStageSchema.optional(),
  /**
   * A computer that runs work, joined again under a new key (docs/devices.md,
   * "Joined again"): the ids of earlier entries that run work, are out of
   * reach, have its name and user, joined before it, and still hold tasks
   * or projects. A fact the home states; only the captain's click acts on it.
   */
  earlier: z.array(z.string().min(1).max(64)).max(16).optional(),
  /**
   * Out of reach with started tasks that can move: how many the home can
   * carry on to another computer (`inf:devices:carry-on`). An independent
   * review follows its builder, so it is not counted; Remove now stops it.
   * Absent from a home without that change.
   */
  carriesOn: z.number().int().positive().optional(),
  /**
   * Its tasks are being carried on to this computer, by id
   * (`RUNS_ON_THIS_MAC` for the home), until it is removed.
   */
  carrying: z.string().min(1).max(64).optional(),
  /**
   * A Mac whose window is connected while its work is not in reach: whether
   * its work is being set up, or why it is not running or has not reached
   * this computer (`work-setup`, docs/devices.md, "A Mac that has not
   * finished setting up"). Absent otherwise, and for a Mac whose window has
   * not said.
   */
  workSetup: deviceWorkSetupSchema.optional(),
});
export type DeviceView = z.infer<typeof deviceViewSchema>;

/** What placement reads of a listed computer beside its name: its own name, user and switches. */
export type ListedDevice = Partial<
  Pick<DeviceView, "ownName" | "user" | "onThisMac" | "abilities">
>;

/**
 * What Carry its tasks on answered (docs/devices.md, "Joined again"): how
 * many started tasks began moving, and one line for each that stayed, with
 * why. With none staying, the earlier entry is removed once they have moved.
 */
export const deviceCarryOnSchema = z.strictObject({
  moving: z.number().int().nonnegative(),
  stayed: z.array(z.string().min(1).max(2_000)).max(500),
});
export type DeviceCarryOn = z.infer<typeof deviceCarryOnSchema>;

/** Public scene facts only: no addresses, sign-ins, setup or removal authority. */
export const computerPresenceSchema = deviceViewSchema.pick({
  id: true,
  name: true,
  inReach: true,
});
export type ComputerPresence = z.infer<typeof computerPresenceSchema>;
export function computerPresenceOf(devices: readonly DeviceView[]): ComputerPresence[] {
  return devices
    .filter((device) => deviceTakesWork(device))
    .map(({ id, name, inReach }) => ({ id, name, inReach }));
}

/**
 * Who a command is for (docs/devices.md, "Joining by a command"): another
 * Mac, which gets Firstmate from this one and joins as a Mac, or another
 * macOS user on this Mac, which runs this Mac's own app and only runs work.
 */
export const deviceCommandForSchema = z.enum(["another-mac", "another-user"]);
export type DeviceCommandFor = z.infer<typeof deviceCommandForSchema>;

/**
 * What the home is asked for when it makes a link (docs/devices.md, "The
 * link"): `mac` adds another Mac, by a link, a command or its address;
 * `work` another macOS user on this Mac, by its command. The home makes no
 * new link for a `view`, which only controls, and refuses one.
 */
export const deviceInviteRequestSchema = z.strictObject({
  kind: deviceKindSchema,
  /** A phone link prefers detected private-network addresses, retaining local fallbacks. */
  phone: z.literal(true).optional(),
  /**
   * Where the link tells the device to dial; when absent, the private
   * address in use, or loopback for another user on this Mac or a Mac with none.
   */
  at: dialAddressSchema.optional(),
  /**
   * Wrap the link in the command for one: `another-mac` for kind `mac`,
   * `another-user` for kind `work`, which only a command adds.
   */
  command: deviceCommandForSchema.optional(),
  /**
   * What the add form allowed the computer this link adds, only for kind
   * `mac` and never for a phone (docs/devices.md, "Choosing what it can
   * do"); absent, both. The home keeps it with the link.
   */
  abilities: abilityGrantSchema.optional(),
});
export type DeviceInviteRequest = z.infer<typeof deviceInviteRequestSchema>;

/** A link the home made, for the window that asked: this Mac's own, or a computer that controls it. */
export const deviceInviteSchema = z.strictObject({
  /** The link's own handle, which Stop it names; not a secret, and not the link. */
  id: z.string().min(1).max(64),
  link: z.string().startsWith(PAIRING_LINK_PREFIX),
  kind: deviceKindSchema,
  expiresAt: z.number().int().nonnegative(),
  /**
   * The command that carries the link, when one was asked for: as secret as
   * the link. Its length is bounded by the longest word Linux lets a program
   * take (MAX_ARG_STRLEN, 128 KiB), so each word of a command within it can run.
   */
  command: z
    .strictObject({ for: deviceCommandForSchema, text: z.string().min(1).max(131_072) })
    .optional(),
});
export type DeviceInvite = z.infer<typeof deviceInviteSchema>;

// Where devices find this computer, and the firewall that may keep them out, live in
// homeAddresses.ts, which imports nothing from this file.
export type {
  AddedAddress,
  DeviceAddresses,
  DeviceAddressNetwork,
  DeviceFirewall,
  HomeFirewall,
  ReachAtAnswer,
  WindowsFirewall,
} from "./homeAddresses";
export {
  ADDED_ADDRESSES_MAX,
  deviceAddressesSchema,
  deviceAddressNetworkSchema,
  deviceFirewallSchema,
  firewallWords,
  reachAtAnswerSchema,
  windowsFirewallSchema,
  windowsFirewallWay,
} from "./homeAddresses";

/**
 * What a device keeps after joining, private to itself (0600 in its own data
 * folder): where it dials, the home's pin, who it is on the home's list, and
 * its own key and certificate, which prove it in TLS. The key never leaves
 * the device. Its mode is `via`: a grant that reaches its home only through
 * the home's SSH connection never dials `at` (docs/helper.md, "Through the
 * home's SSH").
 */
export const deviceGrantSchema = z.strictObject({
  /** The address that answered last, dialed first. */
  at: dialAddressSchema,
  /**
   * The home's other addresses, tried after `at` (docs/devices.md, "Finding
   * the home again"): the link's other addresses, then each welcome's list,
   * as many as a link carries. Absent on one that reaches its home only
   * through the home's SSH. Never saved in the grant's own file, which an
   * older version must still read: `JoinedHome` keeps them beside it.
   */
  also: z.array(dialAddressSchema).max(PAIRING_LINK_ALSO_MAX).optional(),
  /** The home's pin. */
  homeKey: keyTextSchema,
  deviceId: z.string().min(1).max(64),
  kind: deviceKindSchema,
  /** The device's own private key, PKCS#8 PEM. */
  key: z.string().min(1).max(8192),
  /** The device's own self-signed certificate, PEM. */
  cert: z.string().min(1).max(8192),
  /** How it reaches its home; absent, at `at`. */
  via: homeViaSchema.optional(),
  /**
   * For a computer that runs work: whether it runs on its home's own Mac, as
   * the home found where it joined from (`onThisMac` on the home's list) and
   * says in each welcome (docs/helper.md, "In the background"). Absent until
   * the home has said it.
   */
  onHomeMac: z.boolean().optional(),
});
export type DeviceGrant = z.infer<typeof deviceGrantSchema>;

/**
 * Where a grant dials once its home answered at `answered` and offered
 * `offered` in its welcome (docs/devices.md, "Finding the home again"): the
 * address that answered first, then every address the home offers now, as
 * many as a link carries. A welcome that offers none, as an older home's,
 * keeps the addresses the grant had. Null when nothing changed, and for a
 * grant that reaches its home only through the home's SSH, which never
 * dials an address.
 */
export function grantRoutes(
  grant: Pick<DeviceGrant, "at" | "also" | "via">,
  answered: string,
  offered: readonly string[] | undefined,
): { at: string; also: string[] } | null {
  if (grant.via === "ssh") return null;
  const others = offered?.length ? offered : [grant.at, ...(grant.also ?? [])];
  const also = linkAddresses({ at: answered, also: others }).slice(1, 1 + PAIRING_LINK_ALSO_MAX);
  const same =
    answered === grant.at &&
    also.length === (grant.also ?? []).length &&
    also.every((at, index) => grant.also?.[index] === at);
  return same ? null : { at: answered, also };
}

// What this app is on the computer it runs on, and how joining another went, live in
// thisMac.ts, which imports nothing from this file.
export type {
  JoinOutcome,
  LeftReason,
  SteppedDown,
  TakeOverOffer,
  ThisMac,
  ViewContact,
} from "./thisMac";
export {
  joinOutcomeSchema,
  leftReasonSchema,
  STEPPED_DOWN_LINES,
  steppedDownSchema,
  takeOverOfferSchema,
  thisMacSchema,
  viewContactSchema,
} from "./thisMac";

/** A macOS user's short name as the design names it: "Builder" for builder. */
export function userDisplayName(user: string): string {
  return `${user.charAt(0).toUpperCase()}${user.slice(1)}`;
}

export function namesInWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * How the home names a device (design skill `components/devices/DevicesTab`):
 * by the name the person chose for it, else another Mac by its own name and
 * another macOS user on this Mac as "Running as Builder". In English, for
 * served text and the lines still typed in English; a window and a
 * translated line take `wordedDeviceLabel`.
 */
export function deviceLabel(device: LabelledDevice): string {
  if (device.ownName !== undefined) return device.name;
  return device.onThisMac && device.user
    ? `Running as ${userDisplayName(device.user)}`
    : device.name;
}

type LabelledDevice = {
  name: string;
  ownName?: string | undefined;
  user?: string | undefined;
  onThisMac?: boolean | undefined;
};

/** "Running as Builder" as a saved fact's part, its user as the label names it. */
export type RunningAsFact = { m: "placeRunningAs"; a: { user: string } };

/**
 * `deviceLabel` as a saved fact's fill (docs/i18n.md, "Saved facts"): another
 * macOS user on this Mac as the catalog's "Running as Builder", worded in the
 * language of whoever shows the line, and any other device by its name.
 */
export function deviceLabelSaid(device: LabelledDevice): string | RunningAsFact {
  if (device.ownName !== undefined || !device.onThisMac || !device.user) return device.name;
  return { m: "placeRunningAs", a: { user: userDisplayName(device.user) } };
}

/**
 * `deviceLabel` in the language the process speaks when it is called: what a
 * window shows and what fills a translated message. Served text and the
 * English lines still typed in the code keep `deviceLabel`. The message is
 * called by name, as `wordedPlace` calls it, so no bundle takes the catalog.
 */
export function wordedDeviceLabel(device: LabelledDevice): string {
  const label = deviceLabelSaid(device);
  return typeof label === "string" ? label : m.placeRunningAs(label.a);
}

/**
 * The first mate's own computer by its own name, as its system gives it, and
 * the name the person chose for it, absent while none is (docs/devices.md,
 * "A name the person chooses"). Its row in Settings -> Devices reads it for
 * Rename, since the device list holds only the other devices.
 */
export const ownComputerNamesSchema = z.strictObject({
  name: z.string().min(1).max(256),
  chosen: deviceNameSchema.optional(),
});
export type OwnComputerNames = z.infer<typeof ownComputerNamesSchema>;

/**
 * The crew's and the files command's word besides its chosen name for a
 * renamed computer, as its place named it before (`signInPlace`): its own
 * name or, for another user on this Mac, that user, never this Mac's name,
 * which selects the home there. Runs on takes the own name (`ownName`).
 * Undefined while the person chose no name.
 */
export function ownPlaceWord(
  device:
    | { ownName?: string | undefined; user?: string | undefined; onThisMac?: boolean | undefined }
    | undefined,
): string | undefined {
  if (device?.ownName === undefined) return undefined;
  return device.onThisMac && device.user ? userDisplayName(device.user) : device.ownName;
}

/** The device's own name, whatever the person chose to call it. */
export function ownNameOf(device: { name: string; ownName?: string | undefined }): string {
  return device.ownName ?? device.name;
}

/**
 * Whether `asked` names this device: the name it shows or its own, in any
 * case, so a person's word and the computer's own both select it.
 */
export function deviceNamed(
  device: { name: string; ownName?: string | undefined },
  asked: string,
): boolean {
  const wanted = asked.trim().toLowerCase();
  return (
    device.name.toLowerCase() === wanted ||
    (device.ownName !== undefined && device.ownName.toLowerCase() === wanted)
  );
}

function appVersionLine(device: { system?: DeviceSystem | undefined }, version: DeviceAppVersion) {
  if (isPhone(device))
    return version.app ? `Its app has version ${version.app}.` : "Its app did not say its version.";
  if (!version.app) return "Its app has an older Infinitary, too old to say its version.";
  if (version.same) return `Its app has Infinitary ${version.app}, as ${HERE.this} does.`;
  if (version.than)
    return `Its app has Infinitary ${version.app}, ${version.than} than ${HERE.this}'s.`;
  return `Its app has Infinitary ${version.app}.`;
}

/**
 * The version every copy on a computer runs when each runs this computer's
 * own (design skill `components/devices/DevicesTab`, "Each copy's version"):
 * its app's and its work's, or the one of them that is connected. Settings ->
 * Devices marks it on the row's mono line instead of saying a sentence;
 * undefined for a phone, whose app has a version of its own, and whenever a
 * copy differs or says nothing.
 */
export function sharedVersion(device: DeviceView): string | undefined {
  if (isPhone(device) || device.otherVersion) return undefined;
  const app = device.appVersion;
  const work = device.workVersion;
  if (app && (!app.same || app.app === undefined)) return undefined;
  if (app && work && work !== app.app) return undefined;
  return work ?? app?.app;
}

export const deviceWords = {
  label: deviceLabel,

  /**
   * What Settings -> Devices says of a computer on another version of
   * Firstmate (design skill `components/devices/DevicesTab`, "Another
   * version"): which version it has, whether it still takes work, and for
   * one that may run its system package, the routes Match's update order takes:
   * over the connection with its account's password when it takes the
   * package install order (`packageOrder`).
   */
  otherVersion(
    other: DeviceOtherVersion,
    itself = false,
    systemPackage?: DeviceView["systemPackage"],
    packageOrder?: DeviceView["packageOrder"],
  ): string {
    if (other.source) {
      const has = m.devicesSourceOtherBuild({ commit: shortCommit(other.source.commit) });
      return other.takesWork ? has : `${has} ${m.devicesSourceNoWorkUntilMatched()}`;
    }
    const has =
      other.app && other.than
        ? `Has Infinitary ${other.app}, ${other.than} than ${HERE.this}'s.`
        : other.app
          ? `Has Infinitary ${other.app}, another version than ${HERE.this}'s.`
          : other.than
            ? `Has ${other.than === "older" ? "an older" : "a newer"} Infinitary than ${HERE.this}.`
            : `Has another version of Infinitary than ${HERE.this}.`;
    const said = other.takesWork ? has : `${has} It takes no new work until it is updated.`;
    // One no home can update is updated by an install there.
    if (itself) return `${said} Install the newer Infinitary on that computer.`;
    // Match on one too old for the update order makes the command to run
    // there instead, whatever installed it: the routes below are the order's.
    if (other.updateBy !== "connection") return said;
    if (packageOrder) return `${said} ${m.devicesPackageOrderMatch()}`;
    if (systemPackage === true) return `${said} ${m.devicesPackageOnlyMatch()}`;
    return systemPackage === "maybe" ? `${said} ${m.devicesPackageMaybeMatch()}` : said;
  },

  /**
   * What Settings -> Devices says of the version each copy on a device runs
   * (design skill `components/devices/DevicesTab`, "Each copy's version"):
   * the app open there, then its work on this computer's version, in one
   * line; null when it says nothing of either, or when every copy runs
   * this computer's version (`sharedVersion`, a mark on the row's mono line).
   * Work on another version is said by `otherVersion`.
   */
  copyVersions(device: DeviceView): string | null {
    if (sharedVersion(device)) return null;
    const app = device.appVersion;
    const work = device.workVersion;
    const lines: string[] = [];
    if (app) lines.push(appVersionLine(device, app));
    if (work) lines.push(`Its work runs Infinitary ${work}, as ${HERE.this} does.`);
    return lines.length > 0 ? lines.join(" ") : null;
  },

  /**
   * What a computer that runs work stops when it is removed, before its work
   * comes to the first mate: said in the first mate's voice on its Remove
   * card, which every computer that controls it shows too.
   */
  removeStops(device: DeviceView): string {
    const tasks = device.tasks ?? 0;
    const runs = device.runs ?? [];
    if (tasks === 0) return "Its unmerged work comes to me first.";
    const which = `${tasks === 1 ? "Its task" : `Its ${tasks} tasks`}${runs.length > 0 ? ` on ${namesInWords(runs)}` : ""}`;
    return `${which} ${tasks === 1 ? "stops" : "stop"}, and its unmerged work comes to me first.`;
  },

  /** The feed's line once Remove did what it does. */
  removed(device: DeviceView): string {
    if (!deviceRunsWork(device.kind)) return `Removed ${device.name}`;
    const label = deviceLabel(device);
    if (device.removal === "when-back") return `${label} is removed once it is back`;
    const runs = device.runs ?? [];
    return runs.length === 0
      ? `Removed ${label}.`
      : `Removed ${label}. ${namesInWords(runs)} ${runs.length === 1 ? "runs" : "run"} on ${HERE.this} now.`;
  },
};

/**
 * What a new link says to the person who will use it, in Settings ->
 * Devices' panel and from `infinitary link` (docs/run.md, "A link by
 * command"): a computer's, pasted into Infinitary there at its first launch,
 * and a phone's, scanned as its code or pasted there.
 */
export const LINK_SAY = {
  computer: [
    `Your first mate stays on ${HERE.this}. Your other ${COMPUTER.one} will show it and can run work for it.`,
    `Paste this link into Infinitary on your other ${COMPUTER.one}, at its first launch.`,
  ],
  phone: [
    `Your first mate stays on ${HERE.this}. Your phone shows its cards and Activity.`,
    "Scan the code inside Infinitary on your phone, or paste this link there.",
  ],
} as const;

/** The phone panel describes the invitation's actual order, never inferred reachability. */
export function phoneRouteWords(link: string): string {
  const { at } = parsePairingLink(link);
  const host = at.split(":")[0] ?? "";
  const octets = host.split(".").map(Number);
  return octets.length === 4 &&
    octets[0] === 100 &&
    (octets[1] ?? 0) >= 64 &&
    (octets[1] ?? 0) <= 127
    ? "This link prefers your private network, with local addresses as fallbacks. Both devices need access to that network."
    : "Only local addresses are available. Your phone needs to share this computer’s network.";
}

/** Latest controller fact wins; otherwise retain the joining computer's reported startup capability. */
export function automaticStartupOf(
  device: Pick<DeviceView, "ssh" | "automaticStartup">,
): AutomaticStartup | undefined {
  return device.ssh?.automaticStartup ?? device.automaticStartup;
}

export const automaticStartupWords = {
  unavailable: "automatic startup not set up",
  unknown: "automatic startup not checked",
  guidance: "This setup does not start work at login.",
  unchecked: "Infinitary could not check automatic startup here.",
};
