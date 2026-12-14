import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { colorThemeSchema } from "@shared/colorThemes";
import { COMPUTER } from "@shared/deviceNames";
import {
  type DeviceGrant,
  deviceGrantSchema,
  dialAddressSchema,
  leftReasonSchema,
  PAIRING_LINK_ALSO_MAX,
  type SteppedDown,
  steppedDownSchema,
} from "@shared/devices";
import { ownColorThemesSchema } from "@shared/ownColorThemes";
import { type OwnList, ownListSchema } from "@shared/ownList";
import {
  type Appearance,
  appearanceSchema,
  joinSize,
  type Layout,
  layoutSchema,
  type PanelProjects,
  panelProjectsSchema,
  splitSize,
  themeSchema,
} from "@shared/preferences";
import { z } from "zod";
import { LOOPBACK_ADDRESS } from "../connection/addresses";
import {
  FIRST_HOME_NUMBER,
  type HeardTakeOver,
  HOME_NUMBER_FILE,
  HOME_TAKE_OVER_FILE,
  readHeardTakeOver,
  readHomeNumber,
  writeHeardTakeOver,
  writeHomeNumber,
} from "./homeNumber";
import { ownHomePin, writePrivate } from "./identity";

/**
 * What an app that controls Firstmate on another Mac keeps (docs/view.md):
 * its grant to dial that Mac, that Mac's own name once it has said it, and
 * when it joined - in `userData/joined/` (0700, every file 0600), which this
 * class alone writes. It keeps no record of that Mac's work. When it stops
 * controlling that Mac it deletes the grant, and its own key with it, and
 * keeps one note of which Mac it left, which its first launch says. Its own
 * look - size, theme, wash, crew model names and how its panels sit - is
 * kept here too while it controls that Mac, and goes when it leaves, and so
 * are the keys a person changed on this Mac (docs/keyboard.md).
 */

const HOME_FILE = "home.json";
/**
 * The home's other addresses, beside the grant rather than in it, so a
 * version that knows only the grant still reads `home.json` as it was
 * (docs/devices.md, "Finding the home again").
 */
export const HOME_ADDRESSES_FILE = "home-addresses.json";
const LEFT_FILE = "left.json";
/**
 * What the home allows this computer, as its work last heard it
 * (docs/devices.md, "What a computer can do"): the window beside the work
 * reads it to open as this home's window only while it may control it.
 */
export const OWN_ABILITIES_FILE = "own-abilities.json";
const ownAbilitiesFileSchema = z.strictObject({
  version: z.literal(1),
  deviceId: z.string().min(1).max(64),
  control: z.boolean(),
  work: z.boolean(),
});
/** What this computer saved as the home after the copy that took over from it (docs/devices.md, "An old home that returns"). */
const STEPPED_DOWN_FILE = "stepped-down.json";
const LOOK_FILE = "appearance.json";
/**
 * The look's color theme and the base it was chosen on, beside the look
 * rather than in it: an older version reads `appearance.json` strictly and
 * would refuse the whole look for a field it does not know. A base that no
 * longer matches is an older version's switch to Dark or Light, and the
 * base wins (docs/themes.md, "Where the choice lives").
 */
const COLOR_THEME_FILE = "color-theme.json";
const colorThemeFileSchema = z.strictObject({
  version: z.literal(1),
  theme: colorThemeSchema,
  base: themeSchema,
});
/**
 * Says the look was written or read by a version with the 40% default wash,
 * so its 0% is a later choice that stays. A look an older version saved has
 * no such file, and its 0% moves to 40% once, as the first mate's own
 * settings do (docs/translucent-window.md). Beside the look, not in it: an
 * older version reads `appearance.json` strictly.
 */
const WASH_MOVED_FILE = "wash-default-forty.json";
/**
 * The look's size when it is below 100, beside the look for the same reason:
 * `appearance.json` keeps 100 meanwhile, and a size an older version chose
 * since wins (`joinSize`; docs/saved-data-compatibility.md, "Sizes below 100%").
 */
const SMALLER_SIZE_FILE = "smaller-size.json";
/**
 * The projects each panel shows in (`Layout.panelProjects`), beside the look
 * for the same reason: an older version reads `appearance.json` strictly.
 */
