import { spawn } from "node:child_process";
import { join } from "node:path";
import type { AppFollowReason, AppFollowResult } from "@shared/appFollow";
import type { DeviceChip } from "@shared/devices";
import { settingFrom } from "@shared/envSettings";
import * as m from "@shared/i18n/messages.generated";
import { PolicyLocked } from "@shared/managedPolicy";
import { ALLOW_UPDATES_LINE } from "@shared/passwordFreeUpdates";
import { isAlphaVersion, isNewerVersion, isStableVersion, parseSemver } from "@shared/semver";
import type {
  UpdateChannel,
  UpdateInstallOptions,
  UpdateInstallResult,
  UpdateStatus,
} from "@shared/update";
import { UPDATE_LATER, UPDATE_NOTICES, UPDATE_PROBLEMS } from "@shared/updateWords";
import { PublishedBuilds } from "../devices/publishedBuilds";
import type { HostAppInfo } from "../host";
import { hostEnv } from "../hostEnv";
import { thisDeviceSystem } from "../platform";
import { ACTIVE_MARK_HEADER, type ActiveMarks, createActiveMarks } from "./activeMark";
import { type ChannelPolicy, lockedChannel } from "./channelLock";
import { DEV_STARTER_SETTING, readStarterSession } from "./devStarter";
import {
  createLinuxInstaller,
  INSTALLS_IN_APP,
  type LinuxInstallation,
  type LinuxInstallPlan,
  linuxUpdateCommand,
  readLinuxInstallation,
} from "./linuxInstall";
import { createMacUpdateChecker, type MacUpdateDriver } from "./macUpdates";
import {
  BUILDS_URL,
  type BuildDownload,
  buildOfferFor,
  parseBuilds,
  WINDOWS_INSTALLER,
} from "./releaseBuilds";
import { PUBLIC_RELEASE_NAMES, publicBuildsUrl, releaseSource } from "./releaseSource";
import { createRootUpdater, type RootUpdater } from "./rootUpdater";
import { createSourceUpdateChecker } from "./sourceUpdates";
import {
  caskSwitchCommand,
  parseUpdateTargets,
  releasesPageFor,
  resolveUpdateChannel,
  resolveUpdateTap,
  TAP,
  type TapNames,
  targetsUrlOf,
  upgradeCommandFor,
} from "./updateChannels";
import { chooseUpdateChannel, UpdateInstallProblem } from "./updateDownload";
import {
  type CrewWorkForUpdate,
  createUpdateSaving,
  type UpdateSaving,
  withUpdateWork,
} from "./updateWork";
import {
  createWindowsInstaller,
  takeWindowsHandOverResult,
  type WindowsInstallation,
  type WindowsInstallPlan,
  windowsHandOverProblem,
} from "./windowsInstall";

// Direct Mac copies use the consented native updater; Homebrew copies keep reading
// their cask's target and offer only its Homebrew command. Linux reads public builds.
// Each Homebrew channel's installable version is the tap's published targets file
// (docs/alpha.md "Update channels"), written with the casks only after the
// download was verified. Until that file exists, a stable installation
// keeps the legacy reader of the tap's release list; an alpha one is
// offered nothing rather than a guess.
//
// A Linux installation reads the builds file beside it instead, keyed by
// system and chip (docs/alpha.md "Updates on Linux"), and is offered its
// own package's build: a deb, an rpm or an AppImage the app installs
// itself, after checking the build's published checksum; an Arch or NixOS
// package the notice names the command for.
//
// A Windows installation reads the same builds file, under `windows`, its
// chip and `exe`, and installs its channel's installer itself after
// checking the published checksum (docs/alpha.md "Updates on Windows").
//
// A Mac that came to Infinitary through Firstmate 3000's cask (the old-cask
// switch) reads that tap instead, and its notice names that cask's command,
// so it is offered only what the command it uses installs.
const releasesUrlOf = (tap: TapNames) =>
  `https://api.github.com/repos/${tap.repo}/releases?per_page=100`;
const DEFAULT_INTERVAL_MS = 4 * 60 * 60 * 1000;
/** How long a read of whether updates ask for a password stands: a rule written at a terminal shows within it. */
const PASSWORD_FREE_EVERY_MS = 30_000;
const REQUEST_HEADERS = { "User-Agent": "infinitary" };

export type UpdateChecker = {
  /** Returns the cached status for the installed channel, refreshing once it goes stale. */
  getStatus: () => Promise<UpdateStatus>;
  /**
   * A check the person asked for: reads the release source now, past the
   * saved answer, joining one already reading. A failure says so, never "no update".
   */
  checkNow: () => Promise<UpdateStatus>;
  /** Saves this app's subscription and invalidates the previous channel's pending work. */
  setChannel?: (channel: UpdateChannel) => Promise<UpdateStatus>;
  /** Opens the offered version's release page (or the channel's release list). */
  openReleasePage: () => Promise<void>;
  /**
   * Installs the offered version where the app installs its own updates,
   * then starts it; answers only when it could not.
   */
  install: (asked?: UpdateInstallOptions) => Promise<UpdateInstallResult>;
  /**
   * Update later (docs/alpha.md, "Saving work before an update"): lets an
   * update go while it saves the crew's work, so nothing is replaced and
   * the work carries on; nothing happens once the copy is being replaced.
   */
  later?: () => Promise<UpdateStatus>;
  /**
   * Turns off updates with no password (docs/linux-packages.md, "Updates
   * with no password"): only a deb or rpm whose package ships the updater.
   */
  passwordFreeOff?: () => Promise<UpdateStatus>;
  /**
   * Gets one exact version ready to install, the version of the computer
   * this app controls (docs/view.md, "Following the home's version"); then
   * `installFollowed` installs it. A copy that cannot get one version by
   * itself answers why, as `cannotFollow` says.
   */
  follow?: (version: string) => Promise<AppFollowResult>;
  /**
   * Installs the version `follow` got ready, and refuses when this copy no
   * longer follows that version. `stillWanted` is asked once the crew's
   * work is saved, again before native staging and again once staged,
   * before the app quits: false keeps the app running and answers `later`,
   * with nothing staged or, past staging, staged for the next start.
   */
  installFollowed?: (version: string, stillWanted: () => boolean) => Promise<UpdateInstallResult>;
  /** Stops following a version, so the channel's own newest is the offer again. */
  unfollow?: () => void;
};

