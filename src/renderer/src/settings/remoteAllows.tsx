import { inviteKinds, type RemoteKind } from "@shared/remoteAccess";
import { remoteAllowsLine } from "@shared/remoteAccessWords";

/** The organization's list above the devices, when it limits them. */
export function RemoteAllowsNotice({ allows }: { allows: readonly RemoteKind[] }) {
  return (
    <div className="fm-devices-say" data-devices-remote-policy="" role="status">
      {remoteAllowsLine(allows)}
    </div>
  );
}

/** The link each Add button makes: a computer's, a phone's, another account's here. */
const ADD_LINKS = {
  mac: { kind: "mac" },
  phone: { kind: "mac", phone: true },
  user: { kind: "work", command: "another-user" },
} as const;

/** Whether the organization's list leaves an Add button something to pair. */
export function addOpen(
  allows: readonly RemoteKind[] | undefined,
  add: keyof typeof ADD_LINKS,
): boolean {
  return !allows || inviteKinds(ADD_LINKS[add]).some((kind) => allows.includes(kind));
}