const PANEL_PROJECTS_FILE = "panel-projects.json";
const panelProjectsFileSchema = z.strictObject({
  version: z.literal(1),
  panels: panelProjectsSchema,
});
const smallerSizeFileSchema = z.strictObject({ version: z.literal(1), size: z.number() });
/** The person's own color themes, beside the look for the same reason (docs/themes.md, "Your own themes"). */
const OWN_THEMES_FILE = "own-color-themes.json";
const ownThemesFileSchema = z.strictObject({
  version: z.literal(1),
  themes: ownColorThemesSchema,
});
/**
 * Says this computer's own styles and themes joined the one list its home
 * keeps (docs/view.md, "Your own styles and themes"): from then on the look's
 * lists are only a copy of the home's, and a later connect never joins them
 * again, so one removed there while this computer was away stays removed. It
 * goes with the grant, so a home joined later takes this computer's list again.
 */
const OWN_LIST_JOINED_FILE = "own-list-joined.json";
/**
 * This first mate's list of own styles and themes as this computer last
 * heard it (docs/view.md, "Your own styles and themes"). The look shows the
 * shown first mate's list; this copy says which picks came from this one's,
 * so only its own word drops one. It goes with the grant, as the joined mark does.
 */
const OWN_LIST_FILE = "own-list.json";
const ownListFileSchema = z.strictObject({ version: z.literal(1), list: ownListSchema });
/**
 * The grant this app kept its own first mate beside: it came while the
 * profile here had something done, so the window stays itself, after a
 * restart too (docs/view.md, "Following along").
 */
const KEPT_OWN_FILE = "kept-own.json";
const keptOwnSchema = z.strictObject({
  version: z.literal(1),
  deviceId: z.string().min(1).max(128),
});

const lookSchema = z.strictObject({
  version: z.literal(1),
  appearance: appearanceSchema,
  layout: layoutSchema,
  // Read on its own (`readSavedKeymap`), so keys that cannot be read never cost the look.
  keyboard: z.unknown().optional(),
});
/**
 * This Mac's own look while it controls another: its appearance and layout
 * (captain's pick), and the keys a person changed here, as saved.
 */
export type OwnLook = { appearance: Appearance; layout: Layout; keyboard?: unknown };

const joinedSchema = z.strictObject({
  version: z.literal(1),
  // Never with `also`, which `HOME_ADDRESSES_FILE` keeps.
  grant: deviceGrantSchema.omit({ also: true }),
  /** The other Mac's own name, from its welcome; null until it has said it. */
  name: z.string().min(1).max(128).nullable(),
  joinedAt: z.number().int().nonnegative(),
});
export type Joined = Omit<z.infer<typeof joinedSchema>, "grant"> & { grant: DeviceGrant };

const addressesSchema = z.strictObject({
  version: z.literal(1),
  /** The grant these addresses lead to; another grant's are none. */
  deviceId: z.string().min(1).max(64),
  also: z.array(dialAddressSchema).min(1).max(PAIRING_LINK_ALSO_MAX),
});

const leftSchema = z.strictObject({
  version: z.literal(1),
  name: z.string().min(1).max(128),
  reason: leftReasonSchema,
  at: z.number().int().nonnegative(),
  /**
   * A computer that runs work whose removal has not finished (docs/helper.md,
   * "Removed"): what it could not remove yet, empty until its first try ends.
   * Absent once it finished, and on an app that controls another Mac.
   */
  unfinished: z.array(z.string().min(1).max(4096)).max(64).optional(),
  /**
   * The device this app left or was removed as, so its window never opens
   * that home again with the grant its work still keeps while the home
   * brings that work back (docs/view.md, "Leave, and Remove at the other Mac").
   */
  deviceId: z.string().min(1).max(64).optional(),
});
export type LeftNote = Omit<z.infer<typeof leftSchema>, "version" | "unfinished" | "deviceId">;

/**
 * `left.json` once its words no longer hold, such as after joining again
 * beside this computer's own first mate, while the device it left must still
 * never open again (`leftSchema`'s `deviceId`).
 */
const leftDeviceOnlySchema = z.strictObject({
  version: z.literal(1),
  deviceId: z.string().min(1).max(64),
});

export class JoinedHome {
  constructor(
    private readonly dir: string,
    private readonly onProblem: (text: string) => void = (text) => console.warn(`[joined] ${text}`),
  ) {}

