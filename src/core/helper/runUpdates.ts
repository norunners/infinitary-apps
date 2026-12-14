import type { DeviceGrant } from "@shared/devices";
import {
  downloadOrders,
  packageOrders,
  restartOrders,
  type SystemPackageKind,
  sourceOrders,
  type UpdateProgress,
  updateOrders,
  WORK_DOWNLOAD_ORDER,
  WORK_PACKAGE_ORDER,
  WORK_RESTART_ORDER,
  WORK_SOURCE_ORDER,
  WORK_UPDATE_ORDER,
  type WorkDownloadAnswer,
  type WorkPackageAnswer,
  type WorkRestartAnswer,
  type WorkSourceAnswer,
  type WorkUpdateAnswer,
} from "@shared/workUpdate";
import type { HomeLinkState } from "../devices/homeLink";
import { hostEnv } from "../hostEnv";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import { createRootUpdater } from "../update/rootUpdater";
import { readInstalled } from "./background";
import type { homePlace } from "./homePlace";
import { canKeepPackageCopy } from "./packageCopy";
import { installPackageHere, packageKindHere } from "./packageInstall";
import { packageSelfUpdate } from "./packageSelfUpdate";
import type { StartHelperOptions } from "./runOptions";
import { buildSourceHere, type SourceBuilt } from "./sourceBuild";
import {
  canRestart,
  type DownloadedHere,
  downloadHere,
  runsSystemPackage,
  type UpdatedHere,
  updateHere,
} from "./update";
import { packageRollbackWatcher, recoverPackageTrial } from "./updateTrial";
import { helperWords } from "./words";

/** How long a hello reuses this package computer's answer on keeping a copy of its own. */
const HELLO_COPY_ANSWER_MS = 60 * 60_000;

/**
 * The work mode's self-maintenance orders — updates, downloads, restarts,
 * source builds, package installs and interrupted AppImage rollback recovery
 * (docs/helper.md, "Updated by its home", "Restarted by its home", "Building
 * the home's source", "Installing its package").
 */
