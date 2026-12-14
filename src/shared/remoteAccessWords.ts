import { formatList } from "./i18n/format";
import * as m from "./i18n/messages.generated";
import { allowedRemoteKinds, type RemoteKind, type RemotePolicy } from "./remoteAccess";

/** What the organization's list leaves open, in words. */
export function remoteAllowsWords(allows: readonly RemoteKind[]): string {
  return allows.length === 0
    ? m.settingsPolicyRemoteOff()
    : m.settingsPolicyListAllowedOnly({ items: formatList(allows.map(connectionKindWords)) });
}

/** One kind's name. */
export function connectionKindWords(kind: RemoteKind): string {
  switch (kind) {
    case "phones":
      return m.settingsPolicyRemoteKindPhones();
    case "computer-windows":
      return m.settingsPolicyRemoteKindWindows();
    case "work-computers":
      return m.settingsPolicyRemoteKindWork();
    case "this-computer-users":
      return m.settingsPolicyRemoteKindUsers();
  }
}

/** The organization's remote access as Settings names it, for a notice or a refusal. */
export function remoteAllowsLine(allows: readonly RemoteKind[]): string {
  return `${m.settingsPolicyHeading()} · ${m.settingsPolicyRemote()}: ${remoteAllowsWords(allows)}`;
}

/** The same line for a policy as read. */
export function remotePolicyLine(policy: RemotePolicy): string {
  return remoteAllowsLine(allowedRemoteKinds(policy));
}
