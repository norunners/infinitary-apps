import { PROTOCOL_VERSION } from "@shared/ipc";
import { expect, it } from "vitest";
import { lookFor } from "./cardCompatibility";
import { CONTRACT_CHANGES } from "./contractChanges";
import { unreadLook } from "./viewHello";

// The approved remote allow list (`remote-allow-list.md`): a window built
// before the change, whose strict device list knows no `policy` reason, reads
// such a switch off with no reason, and a window with the change reads it.
const ROW = {
  id: "d1",
  kind: "mac",
  name: "Studio Mac",
  pairedAt: 1,
  abilities: { control: { on: false, fixed: "policy" }, work: { on: true } },
};

it("sends a policy-fixed switch off with no reason to a window without the change", () => {
  const without = CONTRACT_CHANGES.names.filter((name) => name !== "remote-allow-list");
  const older = unreadLook({ protocolVersion: PROTOCOL_VERSION, changes: without });
  expect(lookFor("inf:devices:list", [ROW], older)).toEqual([
    { ...ROW, abilities: { control: { on: false }, work: { on: true } } },
  ]);
  const newer = unreadLook({ protocolVersion: PROTOCOL_VERSION, changes: CONTRACT_CHANGES.names });
  expect(lookFor("inf:devices:list", [ROW], newer)).toEqual([ROW]);
});
