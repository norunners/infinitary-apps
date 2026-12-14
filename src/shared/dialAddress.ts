import { z } from "zod";

const hostLabel = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST_NAME = new RegExp(`^(?=.{1,253}$)${hostLabel}(?:\\.${hostLabel})*$`, "i");
const IPV6 = /^[0-9a-f:.]{2,45}$/i;

/**
 * Where a device dials, as `host:port`: an IPv4 address, a bracketed IPv6
 * address, or a name the device resolves. It is what a link advertises,
 * which is separate from where the connection listens.
 */
export const dialAddressSchema = z.string().refine((text) => splitDialAddress(text) !== null, {
  // i18n-exempt: this is a schema diagnostic, not the localized recovery message.
  message: "Expected host:port",
});

export function splitDialAddress(text: string): { host: string; port: number } | null {
  const match = /^(?:\[([^\]]+)\]|([^:[\]]+)):(\d{1,5})$/.exec(text);
  if (!match) return null;
  const [, v6, name, portText] = match;
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  if (v6 !== undefined) return IPV6.test(v6) && v6.includes(":") ? { host: v6, port } : null;
  return name !== undefined && HOST_NAME.test(name) ? { host: name, port } : null;
}

/**
 * The address a person typed to reach their first mate at another address
 * (docs/view.md, "Out of reach: another address"), as a dial address: `host`
 * alone takes `port`, `host:port` and a bracketed IPv6 `[host]:port` stand
 * as typed, and a bare IPv6 address takes `port` in brackets. Null for text
 * that names no dial address.
 */
export function typedDialAddress(text: string, port: number): string | null {
  const typed = text.trim();
  if (typed.length === 0 || typed.length > 260) return null;
  if (splitDialAddress(typed)) return typed;
  const bare = typed.includes(":") ? `[${typed}]:${port}` : `${typed}:${port}`;
  return splitDialAddress(bare) ? bare : null;
}
