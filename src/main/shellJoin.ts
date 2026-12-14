import { thisDeviceUser } from "@core/devices/deviceUser";
import { PairRefusedError } from "@core/devices/dial";
import type { FirstMates } from "@core/devices/firstMates";
import { hostPlatform, hostPlatformProfile } from "@core/platform";
import {
  type DeviceGrant,
  type JoinOutcome,
  linkDialingFirst,
  linkNamesPrivateToo,
  parsePairingLink,
  systemRunsWork,
} from "@shared/devices";
import type { CoreInvokeChannel, InvokeResponse } from "@shared/ipc";
import type { JoinAtAnswer, JoinAtOptions } from "@shared/joinByAddress";
import { REMOTE_ACCESS_DISABLED, remoteRefusal } from "@shared/managedPolicy";
import { remoteAllowed } from "@shared/remoteAccess";
import { heard, type JoinRefusal, joinRefusal } from "./joinRefusals";
import { type OwnedRun, sameRun } from "./runCommand";
import type { BesideMode, HomeMode, ShellOptions, ViewMode } from "./shellOptions";
import type { ShellTailscale } from "./shellTailscale";
import type { WorkGrant } from "./workGrant";

/**
 * Whether this computer may run its home's work (docs/devices.md, "Joining"):
 * a Mac, a Linux computer and a Windows PC all may.
 */
export function runsWorkHere(): boolean {
  return systemRunsWork(hostPlatformProfile().system ?? undefined);
}

/** What joining reads and changes of the shell it belongs to (`Shell`). */
export type ShellJoinsHost = {
  readonly mode: HomeMode | ViewMode | BesideMode | null;
  /**
   * The shell's switch under way: a join claims it before it spends its
   * link, so a second join is refused meanwhile.
   */
  switching: Promise<void> | null;
  now: () => number;
  firstMates: FirstMates;
  workGrant: WorkGrant;
  tailscale: ShellTailscale;
  dispatch: <C extends CoreInvokeChannel>(
    channel: C,
    rawArgs: unknown[],
  ) => Promise<InvokeResponse<C>>;
  showsAnother: () => boolean;
  switchToView: (owned?: OwnedRun | null) => Promise<void>;
  showNow: (id: string) => Promise<void>;
};

/**
 * Joining another computer's first mate: with a pasted link, by its address,
 * or following along once that computer added this one (docs/view.md,
 * "Joining by its address" and "A Mac that runs work"; docs/run.md, "Joining
 * another computer"). The shell keeps what this app is and every switch;
 * this reads them, and claims a switch only while a link is spent.
 */
export class ShellJoins {
  /** The link Join by its address asked for, held in memory until the captain's yes or Cancel. */
  private held: { link: string; host: string | null; signal?: AbortSignal } | null = null;
  /** A Join by its address step under way, so a second waits for none. */
  private signingIn = false;

  constructor(
    private readonly options: ShellOptions,
    private readonly host: ShellJoinsHost,
  ) {}

  /**
   * Joins Firstmate on another Mac with a pasted link (docs/view.md): uses
   * the link once, keeps the grant, and starts every window over as the
   * other Mac's. Where a join keeps the others (`keepsOthers`), this Mac's
   * own Firstmate and every kept first mate stay; otherwise its own
   * Firstmate stops, as at a first launch. Joined as a Mac, this Mac
   * also runs that Mac's work: the work folder keeps the same grant and the
   * work starts in the background. A refusal changes nothing here. Beside
   * a command this window starts, that command's first mate is this Mac's
   * own: it stops, and nothing starts it again (docs/run.md, "Joining
   * another computer"). Beside a boot entry, which would start it again, it
   * is refused.
   */
  private remoteOff(): boolean {
    const effective = this.options.policy?.current().effective;
    return effective !== undefined && !remoteAllowed(effective, "computer-windows");
  }

  /** The organization's words for a view it keeps closed. */
  private refusal(): string {
    const effective = this.options.policy?.current().effective;
    return effective ? remoteRefusal(effective) : REMOTE_ACCESS_DISABLED;
  }

