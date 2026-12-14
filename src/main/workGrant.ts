import type { FirstMates } from "@core/devices/firstMates";
import type { Joined, JoinedHome } from "@core/devices/joinedHome";
import { controlSaidThere, foldProof, windowFromWork } from "@core/helper/fromWindow";
import type { DeviceFold } from "@shared/devices";

/**
 * The grant this computer's work keeps, as its window reads it (docs/helper.md,
 * "A Mac that also controls"; docs/view.md, "A Mac that runs work"): the one
 * it follows, where it dials, the entry beside its own for the same home,
 * and what that home last said of this computer's Can control (docs/view.md,
 * "A computer that cannot control"). None of it without a work folder.
 */
export class WorkGrant {
  /** This window heard this launch that the first mate its work runs for refused its control. */
  private controlRefusedSeen = false;

  constructor(
    private readonly options: {
      workDir: string | undefined;
      joined: JoinedHome;
      firstMates: FirstMates;
    },
  ) {}

  /**
   * A Mac a command or its address added, opened with its window
   * (docs/view.md, "A Mac that runs work"): it controls the home its work
   * runs for, with the grant its work keeps, and no new link. Never the
   * device this app last left or was removed as. `asked` is the person's own
   * Control it from here, which follows even a grant this window kept its
   * own first mate beside.
   */
  open(asked = false): Joined | null {
    const found = this.waiting(asked);
    if (!found) return null;
    this.controlRefusedSeen = false;
    return this.options.firstMates.joinAsTop(found.grant, found.joinedAt, found.name);
  }

  /**
   * The grant this computer's work keeps for its window (`windowFromWork`),
   * unless this window kept its own first mate when that grant came: a
   * profile with something done stays itself, a restart included, until the
   * person asks to follow it (`asked`).
   */
  waiting(asked = false): Joined | null {
    const { workDir, joined } = this.options;
    if (!workDir) return null;
    const found = windowFromWork(workDir, joined.leftDeviceId());
    if (!found || (!asked && found.grant.deviceId === joined.keptOwnDeviceId())) return null;
    return found;
  }

  /**
   * The work's grant moves when its home is found at another address, or
   * starts reaching this Mac over the home's own SSH: the window follows it.
   */
  follow(joined: Joined): void {
    const { workDir } = this.options;
    if (!workDir || joined.grant.kind !== "mac") return;
    const there = windowFromWork(workDir, null);
    if (!there || there.grant.deviceId !== joined.grant.deviceId) return;
    if (there.grant.via === "ssh") this.options.joined.dialAt(there.grant.at, there.grant.via);
    else this.options.joined.routes(there.grant.at, there.grant.also ?? joined.grant.also ?? []);
  }

  /**
   * The entry this Mac's work keeps for the same home as `record`, when it is
   * another one than the window holds (docs/helper.md, "A Mac that also
   * controls"): a `mac`'s, never the one `record` names.
   */
  entryBeside(record: Joined): Joined | null {
    const { workDir } = this.options;
    if (!workDir || record.grant.kind !== "mac") return null;
    const there = windowFromWork(workDir, record.grant.deviceId);
    if (!there || there.grant.homeKey !== record.grant.homeKey) return null;
    return there;
  }

  /** The fold this window asks when its work keeps another entry for the same home. */
  foldFor(record: Joined): { fold?: DeviceFold } {
    const kept = this.entryBeside(record);
    const fold = kept ? foldProof(record, kept) : null;
    return fold ? { fold } : {};
  }

  /**
   * Whether the kept entry `deviceId` is the very grant this computer's work
   * keeps and its home last said it may not control it. Matched by device id,
   * not home: another entry this window keeps for the same home is a
   * separate device whose control that word says nothing of.
   */
  controlOffThere(deviceId: string): boolean {
    const { workDir, joined } = this.options;
    if (!workDir) return false;
    const said = controlSaidThere(workDir, joined.leftDeviceId());
    return said?.deviceId === deviceId && !said.control;
  }

  /**
   * What a window showing this computer's own first mate says of the one its
   * work runs for (docs/view.md, "A computer that cannot control"): that it
   * cannot control it, while its Can control is off there, and once it is
   * turned back on, that it may, until the window follows it (`open`).
   */
  controlSaid(): { name: string; homeKey: string; control: boolean } | null {
    const { workDir, joined } = this.options;
    if (!workDir) return null;
    const said = controlSaidThere(workDir, joined.leftDeviceId());
    if (!said) return null;
    if (!said.control) {
      this.controlRefusedSeen = true;
      return said;
    }
    return this.controlRefusedSeen && this.waiting(true) ? said : null;
  }
}
