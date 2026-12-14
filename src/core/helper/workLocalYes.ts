import { COMPUTER } from "@shared/deviceNames";
import { UNKNOWN_VERSION } from "@shared/localYes";
import { computerName } from "../devices/computerName";
import type { HostNotifications } from "../host";
import { ShellGroups } from "../placed/shellGroups";
import { createLocalYes, type LocalYes } from "../policy/localYes";
import { LocalYesDoorServer } from "../policy/localYesDoor";
import { localYesNotices } from "../policy/localYesNotices";

export type WorkLocalYesOptions = {
  dataDir: string;
  /** Whether this computer's own policy sets `requireLocalApproval` now. */
  required: () => boolean;
  now?: () => number;
  ask?: HostNotifications["ask"];
  /** The home this computer runs work for, as an update over Remote Login names it. */
  home: () => { deviceId: string; name: string };
  /** This run's own version, the one an update would replace. */
  version: string | undefined;
  log: (line: string) => void;
};

/**
 * The yes at a computer that runs work (docs/managed-policy.md, "A yes on
 * this computer"), as `startHelper` keeps it for one run: its owner, the
 * notification that asks the person here, and the door this computer's
 * window, commands and an update over Remote Login reach it through. Only
 * this run writes it.
 */
export function startWorkLocalYes(options: WorkLocalYesOptions): {
  yes: LocalYes;
  shellGroups: ShellGroups;
  stop: () => void;
} {
  let ownName: string = COMPUTER.One;
  void computerName()
    .then((named) => {
      ownName = named;
    })
    .catch(() => undefined);
  const yes = createLocalYes({
    folder: options.dataDir,
    required: options.required,
    computer: () => ownName,
    ...(options.now ? { now: options.now } : {}),
  });
  const stopAsking = options.ask ? yes.addAsker(localYesNotices(yes, options.ask)) : undefined;
  // The groups the crew's shells here started in, which the door refuses as
  // the crew's even once a program they left running is no longer the run's
  // (docs/axi-commands.md, "Never the crew's"); kept for this run.
  const shellGroups = new ShellGroups();
  const door = new LocalYesDoorServer({
    folder: options.dataDir,
    yes,
    crewShell: (group) => shellGroups.of(group),
    // The home's update over Remote Login asks as its update order over the connection does.
    update: (to) => {
      const home = options.home();
      return yes.gate({
        deviceId: home.deviceId,
        device: home.name,
        kind: "update",
        versions: { from: options.version ?? UNKNOWN_VERSION, to },
      });
    },
  });
  void door
    .open()
    // i18n-exempt: a line in that computer's own log, never shown
    .catch((error) =>
      options.log(`could not open the door to this computer's yes: ${String(error)}`),
    );
  return {
    yes,
    shellGroups,
    stop: () => {
      stopAsking?.();
      door.close();
      yes.stop();
    },
  };
}