  async join(
    text: string,
    signal = this.options.policy?.remoteAccessSignal(["computer-windows"]),
  ): Promise<JoinOutcome> {
    signal?.throwIfAborted();
    if (this.remoteOff()) throw new Error(this.refusal());
    // Beside a command, the run this window's starter owns now: only it stops.
    // A view stops nothing: it keeps the first mate it shows and joins one more,
    // as does the window beside a command while it shows another first mate.
    const mode = this.host.mode;
    const view = mode?.kind === "view" || (mode?.kind === "beside" && mode.shown !== null);
    const target = view ? null : this.joinTarget();
    if ((!view && !target) || this.host.switching) return { ok: false, refused: "other" };
    let kind: string;
    try {
      kind = parsePairingLink(text).kind;
    } catch {
      return { ok: false, refused: "not-a-link" };
    }
    // A link for another user on that Mac is not for Firstmate here.
    if (kind !== "mac" && kind !== "view") return { ok: false, refused: "kind" };
    const keeps = await this.keepsOthers();
    signal?.throwIfAborted();
    if (keeps) return this.joinKeeping(text, kind, signal);
    if (!target || this.host.switching) return { ok: false, refused: "other" };
    // The claim begins the switch, so a second join asked meanwhile is
    // refused, never run beside this one into a second view.
    const claimed = this.claim(text, kind, false, signal).then(heard);
    this.host.switching = claimed.then(() => undefined);
    const grant = await claimed;
    if (signal?.aborted) {
      this.host.switching = null;
      return { ok: false, refused: "other" };
    }
    if ("refused" in grant) {
      this.host.switching = null;
      return { ok: false, refused: grant.refused };
    }
    const joinedAt = this.host.now();
    this.host.firstMates.joinAsTop(grant, joinedAt);
    // Its work is set up as the window starts over as the other Mac's (`checkWork`).
    void this.host
      .switchToView(target.owned)
      .catch((error: unknown) =>
        console.warn(`[shell] could not open as the computer joined: ${String(error)}`),
      );
    return { ok: true };
  }

  /**
   * Whether a join keeps what this computer has (docs/view.md, "Several first
   * mates"): a view of another first mate keeps it, and so does this
   * computer's own first mate once anything was done with it (no turn,
   * sign-in, connection, ask, task, card or project: `FirstRunView.untouched`).
   * At a first launch where nothing was done yet, and beside a command while
   * the window shows that command's first mate, a join replaces this
   * computer's own first mate as it always has.
   */
  async keepsOthers(): Promise<boolean> {
    const mode = this.host.mode;
    if (mode?.kind === "view") return true;
    // Beside a command, a window that shows another first mate keeps them all, as at home.
    if (mode?.kind === "beside") return mode.shown !== null;
    if (mode?.kind !== "home") return false;
    if (mode.shown) return true;
    const firstRun = await this.host.dispatch("inf:app:first-run", []).catch(() => null);
    return firstRun?.untouched !== true;
  }

  /**
   * Joins one more first mate and shows it, keeping every other kept first
   * mate and this computer's own running (docs/view.md, "Several first
   * mates"). This computer only controls it: it hosts its own first mate or
   * runs work for another, and an account runs work for at most one.
   */
  private async joinKeeping(
    text: string,
    kind: "mac" | "view",
    signal?: AbortSignal,
  ): Promise<JoinOutcome> {
    const claimed = this.claimKeeping(text, kind, signal);
    this.host.switching = claimed.then(() => undefined);
    const grant = await claimed;
    this.host.switching = null;
    if ("refused" in grant) return { ok: false, refused: grant.refused };
    const id = this.host.firstMates.add(grant, this.host.now());
    void this.host
      .showNow(id)
      .catch((error: unknown) =>
        console.warn(`[shell] could not show the first mate joined: ${String(error)}`),
      );
    return { ok: true };
  }

  /**
   * Uses a pasted link once as a computer that only controls. A first mate
   * from before that field refuses it as malformed before spending the link
   * (docs/devices.md, "A computer that only controls"): the link is used
   * again as before, and the shell sets no work up for that first mate here.
   */
  private async claimKeeping(
    text: string,
    kind: "mac" | "view",
    signal?: AbortSignal,
  ): Promise<DeviceGrant | { ok: false; refused: JoinRefusal }> {
    const controlled = await this.claim(text, kind, true, signal);
    if (!("refused" in controlled) || controlled.refused !== "malformed") return heard(controlled);
    return heard(await this.claim(text, kind, false, signal));
  }