  /** The folder this store keeps, which the list of kept first mates shares (`./firstMates.ts`). */
  folder(): string {
    return this.dir;
  }

  /**
   * The Mac this app controls, or null when it controls none. A file that
   * cannot be read is none: the app holds Firstmate itself, and says so once
   * in its log.
   */
  read(): Joined | null {
    const path = join(this.dir, HOME_FILE);
    if (!existsSync(path)) return null;
    let joined: Joined;
    try {
      joined = joinedSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      this.onProblem(
        `The ${COMPUTER.one} this app controlled cannot be read; it starts as its own.`,
      );
      return null;
    }
    const also = joined.grant.via === "ssh" ? null : this.readAddresses(joined.grant.deviceId);
    return also ? { ...joined, grant: { ...joined.grant, also } } : joined;
  }

  /**
   * Whether the grant here was saved by a newer Infinitary than this one
   * (docs/helper.md, "Saved by a newer Infinitary"): `home.json` reads as
   * this version's record but for a later version number or fields this
   * version does not know. It is not read as no grant, and nothing here
   * writes over it. False with no file, or one unreadable for another reason.
   */
  savedByNewer(): boolean {
    const path = join(this.dir, HOME_FILE);
    if (!existsSync(path)) return false;
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return false;
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const version = (value as { version?: unknown }).version;
    if (typeof version === "number" && Number.isInteger(version) && version > 1) return true;
    const read = joinedSchema.safeParse(value);
    return !read.success && read.error.issues.every((issue) => issue.code === "unrecognized_keys");
  }

  /** The home's other addresses this grant keeps; none when unread, unreadable or another grant's. */
  private readAddresses(deviceId: string): string[] | null {
    const path = join(this.dir, HOME_ADDRESSES_FILE);
    if (!existsSync(path)) return null;
    try {
      const read = addressesSchema.parse(JSON.parse(readFileSync(path, "utf8")));
      return read.deviceId === deviceId ? read.also : null;
    } catch {
      return null;
    }
  }

  private writeHome(joined: Joined): void {
    const { also, ...grant } = joined.grant;
    this.write(HOME_FILE, { ...joined, grant });
    if (also && also.length > 0 && grant.via !== "ssh")
      this.write(HOME_ADDRESSES_FILE, { version: 1, deviceId: grant.deviceId, also });
    else rmSync(join(this.dir, HOME_ADDRESSES_FILE), { force: true });
  }

  /**
   * Joins: the grant and when, with that Mac's name when it is known already,
   * else none until that Mac says it. Clears any left note. The record goes
   * in place whole, in one write: Windows refuses to replace a file another
   * program holds open, as one may the moment the file appears, so a second
   * write of the name could fail and leave the grant nameless.
   */
  join(grant: DeviceGrant, joinedAt: number, name: string | null = null): Joined {
    const joined: Joined = { version: 1, grant, name, joinedAt };
    this.writeHome(joined);
    rmSync(join(this.dir, LEFT_FILE), { force: true });
    rmSync(join(this.dir, OWN_LIST_JOINED_FILE), { force: true });
    rmSync(join(this.dir, OWN_LIST_FILE), { force: true });
    rmSync(join(this.dir, HOME_NUMBER_FILE), { force: true });
    rmSync(join(this.dir, HOME_TAKE_OVER_FILE), { force: true });
    rmSync(join(this.dir, STEPPED_DOWN_FILE), { force: true });
    return joined;
  }

  /** Keeps what this computer saved as the home after the copy that took over from it. */
  keepSteppedDown(steppedDown: SteppedDown): void {
    if (!this.read()) return;
    this.write(STEPPED_DOWN_FILE, steppedDown);
  }

  /** What this computer saved as the home that never reached the copy that took over; null when it never stepped down. */
  steppedDown(): SteppedDown | null {
    try {
      return steppedDownSchema.parse(
        JSON.parse(readFileSync(join(this.dir, STEPPED_DOWN_FILE), "utf8")),
      );
    } catch {
      return null;
    }
  }

  /**
   * The highest home number this grant's home said (docs/devices.md,
   * "Moving the first mate"): a home with a lower one is one a move left
   * behind, which this computer never takes again. 1 before any said more.
   */
  homeNumber(): number {
    return readHomeNumber(this.dir);
  }