/**
 * What a copy with no `follow` answers when asked to get one exact version:
 * why it cannot, by the kind of copy it is.
 */
export function cannotFollow(reason: AppFollowReason, problem?: string): AppFollowResult {
  return { ok: false, reason, ...(problem ? { problem } : {}) };
}

export type CreateUpdateCheckerOptions = {
  currentVersion: string;
  /**
   * The installation's subscription, asked on every check: the installer
   * owns it and may rewrite it while the app runs.
   */
  channel: () => UpdateChannel;
  /**
   * The tap the installation updates through, asked on every check:
   * this build's own unless its installer came through the old cask.
   */
  tap?: () => TapNames;
  /** The published targets file; the public tap's by default. */
  targetsUrl?: string;
  /** The legacy stable reader's release list; the public tap's by default. */
  releasesUrl?: string;
  intervalMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  openExternal?: (url: string) => void | Promise<void>;
  // Dev affordance: a dev/source build's version is never behind the latest
  // release, so the indicator would never show. When true the checker
  // fabricates an available update for the channel (no network call) so the
  // UI can be exercised in dev mode.
  simulateUpdate?: boolean;
  /**
   * A Linux installation: read the builds file for its chip and package
   * rather than the targets file installed Macs read.
   */
  linux?: LinuxInstallation;
  /** The published builds file; the public tap's by default. */
  buildsUrl?: string;
  /** Installs an offered Linux build (`createLinuxInstaller`); absent, nothing installs. */
  installLinux?: (plan: LinuxInstallPlan, beforeReplace?: () => Promise<void>) => Promise<void>;
  /**
   * A deb's or rpm's own updater (./rootUpdater.ts), the same one
   * `installLinux` runs: the status says whether this account may run it
   * with no password, and Turn off takes that back.
   */
  rootUpdater?: RootUpdater;
  /**
   * A Windows installation: read the builds file for its chip's installer,
   * as a Linux one reads its package's build.
   */
  windows?: WindowsInstallation;
  /** Runs an offered Windows installer (`createWindowsInstaller`); absent, nothing installs. */
  installWindows?: (plan: WindowsInstallPlan, beforeReplace?: () => Promise<void>) => Promise<void>;
  /**
   * What the Windows hand-over said of the last update it did not finish
   * (`takeWindowsHandOverResult`): the Version row says it beside Try
   * again until the next install starts.
   */
  windowsHandOverProblem?: string;
  /** Saves the crew's work before an installed build replaces this copy. */
  saving?: UpdateSaving;
  /**
   * Saves the channel a person chose in Settings, which `channel` reads
   * from then on (`chooseUpdateChannel`). Present only for a copy that takes
   * its channel's newest from its own window, a Windows copy or a deb, rpm
   * or AppImage one: the status then offers Stable or Alpha, as a direct
   * Mac copy's does. Absent, the installer alone owns the channel.
   */
  saveChannel?: (channel: UpdateChannel) => Promise<void>;
  /**
   * The daily and monthly mark a Linux installation's read of the builds
   * file carries (`src/core/update/activeMark.ts`); absent, none.
   */
  activeMarks?: ActiveMarks;
  /**
   * This computer's administrator policy (docs/managed-policy.md, "The
   * update channel"): a channel it locks wins over `channel` and over any
   * choice, and no check reads before its first read is done.
   */
  policy?: ChannelPolicy;
  /**
   * The channel of the Homebrew cask this copy was installed from, which
   * only Homebrew changes: under a policy that locks another channel, the
   * command offered moves the copy to that channel's cask.
   */
  caskChannel?: UpdateChannel;
  /**
   * Why this copy cannot get one exact version by itself (`follow`); absent
   * when it can: an AppImage that installs its own builds (`versionDownload`)
   * or a Homebrew copy that runs its cask's upgrade (`upgradeCask`).
   */
  cannotFollow?: AppFollowReason;
  /**
   * Where one exact published version's build for this copy downloads from,
   * and its SHA-256: the builds file's entry while a channel offers it, else
   * the checksum the release publishes beside the file; null when that
   * version published none.
   */
  versionDownload?: (version: string) => Promise<BuildDownload | null>;
  /**
   * Runs the Homebrew cask's upgrade command (`upgradeCommand`), rejecting
   * with what stopped it, then starts the app again on what it installed.
   */
  upgradeCask?: (command: string) => Promise<void>;
};

type Offer = { version: string; url: string | null; download?: BuildDownload | null };

/**
 * The legacy stable reader, for the rollout before the targets file
 * exists: the newest of this app's stable releases in a GitHub
 * releases-list payload. Only the tap's stable tags carrying a stable
 * version count - the tap's other products, drafts, prereleases and alpha
 * tags never do - and "newest" is the highest version, not the list order.
 */
export function pickNewestStableRelease(payload: unknown, tap: TapNames = TAP): Offer | null {
  const prefix = tap.stableTagPrefix;
  if (!Array.isArray(payload)) return null;
  let newest: Offer | null = null;
  for (const entry of payload) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (record.draft === true || record.prerelease === true) continue;
    if (typeof record.tag_name !== "string") continue;
    if (!record.tag_name.startsWith(prefix)) continue;
    const version = record.tag_name.slice(prefix.length);
    if (!isStableVersion(version)) continue;
    if (newest && !isNewerVersion(version, newest.version)) continue;
    const url =
      typeof record.html_url === "string" &&
      record.html_url.startsWith(`https://github.com/${tap.repo}/releases/`)
        ? record.html_url
        : null;
    newest = { version, url };
  }
  return newest;
}