  /** Uses a pasted link once, or says why it did not join. */
  private async claim(
    text: string,
    kind: "mac" | "view",
    controls = false,
    signal = this.options.policy?.remoteAccessSignal(["computer-windows"]),
  ): Promise<DeviceGrant | { ok: false; refused: JoinRefusal | "malformed" }> {
    try {
      // A link for a Mac: it joins with its window, and the work that may
      // run here runs as this user. An older Mac's link for a view hears neither.
      const user =
        kind === "mac"
          ? await thisDeviceUser({ platform: hostPlatform(), getuid: process.getuid })
          : null;
      if (kind === "mac" && !user) return { ok: false, refused: "other" };
      // A Windows PC says so: a home from before Windows ran work lists it
      // as one that only controls, and sets nothing up for work there
      // (docs/devices.md, "Joining").
      const system = hostPlatformProfile().system;
      signal?.throwIfAborted();
      if (this.remoteOff()) throw new Error(this.refusal());
      const grant = await this.host.tailscale.claimLink(
        text,
        {
          kind,
          name: await this.options.deviceName(),
          ...(user ? { window: true as const, user } : {}),
          ...(system === "windows" || (system && !runsWorkHere()) ? { system } : {}),
          ...(controls ? { controls: true as const } : {}),
        },
        signal,
      );
      return signal?.aborted || this.remoteOff() ? { ok: false, refused: "other" } : grant;
    } catch (error) {
      if (controls && error instanceof PairRefusedError && error.refused === "malformed")
        return { ok: false, refused: "malformed" };
      return { ok: false, refused: joinRefusal(error) };
    }
  }

  /**
   * What joining would stop here, read once so the check, the stop and the
   * window's answer name the same run (docs/run.md, "Joining another
   * computer"): this app's own first mate (no `owned`), or beside a command
   * this window starts, the run its own agent started, or `owned: null`
   * while none runs, which stops no run however one starts meanwhile
   * (`BesideWindow.joinState`). "starting" while a command this window
   * started or restarted has not welcomed it, "outside" beside one the
   * records say runs that it does not own, and "unknown" while they cannot
   * be read, where joining is refused, as it is in a view.
   */
  private joinState(): { owned?: OwnedRun | null } | "starting" | "outside" | "unknown" | "view" {
    const mode = this.host.mode;
    if (mode?.kind === "home") return {};
    if (mode?.kind === "beside") return mode.beside.joinState();
    return "view";
  }

  /** The join target, or null where joining is refused (`joinState`). */
  private joinTarget(): { owned?: OwnedRun | null } | null {
    const state = this.joinState();
    return typeof state === "object" ? state : null;
  }

  /**
   * Whether this app's first mate answers Join by its address and following
   * along here: as this computer's own, or beside the run its own agent
   * started; never while no command runs, which has no first mate to ask,
   * nor beside one started by hand, which joining would stop.
   */
  joinable(): boolean {
    const target = this.joinTarget();
    return target !== null && target.owned !== null;
  }

  /**
   * One step of Join by its address (docs/view.md, "Joining by its
   * address"): this computer's first mate asks the computer at `address`
   * for a one-use link over the person's own SSH - this app's own core, or
   * beside a command this window starts, the command's first mate, which
   * keeps this computer's SSH trust; on a computer with no first mate of its
   * own, the shell, with the sign-in it keeps. Once it has one, the link stays here,
   * never in the window, and the window asks the paste path's question.
   */
  async joinAt(address: string, options: JoinAtOptions = {}): Promise<JoinAtAnswer> {
    this.held = null;
    if (this.remoteOff()) return { refused: "failed" };
    const signal = this.options.policy?.remoteAccessSignal(["computer-windows"]);
    const mode = this.host.mode;
    if (!mode || this.host.switching || this.signingIn) return { refused: "failed" };
    const signIn = mode.kind === "view" ? (this.options.signIn?.() ?? null) : null;
    const ask =
      mode.kind === "home" && this.joinable()
        ? () => mode.core.services.remoteLogin.linkAt(address, { ...options, reach: true })
        : mode.kind === "beside" && this.joinable()
          ? () => mode.beside.linkAt(address, options)
          : signIn
            ? // With no first mate here, no link this computer made can come back.
              () => signIn.linkAt(address, { ...options, reach: true }, null)
            : null;
    if (!ask) return { refused: "failed" };
    this.signingIn = true;
    const answer = await ask().finally(() => {
      this.signingIn = false;
    });
    if (signal?.aborted) return { refused: "failed" };
    if (!("link" in answer)) return answer;
    const link = parsePairingLink(answer.link);
    // A link for another user there is not for Firstmate here.
    if (link.kind !== "mac" && link.kind !== "view") return { refused: "no-link" };
    this.held = { ...answer, signal };
    // A join that keeps this computer's own first mate only controls the other.
    const keeps = await this.keepsOthers();
    return {
      asks: "join",
      runsWork: link.kind === "mac" && runsWorkHere() && !keeps,
      alsoPrivate: linkNamesPrivateToo(link),
    };
  }

