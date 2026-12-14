import type { DeviceGrant } from "@shared/devices";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { JoinedHome } from "./joinedHome";
import { eachKept, keepInWorkFolder } from "./reachAnother";

// Outside request #386 (INF-10489's approved plan, part reach-another-address):
// an address Try it reached the first mate at is kept in this computer's
// window and in its work's grant, and only in a work joined to that same
// first mate.
const grant: DeviceGrant = {
  at: "192.168.1.20:47623",
  also: ["100.101.7.3:47623"],
  // A home's pin as a grant keeps it: 43 characters of base64url.
  homeKey: "h".repeat(43),
  deviceId: "mini",
  kind: "mac",
  key: "key",
  cert: "cert",
};
const given = "203.0.113.9:47623";

function workJoinedTo(joined: DeviceGrant): JoinedHome {
  const work = new JoinedHome(scratchDir("reach-another-work-"));
  work.join(joined, 1_700_000_000_000);
  return work;
}

it("keeps the address that answered first in a work joined to the same first mate", () => {
  const work = workJoinedTo(grant);
  keepInWorkFolder(work.folder(), grant.homeKey, given);
  expect(work.read()?.grant).toEqual({
    ...grant,
    at: given,
    also: ["192.168.1.20:47623", "100.101.7.3:47623"],
  });
});

it("leaves a work joined to another first mate, or reaching it through SSH, as it was", () => {
  const other = workJoinedTo({ ...grant, homeKey: "o".repeat(43) });
  keepInWorkFolder(other.folder(), grant.homeKey, given);
  expect(other.read()?.grant.at).toBe(grant.at);

  const ssh = workJoinedTo({ ...grant, via: "ssh" });
  keepInWorkFolder(ssh.folder(), grant.homeKey, given);
  expect(ssh.read()?.grant.at).toBe(grant.at);
});

it("still moves the live link when a grant before it could not be written", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const moved: string[] = [];
  eachKept(
    () => {
      throw new Error("EPERM: operation not permitted");
    },
    (routes) => moved.push(routes.at),
  )({ at: given, also: [grant.at] });
  expect(moved).toEqual([given]);
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});
