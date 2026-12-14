import type { CoreServices } from "@core/coreServices";
import { createKeyIdentity } from "@core/devices/identity";
import { devicesReach } from "@core/homeMove/devicesReach";
import { ReachListener } from "@core/homeMove/reach";
import { devicesReachHost } from "@core/homeMove/wiring";
import { homeViewWindows } from "@core/viewWindows";
import { isPhone } from "@shared/devices";
import { HOME_REACH_LISTEN_MS } from "@shared/homeMove";
import { claimedPort } from "./claimedPort";

/**
 * The move-reach part (scripts/phone-test-plan.ts) on the test home: the computer a move goes to, standing in as the
 * core's own reach listener with a key of its own (`ReachListener`), which the home asks the phone to check through the
 * core's own device hosts and window ask (`devicesReachHost`, `ViewWindows`); and the home answering at another port
 * while the phone keeps the old one, with another computer's key and a closed port beside it for Try it.
 */
export type PhoneMoveReachHome = {
  services: Pick<CoreServices, "computers" | "workDevices" | "devices">;
  /** Ends the home's connection and opens it again at `port`. */
  listenAt: (port: number) => Promise<void>;
};

export function phoneMoveReachControls(home: PhoneMoveReachHome) {
  // The core's window asks are its own; the phone's answers to these asks are handed here (`heard`).
  const windows = homeViewWindows(home.services.workDevices);
  let answer: unknown = null;
  const asking: Pick<typeof windows, "ask"> = {
    ask: async (...args) => {
      const asked = await windows.ask(...args);
      answer = asked.result;
      return asked;
    },
  };
  const listeners: ReachListener[] = [];
  // A reach listener stops `HOME_REACH_LISTEN_MS` after its last ask, sooner than the part's pictures take.
  const keepListening = setInterval(() => {
    for (const listener of listeners) void listener.answer();
  }, HOME_REACH_LISTEN_MS / 2);
  keepListening.unref();
  let moved = "";
  const listening = (port: number, name = "Test Mac Studio") => {
    const own = createKeyIdentity(name);
    const listener = new ReachListener({
      own: () => own,
      addresses: () => [`127.0.0.1:${port}`],
      log: () => {},
    });
    listeners.push(listener);
    return { listener, pin: own.pin };
  };
  const phone = () => {
    const found = home.services.computers.list().find((device) => isPhone(device));
    if (!found) throw new Error("No phone is paired with the test home");
    return found;
  };
  return {
    /**
     * Hands the phone's `inf:view:answer` to these asks too; the core's own window asks hold none of their ids, and
     * answer it as they answer any other.
     */
    heard(channel: string, args: unknown, actor: unknown): void {
      if (channel !== "inf:view:answer" || !Array.isArray(args)) return;
      const [id, answer] = args as [unknown, unknown];
      if (typeof id === "string")
        windows.answered(id, answer, actor as Parameters<typeof windows.answered>[2]);
    },
    async command(command: string): Promise<unknown> {
      switch (command) {
        // A move's reach check: the computer it goes to listens at one address with its own key, another computer
        // with a key of its own at a second, and nothing at a third; the home asks the phone to dial all three, as it
        // asks every device before a move.
        case "POST move-reach-ask": {
          const to = await claimedPort();
          const other = await claimedPort();
          const closed = await claimedPort();
          const { listener, pin } = listening(to);
          const listened = [
            await listener.answer(),
            await listening(other, "Test Mac Pro").listener.answer(),
          ];
          if (listened.some(({ addresses }) => addresses.some((each) => "failure" in each)))
            throw new Error(
              `The computers a move could go to could not listen: ${JSON.stringify(listened)}`,
            );
          const ask = {
            addresses: [`127.0.0.1:${to}`, `127.0.0.1:${other}`, `127.0.0.1:${closed}`],
            pin,
          };
          const { id } = phone();
          answer = null;
          const found = await devicesReach(
            devicesReachHost(home.services, asking),
            "test-mac-studio",
            ask,
          );
          return { asked: ask.addresses, found: found.find((each) => each.id === id), answer };
        }
        // The home now answers at another port the phone does not keep; another computer's key answers at a third, and
        // nothing at a fourth.
        case "POST reach-another-start": {
          const otherPort = await claimedPort();
          const { listener } = listening(otherPort);
          await listener.answer();
          const closed = await claimedPort();
          const at = await claimedPort();
          await home.listenAt(at);
          moved = `127.0.0.1:${at}`;
          return { otherKey: `127.0.0.1:${otherPort}`, closed: `127.0.0.1:${closed}`, moved };
        }
        // The phone gives the address once its connection there is in reach, which may come after the page shows it:
        // the addresses the core keeps as given, each with the device that gave it.
        case "GET reach-another-given": {
          const kept = () =>
            (home.services.devices.addresses().added ?? []).map(({ address, by }) => ({
              address,
              by,
            }));
          for (
            let waited = 0;
            waited < 20_000 && !kept().some((each) => each.address === moved);
            waited += 250
          )
            await new Promise((resolve) => setTimeout(resolve, 250));
          return { kept: kept(), phone: phone().id };
        }
        default:
          return undefined;
      }
    },
    stop(): void {
      clearInterval(keepListening);
      for (const listener of listeners) listener.close();
    },
  };
}