  keepHomeNumber(homeNumber: number): void {
    if (!this.read() || homeNumber <= this.homeNumber()) return;
    writeHomeNumber(this.dir, homeNumber);
  }

  /** The takeover heard with the newest home number, or null (`./homeNumber.ts`). */
  heardTakeOver(): HeardTakeOver | null {
    return readHeardTakeOver(this.dir);
  }

  /** Keeps the takeover a welcome said with a number no lower than the one kept. */
  keepHeardTakeOver(heard: HeardTakeOver): void {
    if (!this.read() || heard.number < this.homeNumber()) return;
    writeHeardTakeOver(this.dir, heard);
  }

  /**
   * The other Mac answers at another address now (docs/devices.md, "Finding
   * the home again"): the grant dials there from now on, with the same key,
   * name and joining time. With `via`, it reaches that Mac only through that
   * Mac's own SSH connection until a confirmed move brings the home here.
   */
  dialAt(at: string, via?: DeviceGrant["via"]): void {
    const joined = this.read();
    if (!joined || (joined.grant.at === at && (!via || joined.grant.via === via))) return;
    this.writeHome({ ...joined, grant: { ...joined.grant, at, ...(via ? { via } : {}) } });
  }

  /** Only the confirmed destination replaces its tunnel, and only with loopback, never an advertised address. */
  moveWorkHere(move: { to: string; homeNumber: number }, port: number): DeviceGrant | null {
    const home = dirname(this.dir);
    if (
      move.homeNumber <= FIRST_HOME_NUMBER ||
      readHomeNumber(join(home, "devices")) !== move.homeNumber
    )
      return null;
    const joined = this.read();
    if (!joined || move.to !== joined.grant.deviceId || joined.grant.homeKey !== ownHomePin(home))
      return null;
    const { via: _via, also: _also, ...kept } = joined.grant;
    const grant = { ...kept, at: `${LOOPBACK_ADDRESS}:${port}` };
    this.writeHome({ ...joined, grant });
    return grant;
  }

  /**
   * Where the home answered and every other address it offered in its
   * welcome (docs/devices.md, "Finding the home again"): the grant dials
   * there first, then the others, from now on. A grant that reaches its home
   * only through the home's SSH keeps no address of its own to try.
   */
  routes(at: string, also: readonly string[]): void {
    const joined = this.read();
    if (!joined || joined.grant.via === "ssh") return;
    const kept = joined.grant.also ?? [];
    if (
      joined.grant.at === at &&
      kept.length === also.length &&
      kept.every((each, index) => also[index] === each)
    )
      return;
    this.writeHome({ ...joined, grant: { ...joined.grant, at, also: [...also] } });
  }

  /** The other Mac said its own name; kept so it is said while that Mac is out of reach. */
  name(name: string): void {
    this.heard({ name });
  }

  /**
   * The home said whether this computer runs on the home's own Mac; kept on
   * the grant, which its background and its run read while the home is out
   * of reach (docs/helper.md, "In the background").
   */
  onHomeMac(onHomeMac: boolean): void {
    this.heard({ onHomeMac });
  }

  /** Keeps what the home allows this computer, as its work heard it; nothing without a grant. */
  ownAbilities(abilities: { control: boolean; work: boolean }): void {
    const joined = this.read();
    if (!joined) return;
    const kept = this.readOwnAbilities(joined.grant.deviceId);
    if (kept?.control === abilities.control && kept.work === abilities.work) return;
    this.write(OWN_ABILITIES_FILE, { version: 1, deviceId: joined.grant.deviceId, ...abilities });
  }

  /**
   * What the home last said it allows the device `deviceId`, or null when it
   * never said, or said it of another grant: a home from before switches
   * says nothing, and its window opens as it always has.
   */
  readOwnAbilities(deviceId: string): { control: boolean; work: boolean } | null {
    try {
      const read = ownAbilitiesFileSchema.parse(
        JSON.parse(readFileSync(join(this.dir, OWN_ABILITIES_FILE), "utf8")),
      );
      return read.deviceId === deviceId ? { control: read.control, work: read.work } : null;
    } catch {
      return null;
    }
  }

