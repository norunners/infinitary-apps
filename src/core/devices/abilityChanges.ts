import type { AbilityAnswer, DeviceAbility } from "@shared/deviceAbilities";
import type { DeviceView } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { englishOf } from "@shared/i18n/said";
import { type RepoView, runsOnSaid } from "@shared/repos";
import { moveProjectsHome } from "./computers";

/**
 * The captain turning one switch of a computer on the list (docs/devices.md,
 * "What a computer can do"), answered on the first mate's computer: the
 * pairing keeps it, the projects that ran on a computer that takes no new
 * work run on this computer after, and Activity says what changed and, when
 * the captain turned it from another computer's window, where.
 */
export function setDeviceAbility(
  options: {
    devices: {
      setAbility(deviceId: string, ability: DeviceAbility, on: boolean): AbilityAnswer;
      list(): DeviceView[];
    };
    repos: { list(): RepoView[]; setRunsOn(id: string, deviceId: string | null): RepoView };
    broadcastEvent: (event: FmEvent) => void;
  },
  deviceId: string,
  ability: DeviceAbility,
  on: boolean,
  /** The device id of the window that turned it, or undefined for this computer's own. */
  view: string | undefined,
): AbilityAnswer {
  const before = options.devices.list().find((device) => device.id === deviceId);
  const was = before?.abilities?.[ability].on;
  const answer = options.devices.setAbility(deviceId, ability, on);
  if (!answer.ok || !before || was === on) return answer;
  // Tasks already started there finish there; only the next task's place moves.
  const moved: RepoView[] = [];
  if (ability === "work" && !on)
    moveProjectsHome(
      {
        list: () => options.repos.list(),
        setRunsOn: (id, to) => {
          const repo = options.repos.setRunsOn(id, to);
          moved.push(repo);
          return repo;
        },
      },
      deviceId,
    );
  const changedOn =
    view && view !== deviceId
      ? options.devices.list().find((device) => device.id === view)?.name
      : view === deviceId
        ? before.name
        : undefined;
  options.broadcastEvent({
    type: "device_ability",
    deviceId,
    name: before.name,
    ability,
    on,
    ...(changedOn ? { changedOn } : {}),
  });
  // Each reader of a project's Runs on - Settings, another computer's window,
  // the phone - reads it again on this event, as for a Runs on the captain chose.
  for (const repo of moved) {
    const fact = runsOnSaid(repo.name, null, true);
    options.broadcastEvent({
      type: "repo_runs_on",
      repoId: repo.id,
      name: repo.name,
      runsOn: repo.runsOn ?? null,
      text: englishOf(fact),
      said: fact,
    });
  }
  return answer;
}
