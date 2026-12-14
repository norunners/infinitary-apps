import { randomUUID } from "node:crypto";
import { takesUpdate } from "@shared/contractFeatures";
import {
  buildsSourceThere,
  type DeviceView,
  deviceLabel,
  wordedDeviceLabel,
} from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import type { Said } from "@shared/i18n/said";
import { type RemoteLoginRefusal, remoteLoginWords } from "@shared/remoteLogin";
import {
  downloadOrders,
  packageCopyCheck,
  SOURCE_BUILDS_CHANGE,
  type SourceBuildStep,
  sourceOrders,
  UPDATE_RETURN_MS,
  type UpdateDownload,
  updateOrders,
  WORK_DOWNLOAD_ORDER,
  WORK_PACKAGE_COPY_CHECK,
  WORK_PROGRESS_ORDER,
  WORK_SOURCE_ORDER,
  WORK_UPDATE_ORDER,
  type WorkSourceAnswer,
  type WorkUpdateAnswer,
} from "@shared/workUpdate";
import { DeviceOutOfReachError, type WorkDeviceVersion } from "../connection/connection";
import { copyCount } from "./appArchive";
import type { ComputersOptions, DeviceUpdateEvent } from "./computersOptions";
import {
  otherVersion as compareOtherVersion,
  downloadsThere,
  onHomeRelease,
} from "./computerVersions";
import type { ComputerWorkSaves } from "./computerWorkSaves";
import { RemoteLoginRefusedError } from "./remoteLogin";
import { canKeepOwnCopy, takesPackageOrder } from "./systemPackage";

/** A count is said at most this often (docs/devices.md, "How far the copy has gone"). */
export const COUNT_EVERY_MS = 1_000;

/** What the feed says of each step a build of this Mac's source failed at, there. */
const SOURCE_FAILED_WORDS: Record<SourceBuildStep, (device: string) => string> = {
  system: (device) => m.devicesSourceNotMac({ device }),
  tools: (device) => m.devicesSourceFailedTools({ device }),
  fetch: (device) => m.devicesSourceFailedFetch({ device }),
  install: (device) => m.devicesSourceFailedInstall({ device }),
  build: (device) => m.devicesSourceFailedBuild({ device }),
  keep: (device) => m.devicesSourceFailedKeep({ device }),
};

/** What an update over the connection needs of the computer list it belongs to (`Computers`). */
export type ConnectionUpdatesHost = {
  /** Computers being updated from this Mac now; an update holds its own while it runs. */
  updating: Set<string>;
  workSaves: ComputerWorkSaves;
  /** From here every place reads it as followed (`Computers.updatingOf`), until `unfollow`. */
  follow: (deviceId: string) => void;
  unfollow: (deviceId: string) => void;
  sayUpdate: (event: DeviceUpdateEvent) => void;
  sayRefusal: (device: DeviceView, lines: readonly string[], facts?: readonly Said[]) => void;
  sayDone: (device: DeviceView, text: string, tone?: "info" | "warn") => void;
  viewOf: (deviceId: string) => DeviceView | undefined;
  /** What a computer is brought to (`Computers.homeTarget`). */
  homeTarget: () => string | undefined;
};

/**
 * Updating a computer that runs work over its connection (docs/devices.md,
 * "Updating over the connection", "Downloading over the connection" and
 * "Matching the home's build"), and how every update route reads that
 * computer's return on this Mac's version.
 */
export class ComputerConnectionUpdates {
  constructor(
    private readonly options: ComputersOptions,
    private readonly host: ConnectionUpdatesHost,
  ) {}

