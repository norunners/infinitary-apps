import { randomUUID } from "node:crypto";
import {
  type DeviceChip,
  type DeviceView,
  deviceLabel,
  deviceLabelSaid,
  wordedDeviceLabel,
} from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { type Said, said } from "@shared/i18n/said";
import {
  type RemoteLoginPasswordQuestion,
  type RemoteLoginRefusal,
  remoteLoginWords,
} from "@shared/remoteLogin";
import {
  packageOrders,
  type SystemPackageKind,
  WORK_PACKAGE_ORDER,
  type WorkPackageAnswer,
} from "@shared/workUpdate";
import { PACKAGE_INSTALL_ORDER } from "../connection/cardCompatibility";
import { DeviceOutOfReachError, type WorkDeviceVersion } from "../connection/connection";
import { listsChange } from "../connection/contractChanges";
import type { WorkDevices } from "../placed/workDevices";
import { copyCount } from "./appArchive";
import type { DeviceUpdateEvent } from "./computersOptions";
import type { WorkSave } from "./computerWorkSaves";

/**
 * Updating a package over the connection (docs/devices.md, "Updating a
 * package over the connection"): a Linux computer that runs work from
 * Infinitary's Ubuntu package, and takes the package install order, is
 * asked its account's password on this Mac before anything there is saved,
 * then sent the order with the password and the deb's size and SHA-256. It
 * gets the deb from this Mac with its own key and installs it under sudo,
 * so no Remote Login and no command there is needed. The password is kept
 * only in this call: never in the outbox, the journal, a log, the feed or a
 * task, and a connection that drops before the answer asks it again.
 */

/** What the route needs of the list: its record, its steps and how it said them. */
export type PackageRouteHost = {
  device: DeviceView;
  work: WorkDevices;
  /** The deb this Mac sends for that chip: its size and SHA-256, or why it could not be had. */
  deb: (
    chip: DeviceChip,
  ) => Promise<{ size: number; sha256: string } | { refusal: RemoteLoginRefusal }>;
  /** The lines that update the package there by hand, for an administrator. */
  lines: PackageLines;
  countEveryMs: number;
  sayUpdate: (event: DeviceUpdateEvent) => void;
  /** Says the refusal's lines and rejects with them. */
  refused: (
    refusal: RemoteLoginRefusal,
    lines: readonly [string, string],
    facts?: readonly [Said, Said],
    uncertain?: boolean,
  ) => never;
  /** Whether it runs this Mac's version now. */
  current: () => boolean;
  /** Says it runs this Mac's version, and answers its row. */
  ranThisVersion: () => DeviceView;
  view: () => DeviceView;
  /** Marks it updating, or rejects when it already is. */
  begin: () => void;
  /** Its crew's work saved first; `later` once Update later let it go. */
  saveWork: (lost: () => never) => Promise<WorkSave>;
  sayLetGo: () => void;
  /** Ends what `begin` started, and carries its crew on once it was paused. */
  end: (paused: boolean) => void;
  /** Its return on this Mac's version, or false once it came back unchanged or the wait ran out. */
  back: (unchanged: (version: WorkDeviceVersion) => boolean) => {
    came: () => Promise<boolean>;
    cancel: () => void;
    arm: () => void;
  };
  notConfirmed: () => string;
};

/**
 * Asks the password first, then installs this Mac's version there over the
 * connection. Answers the row once it is back, the password question again
 * when sudo did not take it or the connection dropped before the answer, or
 * rejects with the refusal's lines.
 */
