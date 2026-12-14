import { z } from "zod";

/**
 * Which remote paths an administrator's policy leaves open
 * (docs/managed-policy.md, "Remote access by kind"): `allowRemoteAccess` lists
 * the kinds that stay allowed, in both directions, and `disableRemoteAccess`
 * allows none. This file imports nothing of the policy's shapes, so
 * `managedPolicy.ts` can name its items from it.
 *
 * - `phones`: a phone's link, door and connection, built-in Tailscale for a
 *   phone away, and the phone push relay.
 * - `computer-windows`: another computer's window controlling this first
 *   mate, and this app as a view of another.
 * - `work-computers`: another computer that runs work, paired by a link, a
 *   command or its address, with its work connection, Bonjour, Tailscale,
 *   standby copies, take-over and moving the home.
 * - `this-computer-users`: another account on this computer running work,
 *   over loopback, so no network listener opens for it alone.
 */
export const REMOTE_KINDS = [
  "phones",
  "computer-windows",
  "work-computers",
  "this-computer-users",
] as const;
export const remoteKindSchema = z.enum(REMOTE_KINDS);
export type RemoteKind = z.infer<typeof remoteKindSchema>;

/** The kinds that reach this computer over a network, never over loopback alone. */
export const NETWORK_KINDS: readonly RemoteKind[] = [
  "phones",
  "computer-windows",
  "work-computers",
];

/** The two keys this reads, as the effective policy holds them. */
export type RemotePolicy = {
  readonly disableRemoteAccess: boolean;
  /** Null while no source names the key; an older side's report leaves it out. */
  readonly allowRemoteAccess?: readonly string[] | null;
};

/**
 * Whether the policy leaves `kind` open: no source turned remote access off,
 * and every source that names the list lists it (the merge leaves only
 * those, and none once a source is unreadable).
 */
export function remoteAllowed(policy: RemotePolicy, kind: RemoteKind): boolean {
  if (policy.disableRemoteAccess) return false;
  const listed = policy.allowRemoteAccess;
  return listed === null || listed === undefined || listed.includes(kind);
}

/** Whether the policy leaves any of `kinds` open. */
export function someRemoteAllowed(
  policy: RemotePolicy,
  kinds: readonly RemoteKind[] = REMOTE_KINDS,
): boolean {
  return kinds.some((kind) => remoteAllowed(policy, kind));
}

/** The kinds the policy leaves open, in `REMOTE_KINDS` order. */
export function allowedRemoteKinds(policy: RemotePolicy): RemoteKind[] {
  return REMOTE_KINDS.filter((kind) => remoteAllowed(policy, kind));
}

/** Whether the policy limits remote access at all: a list or the switch. */
export function remoteLimited(policy: RemotePolicy): boolean {
  return allowedRemoteKinds(policy).length < REMOTE_KINDS.length;
}

/** What a connection is: a window (`view`) or a computer's work. */
export type RemoteRole = "view" | "work";

/**
 * How a connection reached this computer: from this computer itself (its
 * loopback or one of its own addresses), through the computer's built-in
 * Tailscale, whose forward arrives on loopback yet comes from another
 * device, or over the network from another device.
 */
export type RemoteRoute = "here" | "tailscale" | "network";

/** What admission knows of a paired device: whether it is a phone, and whether it joined from this computer. */
export type ConnectingDevice = {
  readonly phone: boolean;
  readonly onThisMac?: boolean | undefined;
};

/**
 * The kind one connection of a device is: a phone's is a phone's; a window
 * is another computer's window; work from another account on this computer
 * is that account's, and any other work is another computer's.
 */
export function remoteKindOf(device: ConnectingDevice, role: RemoteRole): RemoteKind {
  if (device.phone) return "phones";
  if (role === "view") return "computer-windows";
  return device.onThisMac === true ? "this-computer-users" : "work-computers";
}

/** Whether a kind is open, as the policy or a reader of it answers. */
export type RemoteAllows = (kind: RemoteKind) => boolean;

/** The reader of `policy`'s answer for each kind. */
export function allowsOf(policy: RemotePolicy): RemoteAllows {
  return (kind) => remoteAllowed(policy, kind);
}

/** Whether a reader leaves any of `kinds` open. */
export function someRemoteAllowedBy(
  allows: RemoteAllows,
  kinds: readonly RemoteKind[] = REMOTE_KINDS,
): boolean {
  return kinds.some(allows);
}

/**
 * Whether the home admits one connection (docs/connection.md, "Who gets
 * in"): its kind is allowed, where work from another account on this
 * computer counts as that account's only from this computer itself, and
 * from anywhere else as another computer's.
 */
export function allowListAdmits(
  allows: RemoteAllows,
  connection: ConnectingDevice & { readonly role: RemoteRole; readonly route: RemoteRoute },
): boolean {
  const kind = remoteKindOf(connection, connection.role);
  return allows(
    kind === "this-computer-users" && connection.route !== "here" ? "work-computers" : kind,
  );
}

/**
 * The roles a device of a saved kind may connect as: a `mac` both, a `view`
 * only as a window and a `work` only as its work.
 */
export function rolesOfKind(kind: "mac" | "view" | "work"): RemoteRole[] {
  if (kind === "view") return ["view"];
  if (kind === "work") return ["work"];
  return ["view", "work"];
}

/**
 * Whether a device may open a connection at all before it says which role:
 * some role its kind has is admitted. Its hello is held to its role again.
 */
export function remoteMayConnect(
  allows: RemoteAllows,
  device: ConnectingDevice & { readonly kind: "mac" | "view" | "work" },
  route: RemoteRoute,
): boolean {
  return rolesOfKind(device.kind).some((role) =>
    allowListAdmits(allows, { ...device, role, route }),
  );
}

/** The kind a switch of a device's row needs: Can control a window's or a phone's, Can take work its work's. */
export function remoteKindForAbility(
  device: ConnectingDevice,
  ability: "control" | "work",
): RemoteKind {
  return remoteKindOf(device, ability === "control" ? "view" : "work");
}

/**
 * The kinds a pairing link may serve, by what it was made for: a phone's
 * link phones, another user's here that user, a computer added by its
 * address its work, a link for a device that only controls a phone or a
 * window, and any other computer link the parts its form left on.
 */
export function inviteKinds(
  request: {
    readonly kind: "mac" | "view" | "work";
    readonly phone?: true | undefined;
    readonly command?: string | undefined;
    readonly abilities?: { readonly control: boolean; readonly work: boolean } | undefined;
  },
  byAddress = false,
): RemoteKind[] {
  if (request.kind === "work") return ["this-computer-users"];
  if (request.phone) return ["phones"];
  if (byAddress) return ["work-computers"];
  if (request.kind === "view") return ["phones", "computer-windows"];
  const parts = request.abilities ?? { control: true, work: true };
  return [
    ...(parts.control ? (["computer-windows"] as const) : []),
    ...(parts.work ? (["work-computers"] as const) : []),
  ];
}