  /**
   * Updating over the connection (docs/devices.md, "Updating over the
   * connection"): the computer takes the update order whatever its major,
   * gets this Mac's Firstmate with its own key when it keeps a copy, and
   * starts again; this waits for it to come back on this Mac's version.
   * A Mac that keeps its own copy and takes the download order first gets
   * this Mac's published version itself, its count said as it goes
   * ("Downloading over the connection"); one that could not is sent this
   * Mac's copy at once, with the count of what was sent.
   * A Linux worker that comes back unchanged from the update order without
   * being sent a copy may need a package: it is answered at once, never after
   * the whole wait - with the package route when the click opted in
   * (`fallback`), and otherwise refused, so the app's own update hands it to
   * the card (docs/devices.md, "Updating"). Only a return after the order
   * counts, never a reconnect while the order is still being prepared.
   */
  async updateOverConnection(
    device: DeviceView,
    { fallback, packageWorker }: { fallback: boolean; packageWorker: boolean },
  ): Promise<DeviceView | "package-address"> {
    const { work } = this.options;
    const label = deviceLabel(device);
    const say = (
      stage: DeviceUpdateEvent["stage"],
      text: string,
      tone: "info" | "warn" = "info",
      extra: Pick<DeviceUpdateEvent, "copy" | "run" | "said"> = {},
    ) =>
      this.host.sayUpdate({
        type: "device_update",
        deviceId: device.id,
        name: label,
        stage,
        text,
        tone,
        ...extra,
      });
    const refused = (
      refusal: RemoteLoginRefusal,
      lines: readonly [string, string],
      facts?: readonly [Said, Said],
    ): never => {
      this.host.sayRefusal(device, lines, facts);
      throw new RemoteLoginRefusedError(refusal, lines, lines.join(" "));
    };
    const packageMissing = (retry = false): never =>
      refused(
        "failed",
        remoteLoginWords.packageCopyMissing(label, retry),
        remoteLoginWords.packageCopyMissingSaid(label, retry),
      );
    const refuse = (refusal: RemoteLoginRefusal): never =>
      refused(
        refusal,
        remoteLoginWords.refused(refusal, { address: label, name: label, doing: "update" }),
      );
    const version = work.version(device.id);
    if (!version) return refuse("out-of-reach");
    if (!compareOtherVersion(device, version, this.options)) return refuse("current");
    if (!takesUpdate(version.contract)) return refuse("not-updatable");
    // Refuse before pausing if the worker needs a package install.
    const keptCopyRoute = packageWorker && version.systemPackage && canKeepOwnCopy(version);
    const packageAfterSave = (): "package-address" => {
      // The kept-copy attempt has already saved work; it cannot ask for a password now.
      if (keptCopyRoute)
        return packageMissing(takesPackageOrder(device, work.version(device.id), true));
      return fallback ? "package-address" : packageMissing();
    };
    if (packageWorker && version.systemPackage && !keptCopyRoute) {
      if (fallback) return "package-address";
      return packageMissing();
    }
    // Another user on this Mac runs this Mac's own app; another Mac gets it from here.
    const runsThisApp = device.onThisMac === true && device.user !== undefined;
    if (!runsThisApp && !(this.options.canSend?.(device) ?? false)) return refuse("cannot-send");

    this.host.updating.add(device.id);
    // Listening before it is asked, so its return is never missed.
    let sentBytes = false;
    let legacyPackage = false;
    const back = this.backOnThisVersion(device, false, (returned) => {
      if (packageWorker && !sentBytes && version.app && returned.app === version.app) {
        legacyPackage = true;
        return true;
      }
      return false;
    });
    let followed = false;
    try {
      if (keptCopyRoute) {
        let eligible: boolean;
        try {
          eligible = packageCopyCheck.response.parse(
            await work.ask(device.id, WORK_PACKAGE_COPY_CHECK, [], { anyVersion: true }),
          );
        } catch (error) {
          return refuse(error instanceof DeviceOutOfReachError ? "out-of-reach" : "failed");
        }
        if (!eligible) return fallback ? "package-address" : packageMissing();
      }
      say("updating", remoteLoginWords.updating(device));
      // Its crew's work is saved before anything there stops, and carries on after; from its pause it reads updating.
      this.host.follow(device.id);
      followed = true;
      const caughtUp = () => this.runsThisVersion(device);
      const saved = await this.host.workSaves.save(device, () => refuse("out-of-reach"), {
        caughtUp,
      });
      if (saved !== "saved") {
        this.host.workSaves.sayLetGo(device);
        return this.host.viewOf(device.id) ?? device;
      }
      if (this.runsThisVersion(device)) return this.ranThisVersion(device);
      let starting = false;
      const start = () => {
        if (starting) return;
        starting = true;
        say("updating", remoteLoginWords.starting(label), "info", { copy: { state: "starting" } });
      };
      // A Mac elsewhere that keeps its own copy downloads this Mac's
      // published version itself first, when it takes that order.
      const published = downloadsThere(device, version.contract)
        ? ((await this.options.download?.(device)) ?? null)
        : null;
      if (this.runsThisVersion(device)) return this.ranThisVersion(device);
      let answer: WorkUpdateAnswer | undefined;
      if (published) {
        const got = await this.downloadThere(device, published, say);
        // Followed until it came back on this Mac's version.
        if ("back" in got) return this.ranThisVersion(device);
        // Not heard from again in the wait, with its download possibly
        // still running: it may update by itself, so nothing says it did not.
        if ("lost" in got) return refused("failed", remoteLoginWords.uncertain(label));
        if ("restarts" in got) answer = got;
        else
          say(
            "updating",
            remoteLoginWords.downloadFallback(label, got.fallback === "mismatch"),
            "info",
            {
              copy: { state: "preparing" },
            },
          );
      }
      if (!answer) {
        // A worker that may answer it needs the Ubuntu package is asked
        // without fetching its copy first: the copy it asks for is served when it asks.
        const unready =
          !runsThisApp && !fallback ? await this.options.prepare?.(device) : undefined;
        if (this.runsThisVersion(device)) return this.ranThisVersion(device);
        if (unready) return refuse(unready);
        // What this Mac sends it, counted as it goes: only a computer that
        // keeps a copy gets one.
        const run = { id: `copy-${randomUUID()}` };
        const copy = copyCount(
          (sent) =>
            say("updating", remoteLoginWords.sendingRow(label, sent), "info", {
              copy: { state: "sending", sent },
              run,
            }),
          this.options.countEveryMs ?? COUNT_EVERY_MS,
        );
        const stopCounting = work.onAppSent((deviceId, bytes) => {
          if (deviceId === device.id) {
            sentBytes ||= bytes > 0;
            copy.add(bytes);
          }
        });
        // Its last count is said before whatever follows it.
        const counted = () => {
          stopCounting();
          copy.end();
        };
        // From here a restart is this order's; a drop or welcome before it is not.
        back.arm();
        try {
          answer = updateOrders[WORK_UPDATE_ORDER].response.parse(
            await work.ask(device.id, WORK_UPDATE_ORDER, [], { anyVersion: true }),
          );
        } catch (caught) {
          counted();
          console.warn(`[devices] could not update ${label}:`, caught);
          if (this.runsThisVersion(device)) return this.ranThisVersion(device);
          return refuse(caught instanceof DeviceOutOfReachError ? "out-of-reach" : "failed");
        }
        counted();
      }
      // A late answer from an older connection gives way to a newer one on this Mac's version.
      if (this.runsThisVersion(device)) return this.ranThisVersion(device);
      if (answer.needsPackage) return packageAfterSave();
      if (!answer.restarts) {
        say("done", remoteLoginWords.updatedByHand(device));
        return this.host.viewOf(device.id) ?? device;
      }
      start();
      if (await back.came()) say("done", remoteLoginWords.updated(device, "running"));
      else if (this.runsThisVersion(device)) return this.ranThisVersion(device);
      else if (legacyPackage && !sentBytes) return packageAfterSave();
      else if (work.version(device.id)) say("done", this.updateNotConfirmed(device), "warn");
      else for (const line of remoteLoginWords.notBack(device)) say("done", line, "warn");
      return this.host.viewOf(device.id) ?? device;
    } finally {
      back.cancel();
      this.host.updating.delete(device.id);
      if (followed) {
        this.host.unfollow(device.id);
        this.options.resumeTasks?.(device.id);
      }
    }
  }