export async function installPackageOverConnection(
  host: PackageRouteHost,
  password: string | undefined,
): Promise<DeviceView | RemoteLoginPasswordQuestion> {
  const { device, work } = host;
  const label = deviceLabel(device);
  const say = (
    stage: DeviceUpdateEvent["stage"],
    text: string,
    tone: "info" | "warn" = "info",
    extra: Pick<DeviceUpdateEvent, "copy" | "run"> = {},
  ) =>
    host.sayUpdate({
      type: "device_update",
      deviceId: device.id,
      name: label,
      stage,
      text,
      tone,
      ...extra,
    });
  const question = (wrong = false): RemoteLoginPasswordQuestion => ({
    asks: "password",
    address: label,
    for: "update",
    deviceId: device.id,
    connection: true,
    ...(wrong ? { wrong: true } : {}),
  });
  const refuse = (refusal: RemoteLoginRefusal, uncertain = false): never =>
    host.refused(
      refusal,
      remoteLoginWords.refused(refusal, { address: label, name: label, doing: "update" }),
      undefined,
      uncertain,
    );
  const before = work.version(device.id);
  if (!before) return refuse("out-of-reach");
  if (host.current()) return refuse("current");
  // Nothing there is saved or paused before the password is known.
  if (!password) return question();
  host.begin();
  let paused = false;
  const back = host.back((version) => version.app === before.app);
  try {
    say("updating", remoteLoginWords.updating(device));
    paused = true;
    const saved = await host.saveWork(() => refuse("out-of-reach"));
    if (saved !== "saved") {
      host.sayLetGo();
      return host.view();
    }
    if (host.current()) return host.ranThisVersion();
    say("updating", remoteLoginWords.gettingBuild(label), "info", {
      copy: { state: "preparing" },
    });
    const deb = device.chip
      ? await host.deb(device.chip)
      : { refusal: "no-build" as RemoteLoginRefusal };
    if (host.current()) return host.ranThisVersion();
    if ("refusal" in deb) return refuse(deb.refusal);
    const run = { id: `copy-${randomUUID()}` };
    const copy = copyCount(
      (sent) =>
        say("updating", remoteLoginWords.sendingRow(label, sent), "info", {
          copy: { state: "sending", sent },
          run,
        }),
      host.countEveryMs,
    );
    const stopCounting = work.onAppSent((deviceId, bytes) => {
      if (deviceId === device.id) copy.add(bytes);
    });
    // From here a restart is this order's; a drop or welcome before it is not.
    back.arm();
    let answer: WorkPackageAnswer;
    try {
      answer = packageOrders[WORK_PACKAGE_ORDER].response.parse(
        await work.ask(device.id, WORK_PACKAGE_ORDER, [{ password, ...deb }], {
          anyVersion: true,
          secret: true,
        }),
      );
    } catch (caught) {
      stopCounting();
      copy.end();
      if (host.current()) return host.ranThisVersion();
      if (!(caught instanceof DeviceOutOfReachError)) {
        // Only the error's kind: a refusal's own words may echo the order it refused.
        console.warn(
          `[devices] could not install the package on ${label}: ${caught instanceof Error ? caught.name : typeof caught}`,
        );
        return refuse("failed");
      }
      // The order is never sent again with this password: back on its old
      // version, the password is asked again; never back, it may have installed.
      if (await back.came()) return host.ranThisVersion();
      if (work.version(device.id)) return question();
      return host.refused("failed", remoteLoginWords.uncertain(label), undefined, true);
    }
    stopCounting();
    copy.end();
    if (host.current()) return host.ranThisVersion();
    if ("wrong" in answer) {
      for (const line of remoteLoginWords.refused("password-wrong", {
        address: label,
        name: label,
        doing: "update",
      }))
        say("refused", line, "warn");
      return question(true);
    }
    if ("refused" in answer) {
      const line = device.chip
        ? (host.lines.for(device, undefined) ?? (await host.lines.ask(device.chip)))
        : null;
      const facts: [Said, Said] = [
        said("devicesPackageCannotInstall", { device: deviceLabelSaid(device) }),
        line ? said("devicesPackageAdminLine", { line }) : said("devicesPackageAdminUpdate"),
      ];
      return host.refused(
        "cannot-install",
        [
          m.devicesPackageCannotInstall({ device: wordedDeviceLabel(device) }),
          line ? m.devicesPackageAdminLine({ line }) : m.devicesPackageAdminUpdate(),
        ],
        facts,
      );
    }
    if ("failed" in answer)
      return refuse(answer.failed === "mismatch" ? "build-unverified" : "failed");
    if ("updating" in answer) throw new Error(`${label} is being updated already.`);
    if (!answer.restarts) {
      say("done", remoteLoginWords.updatedByHand(device));
      return host.view();
    }
    say("updating", remoteLoginWords.starting(label), "info", {
      copy: { state: "starting" },
    });
    if (await back.came()) return host.ranThisVersion();
    if (host.current()) return host.ranThisVersion();
    say("done", host.notConfirmed(), "warn");
    return host.view();
  } finally {
    back.cancel();
    host.end(paused);
  }
}

/**
 * The line that updates Infinitary's system package by hand for each chip
 * and kind, once looked up: the first read starts the lookup, and the list
 * is pushed again when it answers. A lookup that did not answer is tried
 * again after ten minutes.
 */
export class PackageLines {
  private readonly kept = new Map<string, { line: string | null; at: number }>();
  private readonly asking = new Map<string, Promise<string | null>>();

  constructor(
    private readonly lookUp: (chip: DeviceChip, kind: SystemPackageKind) => Promise<string | null>,
    private readonly now: () => number,
    private readonly found: () => void,
  ) {}

  known(chip: DeviceChip, kind: SystemPackageKind = "deb"): string | undefined {
    const kept = this.kept.get(`${chip} ${kind}`);
    if (!kept || (!kept.line && kept.at <= this.now() - 10 * 60_000)) void this.ask(chip, kind);
    return kept?.line ?? undefined;
  }

  ask(chip: DeviceChip, kind: SystemPackageKind = "deb"): Promise<string | null> {
    const key = `${chip} ${kind}`;
    const asking =
      this.asking.get(key) ??
      this.lookUp(chip, kind)
        .catch(() => null)
        .then((line) => {
          this.kept.set(key, { line, at: this.now() });
          this.asking.delete(key);
          if (line) this.found();
          return line;
        });
    this.asking.set(key, asking);
    return asking;
  }

  /**
   * The line for a computer that may run a system package, by one rule for
   * its row, its card and the address question: the kind its hello names;
   * for a hello older than the package kind, which names none, Infinitary's
   * Ubuntu package, marked `ubuntu` as the guess it is. None for a hello
   * that lists the order's change and still names no kind, or for a
   * computer that names no chip.
   */
  lineOf(
    device: DeviceView,
    version: WorkDeviceVersion | undefined,
  ): { line: string; ubuntu?: true } | undefined {
    if (!device.chip) return undefined;
    if (version?.packageKind) {
      const line = this.known(device.chip, version.packageKind);
      return line ? { line } : undefined;
    }
    if (listsChange(version?.changes, PACKAGE_INSTALL_ORDER)) return undefined;
    const line = this.known(device.chip, "deb");
    return line ? { line, ubuntu: true } : undefined;
  }

  for(device: DeviceView, version: WorkDeviceVersion | undefined): string | undefined {
    return this.lineOf(device, version)?.line;
  }
}
