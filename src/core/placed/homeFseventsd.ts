import {
  type ComputerResourcesView,
  FSEVENTSD_AUTO_OFF_ORDER,
  FSEVENTSD_RESTART_ORDER,
  fseventsdAutoOffResultSchema,
  fseventsdRestartResultSchema,
} from "@shared/resources";
import { FSEVENTSD_AUTO_RESTART } from "../connection/cardCompatibility";
import { listsChange } from "../connection/contractChanges";
import { askedInFrontOf } from "../devices/askedInFrontOf";
import type { HomeDevices } from "../devices/homeDevices";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { StandIns } from "../standIns";
import type { SettingsStore } from "../storage/settingsStore";
import { fseventsdHelperPath } from "./fseventsdAutoRestart";
import { FseventsdCards } from "./fseventsdCards";
import { FseventsdOffCards } from "./fseventsdOffCards";
import {
  type FseventsdRun,
  reachesNoFseventsd,
  requestAutoRestartOff,
  requestFseventsdRestart,
} from "./fseventsdRestart";

/**
 * The home's file change service cards: the restart card and, when Computer
 * cleanup goes off, the card that offers to remove each opted-in Mac's automatic
 * restart (docs/fseventsd.md). Answers the observer each resource view goes to.
 */
export function startHomeFseventsd({
  homeName,
  app,
  watched,
  supervisor,
  settings,
  standIns,
  homeDevices,
}: {
  homeName: () => string;
  app: Parameters<typeof fseventsdHelperPath>[0];
  watched: () => boolean;
  supervisor: Pick<CrewSupervisor, "cards" | "hostOps">;
  settings: Pick<
    SettingsStore,
    | "fseventsdRestartPending"
    | "setFseventsdRestartPending"
    | "fseventsdAutoNoted"
    | "setFseventsdAutoNoted"
    | "fseventsdOptedIn"
    | "setFseventsdOptedIn"
  >;
  standIns: Pick<StandIns, "isolatedResources" | "fseventsdFixture" | "fseventsdFixturePrompt">;
  homeDevices: Pick<HomeDevices, "pairing" | "work">;
}): (view: ComputerResourcesView) => void {
  const { work: workDevices } = homeDevices;
  const here: FseventsdRun = {
    isolated: standIns.isolatedResources === true,
    fixture: standIns.fseventsdFixture,
    fixturePrompt: standIns.fseventsdFixturePrompt,
  };
  const raise: ConstructorParameters<typeof FseventsdCards>[0]["raise"] = (card, options) =>
    supervisor.cards.hostCards.raiseHostCard(card, options);
  const chosen = (id: string) => supervisor.cards.chosenAction(id);
  const withdraw = (id: string) =>
    supervisor.cards.hostCards.withdrawHostCard(id, "fseventsd-reading-ended");
  // An administrator prompt opens only where it was pressed (docs/fseventsd.md).
  const inFrontOf = (computerId: string | null): boolean =>
    !(computerId === null && reachesNoFseventsd(here)) &&
    askedInFrontOf(
      computerId,
      () => homeDevices.pairing.list(),
      (device) => device.system === "macos",
    );
  const fileEvents = new FseventsdCards({
    homeName,
    raise,
    chosen,
    pending: (id) => settings.fseventsdRestartPending(id),
    keepPending: (id, incident) => settings.setFseventsdRestartPending(id, incident),
    autoNoted: (id) => settings.fseventsdAutoNoted(id),
    keepAutoNoted: (id, at) => settings.setFseventsdAutoNoted(id, at),
    withdraw,
    watched,
    inFrontOf,
    restart: async (computerId, { pid, started }, automatic) => {
      if (computerId === null) {
        return requestFseventsdRestart(
          { pid, started },
          here,
          automatic ? fseventsdHelperPath(app) : undefined,
        );
      }
      const raw = await workDevices.ask(
        computerId,
        FSEVENTSD_RESTART_ORDER,
        automatic ? [{ pid, started }, { automatic: true }] : [{ pid, started }],
      );
      return fseventsdRestartResultSchema.parse(raw);
    },
  });
  const automaticOff = new FseventsdOffCards({
    homeName,
    raise,
    chosen,
    withdraw,
    watched,
    optedIn: () => settings.fseventsdOptedIn(),
    keepOptedIn: (id, name) => settings.setFseventsdOptedIn(id, name),
    canTurnOff: (id) =>
      id === null || listsChange(workDevices.version(id)?.changes, FSEVENTSD_AUTO_RESTART),
    inFrontOf,
    turnOff: async (computerId) => {
      if (computerId !== null)
        return fseventsdAutoOffResultSchema.parse(
          await workDevices.ask(computerId, FSEVENTSD_AUTO_OFF_ORDER, []),
        );
      return requestAutoRestartOff(fseventsdHelperPath(app), here);
    },
  });
  const existing = [...supervisor.cards.values()];
  fileEvents.restore(existing);
  automaticOff.restore(existing);
  supervisor.hostOps.setFseventsd(fileEvents);
  supervisor.hostOps.setFseventsdOff(automaticOff);
  return (view) => {
    fileEvents.observe(view);
    automaticOff.observe(view);
  };
}