  /**
   * Match to this Mac's source (docs/devices.md, "Matching the home's
   * build"): a Mac that runs work and lists `source-builds` is asked to
   * build this Mac's commit (`inf:source:build`). It gets the committed
   * tree from here with its own key, installs and builds it, and its
   * background starts the build on trial. Each step it is on is said in the
   * feed, as the count of a copy is; a step that failed changed nothing
   * there and is said with its own words. Answers it on the list once it
   * runs this Mac's commit, or rejects with the refusal's two lines.
   */
  async matchSource(device: DeviceView, commit: string): Promise<DeviceView> {
    const { work } = this.options;
    const label = deviceLabel(device);
    const shown = wordedDeviceLabel(device);
    const say = (
      stage: DeviceUpdateEvent["stage"],
      text: string,
      tone: "info" | "warn" = "info",
      extra: Pick<DeviceUpdateEvent, "copy" | "run"> = {},
    ) =>
      this.host.sayUpdate({
        type: "device_update",
        deviceId: device.id,
        name: label,
        stage,
        text,
        tone,
        ...extra,
      });
    const refused = (refusal: RemoteLoginRefusal, lines: readonly [string, string]): never => {
      this.host.sayRefusal(device, lines);
      throw new RemoteLoginRefusedError(refusal, lines, lines.join(" "));
    };
    const version = work.version(device.id);
    if (!version)
      return refused(
        "out-of-reach",
        remoteLoginWords.refused("out-of-reach", { address: label, name: label, doing: "update" }),
      );
    if (!buildsSourceThere(device.system))
      return refused("other-system", [
        m.devicesSourceNotMac({ device: shown }),
        m.devicesSourceKeepsVersion(),
      ]);
    if (!version.changes?.includes(SOURCE_BUILDS_CHANGE))
      return refused("not-updatable", [
        m.devicesSourceTooOld({ device: shown }),
        m.devicesSourceTooOldNext(),
      ]);
    this.host.updating.add(device.id);
    // Listening before it is asked, so its return is never missed.
    const back = this.backOnThisVersion(device);
    const run = { id: `source-${randomUUID()}` };
    let said: string | undefined;
    const step = (state: string) => {
      const text =
        state === "fetching"
          ? m.devicesSourceFetching({ device: shown })
          : state === "installing"
            ? m.devicesSourceInstalling({ device: shown })
            : state === "building"
              ? m.devicesSourceBuilding({ device: shown })
              : undefined;
      if (!text || text === said) return;
      said = text;
      say("updating", text, "info", { copy: { state: "preparing" }, run });
    };
    let asking: NodeJS.Timeout | undefined;
    let settled = false;
    try {
      say("updating", remoteLoginWords.updating(device));
      // Its crew's work is saved before anything there stops, and carries on after; from its pause it reads updating.
      this.host.follow(device.id);
      const lost = () =>
        refused(
          "out-of-reach",
          remoteLoginWords.refused("out-of-reach", {
            address: label,
            name: label,
            doing: "update",
          }),
        );
      // On this commit as its save starts or ends - after a release of the last
      // save there it waited for too - it needs no build, and nothing there is cut.
      const caughtUp = () => this.runsThisVersion(device);
      if (caughtUp()) return this.ranThisVersion(device);
      const saved = await this.host.workSaves.save(device, lost, { caughtUp });
      if (saved !== "saved") {
        this.host.workSaves.sayLetGo(device);
        return this.host.viewOf(device.id) ?? device;
      }
      if (caughtUp()) return this.ranThisVersion(device);
      step("fetching");
      const everyMs = this.options.countEveryMs ?? COUNT_EVERY_MS;
      const ask = async () => {
        try {
          const progress = downloadOrders[WORK_PROGRESS_ORDER].response.parse(
            await work.ask(device.id, WORK_PROGRESS_ORDER, [], { anyVersion: true }),
          );
          if (!settled) step(progress.state);
        } catch {
          // Its own answer, or its return, decides.
        }
        if (!settled) asking = setTimeout(ask, everyMs);
      };
      asking = setTimeout(ask, everyMs);
      back.arm();
      let answer: WorkSourceAnswer;
      try {
        answer = sourceOrders[WORK_SOURCE_ORDER].response.parse(
          await work.ask(device.id, WORK_SOURCE_ORDER, [{ commit }], { anyVersion: true }),
        );
      } catch (caught) {
        console.warn(`[devices] could not build ${label}'s source:`, caught);
        // A connection that dropped while it built is followed by its return.
        if (caught instanceof DeviceOutOfReachError) answer = { updating: true };
        else
          return refused(
            "failed",
            remoteLoginWords.refused("failed", { address: label, name: label, doing: "update" }),
          );
      } finally {
        settled = true;
        clearTimeout(asking);
      }
      if ("failed" in answer) {
        const lines: [string, string] = [
          SOURCE_FAILED_WORDS[answer.failed](shown),
          m.devicesSourceKeepsVersion(),
        ];
        this.host.sayRefusal(device, lines);
        throw new RemoteLoginRefusedError(
          "failed",
          lines,
          [...lines, answer.detail ?? ""].join("\n").trim(),
        );
      }
      if ("restarts" in answer && !answer.restarts) {
        say("done", remoteLoginWords.updatedByHand(device));
        return this.host.viewOf(device.id) ?? device;
      }
      say("updating", remoteLoginWords.starting(label), "info", { copy: { state: "starting" } });
      if (await back.came()) say("done", remoteLoginWords.updated(device, "running"));
      else if (work.version(device.id)) say("done", this.updateNotConfirmed(device), "warn");
      else for (const line of remoteLoginWords.notBack(device)) say("done", line, "warn");
      return this.host.viewOf(device.id) ?? device;
    } finally {
      settled = true;
      clearTimeout(asking);
      back.cancel();
      this.host.updating.delete(device.id);
      this.host.unfollow(device.id);
      this.options.resumeTasks?.(device.id);
    }
  }

