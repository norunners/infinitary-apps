import { describe, expect, it } from "vitest";
import { type POLICY_KEY_RULES, type PolicySource, strictestOf } from "./managedPolicy";
import {
  allowListAdmits,
  allowsOf,
  REMOTE_KINDS,
  type RemoteKind,
  type RemoteRole,
  type RemoteRoute,
  remoteMayConnect,
} from "./remoteAccess";

/**
 * The rule (docs/managed-policy.md, "Remote access by kind", from the approved
 * enterprise remote allow list plan): the home admits a connection only when
 * its kind is in the list of every source that names `allowRemoteAccess`, no
 * source turns `disableRemoteAccess` on and every source could be read; work
 * from another account on this computer is that account's kind only from this
 * computer itself, and from anywhere else another computer's work.
 *
 * A bounded check on the real merge (`strictestOf` with the app's own key
 * table) and the real admission (`allowListAdmits`, `remoteMayConnect`): every
 * list of up to two sources, each unreadable, naming nothing, turning remote
 * access off or listing any of the sixteen sets of kinds, and every list of
 * three whose third is unreadable, off, an empty list or every kind, against
 * every device fact a connection carries - phone or not, joined from this
 * computer, from another or unknown, as a window or as work, from this
 * computer itself, through Tailscale or over the network. The expected answer is worked out here from the rule's
 * sentences, never from the code it checks.
 */

type State =
  | { kind: "unreadable" }
  | { kind: "silent" }
  | { kind: "off" }
  | { kind: "list"; kinds: readonly RemoteKind[] };

const SUBSETS: RemoteKind[][] = Array.from({ length: 1 << REMOTE_KINDS.length }, (_, mask) =>
  REMOTE_KINDS.filter((_, at) => mask & (1 << at)),
);
const STATES: State[] = [
  { kind: "unreadable" },
  { kind: "silent" },
  { kind: "off" },
  ...SUBSETS.map((kinds) => ({ kind: "list" as const, kinds })),
];

function sourceOf(state: State): Pick<PolicySource, "state" | "values"> {
  if (state.kind === "unreadable") return { state: "unreadable", values: {} };
  if (state.kind === "silent") return { state: "read", values: {} };
  if (state.kind === "off") return { state: "read", values: { disableRemoteAccess: true } };
  return { state: "read", values: { allowRemoteAccess: [...state.kinds] } };
}

function* sourceLists(): Generator<State[]> {
  yield [];
  for (const one of STATES) {
    yield [one];
    for (const two of STATES) {
      yield [one, two];
      // Three sources: the third from a smaller set keeps the run short.
      for (const three of [STATES[0], STATES[2], STATES[3], STATES[STATES.length - 1]])
        if (three) yield [one, two, three];
    }
  }
}

/** The kind of a connection, as docs/managed-policy.md names each kind. */
function kindOf(
  phone: boolean,
  onThisMac: boolean | undefined,
  role: RemoteRole,
  route: RemoteRoute,
): RemoteKind {
  if (phone) return "phones";
  if (role === "view") return "computer-windows";
  return onThisMac === true && route === "here" ? "this-computer-users" : "work-computers";
}

function expected(
  states: readonly State[],
  connection: {
    phone: boolean;
    onThisMac: boolean | undefined;
    role: RemoteRole;
    route: RemoteRoute;
  },
): boolean {
  const kind = kindOf(connection.phone, connection.onThisMac, connection.role, connection.route);
  for (const state of states) {
    if (state.kind === "unreadable" || state.kind === "off") return false;
    if (state.kind === "list" && !state.kinds.includes(kind)) return false;
  }
  return true;
}

const ROLES: RemoteRole[] = ["view", "work"];
const ROUTES: RemoteRoute[] = ["here", "tailscale", "network"];
const PLACES: (boolean | undefined)[] = [true, false, undefined];

describe("remote access by kind", () => {
  it("admits a connection only when every source allows its kind", () => {
    let checked = 0;
    for (const states of sourceLists()) {
      const allows = allowsOf(strictestOf<typeof POLICY_KEY_RULES>(states.map(sourceOf)));
      for (const phone of [true, false])
        for (const onThisMac of PLACES)
          for (const route of ROUTES) {
            for (const role of ROLES) {
              const connection = { phone, onThisMac, role, route };
              const want = expected(states, connection);
              if (allowListAdmits(allows, connection) !== want)
                expect({ states, connection, admitted: !want }).toBeUndefined();
              checked++;
            }
            // Before its hello a device may connect when some role its kind has is admitted.
            for (const kind of ["mac", "view", "work"] as const) {
              const roles: RemoteRole[] =
                kind === "mac" ? ["view", "work"] : kind === "view" ? ["view"] : ["work"];
              const want = roles.some((role) =>
                expected(states, { phone, onThisMac, role, route }),
              );
              if (remoteMayConnect(allows, { kind, phone, onThisMac }, route) !== want)
                expect({ states, kind, phone, onThisMac, route, may: !want }).toBeUndefined();
              checked++;
            }
          }
    }
    // 1 + 19 + 19 * 19 + 19 * 19 * 4 lists of sources, each against 2 * 3 * 3 * (2 + 3) connections.
    expect(checked).toBe(164_250);
  });
});
