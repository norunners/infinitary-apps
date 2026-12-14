import type { BuildIdentity } from "@shared/buildIdentity";
import type { ComputerReach, DeviceChip, DeviceSsh, DeviceView } from "@shared/devices";
import type { DeviceUpdateRefusalLine } from "@shared/deviceUpdateNudge";
import type { FmEvent } from "@shared/events";
import type { Said } from "@shared/i18n/said";
import type {
  RemoteLoginConfirmQuestion,
  RemoteLoginPasswordQuestion,
  RemoteLoginRefusal,
  RemoteLoginUpdateOptions,
} from "@shared/remoteLogin";
import type { SystemPackageKind, UpdateDownload } from "@shared/workUpdate";
import type { WorkDevices } from "../placed/workDevices";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import type { RestartHost } from "./computerRestart";
import type { DevicePairing } from "./pairing";
import type { BeforeUpdateSteps } from "./remoteLoginUbuntu";

/** One step of an update over the connection, as the feed says it. */
export type DeviceUpdateEvent = Extract<FmEvent, { type: "device_update" }>;

/** What the list needs; a restart's SSH route and feed lines are `RestartHost`'s. */
export type ComputersOptions = Pick<RestartHost, "restartOverSsh" | "onNote"> & {
  pairing: DevicePairing;
  homeWorkId?: string | undefined;
  work: WorkDevices;
  tasks: TaskService;
  repos: RepoRegistry;
  /** Each task started on that computer stops (`CrewSessions.stopTasksOn`), resolving once each is closed. */
  stopTasks: (deviceId: string) => Promise<void>;
  /**
   * A task whose computer moved repoints, with its unstarted descendants
   * (`TaskPlacement.runsOnChanged`), as one whose computer was forgotten does.
   */
  runsOnMoved?: (taskId: string) => void;
  /**
   * The captain's move of one started task off a computer out of reach to
   * `to`, leaving behind what only that computer holds
   * (`TaskMoves.requestComputerMove` with `leaveBehind`); a refusal is text.
   */
  carryTask?: (taskId: string, to: string) => Promise<{ ok: boolean; text: string }>;
  /** Every closed task's work there comes here (`PlacedSessions.bringHome`); rejects when some could not. */
  bringHome: (deviceId: string) => Promise<void>;
  /**
   * The computer's crew pauses for its update (`CrewUpdates.pauseForUpdate`;
   * docs/devices.md, "Saving work before an update"), resolving `saved`
   * once each running turn there stopped and telling `waiting` meanwhile
   * which tasks' turns it waits for, or once `caughtUp` reads true; `withdrawn`
   * once `signal` aborts first (Update later). Aborting `cut` (the save's
   * limit passed) cuts each turn still running there from here, as for a
   * computer that does not save its own work, and it resolves `saved` once they ended or a
   * quit's settle time passed. `resumeTasks` carries it on once the update
   * is over, whatever came of it.
   */
  pauseTasks?: (
    deviceId: string,
    options: {
      signal: AbortSignal;
      waiting: (tasks: string[]) => void;
      caughtUp?: () => boolean;
      cut?: AbortSignal;
    },
  ) => Promise<"saved" | "withdrawn">;
  resumeTasks?: (deviceId: string) => void;
  /**
   * The tasks whose turn an update stopped and which have not started
   * again, by title, under the id of the computer they run on
   * (`CrewUpdates.resumingByComputer`), read when the inbox changed.
   */
  resumingTasks?: () => ReadonlyMap<string, readonly string[]>;
  /**
   * Monotonic inbox write sequence backing `resumingTasks`: when provided,
   * `list()` skips re-reading `resumingTasks()` while this value is unchanged.
   */
  resumingVersion?: () => number;
  /**
   * Whether a computer reads updating moved (`updatingOf`): its update
   * began or ended, or it went quiet past `UPDATE_RETURN_MS`.
   */
  updatingChanged?: () => void;
  /**
   * Removes what Firstmate set up on a computer added by its address, over
   * Remote Login (`RemoteLogin.removeThere`): true once nothing is left there
   * for it to hear. Absent, a computer removed out of reach always hears it
   * the next time it dials.
   */
  removeThere?: (device: DeviceView) => Promise<boolean>;
  /**
   * This Mac's own versions - of Firstmate, when it is known, and of the
   * contract it speaks - which a computer's are measured against.
   */
  home?: { app?: string; contract: string; build?: BuildIdentity };
  /**
   * Whether that computer's administrator policy, as it said it, keeps it on
   * stable releases (docs/managed-policy.md, "The update channel"): Update
   * then sends it no alpha.
   */
  keepsStable?: (deviceId: string) => boolean;
  /** Updates Firstmate on a computer added by its address, over Remote Login (`RemoteLogin.update`). */
  updateOverRemoteLogin?: (
    deviceId: string,
    options?: RemoteLoginUpdateOptions & BeforeUpdateSteps,
  ) => Promise<DeviceView | RemoteLoginPasswordQuestion | RemoteLoginConfirmQuestion>;
  /**
   * Whether this computer has a Firstmate for that computer's system: its own,
   * or the one published for it (docs/devices.md, "Infinitary for another system").
   */
  canSend?: (device: DeviceView) => boolean;
  /**
   * Gets and checks the Firstmate published for that computer's system before
   * it is asked to update, so its copy starts at once; answers why it could
   * not, or null.
   */
  prepare?: (device: DeviceView) => Promise<RemoteLoginRefusal | null>;
  /**
   * Where this computer's version is published for a Mac to download itself
   * (docs/devices.md, "Downloading over the connection"), with its SHA-256,
   * looked up without downloading it here; null for a development or
   * unpublished version, or a lookup that did not answer.
   */
  download?: (device: DeviceView) => Promise<UpdateDownload | null>;
  /**
   * This Mac's version of Infinitary's Ubuntu package, got and checked
   * (`FarBuilds.for`), as the package install order names it: its size and
   * SHA-256, or why it could not be had (docs/devices.md, "Updating a
   * package over the connection").
   */
  packageDeb?: (
    chip: DeviceChip,
  ) => Promise<{ size: number; sha256: string } | { refusal: RemoteLoginRefusal }>;
  /**
   * The line that updates Infinitary's system package of `kind` there by
   * hand to this Mac's version, from where that package is published; null
   * for an unpublished version, or a lookup that did not answer.
   */
  packageLine?: (chip: DeviceChip, kind: SystemPackageKind) => Promise<string | null>;
  /** How often a download's count is asked over the connection, and a send's said; a second unless a test says. */
  countEveryMs?: number;
  emitUpdate?: (event: DeviceUpdateEvent) => void;
  /** A refused update's lines, whole and once per attempt, after the feed said each. */
  refused?: (deviceId: string, lines: readonly DeviceUpdateRefusalLine[]) => void;
  /**
   * Where this Mac's own SSH connection to a computer stands
   * (`SshConnections.state`), for one it reaches that way; none while no
   * such connection is kept.
   */
  ssh?: (deviceId: string) => DeviceSsh | undefined;
  /** The one reach value (`reachFrom`), for Remove's words. Absent, out of reach. */
  reachOf?: (deviceId: string) => ComputerReach;
  /** How long an update waits for the computer to come back on this Mac's version. */
  updateWaitMs?: number;
  /** The list, whole, after any change. */
  emit: (devices: DeviceView[]) => void;
  /** A problem for the feed: words, or the app's own words as a saved fact (docs/i18n.md, "Saved facts"). */
  onProblem: (line: string | Said) => void;
  now: () => number;
  /** Runs `run` once after `ms`, answering how to cancel it; a timer by default. */
  schedule?: (ms: number, run: () => void) => () => void;
  /** When this Mac last started, in milliseconds since the epoch. */
  bootedAt: () => number;
};