  /**
   * Asks a Mac to download this Mac's published version itself and keep it
   * (docs/devices.md, "Downloading over the connection"), asking how far it
   * got once every count's interval and saying each count as one run of feed
   * lines. Answers the computer's own answer: kept (`restarts`), or a
   * fallback with nothing changed there - also for any other failure it
   * answers. A connection that dropped while it was asked, or a computer
   * already updating, is followed instead: by its progress once it is back,
   * until it is on this Mac's version (`back`), its download ended with
   * nothing changed (a fallback), or it was not heard from for the update's
   * wait (`lost`), its download possibly still running there.
   */
  private downloadThere(
    device: DeviceView,
    published: UpdateDownload,
    say: (
      stage: DeviceUpdateEvent["stage"],
      text: string,
      tone?: "info" | "warn",
      extra?: Pick<DeviceUpdateEvent, "copy" | "run">,
    ) => void,
  ): Promise<
    { restarts: boolean } | { fallback: "failed" | "mismatch" } | { back: true } | { lost: true }
  > {
    const { work } = this.options;
    const label = deviceLabel(device);
    const run = { id: `download-${randomUUID()}` };
    const everyMs = this.options.countEveryMs ?? COUNT_EVERY_MS;
    let said = -1;
    // The first empty count stays unsaid until bytes or a stated total arrive.
    const count = ({ received, total }: { received: number; total?: number }) => {
      if ((received === 0 && total === undefined) || received === said) return;
      said = received;
      const download = { received, ...(total !== undefined && received <= total ? { total } : {}) };
      say("updating", remoteLoginWords.downloading(label, received, download.total), "info", {
        copy: { state: "preparing", download },
        run,
      });
    };
    return new Promise((resolve) => {
      let settled = false;
      // Its own answer is lost, or it was updating already: its progress decides.
      let following = false;
      let asking: NodeJS.Timeout | undefined;
      let away: NodeJS.Timeout | undefined;
      const settle = (outcome: Parameters<typeof resolve>[0]) => {
        if (settled) return;
        settled = true;
        clearTimeout(asking);
        clearTimeout(away);
        stopVersion();
        resolve(outcome);
      };
      // On this Mac's version, it updated, whatever its answer said.
      const stopVersion = work.onVersion((deviceId, version) => {
        if (
          deviceId === device.id &&
          version &&
          !compareOtherVersion(device, version, this.options)
        )
          settle({ back: true });
      });
      const missing = () => {
        away ??= setTimeout(
          () => settle({ lost: true }),
          this.options.updateWaitMs ?? UPDATE_RETURN_MS,
        );
      };
      const ask = async () => {
        try {
          const progress = downloadOrders[WORK_PROGRESS_ORDER].response.parse(
            await work.ask(device.id, WORK_PROGRESS_ORDER, [], { anyVersion: true }),
          );
          // A count that arrives after the download's own answer is older than its last.
          if (settled) return;
          clearTimeout(away);
          away = undefined;
          count(progress);
          // A state this Mac does not know, from a later version, is under way.
          if (following && progress.state === "mismatch") settle({ fallback: "mismatch" });
          else if (following && progress.state === "failed") settle({ fallback: "failed" });
          // Nothing under way there, on its old version: the download ended
          // with the run it ran in, and nothing changed.
          else if (following && progress.state === "idle") settle({ fallback: "failed" });
        } catch (caught) {
          if (following && caught instanceof DeviceOutOfReachError) missing();
        }
        if (!settled) asking = setTimeout(ask, everyMs);
      };
      asking = setTimeout(ask, everyMs);
      work
        .ask(device.id, WORK_DOWNLOAD_ORDER, [published], { anyVersion: true })
        .then((answered) => {
          const answer = downloadOrders[WORK_DOWNLOAD_ORDER].response.parse(answered);
          if ("updating" in answer) {
            following = true;
            return;
          }
          // Its last count, which the asking may not have caught.
          count(answer);
          settle(
            "restarts" in answer ? { restarts: answer.restarts } : { fallback: answer.fallback },
          );
        })
        .catch((caught: unknown) => {
          if (caught instanceof DeviceOutOfReachError) {
            following = true;
            missing();
            return;
          }
          // It answered, so nothing there changed: it is sent this Mac's copy.
          console.warn(`[devices] ${label} could not download its update:`, caught);
          settle({ fallback: "failed" });
        });
    });
  }

