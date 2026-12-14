import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { createKeyIdentity, ownHomePin } from "../../src/core/devices/identity";
import { MOVED_AWAY_DIR } from "../../src/core/homeMove/record";
import { scratchDir } from "./scratchDirs";

/**
 * A computer a first mate left, for the tests of the sign-ins its work half
 * takes (src/core/homeMove/leavingSignIns.ts): the first mate's record set
 * aside under `moved-away/<move>/` as a move or step-down leaves it, with
 * its home's certificate, and its sign-in stores still in the main folder,
 * which a move never carries.
 */

// MOVE and writeJson match workTakeoverWorld.ts's, which these unit tests
// cannot import: it drives real git, which the unit cohort refuses.
export const MOVE = "move-1";

export function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** An account row as `AccountVault` writes it (`AccountRecord`), with no login when none is given. */
export function accountRow(id: string, providerId: string, login?: string) {
  return {
    id,
    providerId,
    kind: "oauth",
    label: login ?? providerId,
    enabled: true,
    createdAt: 1,
    ...(login ? { login } : {}),
  };
}

/**
 * The main data folder and its work folder, with the first mate's record set
 * aside under `MOVE`, its home's certificate `cert` or one made anew.
 */
export function leftComputer(cert: string = createKeyIdentity("Home").cert): {
  homeData: string;
  workDir: string;
  homeKey: string;
} {
  const homeData = join(realpathSync(scratchDir("infinitary-left-computer-")), "userData");
  const workDir = join(homeData, "work");
  const aside = join(homeData, MOVED_AWAY_DIR, MOVE);
  mkdirSync(join(aside, "devices"), { recursive: true });
  writeFileSync(join(aside, "firstmate.db"), "SQLite format 3\0");
  writeFileSync(join(aside, "devices", "home-cert.pem"), cert);
  mkdirSync(workDir, { recursive: true });
  const homeKey = ownHomePin(aside);
  if (!homeKey) throw new Error("The set-aside home certificate does not read.");
  return { homeData, workDir, homeKey };
}

/** Every file, link and folder under `root`, with what each holds and its mode. */
export function listing(root: string): string[] {
  const lines: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const at = relative(root, path);
      const info = lstatSync(path);
      const mode = (info.mode & 0o777).toString(8);
      if (info.isSymbolicLink()) lines.push(`${at} link ${readlinkSync(path)}`);
      else if (info.isDirectory()) {
        lines.push(`${at}/ ${mode}`);
        walk(path);
      } else
        lines.push(
          `${at} ${mode} ${createHash("sha256").update(readFileSync(path)).digest("hex")}`,
        );
    }
  };
  walk(root);
  return lines;
}
