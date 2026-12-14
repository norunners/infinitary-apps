import { formatTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { feedRelativeAge } from "@shared/relativeAge";
import { checksUpdates, type UpdateStatus } from "@shared/update";
import {
  UPDATE_NOTICES,
  UPDATE_PROBLEMS,
  UPDATE_STEP_WORDS,
  UPDATE_WORDS,
  UPDATE_WORK_WORDS,
} from "@shared/updateWords";

/**
 * The update ladder (docs/alpha.md "Update channels"): for every state of
 * this copy's update, the line that says where it stands and the button
 * that takes the next step, with at most one more control beside it. While
 * it offers a version not yet being installed, that control is Check for
 * updates, since a newer version may be out, and the version in the line
 * opens its release page (INF-3405, the captain's direction B). The
 * Version row in Settings → General and the top-right update notice both
 * draw it (UpdateStepView.tsx), so the words and the button sit together and
 * agree wherever a person looks. It reads only the typed status the core
 * sends and what this window pressed.
 */

/** What a step's button does: each runs one existing update request. */
export type UpdateStepAction = "check" | "install" | "release" | "copy" | "later";

export type UpdateStepButton = {
  action: UpdateStepAction;
  label: string;
  /** The button reads this, unavailable, while its request runs. */
  pending?: string;
  disabled?: boolean;
};

export type UpdateStep = {
  /** A stable name for the state, for tests and the row's hook. */
  state:
    | "current"
    | "checking"
    | "check-failed"
    | "available"
    | "command"
    | "downloading"
    | "saving"
    | "updating"
    | "ready"
    | "retry"
    | "blocked"
    | "unknown"
    | "resuming";
  /** Where the update stands, or null when nothing has been read yet. */
  line: string | null;
  /** A problem reads as an alert, everything else as a status. */
  problem: boolean;
  primary: UpdateStepButton;
  secondary?: UpdateStepButton;
  /** Saving work: each task whose running work the update waits for. */
  waiting?: string[];
  /** Downloading: how far, out of 100. */
  percent?: number;
  /** The command that installs the offered version by hand, selectable. */
  command?: string;
  /** The offered version, as the line names it: it opens the version's release page. */
  version?: string;
};

/** What this window pressed, beside the status the core sends. */
export type UpdateStepPresses = {
  /** A pressed Check for updates is reading. */
  checking: boolean;
  /** An install or a channel change is running. */
  busy: boolean;
  /** What the last pressed install answered, when it did not finish. */
  problem: string | null;
  /** Update later let the last update go. */
  later: string | null;
  now: number;
};

const releasesPage: UpdateStepButton = { action: "release", label: UPDATE_WORDS.releasesPage };

/**
 * A copy run from source has no releases page: the way on after a failed
 * check is another check, and its offered commit is a link only where the
 * project's host has a page comparing two commits (docs/alpha.md, "Updates from source").
 */
const fromSource = (status: UpdateStatus): boolean => status.source !== undefined;

export function updateStep(
  status: UpdateStatus | null,
  pressed: UpdateStepPresses,
): UpdateStep | null {
  if (!status) return null;
  if (!checksUpdates(status))
    return { state: "unknown", line: status.problem ?? null, problem: true, primary: releasesPage };
  const install = status.install;
  const installLabel = install?.restarts ? UPDATE_WORDS.restart : m.shellUpdateInstall();
  if (status.work?.state === "saving")
    return {
      state: "saving",
      line:
        status.work.until === undefined
          ? UPDATE_WORK_WORDS.saving
          : `${UPDATE_WORK_WORDS.saving} ${m.updateSavingUntil({ time: clock(status.work.until) })}`,
      problem: false,
      waiting: status.work.tasks,
      primary: { action: "install", label: installLabel, pending: UPDATE_WORDS.saving },
      secondary: { action: "later", label: UPDATE_WORDS.later },
    };
  if (status.work?.state === "resuming")
    return {
      state: "resuming",
      line: UPDATE_WORK_WORDS.resuming(status.work.tasks.length),
      problem: false,
      primary: { action: "check", label: UPDATE_WORDS.check, disabled: true },
    };
  if (status.phase === "installing")
    return {
      state: "updating",
      line: UPDATE_WORK_WORDS.updating,
      problem: false,
      primary: { action: "install", label: installLabel, pending: UPDATE_WORDS.updating },
    };
  if (status.phase === "downloading")
    return {
      state: "downloading",
      line: UPDATE_STEP_WORDS.downloading(status.latestVersion ?? ""),
      problem: false,
      percent: status.percent ?? 0,
      primary: { action: "install", label: installLabel, pending: UPDATE_WORDS.downloading },
    };
  const problem = pressed.problem ?? status.problem ?? null;
  if (status.phase === "ready")
    return {
      state: "ready",
      line: problem ?? UPDATE_STEP_WORDS.ready,
      problem: problem !== null,
      primary: {
        action: "install",
        label: UPDATE_WORDS.ready,
        ...(pressed.busy ? { pending: UPDATE_WORDS.installing } : {}),
      },
    };
  const reading = pressed.checking || status.phase === "checking";
  const checked =
    status.checkedAt === undefined
      ? null
      : UPDATE_STEP_WORDS.checked(feedRelativeAge(status.checkedAt, pressed.now));
  const offered = status.updateAvailable ? status.latestVersion : null;
  if (offered) return offeredStep(status, pressed, offered, { reading, checked, problem });
  if (reading)
    return {
      state: "checking",
      line: UPDATE_WORDS.checking,
      problem: false,
      // A press while one reads joins it; the button keeps its place and focus.
      primary: { action: "check", label: UPDATE_WORDS.checkingButton, disabled: pressed.busy },
    };
  if (status.problem === UPDATE_PROBLEMS.checkFailed)
    return {
      state: "check-failed",
      line: UPDATE_PROBLEMS.checkFailed,
      problem: true,
      primary: { action: "check", label: UPDATE_WORDS.retry, disabled: pressed.busy },
      ...(fromSource(status) ? {} : { secondary: releasesPage }),
    };
  const found = status.notice ?? null;
  return {
    state: "current",
    line: status.problem ?? (found && checked ? `${found} ${checked}` : found),
    problem: status.problem !== undefined,
    primary: { action: "check", label: UPDATE_WORDS.check, disabled: pressed.busy },
  };
}

/**
 * A version is offered and not yet being installed: the next step that
 * takes it, with Check for updates beside it, and the version in the line
 * opening its release page. A failed check keeps the offer and says so in
 * the line; while a check reads, the row holds still and only its button
 * says Checking….
 */
function offeredStep(
  status: UpdateStatus,
  pressed: UpdateStepPresses,
  version: string,
  read: { reading: boolean; checked: string | null; problem: string | null },
): UpdateStep {
  const install = status.install;
  const installLabel = install?.restarts ? UPDATE_WORDS.restart : m.shellUpdateInstall();
  const checkFailed = status.problem === UPDATE_PROBLEMS.checkFailed;
  // A failed check is the line's to say; only an install's problem changes the next step.
  const problem = pressed.problem ?? (checkFailed ? null : read.problem);
  const check: UpdateStepButton = {
    action: "check",
    label: read.reading ? UPDATE_WORDS.checkingButton : UPDATE_WORDS.check,
    disabled: pressed.busy,
  };
  const found = checkFailed
    ? `${UPDATE_PROBLEMS.checkFailed} ${stillAvailable(status, version)}`
    : [available(status, version), read.checked].filter(Boolean).join(" ");
  // The version in the line opens its page; a source commit's only where that page exists.
  const linked = fromSource(status) && !status.releaseUrl ? {} : { version };
  const offer = { ...linked, ...(status.upgradeCommand ? { command: status.upgradeCommand } : {}) };
  if (problem !== null)
    // The app installs it here and the failure can pass on a retry; with no
    // way to install it here, the releases page is the way on, or for a copy
    // run from source another check.
    return install
      ? {
          state: "retry",
          line: `${problem} ${stillAvailable(status, version)}`,
          problem: true,
          ...offer,
          primary: {
            action: "install",
            label: UPDATE_WORDS.retry,
            ...(pressed.busy ? { pending: UPDATE_WORDS.installing } : {}),
          },
          secondary: check,
        }
      : {
          state: "blocked",
          line: problem,
          problem: true,
          primary: fromSource(status) ? check : releasesPage,
        };
  if (install)
    return {
      state: "available",
      line: `${found} ${
        pressed.later ??
        (install.restarts
          ? UPDATE_STEP_WORDS.restarts
          : install.asksPassword
            ? UPDATE_STEP_WORDS.asksPassword
            : UPDATE_STEP_WORDS.replaces)
      }`,
      problem: checkFailed,
      ...linked,
      primary: {
        action: "install",
        label: installLabel,
        ...(pressed.busy ? { pending: UPDATE_WORDS.installing } : {}),
      },
      secondary: check,
    };
  if (status.upgradeCommand)
    return {
      state: "command",
      line: `${found} ${UPDATE_STEP_WORDS.command}`,
      problem: checkFailed,
      ...offer,
      primary: { action: "copy", label: UPDATE_WORDS.copy },
      secondary: check,
    };
  // A copy run from source says why it cannot move forward to what it found.
  const held = status.source?.held;
  return {
    state: "available",
    line: held ? `${found} ${SOURCE_HELD[held](status.source?.branch ?? "")}` : found,
    problem: checkFailed,
    ...linked,
    primary: check,
  };
}

/** The clock time a saving update's limit passes, as this window's locale says it. */
const clock = (at: number): string => formatTime(at, { hour: "numeric", minute: "2-digit" });

/**
 * Why a copy run from source cannot move forward to the newer commits it
 * found (docs/alpha.md, "Updates from source").
 */
const SOURCE_HELD = {
  edited: () => m.updateSourceEdited(),
  ahead: (branch: string) => m.updateSourceAhead({ branch }),
} as const;

/** What a read found, as a release or, for a copy run from source, as newer commits. */
function available(status: UpdateStatus, version: string): string {
  const source = status.source;
  return source
    ? m.updateSourceAvailable({ branch: source.branch, count: source.behind, commit: version })
    : UPDATE_NOTICES.available(version);
}

/** After a failed check or update: what the last read found still waits. */
function stillAvailable(status: UpdateStatus, version: string): string {
  const source = status.source;
  return source
    ? m.updateSourceStillAvailable({ branch: source.branch, count: source.behind, commit: version })
    : UPDATE_NOTICES.stillAvailable(version);
}