  /**
   * The captain's answer to the paste path's question after Join by its
   * address: join with the held link exactly as a pasted one, dialing first
   * the host their SSH reached, or forget it.
   */
  async joinHeld(choice: "join" | "forget"): Promise<JoinOutcome> {
    const held = this.held;
    this.held = null;
    if (choice === "forget" || !held) return { ok: false, refused: "other" };
    return this.join(linkDialingFirst(held.link, held.host), held.signal);
  }

  /**
   * Following along at first launch (docs/view.md, "A Mac that runs work"):
   * while this computer's first launch is still up and nothing has been
   * done here, a home that added it by its address left its grant in the
   * work folder, and the window opens it now with no relaunch, stopping the
   * empty first mate beside it as `join` does. False when nothing changed.
   */
  async followAdded(): Promise<boolean> {
    if (this.remoteOff()) return false;
    // Beside a command, only the run this window's starter owns stops by itself.
    const target = this.joinTarget();
    // While no command runs there is no first mate to ask whether anything was done here.
    if (!target || target.owned === null || this.host.switching || !this.options.work) return false;
    // A window that shows another first mate keeps its own: something was done here.
    if (this.host.showsAnother()) return false;
    // Only a grant waiting asks the first mate anything: most polls find none.
    const waiting = this.host.workGrant.waiting();
    if (!waiting) return false;
    const firstRun = await this.host.dispatch("inf:app:first-run", []).catch(() => null);
    // Only a profile with nothing done here: no turn, sign-in, connection,
    // ask, task, card or project (`FirstRunView.untouched`). A profile with
    // something done keeps its own first mate, after a restart too.
    if (firstRun && firstRun.untouched !== true)
      this.options.joined.keepOwn(waiting.grant.deviceId);
    if (this.remoteOff() || firstRun?.untouched !== true) return false;
    // Asked again after the wait: a join, a switch or another run may have started meanwhile.
    const again = this.joinTarget();
    if (
      !again ||
      again.owned === null ||
      this.host.switching ||
      ((target.owned || again.owned) && !sameRun(again.owned, target.owned))
    )
      return false;
    const joined = this.host.workGrant.open();
    if (!joined) return false;
    this.host.workGrant.follow(joined);
    void this.host
      .switchToView(target.owned)
      .catch((error: unknown) =>
        console.warn(`[shell] could not open as the computer joined: ${String(error)}`),
      );
    return true;
  }

  /**
   * What this window does once its first mate's computer adds it: `follows`
   * when it would follow along (`followAdded`), able to join with this
   * computer's work; `joins` when Join by its address works here: as its
   * own first mate, or beside a command its starter owns, never one started
   * by hand (`joinable`); `pastes` when Paste its link works, which a
   * window that starts the command also may while none runs; and `outside`
   * only beside a command this window does not own, never while one it
   * started is still starting. The window promises only these.
   */
  followsAdded(): { follows: boolean; joins: boolean; pastes: boolean; outside: boolean } {
    if (this.remoteOff()) return { follows: false, joins: false, pastes: false, outside: false };
    // One reading for all four, so they never describe two different commands.
    const state = this.joinState();
    const target = typeof state === "object" ? state : null;
    const joins = target !== null && target.owned !== null;
    return {
      follows: joins && Boolean(this.options.work),
      joins,
      pastes: target !== null,
      outside: state === "outside",
    };
  }
}
