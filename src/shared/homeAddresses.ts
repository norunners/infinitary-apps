import { z } from "zod";
import { COMPUTER, HERE } from "./deviceNames";
import { dialAddressSchema } from "./dialAddress";
import * as m from "./i18n/messages.generated.ts";

/**
 * The most addresses a home keeps that windows gave it (docs/devices.md, "An
 * address a window gave"): its saved file and every answer that lists them
 * refuse more, so this is their one bound.
 */
export const ADDED_ADDRESSES_MAX = 2;

/**
 * The kind of network one of this Mac's own private addresses is on:
 * `local` for the network it shares with nearby devices, `private` for the
 * shared range a private network service hands out (docs/devices.md,
 * "Where devices find this Mac").
 */
export const deviceAddressNetworkSchema = z.enum(["local", "private"]);
export type DeviceAddressNetwork = z.infer<typeof deviceAddressNetworkSchema>;

/**
 * A Linux home's own firewall that may keep its devices out (docs/devices.md,
 * "A home's firewall"): `ufw`, `firewalld`, or NixOS's own `nixos`,
 * with the port a device dials, which it may not let through.
 */
export const deviceFirewallSchema = z.strictObject({
  name: z.enum(["ufw", "firewalld", "nixos"]),
  port: z.number().int().min(1).max(65_535),
});
export type DeviceFirewall = z.infer<typeof deviceFirewallSchema>;

/**
 * A Windows home's own firewall, Windows Defender Firewall, where it may
 * keep its devices out (docs/devices.md, "A home's firewall"): the port a
 * device dials, this app's program, which a rule names, and the network
 * profiles - `domain`, `private` or `public` - that keep it out now.
 * `blockRule`: a rule blocks this app, as Windows writes when its own
 * question was dismissed, so an allowing rule alone does not let devices in.
 * `blockAll`: that profile blocks every incoming connection, allowed or not.
 */
export const windowsFirewallSchema = z.strictObject({
  name: z.literal("windows"),
  port: z.number().int().min(1).max(65_535),
  program: z.string().min(1).max(1024),
  profiles: z
    .array(z.enum(["domain", "private", "public"]))
    .min(1)
    .max(3),
  blockRule: z.boolean(),
  blockAll: z.boolean(),
});
export type WindowsFirewall = z.infer<typeof windowsFirewallSchema>;

/** A home's own firewall that may keep its devices out: a Linux home's, or a Windows home's. */
export type HomeFirewall = DeviceFirewall | WindowsFirewall;

/** A word PowerShell reads as it is: single-quoted, each single quote doubled. */
function powerShellWord(text: string): string {
  return `'${text.replace(/'/g, "''")}'`;
}

/**
 * The one PowerShell line an administrator runs on a Windows home to let
 * its devices in: lets every incoming connection through where the profile
 * blocks them all, takes away the rules that block this app, and lets this
 * app take connections at its port on the profiles that keep them out.
 */
export function windowsFirewallWay(firewall: WindowsFirewall): string {
  const program = powerShellWord(firewall.program);
  const profiles = firewall.profiles
    .map((profile) => profile[0]?.toUpperCase() + profile.slice(1))
    .join(",");
  return [
    ...(firewall.blockAll
      ? [`Set-NetFirewallProfile -Profile ${profiles} -AllowInboundRules True`]
      : []),
    ...(firewall.blockRule
      ? [
          `Get-NetFirewallApplicationFilter -Program ${program} | Get-NetFirewallRule | Where-Object Action -eq Block | Remove-NetFirewallRule`,
        ]
      : []),
    `New-NetFirewallRule -DisplayName 'Infinitary' -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${firewall.port} -Program ${program} -Profile ${profiles}`,
  ].join("; ");
}

/**
 * What Settings -> Devices says of a home's firewall (design skill
 * `components/devices/DevicesTab`, "A home's firewall"): two lines,
 * and the way to let devices in, in mono.
 */