  updateNotConfirmed(device: DeviceView): string {
    const running = this.options.work.version(device.id);
    return running
      ? remoteLoginWords.stillOnVersion(device, running.app)
      : remoteLoginWords.notBack(device)[0];
  }

  /** Brought to this Mac's version meanwhile, as by an install by hand there: not asked again. */
  runsThisVersion(device: DeviceView): boolean {
    const now = this.options.work.version(device.id);
    return now !== undefined && !compareOtherVersion(device, now, this.options);
  }

  ranThisVersion(device: DeviceView): DeviceView {
    this.host.sayDone(device, remoteLoginWords.updated(device, "running"));
    return this.host.viewOf(device.id) ?? device;
  }

  /**
   * True once it is back on this Mac's version (with `release`, on its release: `onHomeRelease`),
   * false after the wait, which starts once its answer is in: a download may take longer.
   */
  backOnThisVersion(
    device: DeviceView,
    release = false,
    unchangedAfterDisconnect?: (version: WorkDeviceVersion) => boolean,
  ): {
    came: () => Promise<boolean>;
    cancel: () => void;
    /** Counts drops from now on for `unchangedAfterDisconnect`: arm it as the order is sent. */
    arm: () => void;
  } {
    let settle: (came: boolean) => void = () => {};
    const came = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    let timer: NodeJS.Timeout | undefined;
    let armed = false;
    let disconnected = false;
    const stop = this.options.work.onVersion((deviceId, version) => {
      if (deviceId !== device.id) return;
      if (!version) {
        disconnected ||= armed;
        return;
      }
      if (release) {
        if (onHomeRelease(device, version, this.options)) done(true);
      } else if (!compareOtherVersion(device, version, this.options)) done(true);
      else if (disconnected && unchangedAfterDisconnect?.(version)) done(false);
    });
    const done = (value: boolean) => {
      clearTimeout(timer);
      stop();
      settle(value);
    };
    return {
      came: () => {
        timer ??= setTimeout(() => done(false), this.options.updateWaitMs ?? UPDATE_RETURN_MS);
        timer.unref?.();
        return came;
      },
      cancel: () => done(false),
      arm: () => {
        armed = true;
      },
    };
  }
}
