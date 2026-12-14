import type { DeviceView } from "@shared/devices";
import type { HomeMoveProgress, HomeMoveStep } from "@shared/homeMove";
import { LISTED_AT } from "./devicesTab";

/**
 * A first mate move as the move panel's browser tests draw it
 * (docs/devices.md, "Where a move stands"): the captain's own move, 3
 * started tasks, 2.3 GB of projects and a record of 154.6 GB in 1,204,311
 * files, 50 minutes in.
 */

export const MINI: DeviceView = {
  id: "mini",
  kind: "work",
  name: "Mac mini",
  pairedAt: LISTED_AT - 7_200_000,
  inReach: true,
  seenAt: LISTED_AT,
  connectedAt: LISTED_AT - 600_000,
  tasks: 0,
  runs: [],
};

export const GB = 1024 ** 3;
export const STARTED = Date.now() - 50 * 60_000;
const RECORD = Math.round(154.6 * GB);
const COPIED = Math.round(61.2 * GB);

/** The steps 50 minutes in, as the old home's `MoveSteps` keeps them: the copy runs at 1.1 GB a minute. */
export function copying(copy: Partial<HomeMoveStep> = {}): HomeMoveStep[] {
  return [
    { id: "tasks", state: "done", share: 5, fill: 1, done: 3, total: 3, endedAt: STARTED + 60_000 },
    {
      id: "projects",
      state: "done",
      share: 5,
      fill: 1,
      done: 3,
      total: 3,
      ofBytes: Math.round(2.3 * GB),
      endedAt: STARTED + 5 * 60_000,
    },
    {
      id: "list",
      state: "done",
      share: 5,
      fill: 1,
      done: 1_204_311,
      total: 1_204_311,
      endedAt: STARTED + 9 * 60_000,
    },
    {
      id: "copy",
      state: "now",
      share: 75,
      fill: COPIED / RECORD,
      bytes: COPIED,
      ofBytes: RECORD,
      startedAt: STARTED + 9 * 60_000,
      ...copy,
    },
    { id: "last", state: "next", share: 5, fill: 0 },
    { id: "start", state: "next", share: 5, fill: 0 },
  ];
}

export function movePush(
  label: string,
  over: Partial<HomeMoveProgress> & Pick<HomeMoveProgress, "move">,
) {
  return {
    deviceId: "mini",
    name: label,
    stage: "copying",
    text: `Copying your first mate's record to ${label}.`,
    done: COPIED,
    total: RECORD,
    ...over,
  } satisfies HomeMoveProgress;
}

export const rowOf = (panel: Element, id: string) =>
  panel.querySelector(`li[data-step="${id}"]`) as HTMLElement;