  /**
   * What the home said at once, its own name and whether this computer runs
   * on its Mac, kept in one write (`name`, `onHomeMac`): a second write right
   * after the first could find the file held open by another program, which
   * Windows refuses to replace. What was not said, or is kept already, stays.
   */
  heard(said: { name?: string; onHomeMac?: boolean }): void {
    const joined = this.read();
    if (!joined) return;
    const name = said.name ?? joined.name;
    const onHomeMac = said.onHomeMac ?? joined.grant.onHomeMac;
    if (name === joined.name && onHomeMac === joined.grant.onHomeMac) return;
    this.writeHome({
      ...joined,
      name,
      grant: onHomeMac === undefined ? joined.grant : { ...joined.grant, onHomeMac },
    });
  }

  /**
   * Stops controlling it: the grant and its key are deleted, and one note says
   * which Mac and why. With `unfinished`, a computer that runs work notes too
   * that removing what Firstmate set up here has begun and not finished; with
   * `deviceId`, which device on that Mac's list this was; with `keepLook`,
   * this computer's own look stays for the other first mates it keeps.
   */
  leave(note: LeftNote, unfinished?: readonly string[], deviceId?: string, keepLook = false): void {
    this.dropGrant();
    // The look stays while this computer keeps other first mates, which share it.
    if (!keepLook) {
      rmSync(join(this.dir, LOOK_FILE), { force: true });
      rmSync(join(this.dir, WASH_MOVED_FILE), { force: true });
      rmSync(join(this.dir, COLOR_THEME_FILE), { force: true });
      rmSync(join(this.dir, SMALLER_SIZE_FILE), { force: true });
      rmSync(join(this.dir, PANEL_PROJECTS_FILE), { force: true });
    }
    this.noteLeft(note, unfinished, deviceId);
  }

  /**
   * Writes the note of which first mate this computer left or was removed
   * by: for `leave` once the top grant is gone, and for `FirstMates.leave`
   * when another first mate goes while any top grant stays. Without
   * `deviceId`, the device an earlier note recorded stays: a note about
   * another first mate must not let the window open the one it left again.
   */
  noteLeft(note: LeftNote, unfinished?: readonly string[], deviceId?: string): void {
    const kept = deviceId ?? this.leftDeviceId();
    this.write(LEFT_FILE, {
      version: 1,
      ...note,
      ...(unfinished ? { unfinished } : {}),
      ...(kept ? { deviceId: kept } : {}),
    });
  }

  /**
   * Clears the note's words, which no longer hold once this computer keeps
   * another first mate (`FirstMates.add`); the device it recorded stays.
   */
  clearLeftWords(): void {
    const deviceId = this.leftDeviceId();
    if (deviceId) this.write(LEFT_FILE, { version: 1, deviceId });
    else rmSync(join(this.dir, LEFT_FILE), { force: true });
  }

  /** Whether this computer's own list joined its home's (`OWN_LIST_JOINED_FILE`). */
  ownListJoined(): boolean {
    return existsSync(join(this.dir, OWN_LIST_JOINED_FILE));
  }

  markOwnListJoined(): void {
    this.write(OWN_LIST_JOINED_FILE, { version: 1 });
  }

  /** This first mate's list as last heard here (`OWN_LIST_FILE`); null when none or unreadable. */
  ownListCopy(): OwnList | null {
    const path = join(this.dir, OWN_LIST_FILE);
    if (!existsSync(path)) return null;
    try {
      return ownListFileSchema.parse(JSON.parse(readFileSync(path, "utf8"))).list;
    } catch {
      return null;
    }
  }

  keepOwnListCopy(list: OwnList): void {
    this.write(OWN_LIST_FILE, { version: 1, list });
  }

  /** Deletes the grant and what belongs to it alone, as Leave does, without a note. */
  dropGrant(): void {
    rmSync(join(this.dir, HOME_FILE), { force: true });
    rmSync(join(this.dir, HOME_ADDRESSES_FILE), { force: true });
    rmSync(join(this.dir, OWN_LIST_JOINED_FILE), { force: true });
    rmSync(join(this.dir, OWN_LIST_FILE), { force: true });
    rmSync(join(this.dir, HOME_NUMBER_FILE), { force: true });
    rmSync(join(this.dir, STEPPED_DOWN_FILE), { force: true });
  }

