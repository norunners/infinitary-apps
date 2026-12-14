import { z } from "zod";

/** Tailscale admin console DNS page (MagicDNS and HTTPS certificates). */
export const TAILSCALE_CONSOLE_DNS_URL = "https://login.tailscale.com/admin/dns";

export const tailscaleStateSchema = z.enum(["off", "starting", "needs-login", "running", "error"]);
export type TailscaleState = z.infer<typeof tailscaleStateSchema>;

/**
 * Caller facts reported by Tailscale's WhoIs for an incoming connection.
 * Shown as an extra fact on Settings -> Devices and never used to admit or refuse.
 */
export const tailscaleCallerSchema = z.strictObject({
  nodeName: z.string().max(255).optional(),
  dnsName: z.string().max(255).optional(),
  loginName: z.string().max(255).optional(),
  displayName: z.string().max(255).optional(),
  tailscaleIP: z.string().max(64).optional(),
});
export type TailscaleCaller = z.infer<typeof tailscaleCallerSchema>;

export const tailscaleStatusSchema = z.strictObject({
  enabled: z.boolean(),
  state: tailscaleStateSchema,
  available: z.boolean(),
  authUrl: z.string().max(2048).optional(),
  account: z.string().max(255).optional(),
  tailnet: z.string().max(255).optional(),
  deviceName: z.string().max(255).optional(),
  dnsName: z.string().max(255).optional(),
  ips: z.array(z.string().max(64)).max(8),
  keyExpiry: z.string().max(64).optional(),
  magicDnsEnabled: z.boolean().optional(),
  httpsEnabled: z.boolean().optional(),
  certDomains: z.array(z.string().max(255)).max(8).optional(),
  error: z.string().max(500).optional(),
});
export type TailscaleStatus = z.infer<typeof tailscaleStatusSchema>;

export const DEFAULT_TAILSCALE_STATUS: TailscaleStatus = {
  enabled: false,
  state: "off",
  available: true,
  ips: [],
};

/**
 * What a connected computer says of its own network beside its built-in
 * Tailscale status (`computer-private-network`): whether it holds a
 * private-network address of its own, as the Tailscale app gives it, so
 * Settings -> Devices counts it on Tailscale with built-in Tailscale off.
 */
export const computerNetworkSchema = z.strictObject({
  privateNetwork: z.boolean(),
});
export type ComputerNetwork = z.infer<typeof computerNetworkSchema>;

/** Contract change name for a computer's own private-network report. */
export const COMPUTER_PRIVATE_NETWORK_CHANGE = "computer-private-network";

/**
 * What a paired phone says of its own Tailscale (`phone-tailscale`): whether
 * Tailscale in its app runs, and whether it holds a private-network address
 * of its own, as the Tailscale app gives it, so Settings -> Devices can say
 * whether it reaches the first mate's computer from another network.
 */
export const phoneTailscaleSchema = z.strictObject({
  inApp: z.boolean(),
  privateNetwork: z.boolean(),
});
export type PhoneTailscale = z.infer<typeof phoneTailscaleSchema>;

/** Contract change name for a phone's own Tailscale report. */
export const PHONE_TAILSCALE_CHANGE = "phone-tailscale";

/** Built-in Tailscale status reported for one connected desktop computer. */
export const deviceTailscaleSchema = z.strictObject({
  deviceId: z.string().min(1).max(64),
  status: tailscaleStatusSchema,
  needsUpdate: z.literal(true).optional(),
  /** It holds a private-network address of its own (`computer-private-network`). */
  privateNetwork: z.literal(true).optional(),
});
export type DeviceTailscale = z.infer<typeof deviceTailscaleSchema>;

/** Contract change name for built-in Tailscale controls across connected computers. */
export const COMPUTER_TAILNET_CHANGE = "computer-tailnet";

/** Orders the home asks a connected work computer for its own built-in Tailscale device. */
export const tailscaleOrders = {
  "inf:tailscale:status": {
    effect: "read",
    request: z.tuple([]),
    response: tailscaleStatusSchema,
  },
  "inf:tailscale:set": {
    effect: "change",
    request: z.tuple([z.strictObject({ enabled: z.boolean() })]),
    response: tailscaleStatusSchema,
  },
  "inf:tailscale:logout": {
    effect: "change",
    request: z.tuple([]),
    response: tailscaleStatusSchema,
  },
} as const;

export type TailscaleOrderChannel = keyof typeof tailscaleOrders;
export const TAILSCALE_ORDER_CHANNELS = Object.keys(tailscaleOrders) as TailscaleOrderChannel[];
export type TailscaleOrderRequest<C extends TailscaleOrderChannel> = z.infer<
  (typeof tailscaleOrders)[C]["request"]
>;
export type TailscaleOrderResponse<C extends TailscaleOrderChannel> = z.infer<
  (typeof tailscaleOrders)[C]["response"]
>;

export function isTailscaleOrderChannel(channel: string): channel is TailscaleOrderChannel {
  return Object.hasOwn(tailscaleOrders, channel);
}

/**
 * Builds the Tailscale device hostname (`infinitary-` plus the computer's name),
 * normalized to a valid lowercase DNS label of at most 63 characters.
 */
export function tailscaleHostname(computerName: string): string {
  const cleaned = computerName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const suffix = cleaned.length > 0 ? cleaned : "computer";
  const prefix = "infinitary-";
  const combined = `${prefix}${suffix}`;
  return combined.slice(0, 63).replace(/-+$/g, "") || "infinitary-computer";
}

/**
 * Picks the short Tailscale device name to display on a device row
 * ("reached over Tailscale as <name>").
 */
export function tailscaleCallerLabel(caller: TailscaleCaller | undefined): string | undefined {
  if (!caller) return undefined;
  const node = caller.nodeName?.trim();
  if (node) return node;
  const dns = caller.dnsName?.trim().replace(/\.$/, "");
  if (dns) return dns.split(".")[0] || dns;
  const ip = caller.tailscaleIP?.trim();
  if (ip) return ip;
  return undefined;
}

/**
 * A built-in Tailscale device's `host:port` targets at `port`, as links,
 * welcomes and a move offer them: each IPv4 Tailscale address, then its
 * MagicDNS name; IPv6 addresses are left out.
 */
export function tailscaleTargetsOf(
  ips: readonly string[],
  dnsName: string | undefined,
  port: number,
): string[] {
  return [
    ...ips.filter((ip) => !ip.includes(":")).map((ip) => `${ip}:${port}`),
    ...(dnsName ? [`${dnsName}:${port}`] : []),
  ];
}

/** True when a `host:port` target looks like a Tailscale IPv4 (`100.64.0.0/10`) or MagicDNS name (`*.ts.net`). */
export function isTailscaleDialTarget(at: string): boolean {
  const lastColon = at.lastIndexOf(":");
  if (lastColon <= 0) return false;
  let host = at.slice(0, lastColon).trim();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host.toLowerCase().endsWith(".ts.net")) return true;
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const a = Number(parts[0]);
  const b = Number(parts[1]);
  const c = Number(parts[2]);
  const d = Number(parts[3]);
  if (![a, b, c, d].every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return false;
  return a === 100 && b >= 64 && b <= 127;
}
