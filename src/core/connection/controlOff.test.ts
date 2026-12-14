import { CONNECTION_CLOSE, OWN_ABILITIES_LIVE } from "@shared/connection";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { describe, expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { ANOTHER_USER, home } from "../../../tests/helpers/connectionHome";
import { claimLink } from "../devices/dial";
import { changeLists } from "./contractChanges";
import { DEVICE_ABILITIES_CHANGE } from "./controlOff";

/**
 * Turning off a computer's Can control your first mate (docs/devices.md,
 * "What a computer can do"; outside request #341, a computer added to run
 * work only): the first mate's computer cuts that computer's open windows at
 * once, refuses its next window, keeps it on the list, and leaves its work
 * running and told its switches. The real connection and pairing over a
 * scratch folder (tests/helpers/connectionHome.ts).
 */

/** A Mac that controls and takes work; a told window that stays open is closed after a short grace. */
async function macJoined() {
  const at = await home({ removalGraceMs: 50, pairing: { joinsFromAnotherMac: true } });
  const { link } = at.pairing.invite({ kind: "mac", at: at.at });
  await at.connection.settled();
  const grant = await claimLink(link, { kind: "mac", name: "Mini", user: ANOTHER_USER });
  return { at, grant };
}

describe("a computer whose Can control is turned off", () => {
  it("has its open windows cut at once, its next window refused, and its work left running", async () => {
    const { at, grant } = await macJoined();
    const window = await connectClient(grant, { as: "view", changes: [DEVICE_ABILITIES_CHANGE] });
    const olderWindow = await connectClient(grant, { as: "view" });
    const work = await connectClient(grant, {
      as: "work",
      changes: [DEVICE_ABILITIES_CHANGE],
      answer: () => [],
    });
    expect(work.welcome.abilities).toEqual({ control: true, work: true });

    expect(at.pairing.setAbility(grant.deviceId, "control", false)).toEqual({ ok: true });

    // A window that reads the switch hears control-off; an older one reads the
    // first mate out of reach. Neither is told it was removed.
    expect(await window.closed).toBe(CONNECTION_CLOSE.controlOff);
    expect(await olderWindow.closed).toBe(CONNECTION_CLOSE.protocol);
    await expect
      .poll(() => work.lives.filter((live) => live.channel === OWN_ABILITIES_LIVE))
      .toEqual([{ channel: OWN_ABILITIES_LIVE, payload: { control: false, work: true } }]);
    expect(at.pairing.list().map((device) => device.id)).toContain(grant.deviceId);

    // The next window it opens is refused at its hello, before any request.
    const next = await connectClient(grant, { hello: false });
    next.sendRaw(
      JSON.stringify({
        t: "hello",
        protocolVersion: PROTOCOL_VERSION,
        as: "view",
        changes: [],
        ...changeLists([DEVICE_ABILITIES_CHANGE]),
      }),
    );
    expect(await next.closed).toBe(CONNECTION_CLOSE.controlOff);
    expect(at.asked).toEqual([]);

    // Its work is still asked and answers; turned back on, a window is admitted again.
    await expect(at.connection.ask(grant.deviceId, "inf:session:roster", [])).resolves.toEqual([]);
    expect(at.pairing.setAbility(grant.deviceId, "control", true)).toEqual({ ok: true });
    await expect
      .poll(() => work.lives.filter((live) => live.channel === OWN_ABILITIES_LIVE).length)
      .toBe(2);
    await expect(
      connectClient(grant, { as: "view", changes: [DEVICE_ABILITIES_CHANGE] }),
    ).resolves.toMatchObject({ welcome: { catchUp: "reload" } });
  });
});
