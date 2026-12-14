import { HOME_MOVE_REACH_DEVICES_CHANGE } from "@shared/homeMove";
import { answerWindowAsk } from "@shared/windowAnswer";
import { WINDOW_ASK_LIVE, WINDOW_ASK_WORDS } from "@shared/windowAsks";
import { afterEach, describe, expect, it } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { follow, home, stopHomeLinks, stops } from "../../../tests/helpers/homeLinkHarness";
import { DEVICE_REACH_WAIT_MS } from "../homeMove/devicesReach";
import { answerReachAsk, ReachListener } from "../homeMove/reach";
import { homeViewWindows, WINDOW_ASKS } from "../viewWindows";
import { createKeyIdentity } from "./identity";

afterEach(stopHomeLinks);

/**
 * Your devices check the computer the first mate moves to (outside request
 * #386, the Mac's window empty after a move): the home asks a connected
 * window to dial where that computer listens, and the window answers from
 * its own computer, over the real connection, with a real TLS listener.
 */
describe("a window's answer to your devices' check before a move", () => {
  it("dials where that computer listens, pinned to the key the home sent, and a window without the change is never asked", async () => {
    const at = await home();
    const windows = homeViewWindows(at.connection());
    at.hearWindows(windows);
    const mini = createKeyIdentity("Mac mini");
    const [listening, closed] = await Promise.all([claimedPort(), claimedPort()]);
    const listener = new ReachListener({
      own: () => mini,
      addresses: () => [`127.0.0.1:${listening}`],
      log: () => {},
    });
    stops.push(() => listener.close());
    await listener.answer();

    const grant = await at.join();
    const air = follow(grant, { changes: [WINDOW_ASKS, HOME_MOVE_REACH_DEVICES_CHANGE] });
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    const window = { deviceId: grant.deviceId, name: "MacBook Air" };
    const addresses = [`127.0.0.1:${listening}`, `127.0.0.1:${closed}`];
    const answers = async (pin: string) => {
      const reply = windows.ask(window, "inf:devices:reach", [{ addresses, pin }], undefined, {
        change: HOME_MOVE_REACH_DEVICES_CHANGE,
        waitMs: DEVICE_REACH_WAIT_MS,
      });
      await air.until(() => air.lives.some((live) => live.channel === WINDOW_ASK_LIVE));
      const [live] = air.lives.splice(0);
      // The window answers as its own process does (`src/main/view/viewBackend.ts`).
      await answerWindowAsk(
        live?.payload,
        grant.deviceId,
        (asked, args) =>
          asked === "inf:devices:reach"
            ? answerReachAsk(args)
            : Promise.reject(new Error(`not asked: ${asked}`)),
        (id, said) => air.link.invoke("inf:view:answer", [id, said]),
      );
      return reply;
    };

    expect(await answers(mini.pin)).toEqual({
      result: {
        addresses: [
          { address: `127.0.0.1:${listening}` },
          { address: `127.0.0.1:${closed}`, why: "refused" },
        ],
      },
    });
    // Another computer's key at that address is not the computer the first mate moves to.
    expect(await answers(createKeyIdentity("Mac mini").pin)).toEqual({
      result: {
        addresses: [
          { address: `127.0.0.1:${listening}`, why: "other-key" },
          { address: `127.0.0.1:${closed}`, why: "refused" },
        ],
      },
    });

    // A window on an Infinitary without the change reads not checked, and is sent nothing.
    const olderGrant = await at.join("Mac Studio");
    const older = follow(olderGrant, { changes: [WINDOW_ASKS] });
    older.link.start();
    await older.until(() => older.link.state().contact === "in-reach");
    await expect(
      windows.ask(
        { deviceId: olderGrant.deviceId, name: "Mac Studio" },
        "inf:devices:reach",
        [{ addresses, pin: mini.pin }],
        undefined,
        { change: HOME_MOVE_REACH_DEVICES_CHANGE, waitMs: DEVICE_REACH_WAIT_MS },
      ),
    ).rejects.toThrow(WINDOW_ASK_WORDS.noWindow("Mac Studio"));
    expect(older.lives).toEqual([]);
  });
});