  /** Notes that this app kept its own first mate when the grant for `deviceId` came. */
  keepOwn(deviceId: string): void {
    if (this.keptOwnDeviceId() === deviceId) return;
    this.write(KEPT_OWN_FILE, { version: 1, deviceId });
  }

  /**
   * The grant this app kept its own first mate beside (`keepOwn`), or null.
   * A note that cannot be read is null too, so a window that kept its own
   * first mate then opens as the home's view at its next start, since
   * `Shell.start` adopts a waiting grant at once (docs/view.md, "Following along").
   */
  keptOwnDeviceId(): string | null {
    const path = join(this.dir, KEPT_OWN_FILE);
    if (!existsSync(path)) return null;
    try {
      return keptOwnSchema.parse(JSON.parse(readFileSync(path, "utf8"))).deviceId;
    } catch {
      return null;
    }
  }

  /** The device this app last left or was removed as, when the note says. */
  leftDeviceId(): string | null {
    const raw = this.readLeftFile();
    return (
      leftSchema.safeParse(raw).data?.deviceId ??
      leftDeviceOnlySchema.safeParse(raw).data?.deviceId ??
      null
    );
  }

  /** A removal here that has not finished: what it could not remove yet, or null when none waits. */
  unfinished(): string[] | null {
    return this.readLeft()?.unfinished ?? null;
  }

  /** What a removal here could not remove yet; none clears it, as the removal finished. */
  setUnfinished(paths: readonly string[]): void {
    const read = this.readLeft();
    if (!read) return;
    const { unfinished: _unfinished, ...note } = read;
    this.write(LEFT_FILE, paths.length > 0 ? { ...note, unfinished: paths.slice(0, 64) } : note);
  }

  look(): OwnLook | null {
    const path = join(this.dir, LOOK_FILE);
    if (!existsSync(path)) return null;
    try {
      const read = lookSchema.parse(JSON.parse(readFileSync(path, "utf8")));
      const { keyboard } = read;
      const panelProjects = this.panelProjects();
      const layout = panelProjects ? { ...read.layout, panelProjects } : read.layout;
      const saved = this.washMoved(read);
      const colorTheme = this.colorTheme(saved.theme);
      const ownColorThemes = this.ownThemes();
      const size = joinSize(saved.size, this.smallerSize());
      const appearance = {
        ...saved,
        ...(size === undefined ? {} : { size }),
        ...(colorTheme === null ? {} : { colorTheme }),
        ...(ownColorThemes.length === 0 ? {} : { ownColorThemes }),
      };
      return keyboard === undefined ? { appearance, layout } : { appearance, layout, keyboard };
    } catch {
      return null;
    }
  }

  setLook(look: OwnLook): void {
    const { colorTheme, ownColorThemes, size: chosenSize, ...rest } = look.appearance;
    const size = splitSize(chosenSize);
    const appearance = { ...rest, ...(size.look === undefined ? {} : { size: size.look }) };
    if (size.below === undefined) rmSync(join(this.dir, SMALLER_SIZE_FILE), { force: true });
    else this.write(SMALLER_SIZE_FILE, { version: 1, size: size.below });
    // The marker goes first for a 0% look, and its failure fails the save:
    // a 0% saved unmarked would read as an older version's and move to 40%.
    // An older 0% still on disk moves before the marker does, so a save that
    // stops after marking cannot leave that older 0% marked as chosen.
    if (appearance.washStrength === 0 && !existsSync(join(this.dir, WASH_MOVED_FILE))) {
      const older = this.savedLook();
      if (older?.appearance.washStrength === 0)
        this.write(LOOK_FILE, { ...older, appearance: { ...older.appearance, washStrength: 40 } });
      this.write(WASH_MOVED_FILE, { version: 1 });
    }
    const { panelProjects, ...layout } = look.layout;
    this.write(LOOK_FILE, { version: 1, ...look, appearance, layout });
    this.markWashMoved();
    // A layout without them keeps the saved ones, as the home's own store does.
    if (panelProjects !== undefined) {
      if (Object.keys(panelProjects).length === 0)
        rmSync(join(this.dir, PANEL_PROJECTS_FILE), { force: true });
      else this.write(PANEL_PROJECTS_FILE, { version: 1, panels: panelProjects });
    }
    if (colorTheme === undefined) rmSync(join(this.dir, COLOR_THEME_FILE), { force: true });
    else this.write(COLOR_THEME_FILE, { version: 1, theme: colorTheme, base: appearance.theme });
    // A look without them keeps the saved ones, as the home's own store does.
    if (ownColorThemes === undefined) return;
    if (ownColorThemes.length === 0) rmSync(join(this.dir, OWN_THEMES_FILE), { force: true });
    else this.write(OWN_THEMES_FILE, { version: 1, themes: ownColorThemes });
  }