export function startHelperUpdates({
  options,
  dataDir,
  log,
  say,
  place,
  name,
  onHomeMac,
  dialing,
  linkState,
  remoteSignal,
  stopped,
  endAfterAnswer,
  policy,
}: {
  options: Pick<
    StartHelperOptions,
    | "packageKind"
    | "packaged"
    | "background"
    | "update"
    | "now"
    | "moveDeps"
    | "trialSeconds"
    | "sourceRun"
    | "verifier"
    | "downloadIdleSeconds"
    | "sourceBuild"
    | "sudo"
    | "systemPackage"
    | "rootUpdater"
    | "appVersion"
  >;
  dataDir: string;
  log: (line: string) => void;
  say: (lines: readonly string[]) => void;
  place: () => ReturnType<typeof homePlace>;
  name: () => string | null;
  onHomeMac: () => boolean | null;
  dialing: () => DeviceGrant;
  linkState: () => HomeLinkState;
  remoteSignal: () => AbortSignal;
  stopped: () => boolean;
  endAfterAnswer: (how: "updated" | "restarted") => void;
  /** This computer's administrator policy, read whole before the link starts. */
  policy: () => Promise<ManagedPolicyOwner>;
}) {
  const packageKind = (): SystemPackageKind | null =>
    options.packageKind !== undefined
      ? options.packageKind
      : options.packaged
        ? packageKindHere(process.resourcesPath)
        : null;
  // The package's own updater.
  const kind = packageKind();
  const selfUpdate = packageSelfUpdate({
    rootUpdater:
      options.rootUpdater ??
      (options.packaged && (kind === "deb" || kind === "rpm")
        ? createRootUpdater({ env: () => hostEnv() })
        : undefined),
    dataDir,
    appVersion: options.appVersion,
    packaged: !!options.packaged,
    homeApp: () => linkState().homeAppVersion,
    policy,
  });
  const canKeepCopy = async () => {
    const installed = readInstalled(dataDir);
    return Boolean(
      !installed.app &&
        installed.service &&
        options.background &&
        packageKind() &&
        (await canKeepPackageCopy(options.background.context, installed.service, log)),
    );
  };
  // A hello goes before every dial, every few seconds while the home is out
  // of reach, and each ask starts a unit the user's journal records, so a
  // hello reuses an answer younger than an hour. The home's own check before
  // it sends a copy, and an update order, ask afresh.
  let helloAnswer: { at: number; keeps: Promise<boolean> } | undefined;
  const helloCanKeepCopy = () => {
    const now = (options.now ?? Date.now)();
    if (!helloAnswer || now - helloAnswer.at >= HELLO_COPY_ANSWER_MS)
      helloAnswer = { at: now, keeps: canKeepCopy() };
    return helloAnswer.keeps;
  };
  const packageBackground = options.background?.context;
  let checkingRollback: Promise<void> | undefined;
  const logRecoveryFailure = (error: unknown) => {
    // i18n-exempt: worker log, not displayed text.
    log(`could not recover the interrupted AppImage trial: ${String(error)}`);
  };
  if (packageKind() && packageBackground && "systemctl" in packageBackground) {
    try {
      const { service } = readInstalled(dataDir);
      const recover = (abandonedRollback = false) => {
        if (service && recoverPackageTrial(dataDir, service.file, abandonedRollback))
          return packageBackground.systemctl(["--user", "daemon-reload"]).then(() => {});
      };
      const watcher = packageRollbackWatcher(dataDir);
      if (watcher)
        checkingRollback = packageBackground
          .systemctl(["--user", "--quiet", "is-active", watcher])
          .then(({ ok }) => {
            if (!ok && !stopped()) return recover(true);
          })
          .catch(logRecoveryFailure);
      else void recover()?.catch(logRecoveryFailure);
    } catch (error) {
      logRecoveryFailure(error);
    }
  }

  // Updated by its home (docs/helper.md, "Updated by its home"): the home's
  // Firstmate is kept here first, then the answer goes, then this run ends
  // so the background starts it again from what is kept. One order at a
  // time; one that failed changed nothing, and the home may ask again.
  let updating: Promise<UpdatedHere> | undefined;
  /** A build of the home's source runs (`sourceBuild`): no update starts beside it. */
  let building = false;
  const stopUpdating = new AbortController();
  let afterUpdate: (() => Promise<void>) | undefined;
  const update = async (args: unknown): Promise<WorkUpdateAnswer> => {
    updateOrders[WORK_UPDATE_ORDER].request.parse(args);
    // A download running here is waited for, as a home that could not look
    // its version up asks this order: one that kept its copy updated this
    // computer, and answers the same; one that ended with nothing changed
    // lets this update go on.
    while (downloading) await fetching;
    if (downloaded) return downloaded;
    // A run that stopped while that download ran starts no update.
    if (stopped()) throw new Error("This computer is stopping.");
    if (building) throw new Error("This computer is building its home's source.");
    progress = { received: 0, state: "updating" };
    // Where its package's own updater runs with no password, it installs the
    // home's version here, and the package's service starts the new program.
    if (!updating && (await selfUpdate.updatesItself()))
      updating = selfUpdate.install().then(async () => ({
        restarts: await canRestart(
          { background: options.background ?? null },
          readInstalled(dataDir).service,
        ),
      }));
    updating ??= (
      options.update ??
      ((grant) =>
        updateHere({
          dataDir,
          grant,
          now: options.now,
          // The contract its home said in its welcome, which decides whether it is told this system.
          homeProtocol: linkState().homeVersion,
          packageFallback:
            onHomeMac() === false && linkState().homeChanges?.includes("joined-ubuntu-update"),
          background: options.background ?? null,
          fromPackage: packageKind() !== null,
          ...(options.moveDeps ? { moveDeps: options.moveDeps } : {}),
          log,
          fetchSignal: AbortSignal.any([remoteSignal(), stopUpdating.signal]),
          ...(options.trialSeconds !== undefined ? { trialSeconds: options.trialSeconds } : {}),
          ...(options.sourceRun ? { fromSource: true } : {}),
        }))
    )(dialing(), stopUpdating.signal);
    let answer: WorkUpdateAnswer;
    try {
      const { afterRun, ...answered } = await updating;
      answer = answered;
      afterUpdate = afterRun;
    } catch (error) {
      updating = undefined;
      progress = { received: 0, state: "idle" };
      log(`could not update Infinitary here: ${String(error)}`);
      throw error;
    }
    if (answer.needsPackage) {
      updating = undefined;
      progress = { received: 0, state: "idle" };
      return answer;
    }
    say(helperWords.updated(place(), name(), answer.restarts));
    // The answer is written before the connection closes.
    endAfterAnswer("updated");
    return answer;
  };

  // Restarted by its home (docs/helper.md, "Restarted by its home"): the
  // answer goes, then this run ends as an update ends it, so the background
  // starts it again from what is kept here, unchanged. With no background to
  // start it again the run goes on, since ending it would leave this computer
  // stopped, and the home reads `restarts: false` as a restart that failed.
  const restart = async (args: unknown): Promise<WorkRestartAnswer> => {
    restartOrders[WORK_RESTART_ORDER].request.parse(args);
    if (downloading || updating || building) return { busy: true };
    const restarts = await canRestart(
      { background: options.background ?? null },
      readInstalled(dataDir).service,
    );
    if (!restarts) {
      // i18n-exempt: a line in that computer's own log, never shown
      log("not restarting, as nothing here would start this run again");
      return { restarts };
    }
    // i18n-exempt: a line in that computer's own log, never shown
    log("restarting, as the home asked");
    // The answer is written before the connection closes.
    endAfterAnswer("restarted");
    return { restarts };
  };

  // Downloaded by itself (docs/helper.md, "Updated by its home"): the home
  // names where its version is published, and this Mac gets and checks it
  // itself, saying how far it got to the home's progress order. One that
  // could not answers `fallback` with nothing changed, and the home sends
  // its own copy with the update order. A home gone out of reach does not
  // stop it: it follows it by its progress once it is back. One asked while
  // an update runs answers that it is updating already.
  let progress: UpdateProgress = { received: 0, state: "idle" };
  let downloading: AbortController | undefined;
  let fetching: Promise<unknown> = Promise.resolve();
  let downloaded: WorkUpdateAnswer | undefined;
  const download = async (args: unknown): Promise<WorkDownloadAnswer> => {
    const [published] = downloadOrders[WORK_DOWNLOAD_ORDER].request.parse(args);
    if (updating || downloading || building) return { updating: true };
    const stopping = new AbortController();
    downloading = stopping;
    progress = { received: 0, state: "downloading" };
    let got: DownloadedHere;
    try {
      const getting = downloadHere({
        dataDir,
        grant: dialing(),
        now: options.now,
        homeProtocol: linkState().homeVersion,
        background: options.background ?? null,
        ...(options.moveDeps ? { moveDeps: options.moveDeps } : {}),
        log,
        download: published,
        signal: AbortSignal.any([remoteSignal(), stopping.signal]),
        onProgress: (count) => {
          progress = count;
        },
        ...(options.verifier ? { verifier: options.verifier } : {}),
        ...(options.downloadIdleSeconds ? { idleSeconds: options.downloadIdleSeconds } : {}),
        ...(options.trialSeconds ? { trialSeconds: options.trialSeconds } : {}),
        ...(options.sourceRun ? { fromSource: true } : {}),
      });
      fetching = getting.catch(() => undefined);
      got = await getting;
    } catch (error) {
      progress = { received: 0, state: "idle" };
      log(`could not update Infinitary here: ${String(error)}`);
      throw error;
    } finally {
      downloading = undefined;
    }
    if ("fallback" in got) {
      progress = {
        received: got.received,
        ...(got.total ? { total: got.total } : {}),
        state: got.fallback,
      };
      return got;
    }
    const { afterRun, ...answer } = got;
    afterUpdate = afterRun;
    updating = Promise.resolve(got);
    downloaded = { restarts: answer.restarts };
    say(helperWords.updated(place(), name(), answer.restarts));
    endAfterAnswer("updated");
    return answer;
  };

  // Built from the home's source (docs/helper.md, "Building the home's
  // source"): the home names its commit, and this Mac gets that tree, installs
  // and builds it, and moves its background to the build, saying each step
  // to the home's progress order. One that failed changes nothing here and
  // answers the step; one asked while an update or a build runs answers that
  // it is updating already.
  const sourceBuild = async (args: unknown): Promise<WorkSourceAnswer> => {
    const [{ commit }] = sourceOrders[WORK_SOURCE_ORDER].request.parse(args);
    if (updating || downloading || building) return { updating: true };
    const stopping = new AbortController();
    const stop = () => stopping.abort();
    stopUpdating.signal.addEventListener("abort", stop, { once: true });
    building = true;
    progress = { received: 0, state: "fetching" };
    let built: SourceBuilt;
    try {
      built = await (
        options.sourceBuild ??
        ((grant, commit, signal, onStep) =>
          buildSourceHere({
            dataDir,
            grant,
            commit,
            background: options.background ?? null,
            onStep,
            log,
            signal,
            fetchSignal: AbortSignal.any([remoteSignal(), signal]),
            ...(options.now ? { now: options.now } : {}),
            ...(options.trialSeconds ? { trialSeconds: options.trialSeconds } : {}),
            ...(options.sourceRun ? { running: options.sourceRun } : {}),
          }))
      )(dialing(), commit, stopping.signal, (state) => {
        progress = { received: 0, state };
      });
    } catch (error) {
      built = { failed: "build", detail: String(error) };
    } finally {
      stopUpdating.signal.removeEventListener("abort", stop);
    }
    if ("failed" in built) {
      building = false;
      progress = { received: 0, state: "idle" };
      return built;
    }
    const { afterRun, restarts } = built;
    afterUpdate = afterRun;
    // Kept true: this run ends now, and starts no other update.
    say(helperWords.updated(place(), name(), restarts));
    // The answer is written before the connection closes.
    endAfterAnswer("updated");
    return { restarts };
  };

  // Its package installed by its home (docs/helper.md, "Installing its
  // package"): the home sends the account's password, and the deb's size and
  // SHA-256; this computer gets the deb with its own key and root installs it
  // under sudo. Once installed, the answer goes and this run ends, so its
  // service starts the new program. Nothing installed changes nothing here.
  const packageInstall = async (args: unknown): Promise<WorkPackageAnswer> => {
    const [{ password: typed, ...order }] = packageOrders[WORK_PACKAGE_ORDER].request.parse(args);
    if (updating || downloading || building) return { updating: true };
    // Root's steps install a deb: any other run, such as an AppImage, a
    // source run or another package, starts no sudo, whatever its home sent.
    if (packageKind() !== "deb") {
      // i18n-exempt: a line in that computer's own log, never shown
      log("a package install order came for a run that is not from the Ubuntu package");
      return { failed: "install" };
    }
    building = true;
    progress = { received: 0, state: "installing" };
    let installed: Awaited<ReturnType<typeof installPackageHere>>;
    try {
      installed = await installPackageHere({
        dataDir,
        grant: dialing(),
        order,
        password: Buffer.from(typed, "utf8"),
        signal: stopUpdating.signal,
        fetchSignal: AbortSignal.any([remoteSignal(), stopUpdating.signal]),
        log,
        ...(options.now ? { now: options.now } : {}),
        ...(options.sudo ? { sudo: options.sudo } : {}),
      });
    } catch (error) {
      // i18n-exempt: a line in that computer's own log, never shown
      log(`could not install the package here: ${String(error)}`);
      installed = { failed: "install" };
    }
    if (!("installed" in installed)) {
      building = false;
      progress = { received: 0, state: "idle" };
      return installed;
    }
    const restarts = await canRestart(
      { background: options.background ?? null },
      readInstalled(dataDir).service,
    );
    say(helperWords.updated(place(), name(), restarts));
    // Kept true: the program on disk is the new one, and this run starts no other update.
    if (restarts) endAfterAnswer("updated");
    return { restarts };
  };

  return {
    checkingRollback,
    packageKind,
    canKeepCopy,
    helloCanKeepCopy,
    updatesItself: selfUpdate.updatesItself,
    systemPackage: () =>
      options.systemPackage ??
      runsSystemPackage({
        dataDir,
        background: options.background ?? null,
        ...(options.sourceRun ? { fromSource: true } : {}),
      }),
    keepsOwnCopy: () => !packageKind() && !!readInstalled(dataDir).app?.endsWith(".AppImage"),
    update,
    restart,
    download,
    sourceBuild,
    packageInstall,
    progress: () => progress,
    isUpdatingOrDownloading: () => Boolean(updating || downloading),
    abort: () => {
      downloading?.abort();
      stopUpdating.abort();
    },
    pending: () => [fetching, updating?.catch(() => undefined)] as const,
    afterUpdate: () => afterUpdate,
  };
}