export function firewallWords(firewall: HomeFirewall): { lines: [string, string]; way: string } {
  const { port } = firewall;
  const run = "To let them in, run this once in a terminal:";
  switch (firewall.name) {
    case "windows":
      return {
        lines: [
          `The firewall on ${HERE.this} may keep your other ${COMPUTER.many} out.`,
          m.settingsDevicesWindowsFirewallWay(),
        ],
        way: windowsFirewallWay(firewall),
      };
    case "ufw":
      return {
        lines: [`The firewall on ${HERE.this} may keep your other ${COMPUTER.many} out.`, run],
        way: `sudo ufw allow ${port}/tcp`,
      };
    case "firewalld":
      return {
        lines: [`The firewall on ${HERE.this} may keep your other ${COMPUTER.many} out.`, run],
        way: `sudo firewall-cmd --permanent --add-port=${port}/tcp && sudo firewall-cmd --reload`,
      };
    case "nixos":
      return {
        lines: [
          `The firewall on ${HERE.this} may keep your other ${COMPUTER.many} out.`,
          "To let them in, add this to your NixOS configuration and rebuild it:",
        ],
        way: `networking.firewall.allowedTCPPorts = [ ${port} ];`,
      };
  }
}

/**
 * Where devices find this Mac: its own private addresses right now, bridges
 * left out. `chosen` stays null: a saved choice is read no more, and the
 * field remains so an older client still reads the answer. `current` is the
 * first address. `name` is this computer's name on the local network, when
 * it has one. `firewall`, on a Linux home, is its firewall that may keep
 * devices out; absent when none is known to.
 */
export const deviceAddressesSchema = z.strictObject({
  addresses: z.array(
    z.strictObject({ address: z.string().min(1).max(64), network: deviceAddressNetworkSchema }),
  ),
  chosen: z.string().min(1).max(64).nullable(),
  current: z.string().min(1).max(64).nullable(),
  /** This computer's name on the local network, such as `kuns-macbook-pro.local`, when it has one. */
  name: z.string().min(1).max(253).optional(),
  firewall: deviceFirewallSchema.optional(),
  /** On a Windows home, its firewall that may keep devices out; absent when none is known to. */
  windowsFirewall: windowsFirewallSchema.optional(),
  /**
   * False on a home that cannot set a computer up by its address (a Windows
   * PC): + A computer offers the link and the command instead of the address
   * form. Absent where it can.
   */
  addsByAddress: z.literal(false).optional(),
  /**
   * Addresses a window gave this home after it reached the home there with
   * the home's own key (docs/devices.md, "An address a window gave"),
   * newest first: who gave each, by id and the name Devices shows, and
   * when. Links and welcomes offer them after this computer's own; the
   * connection never listens on them. Absent while there are none.
   */
  added: z
    .array(
      z.strictObject({
        address: dialAddressSchema,
        by: z.string().min(1).max(64),
        byName: z.string().min(1).max(128).optional(),
        at: z.number().int().nonnegative(),
      }),
    )
    .max(ADDED_ADDRESSES_MAX)
    .optional(),
});
export type DeviceAddresses = z.infer<typeof deviceAddressesSchema>;
export type AddedAddress = NonNullable<DeviceAddresses["added"]>[number];

/**
 * What Try it found at the address typed under the Controlling row
 * (docs/view.md, "Out of reach: another address"): `reached` when the first
 * mate's computer answered there with its own key, which this computer then
 * keeps and dials; `other-key` when another computer answered; `no-answer`
 * when nothing did; `not-an-address` for text that names no address; and
 * `no-route` when this computer reaches that first mate only another way,
 * such as through its SSH. Only `reached` keeps anything. `at` is the
 * address dialed.
 */
export const reachAtAnswerSchema = z.strictObject({
  outcome: z.enum(["reached", "other-key", "no-answer", "not-an-address", "no-route"]),
  at: dialAddressSchema.optional(),
});
export type ReachAtAnswer = z.infer<typeof reachAtAnswerSchema>;