function simulatedNext(currentVersion: string, channel: UpdateChannel): string {
  const parsed = parseSemver(currentVersion);
  if (!parsed) return channel === "alpha" ? "0.0.1-alpha.1" : "0.0.1";
  const nextPatch = `${parsed.major}.${parsed.minor}.${Number(parsed.patch) + 1}`;
  if (channel === "stable") return nextPatch;
  if (isAlphaVersion(currentVersion)) {
    const run = Number(parsed.prerelease[1]) + 1;
    return `${parsed.major}.${parsed.minor}.${parsed.patch}-alpha.${run}`;
  }
  return `${nextPatch}-alpha.1`;
}

export function createUpdateChecker(options: CreateUpdateCheckerOptions): UpdateChecker {
  const tapNow = options.tap ?? (() => TAP);
  const targetsUrlFor = (tap: TapNames) => options.targetsUrl ?? targetsUrlOf(tap);
  const releasesUrlFor = (tap: TapNames) => options.releasesUrl ?? releasesUrlOf(tap);
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => Date.now());
  const openExternal = options.openExternal ?? (() => undefined);

  // Per channel and tap, so switching installations never shows the other
  // channel's, or the other tap's, last answer.
  const lastGood = new Map<string, UpdateStatus>();
  const attemptedAt = new Map<string, number>();
  const keyOf = (channel: UpdateChannel, tap: TapNames) => `${tap.repo} ${channel}`;

  const linux = options.linux;
  const windows = linux ? undefined : options.windows;
  // Both read the builds file of this build's own tap, never a cask's.
  const readsBuilds = !!(linux || windows);
  const buildsUrl = options.buildsUrl ?? publicBuildsUrl;
  // The offer each channel's last good status was read from, for install().
  const lastOffer = new Map<string, Offer | null>();
  let installing = false;
  let handOverProblem = options.windowsHandOverProblem;

  // Whether this account may run the package's own updater with no password,
  // read again at most every PASSWORD_FREE_EVERY_MS, and at once after
  // anything here changed it; null where the package ships no updater.
  const rootUpdater =
    linux && (linux.package === "deb" || linux.package === "rpm") ? options.rootUpdater : undefined;
  let passwordFree: { on: boolean; at: number } | null = null;
  async function readPasswordFree(fresh = false): Promise<boolean | null> {
    if (!rootUpdater?.ships()) return null;
    if (!fresh && passwordFree && now() - passwordFree.at < PASSWORD_FREE_EVERY_MS)
      return passwordFree.on;
    const on = await rootUpdater.allowed().catch(() => false);
    passwordFree = { on, at: now() };
    return on;
  }
  /** A status with where updates with no password stand now laid over it. */
  async function withPasswordFree(status: UpdateStatus, fresh = false): Promise<UpdateStatus> {
    const on = await readPasswordFree(fresh);
    if (on === null) return status;
    return {
      ...status,
      passwordFree: { on, line: ALLOW_UPDATES_LINE },
      ...(status.install ? { install: { ...status.install, asksPassword: !on } } : {}),
    };
  }

  const locked = () => lockedChannel(options.policy?.current() ?? null);
  /** The channel read now: the policy's when it locks one, else the installation's or the person's. */
  const channelNow = (): UpdateChannel => locked()?.channel ?? options.channel();
  const { caskChannel } = options;
  // A cached status carries the lock, and the command, as they stood when it
  // was read: a policy change lets go of every one, as a channel change does,
  // so the rows show the new lock at once. An install under way keeps its offer.
  options.policy?.subscribe(() => {
    if (installing) return;
    lastGood.clear();
    attemptedAt.clear();
    lastOffer.clear();
  });

  const statusFor = (channel: UpdateChannel, tap: TapNames, offer: Offer | null): UpdateStatus => {
    const updateAvailable = offer ? isNewerVersion(offer.version, options.currentVersion) : false;
    const lock = locked();
    const status: UpdateStatus = {
      currentVersion: options.currentVersion,
      channel,
      latestVersion: offer?.version ?? null,
      updateAvailable,
      releaseUrl: offer?.url ?? null,
      // A cask that follows another channel than the locked one moves to the
      // locked one's cask only once that cask is newer: the copy never goes
      // back to an older version, and upgrading its own cask would leave the lock.
      upgradeCommand: readsBuilds
        ? ""
        : caskChannel && caskChannel !== channel
          ? updateAvailable
            ? caskSwitchCommand(caskChannel, channel, tap)
            : ""
          : upgradeCommandFor(channel, tap),
      ...(options.saveChannel ? { channelChoice: true } : {}),
      ...(lock
        ? {
            channelLock: {
              ...lock.lock,
              ...(caskChannel ? { cask: `${tap.tap}/${tap.caskTokens[caskChannel]}` } : {}),
            },
          }
        : {}),
    };
    if (windows) {
      // One click: the installer runs with no question and starts the new copy.
      const said = handOverProblem ? { problem: handOverProblem } : {};
      return offer?.download && updateAvailable && options.installWindows
        ? { ...status, ...said, install: { asksPassword: false, restarts: true } }
        : { ...status, ...said };
    }
    if (!linux || !offer?.download) return status;
    const inApp = linux.package ? INSTALLS_IN_APP[linux.package] : undefined;
    return {
      ...status,
      // A locked channel can name a version older than this copy, whose
      // command would install it: a locked Stable waits for the next one.
      upgradeCommand:
        lock && !updateAvailable ? "" : (linuxUpdateCommand(linux, offer.download) ?? ""),
      ...(inApp && updateAvailable && options.installLinux
        ? { install: { asksPassword: inApp.asksPassword } }
        : {}),
    };
  };

  async function readLegacyStable(tap: TapNames): Promise<Offer> {
    const response = await fetchImpl(releasesUrlFor(tap), {
      headers: { Accept: "application/vnd.github+json", ...REQUEST_HEADERS },
    });
    if (!response.ok) throw new Error(`GitHub releases request failed: ${response.status}`);
    const release = pickNewestStableRelease(await response.json(), tap);
    if (!release) throw new Error(`GitHub releases response has no ${tap.stableTagPrefix} tag`);
    return release;
  }

  async function readBuildsOffer(
    channel: UpdateChannel,
    where: { system: string; chip: string; kind: string },
  ): Promise<Offer | null> {
    let response: Response;
    let fromTap = false;
    // The mark goes to the download server's builds file alone, never to the tap's fallback.
    const mark = options.activeMarks?.next();
    try {
      response = await fetchImpl(buildsUrl, {
        headers: {
          Accept: "application/json",
          ...REQUEST_HEADERS,
          ...(mark ? { [ACTIVE_MARK_HEADER]: mark.value } : {}),
        },
      });
      if (response.ok) mark?.answered();
    } catch (error) {
      // INF-1613: before the bucket/domain exists, newly released Linux copies still read the tap.
      if (options.buildsUrl) throw error;
      fromTap = true;
      response = await fetchImpl(BUILDS_URL, {
        headers: { Accept: "application/json", ...REQUEST_HEADERS },
      });
    }
    // Keep historical downloads reachable before the new host's first publication.
    if (response.status === 404 && !options.buildsUrl && !fromTap)
      response = await fetchImpl(BUILDS_URL, {
        headers: { Accept: "application/json", ...REQUEST_HEADERS },
      });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Update builds request failed: ${response.status}`);
    const data: unknown = await response.json();
    const builds = parseBuilds(data, PUBLIC_RELEASE_NAMES) ?? parseBuilds(data);
    if (!builds) throw new Error("Update builds are invalid");
    const offer = buildOfferFor(builds, channel, where);
    return offer
      ? { version: offer.version, url: offer.releaseUrl, download: offer.download }
      : null;
  }

  async function readOffer(channel: UpdateChannel, tap: TapNames): Promise<Offer | null> {
    if (linux)
      return readBuildsOffer(channel, {
        system: "linux",
        chip: linux.chip,
        kind: linux.package ?? "",
      });
    if (windows) {
      // A version with no Windows installer is not one this copy can take:
      // the channel offers it nothing until one carries an installer.
      const offer = await readBuildsOffer(channel, {
        system: "windows",
        chip: windows.chip,
        kind: WINDOWS_INSTALLER,
      });
      return offer?.download ? offer : null;
    }
    const response = await fetchImpl(targetsUrlFor(tap), {
      headers: { Accept: "application/json", ...REQUEST_HEADERS },
    });
    if (response.status === 404) {
      return channel === "stable" ? readLegacyStable(tap) : null;
    }
    if (!response.ok) throw new Error(`Update targets request failed: ${response.status}`);
    const targets = parseUpdateTargets(await response.json(), tap);
    if (!targets) throw new Error("Update targets are invalid");
    // A valid file without this channel's target offers nothing; it never
    // authorizes a guess from the release history.
    const target = targets.targets[channel];
    return target ? { version: target.version, url: target.releaseUrl } : null;
  }

  const noticeFor = (offer: Offer | null, channel: UpdateChannel): Pick<UpdateStatus, "notice"> => {
    if (offer && isNewerVersion(offer.version, options.currentVersion)) return {};
    return {
      notice: !offer
        ? UPDATE_NOTICES.none
        : isNewerVersion(options.currentVersion, offer.version)
          ? UPDATE_NOTICES.ahead
          : UPDATE_NOTICES.latest(channel),
    };
  };

  // One read per channel and tap at a time: a pressed check joins the quiet one.
  const reading = new Map<string, Promise<UpdateStatus>>();
  function read(channel: UpdateChannel, tap: TapNames): Promise<UpdateStatus> {
    const key = keyOf(channel, tap);
    const running = reading.get(key);
    if (running) return running;
    attemptedAt.set(key, now());
    const next = (async () => {
      try {
        const offer = await readOffer(channel, tap);
        const status = {
          ...statusFor(channel, tap, offer),
          ...noticeFor(offer, channel),
          checkedAt: now(),
        };
        lastGood.set(key, status);
        lastOffer.set(key, offer);
        return status;
      } finally {
        reading.delete(key);
      }
    })();
    reading.set(key, next);
    return next;
  }

  function simulated(channel: UpdateChannel, tap: TapNames): UpdateStatus | null {
    if (!options.simulateUpdate) return null;
    return {
      ...statusFor(channel, tap, null),
      latestVersion: simulatedNext(options.currentVersion, channel),
      updateAvailable: true,
      releaseUrl: releasesPageFor(channel, tap),
    };
  }

  async function getStatus(): Promise<UpdateStatus> {
    await options.policy?.ready;
    const channel = channelNow();
    // Linux and Windows have no casks: an installation there always reads this build's own tap.
    const tap = readsBuilds ? TAP : tapNow();
    const fake = simulated(channel, tap);
    if (fake) return fake;
    const key = keyOf(channel, tap);
    const good = lastGood.get(key);
    const attempted = attemptedAt.get(key);
    if (good && attempted !== undefined && now() - attempted < intervalMs) return good;
    if (!fetchImpl) return good ?? statusFor(channel, tap, null);
    try {
      return await read(channel, tap);
    } catch {
      // Update checks are best-effort. Keep the last good status if we have
      // one, otherwise report "no update" so the shell never shows a false
      // positive. Only successes cache: a failure retries on the next ask.
      return good ?? statusFor(channel, tap, null);
    }
  }

  async function checkNow(): Promise<UpdateStatus> {
    await options.policy?.ready;
    const channel = channelNow();
    const tap = readsBuilds ? TAP : tapNow();
    const fake = simulated(channel, tap);
    if (fake) return fake;
    const good = lastGood.get(keyOf(channel, tap));
    const failed = (): UpdateStatus => {
      // The last good offer stays; its "up to date" line does not.
      const { notice, ...known } = good ?? statusFor(channel, tap, null);
      return { ...known, phase: "error", problem: UPDATE_PROBLEMS.checkFailed };
    };
    if (!fetchImpl) return failed();
    try {
      return await read(channel, tap);
    } catch {
      return failed();
    }
  }

  async function openReleasePage(): Promise<void> {
    const status = await getStatus();
    await openExternal(
      status.releaseUrl ?? releasesPageFor(status.channel, readsBuilds ? TAP : tapNow()),
    );
  }

  const saving = options.saving ?? createUpdateSaving(undefined);

  /**
   * What Install installs: the release source read now, so it installs the
   * newest version, or the version already offered when that read fails.
   */
  async function readBeforeInstall(): Promise<UpdateStatus> {
    await options.policy?.ready;
    const channel = channelNow();
    const tap = readsBuilds ? TAP : tapNow();
    if (simulated(channel, tap) || !fetchImpl) return getStatus();
    try {
      return await read(channel, tap);
    } catch {
      return lastGood.get(keyOf(channel, tap)) ?? statusFor(channel, tap, null);
    }
  }

  /** The install under way, which Update later waits on to answer once it let go. */
  let inFlight: Promise<UpdateInstallResult> | undefined;

  function install(asked?: UpdateInstallOptions): Promise<UpdateInstallResult> {
    if (inFlight) return installOnce(asked);
    const run = installOnce(asked);
    inFlight = run;
    void run.finally(() => {
      if (inFlight === run) inFlight = undefined;
    });
    return run;
  }

  function installerFor(
    offer: Offer | undefined | null,
    channel: UpdateChannel,
    allowPasswordFree = false,
  ): ((beforeReplace: () => Promise<void>) => Promise<void>) | null {
    const download = offer?.download;
    if (!offer || !download) return null;
    const { installLinux, installWindows } = options;
    if (linux?.package && installLinux) {
      const plan: LinuxInstallPlan = {
        package: linux.package,
        version: offer.version,
        channel,
        download,
        ...(linux.appImage ? { appImage: linux.appImage } : {}),
        ...(allowPasswordFree && rootUpdater ? { allowPasswordFree: true } : {}),
      };
      return (beforeReplace) => installLinux(plan, beforeReplace);
    }
    if (windows && installWindows) {
      const plan: WindowsInstallPlan = {
        version: offer.version,
        channel,
        download,
        page: offer.url ?? releasesPageFor(channel, TAP),
      };
      return (beforeReplace) => installWindows(plan, beforeReplace);
    }
    return null;
  }

  async function installOnce(asked?: UpdateInstallOptions): Promise<UpdateInstallResult> {
    const status = await readBeforeInstall();
    const offer = lastOffer.get(keyOf(status.channel, TAP));
    const installer = status.install
      ? installerFor(offer, status.channel, asked?.allowPasswordFree === true)
      : null;
    if (!installer) {
      return { ok: false, problem: "There is no update this app can install itself." };
    }
    if (installing) return { ok: false, problem: "The update is already installing." };
    installing = true;
    handOverProblem = undefined;
    let later = false;
    try {
      await installer(async () => {
        if (await saving.save()) return;
        later = true;
        throw new UpdateInstallProblem(UPDATE_LATER);
      });
      return { ok: true };
    } catch (caught) {
      if (later) return { ok: false, later: true, problem: UPDATE_LATER };
      // Nothing replaced this copy: the work it stopped carries on.
      saving.release();
      return {
        ok: false,
        problem:
          caught instanceof UpdateInstallProblem
            ? caught.message
            : "The update could not be installed, so nothing changed.",
      };
    } finally {
      installing = false;
      // An allow that went through stands even when the install after it did not.
      if (rootUpdater) await readPasswordFree(true);
    }
  }

  /**
   * The exact version this copy follows (docs/view.md, "Following the home's
   * version"), as `follow` got it ready: an AppImage's build, or for a
   * Homebrew copy the home's version, which its cask offers now.
   */
  let followed: { version: string; download: BuildDownload | null } | undefined;

  /** Whether the cask offers exactly `version`, or `newer` when it offers a later one. */
  async function caskOffers(version: string): Promise<boolean | "newer"> {
    const status = await checkNow();
    const offered = status.latestVersion;
    if (!status.updateAvailable || !offered || isNewerVersion(version, offered)) return false;
    return isNewerVersion(offered, version) ? "newer" : true;
  }

  async function follow(version: string): Promise<AppFollowResult> {
    if (options.cannotFollow) return cannotFollow(options.cannotFollow);
    if (installing || inFlight) return { ok: false, failed: m.updateAlreadyInstalling() };
    if (options.upgradeCask) {
      // What the cask offers is what its upgrade installs, so it runs only while
      // that is the home's own version: a copy never goes past the version the
      // home was updated to, which waits for a person's click.
      // Only its own cask upgrades: under a policy that locks another channel the
      // offer is that channel's cask, which is not installed here.
      if (caskChannel && caskChannel !== channelNow()) return cannotFollow("package-manager");
      const offers = await caskOffers(version);
      // Its own package manager would install past the home, so the home goes first.
      if (offers === "newer") return cannotFollow("home-first");
      if (!offers) return cannotFollow("package-manager");
      followed = { version, download: null };
      return { ok: true };
    }
    if (!options.versionDownload || !linux?.package) return cannotFollow("installation");
    let download: BuildDownload | null;
    try {
      download = await options.versionDownload(version);
    } catch {
      return { ok: false, failed: UPDATE_PROBLEMS.checkFailed };
    }
    if (!download) return cannotFollow("unpublished");
    followed = { version, download };
    return { ok: true };
  }

  /**
   * Installs the version `follow` got ready, and only it. The crew's work
   * is saved first; `stillWanted` false then keeps the app running and
   * answers `later`, with nothing replaced.
   */
  async function installFollowed(
    version: string,
    stillWanted: () => boolean,
  ): Promise<UpdateInstallResult> {
    const wanted = followed;
    if (!wanted || wanted.version !== version) return { ok: false, problem: m.updateNotFollowed() };
    if (installing || inFlight) return { ok: false, problem: m.updateAlreadyInstalling() };
    installing = true;
    let later = false;
    let saved = false;
    const beforeReplace = async () => {
      saved = await saving.save();
      if (saved && stillWanted()) return;
      later = true;
      throw new UpdateInstallProblem(UPDATE_LATER);
    };
    try {
      if (options.upgradeCask) {
        await beforeReplace();
        // Saving can wait for someone to finish: a release since `follow` would
        // make the upgrade install a version the home has not taken.
        if ((await caskOffers(version)) !== true)
          throw new UpdateInstallProblem(m.updateNotFollowed());
        await options.upgradeCask(upgradeCommandFor(caskChannel ?? channelNow(), tapNow()));
      } else if (wanted.download && linux?.package && options.installLinux) {
        await options.installLinux(
          {
            package: linux.package,
            version,
            channel: channelNow(),
            download: wanted.download,
            ...(linux.appImage ? { appImage: linux.appImage } : {}),
          },
          beforeReplace,
        );
      } else {
        return { ok: false, problem: m.updateNotFollowed() };
      }
      return { ok: true };
    } catch (caught) {
      if (later) {
        // Saved, and someone is back: the work it saved carries on until the next try.
        if (saved) saving.release();
        return { ok: false, later: true, problem: UPDATE_LATER };
      }
      // Nothing replaced this copy: the work it stopped carries on.
      saving.release();
      return {
        ok: false,
        problem: caught instanceof UpdateInstallProblem ? caught.message : m.updateNotInstalled(),
      };
    } finally {
      installing = false;
    }
  }

  async function passwordFreeOff(): Promise<UpdateStatus> {
    if (!rootUpdater?.ships()) throw new Error("This installation has no updater of its own.");
    try {
      await rootUpdater.turnOff();
    } finally {
      await readPasswordFree(true);
    }
    return withPasswordFree(withUpdateWork(await getStatus(), saving));
  }

  const { saveChannel } = options;
  /**
   * Saves the chosen channel, then reads its newest now. Each channel and
   * tap keeps its own last answer, so the earlier channel's offer is never
   * shown for the new one; an install under way refuses from the moment
   * install() is called, its first read of the builds file included, so the
   * copy is never replaced from a channel nobody chose any more.
   */
  async function setChannel(next: UpdateChannel): Promise<UpdateStatus> {
    // install() tracks only its first caller: a second call left installing
    // after the first ended is seen through `installing` alone.
    if (installing || inFlight)
      throw new Error("The update is installing. Change channels after Infinitary restarts.");
    if (!saveChannel) throw new Error("This installation's channel belongs to its installer.");
    await options.policy?.ready;
    if (locked()) throw new PolicyLocked("updateChannel");
    await saveChannel(next);
    for (const channel of ["stable", "alpha"] as const) {
      lastGood.delete(keyOf(channel, TAP));
      attemptedAt.delete(keyOf(channel, TAP));
      lastOffer.delete(keyOf(channel, TAP));
    }
    return withUpdateWork(await getStatus(), saving);
  }

  return {
    getStatus: async () => withPasswordFree(withUpdateWork(await getStatus(), saving)),
    // A pressed check reads again whether updates ask for a password, as it reads the release source.
    checkNow: async () => withPasswordFree(withUpdateWork(await checkNow(), saving), true),
    ...(saveChannel
      ? { setChannel: async (next: UpdateChannel) => withPasswordFree(await setChannel(next)) }
      : {}),
    openReleasePage,
    install,
    later: async () => {
      // A save let go ends its install: answer once it has, not while it still says it installs.
      if (saving.later()) await inFlight;
      return withPasswordFree(withUpdateWork(await getStatus(), saving));
    },
    follow,
    ...(options.cannotFollow ? {} : { installFollowed }),
    unfollow: () => {
      followed = undefined;
    },
    ...(rootUpdater ? { passwordFreeOff } : {}),
  };
}

export type InstalledUpdateCheckerOptions = {
  macDriver?: MacUpdateDriver;
  app: Pick<HostAppInfo, "version" | "packaged" | "userDataDir"> &
    Partial<Pick<HostAppInfo, "platform" | "resourcesDir">>;
  openExternal: (url: string) => void | Promise<void>;
  /**
   * Quits and starts the app again, from `execPath` when an AppImage was
   * replaced; absent, a Linux installation installs nothing itself.
   */
  relaunch?: (execPath?: string) => void;
  /**
   * Ends this program for a Windows installer, whose hand-over opens the
   * new copy; absent, a Windows installation names its update and installs
   * nothing. Only the copy's own first mate is handed one: a window
   * controlling another computer also runs that computer's work, which the
   * installer would end mid-run. A copy run by `pnpm dev`'s starter ends
   * the same way for the starter, which starts it again; absent, it offers
   * no Update and restart.
   */
  endForInstaller?: () => void;
  /** Read for the development stand-ins below; the process's own by default. */
  env?: NodeJS.ProcessEnv;
  /**
   * Runs a Homebrew copy's cask upgrade command (`runCaskUpgrade` by
   * default); a test stands in a scratch `brew` so the real one never runs.
   */
  runCask?: (command: string, options: CaskUpgradeOptions) => Promise<void>;
  fetchImpl?: typeof fetch;
  /**
   * The crew's work on this computer, saved before an update replaces the
   * copy (docs/alpha.md, "Saving work before an update"); an app with no
   * crew of its own has none.
   */
  work?: CrewWorkForUpdate;
  /**
   * This computer's administrator policy, whose `updateChannel` locks the
   * channel every kind of copy reads (docs/managed-policy.md, "The update
   * channel"); absent, nothing locks it.
   */
  policy?: ChannelPolicy;
};

/**
 * Whether this program was opened on a data folder of its own choosing
 * (`--user-data-dir`), as Chromium reads its switches on Windows: any of
 * its prefixes, any case, before a lone `--`. The hand-over reads windows'
 * command lines the same way.
 */
export function openedOnSwitch(argv: readonly string[]): boolean {
  const end = argv.indexOf("--");
  return (end === -1 ? argv : argv.slice(0, end)).some((arg) =>
    /^(--|-|\/)user-data-dir=./i.test(arg),
  );
}

/**
 * The update checker for the app installed on this computer: its version,
 * the installer's channel marker in its own data root and, on Linux, the
 * package it was installed from. The core makes one, and so does an app
 * controlling Firstmate on another computer, which runs no core and still
 * answers its own update notice (docs/view.md).
 */
export function createInstalledUpdateChecker(
  options: InstalledUpdateCheckerOptions,
): UpdateChecker {
  const { app } = options;
  const env = options.env ?? process.env;
  // Dev/e2e only, like the quota endpoints: a packaged app never reads
  // these, so its update source and installed version cannot be redirected.
  const overrides = app.packaged
    ? {}
    : {
        targetsUrl: settingFrom(env, "UPDATE_TARGETS_URL")?.trim() || undefined,
        releasesUrl: settingFrom(env, "UPDATE_RELEASES_URL")?.trim() || undefined,
        currentVersion: settingFrom(env, "UPDATE_CURRENT_VERSION")?.trim() || undefined,
        buildsUrl: settingFrom(env, "UPDATE_BUILDS_URL")?.trim() || undefined,
        linuxPackage: settingFrom(env, "UPDATE_LINUX_PACKAGE")?.trim() || undefined,
        // A folder holding stand-in `sudo` and `pkexec`: the package's own
        // updater is read as shipped, and run through them. Unset, a run from
        // source has no updater of its own and never asks this computer's sudo.
        rootCommands: settingFrom(env, "UPDATE_ROOT_COMMANDS")?.trim() || undefined,
        windowsInstaller: settingFrom(env, "UPDATE_WINDOWS_INSTALLER")?.trim() === "1",
      };
  const currentVersion = overrides.currentVersion ?? app.version;
  const { policy } = options;
  const policyChannel = () => lockedChannel(policy?.current() ?? null)?.channel;
  // A copy run by `pnpm dev`'s starter updates from source (./sourceUpdates.ts,
  // docs/alpha.md "Updates from source"); a test may still ask for the made-up offer.
  const starterDir = app.packaged ? undefined : settingFrom(env, DEV_STARTER_SETTING)?.trim();
  const starter = starterDir ? readStarterSession(starterDir) : null;
  if (starterDir && starter && settingFrom(env, "SIMULATE_UPDATE") !== "1")
    return createSourceUpdateChecker({
      starterDir,
      session: starter,
      channel: () => policyChannel() ?? resolveUpdateChannel(app.userDataDir, currentVersion),
      saving: createUpdateSaving(options.work),
      // The app ends and its starter starts it again.
      ...(options.endForInstaller ? { end: options.endForInstaller } : {}),
      openExternal: options.openExternal,
    });
  const installation = options.macDriver?.installation;
  const cannotUpdate =
    installation?.kind === "unknown" ? UPDATE_PROBLEMS.unknownInstallation : null;
  if (cannotUpdate) {
    const status = async (): Promise<UpdateStatus> => {
      await policy?.ready;
      const lock = lockedChannel(policy?.current() ?? null);
      return {
        currentVersion,
        channel: lock?.channel ?? resolveUpdateChannel(app.userDataDir, currentVersion),
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: releaseSource.releasesUrl,
        upgradeCommand: "",
        problem: cannotUpdate,
        ...(lock ? { channelLock: lock.lock } : {}),
      };
    };
    return {
      getStatus: status,
      checkNow: status,
      openReleasePage: async () => {
        await options.openExternal(releaseSource.releasesUrl);
      },
      install: async () => ({ ok: false, problem: cannotUpdate }),
      // A copy whose installation is unconfirmed does not replace itself; its own words say why.
      follow: async () => cannotFollow("installation", cannotUpdate),
    };
  }
  const saving = createUpdateSaving(options.work);
  if (options.macDriver && installation?.kind === "direct") {
    return createMacUpdateChecker({
      currentVersion,
      dataRoot: app.userDataDir,
      driver: options.macDriver,
      releasesUrl: releaseSource.releasesUrl,
      openExternal: options.openExternal,
      saving,
      ...(policy ? { policy } : {}),
      // An installed copy marks its feed reads; a development or source run sends nothing new.
      ...(app.packaged ? { activeMarks: createActiveMarks(app.userDataDir) } : {}),
    });
  }
  // An installed Linux app knows which package it came from; a run from
  // source is no installation, so it reads what a Mac reads unless a stand-in
  // names a package.
  const resourcesDir = app.resourcesDir ?? "";
  const linux =
    app.platform === "linux" && (app.packaged || overrides.linuxPackage)
      ? readLinuxInstallation({
          chip: thisDeviceSystem(app.platform).chip ?? process.arch,
          resourcesDir,
          execPath: process.execPath,
          env,
          override: overrides.linuxPackage,
        })
      : undefined;
  // A deb's or rpm's own updater, the system's sudo and pkexec running it.
  const rootUpdater =
    linux && (linux.package === "deb" || linux.package === "rpm")
      ? app.packaged
        ? createRootUpdater({ env: () => hostEnv() })
        : overrides.rootCommands
          ? createRootUpdater({
              env: () => hostEnv(),
              commands: {
                sudo: join(overrides.rootCommands, "sudo"),
                pkexec: join(overrides.rootCommands, "pkexec"),
              },
              ships: () => true,
            })
          : undefined
      : undefined;
  // An installed Windows app runs its channel's installer; a run from source
  // is no installation, so it reads what a Mac reads unless a stand-in says
  // it is one.
  const windows =
    app.platform === "win32" && (app.packaged || overrides.windowsInstaller)
      ? { chip: thisDeviceSystem(app.platform).chip ?? process.arch }
      : undefined;
  // An update the hand-over did not finish, said once by the copy it kept.
  const windowsHandOver =
    windows && options.endForInstaller
      ? takeWindowsHandOverResult(app.userDataDir, currentVersion)
      : null;
  // The process's fetch, looked up at each download rather than kept from startup.
  const fetchImpl: typeof fetch =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  // Which copies get one exact version by themselves (docs/view.md,
  // "Following the home's version"): a direct Mac copy (above), an AppImage,
  // which installs its own builds, and a Homebrew copy, by its cask's own
  // upgrade while the cask offers exactly that version. A package manager installs
  // Arch and NixOS copies, a deb or an rpm asks a password to install, a
  // Windows PC's installer would end the work it runs, and a run from
  // source is no installation.
  const appImage = linux?.package === "appimage" && options.relaunch ? linux : undefined;
  const brew = installation?.kind === "homebrew" && options.relaunch ? options.relaunch : undefined;
  const followReason: AppFollowReason =
    installation?.kind === "homebrew" || linux?.package === "arch" || linux?.package === "nix"
      ? "package-manager"
      : linux
        ? "own-window"
        : "installation";
  const following = appImage
    ? {
        versionDownload: (version: string) =>
          new PublishedBuilds({
            version,
            dir: app.userDataDir,
            fetchImpl,
            ...(overrides.buildsUrl ? { buildsUrl: overrides.buildsUrl } : {}),
          }).downloadFor({ system: "linux", chip: appImage.chip as DeviceChip, kind: "appimage" }),
      }
    : brew
      ? {
          upgradeCask: async (command: string) => {
            await (options.runCask ?? runCaskUpgrade)(command, {});
            // Still running: the cask did not quit it, so it starts again on what brew installed.
            brew();
          },
        }
      : { cannotFollow: followReason };
  const checker = createUpdateChecker({
    currentVersion,
    // The installer's marker in this run's own data root: a dev or
    // isolated run never reads the installed app's subscription. An Arch or
    // NixOS package carries its own beside the app.
    channel: () =>
      installation?.kind === "homebrew"
        ? installation.channel
        : resolveUpdateChannel(app.userDataDir, currentVersion, linux ? resourcesDir : undefined),
    // The running copy's receipt takes priority over another copy's saved subscription.
    tap: () =>
      installation?.kind === "homebrew"
        ? installation.tap
        : resolveUpdateTap(app.userDataDir, currentVersion),
    ...(overrides.targetsUrl ? { targetsUrl: overrides.targetsUrl } : {}),
    ...(overrides.releasesUrl ? { releasesUrl: overrides.releasesUrl } : {}),
    ...(policy ? { policy } : {}),
    ...(installation?.kind === "homebrew" ? { caskChannel: installation.channel } : {}),
    ...following,
    ...(linux ? { linux } : {}),
    ...(windows ? { windows } : {}),
    ...(windowsHandOver ? { windowsHandOverProblem: windowsHandOverProblem(windowsHandOver) } : {}),
    ...(overrides.buildsUrl ? { buildsUrl: overrides.buildsUrl } : {}),
    ...(linux && app.packaged ? { activeMarks: createActiveMarks(app.userDataDir) } : {}),
    // A copy that takes its channel's newest from its own window offers
    // Stable or Alpha in Settings, as a direct Mac copy does; Homebrew, Arch
    // and NixOS copies follow the channel their package manager installs.
    ...(windows || (linux?.package && INSTALLS_IN_APP[linux.package])
      ? { saveChannel: (next: UpdateChannel) => chooseUpdateChannel(app.userDataDir, next) }
      : {}),
    ...(linux && options.relaunch
      ? {
          installLinux: createLinuxInstaller({
            dataRoot: app.userDataDir,
            fetchImpl,
            env: () => hostEnv(),
            relaunch: options.relaunch,
            ...(rootUpdater ? { rootUpdater } : {}),
          }),
          ...(rootUpdater ? { rootUpdater } : {}),
        }
      : {}),
    ...(windows && options.endForInstaller
      ? {
          installWindows: createWindowsInstaller({
            dataRoot: app.userDataDir,
            fetchImpl,
            env: () => hostEnv(),
            end: options.endForInstaller,
            currentVersion,
            executable: process.execPath,
            // A copy opened on another data folder opens on it again.
            ...(openedOnSwitch(process.argv) ? { openedOn: app.userDataDir } : {}),
          }),
        }
      : {}),
    openExternal: options.openExternal,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    saving,
    // A run from source not started by `pnpm dev`'s starter, as a journey's,
    // is never behind a release, so the indicator shows a made-up offer
    // there to keep it visible; a journey opts out.
    simulateUpdate: !app.packaged && settingFrom(env, "SIMULATE_UPDATE") !== "0",
  });
  return checker;
}

export type CaskUpgradeOptions = {
  /** This person's own environment, `hostEnv()` unless a test stands in. */
  env?: NodeJS.ProcessEnv;
};

/**
 * The shell that runs the upgrade, apart from the app: Homebrew 5.1.12 to
 * 6.0.21 quits the app while it replaces it, even when brew runs inside it,
 * and opens it again itself, so brew must outlive the app that started it.
 * It runs in a session of its own, ignores the hang-up and the broken pipe
 * of an app that ended, and sends brew's output nowhere, since brew writing
 * to that pipe would end it halfway. It says brew's exit on its one line.
 */
// i18n-exempt: a shell script, never shown to a person
const CASK_UPGRADE_SCRIPT = `trap '' PIPE HUP
(eval "$INFINITARY_CASK_COMMAND") >/dev/null 2>&1
status=$?
echo "upgraded $status"
exit "$status"`;

/**
 * Runs a Homebrew cask's upgrade command in this person's own environment,
 * answering once brew ended and rejecting, with what the command names,
 * when it did not finish. The upgrade goes on when Homebrew quits the app.
 */
export function runCaskUpgrade(command: string, options: CaskUpgradeOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    let answered = false;
    const answer = (ok: boolean) => {
      if (answered) return;
      answered = true;
      if (ok) resolve();
      else reject(new UpdateInstallProblem(m.updateCaskFailed({ command })));
    };
    const child = spawn("/bin/sh", ["-c", CASK_UPGRADE_SCRIPT], {
      env: { ...(options.env ?? hostEnv()), INFINITARY_CASK_COMMAND: command },
      detached: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let said = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      said += chunk.toString();
      const ended = /upgraded (\d+)/.exec(said);
      if (ended) answer(ended[1] === "0");
    });
    child.once("error", () => answer(false));
    // Close comes after the last of its output, so an answer it already
    // wrote is read first; exit can come before it.
    child.once("close", () => answer(false));
  });
}
