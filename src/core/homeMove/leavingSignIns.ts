import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { ownHomePin, writePrivate } from "../devices/identity";
import { arriveUnderWay } from "./arriving";
import { HandOverJournal, handOverStepSchema, undoHandOver } from "./handOverJournal";
import {
  handOverAccounts,
  handOverForges,
  handOverWebSignIns,
  keptProfiles,
} from "./handOverSignIns";
import { MOVED_AWAY_DIR } from "./record";

/**
 * The computer a first mate leaves keeps its sign-ins (docs/devices.md,
 * "The computer it leaves"): once the first mate moved away or stepped down,
 * its subscriptions, sign-ins to hosts where projects live, signed-in sites
 * and kept browser profile, which a move never carries (`RECORD_ROOTS`),
 * become the sign-ins of the same computer's work half, keeping account ids,
 * so it runs work without signing in again. It is the hand-over of
 * `handOver.ts` the other way, with the same writers' formats and the same
 * rule where both hold one: the receiving side's stays.
 *
 * The work run takes them at its start, under its folder's lock and before
 * any sign-in loads (`startHelper`), so a move made now and one an earlier
 * version made are taken the same way, at that computer's first start on a
 * version with this. Nothing crosses to another computer.
 */

/** The work folder's journal of a hand-over not settled yet, every step noted before it is made. */
export const SIGN_INS_LEFT_FILE = "taking-sign-ins.json";

/** Where what the work half did not take goes, under the move's own folder of `moved-away/`. */
export const LEFT_HERE_DIR = "sign-ins-left";

/** The main folder's sign-in stores the work half takes, by their place there. */
const STORES = ["accounts", "forges", "web-sign-ins"] as const;

const journalSchema = z.object({ steps: z.array(handOverStepSchema) });

export type SignInsLeftTaken =
  /** Nothing to take: a first mate lives here, none left, or the work runs for another home. */
  | { kind: "none" }
  | {
      kind: "taken";
      move: string;
      /** Each account by its id in the first mate's store, and its id in the work half's. */
      accounts: Record<string, string>;
      forges: { moved: string[]; kept: string[] };
      web: { profiles: string[]; sites: string[] };
    }
  /** A hand-over failed and was taken back; the work half runs with its own sign-ins. */
  | { kind: "undone"; error: string }
  /** A step of an earlier hand-over could not be taken back yet; nothing else is tried until it is. */
  | { kind: "held" };

export type TakeSignInsOptions = {
  /** The work folder; the main data folder is the one it sits in. */
  workDir: string;
  /** The key of the home the work runs for (`DeviceGrant.homeKey`). */
  homeKey: string;
  log: (line: string) => void;
  /** Lets a test stop the hand-over at any step. */
  beforeStep?: ConstructorParameters<typeof HandOverJournal>[3];
};

/**
 * The move under `moved-away/` whose set-aside record is the first mate of
 * the home this work runs for: it holds that first mate's database and the
 * home's certificate, whose key is `homeKey`. The newest when several are.
 */
export function leftRecordFor(homeData: string, homeKey: string): string | null {
  const dir = join(homeData, MOVED_AWAY_DIR);
  let found: { move: string; at: number } | null = null;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  for (const move of names) {
    const aside = join(dir, move);
    if (!existsSync(join(aside, "firstmate.db"))) continue;
    if (ownHomePin(aside) !== homeKey) continue;
    const at = statSync(aside).mtimeMs;
    if (!found || at > found.at) found = { move, at };
  }
  return found?.move ?? null;
}

/** Whether the main folder still holds a sign-in store or kept profile for the work half to take. */
function holdsSignIns(homeData: string): boolean {
  return [
    ...STORES.map((store) => join(homeData, store)),
    ...keptProfiles(homeData).map((name) => join(homeData, name)),
  ].some((path) => existsSync(path));
}

function readSteps(file: string): z.infer<typeof handOverStepSchema>[] {
  return journalSchema.parse(JSON.parse(readFileSync(file, "utf8"))).steps;
}

/**
 * Takes the sign-ins a first mate left in the main folder into the work
 * half's stores. Takes back first what an earlier hand-over cut short left,
 * and takes back this one when any step fails, so the work half starts with
 * either all of them or its own. Answers what happened; never throws for a
 * hand-over, and never reads a sign-in's contents: only the account list's
 * rows, which hold none.
 */
export function takeSignInsLeftHere(options: TakeSignInsOptions): SignInsLeftTaken {
  const { workDir, homeKey, log } = options;
  const homeData = dirname(workDir);
  const file = join(workDir, SIGN_INS_LEFT_FILE);
  const save = (steps: readonly z.infer<typeof handOverStepSchema>[]) =>
    writePrivate(file, `${JSON.stringify({ steps })}\n`);
  if (existsSync(file)) {
    let steps: z.infer<typeof handOverStepSchema>[];
    try {
      steps = readSteps(file);
    } catch (error) {
      // i18n-exempt: a line of the work log, never shown
      log(`the journal of an earlier sign-in hand-over does not read; it stays: ${String(error)}`);
      return { kind: "held" };
    }
    const left = undoHandOver(steps, join(workDir, "sign-ins-made-since"), log);
    if (left.length) {
      save(left);
      return { kind: "held" };
    }
    rmSync(file, { force: true });
  }
  // A first mate lives here, or is arriving: its sign-ins are its own.
  if (existsSync(join(homeData, "firstmate.db"))) return { kind: "none" };
  if (arriveUnderWay(workDir)) return { kind: "none" };
  const move = leftRecordFor(homeData, homeKey);
  if (!move || !holdsSignIns(homeData)) return { kind: "none" };
  const aside = join(homeData, MOVED_AWAY_DIR, move, LEFT_HERE_DIR);
  const journal = new HandOverJournal([], save, join(aside, "made-since"), options.beforeStep);
  try {
    const accounts = handOverAccounts(
      join(homeData, "accounts"),
      join(workDir, "accounts"),
      journal,
    );
    const forges = handOverForges(join(homeData, "forges"), join(workDir, "forges"), journal);
    const web = handOverWebSignIns(
      { profiles: homeData, sites: join(homeData, "web-sign-ins") },
      { profiles: join(workDir, "chromium"), sites: join(workDir, "web-sign-ins") },
      journal,
    );
    // What the work half did not take goes aside, deleting nothing, so the
    // main folder keeps no half a store: a first mate arriving here again
    // starts from the work half's whole one (`handOverWork`).
    for (const name of [...STORES, ...keptProfiles(homeData)]) {
      const from = join(homeData, name);
      if (existsSync(from)) journal.rename(from, join(aside, name));
    }
    rmSync(file, { force: true });
    const kept = Object.entries(accounts).filter(([from, to]) => from !== to).length;
    // i18n-exempt: a line of the work log, never shown
    log(
      `took the sign-ins the first mate left: ${Object.keys(accounts).length} account(s), ${kept} already held here; ${forges.moved.length} host(s), ${forges.kept.length} already held here; ${web.profiles.length} kept profile(s)`,
    );
    return { kind: "taken", move, accounts, forges, web };
  } catch (error) {
    // i18n-exempt: a line of the work log, never shown
    log(`could not take the sign-ins the first mate left; taking it back: ${String(error)}`);
    const left = undoHandOver(journal.steps, join(aside, "made-since"), log);
    if (left.length) {
      save(left);
      return { kind: "held" };
    }
    rmSync(file, { force: true });
    return { kind: "undone", error: String(error) };
  }
}