  /**
   * The look file as saved, or null when there is none or it holds no look.
   * A failed read throws: it may hide an older 0% the marker must not pass.
   */
  private savedLook(): z.infer<typeof lookSchema> | null {
    const path = join(this.dir, LOOK_FILE);
    if (!existsSync(path)) return null;
    const text = readFileSync(path, "utf8");
    try {
      return lookSchema.parse(JSON.parse(text));
    } catch {
      return null;
    }
  }

  /**
   * The saved appearance with an older version's 0% wash moved to 40% once.
   * A failed write still answers the moved look, since a look that reads as
   * none lets a later connection seed over it, and leaves the marker unwritten
   * so the next read tries the move again.
   */
  private washMoved(read: z.infer<typeof lookSchema>): z.infer<typeof lookSchema>["appearance"] {
    if (existsSync(join(this.dir, WASH_MOVED_FILE))) return read.appearance;
    if (read.appearance.washStrength !== 0) {
      this.markWashMoved();
      return read.appearance;
    }
    const appearance = { ...read.appearance, washStrength: 40 };
    try {
      this.write(LOOK_FILE, { ...read, appearance });
      this.write(WASH_MOVED_FILE, { version: 1 });
    } catch {}
    return appearance;
  }

  /** Writes the marker when it is missing; a failed write is tried again by the next read or save. */
  private markWashMoved(): void {
    if (existsSync(join(this.dir, WASH_MOVED_FILE))) return;
    try {
      this.write(WASH_MOVED_FILE, { version: 1 });
    } catch {}
  }

  /** The saved size below 100; a file that cannot be read is none. */
  private smallerSize(): number | undefined {
    const path = join(this.dir, SMALLER_SIZE_FILE);
    if (!existsSync(path)) return undefined;
    try {
      return smallerSizeFileSchema.parse(JSON.parse(readFileSync(path, "utf8"))).size;
    } catch {
      return undefined;
    }
  }

  /** The saved own color themes; a file that cannot be read is none. */
  private ownThemes(): NonNullable<Appearance["ownColorThemes"]> {
    const path = join(this.dir, OWN_THEMES_FILE);
    if (!existsSync(path)) return [];
    try {
      return ownThemesFileSchema.parse(JSON.parse(readFileSync(path, "utf8"))).themes;
    } catch {
      return [];
    }
  }

  /** Each panel's projects as saved beside the look, or null when none are. */
  private panelProjects(): PanelProjects | null {
    const path = join(this.dir, PANEL_PROJECTS_FILE);
    if (!existsSync(path)) return null;
    try {
      return panelProjectsFileSchema.parse(JSON.parse(readFileSync(path, "utf8"))).panels;
    } catch {
      return null;
    }
  }

  /** The saved color theme when it was chosen on `base`, else null; one that cannot be read is none. */
  private colorTheme(base: Appearance["theme"]): string | null {
    const path = join(this.dir, COLOR_THEME_FILE);
    if (!existsSync(path)) return null;
    try {
      const read = colorThemeFileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
      return read.base === base ? read.theme : null;
    } catch {
      return null;
    }
  }

  /** The Mac this app last stopped controlling, or null. */
  left(): LeftNote | null {
    const read = this.readLeft();
    if (!read) return null;
    const { version: _version, unfinished: _unfinished, deviceId: _deviceId, ...note } = read;
    return note;
  }

  private readLeft(): z.infer<typeof leftSchema> | null {
    return leftSchema.safeParse(this.readLeftFile()).data ?? null;
  }

  private readLeftFile(): unknown {
    const path = join(this.dir, LEFT_FILE);
    if (!existsSync(path)) return null;
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return null;
    }
  }

  private write(file: string, value: unknown): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    chmodSync(this.dir, 0o700);
    writePrivate(join(this.dir, file), `${JSON.stringify(value, null, 2)}\n`);
  }
}
