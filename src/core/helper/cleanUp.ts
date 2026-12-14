import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { MachineLoginOutcome } from "@shared/accounts";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { CLAUDE_FOLDER_FILE, MADE_LOGIN_FILE } from "../claude/claudeAuth";
import { HOME_ADDRESSES_FILE, JoinedHome } from "../devices/joinedHome";
import { HOME_ARRIVING_DIR } from "../homeMove/arriving";
import { removeAll } from "../removeWhole";
import { STANDBY_DIR } from "../standby/keeper";
import { holdsUnmergedWork } from "../workspace/unmergedWork";
import {
  type BackgroundContext,
  forgetInstalled,
  readInstalled,
  serviceFiles,
  stopInBackground,
} from "./background";
import { HomeRoute, ROUTE_FILE } from "./route";
import { cancelTrialForRemoval, packageRoutePath, trialPathOf } from "./updateTrial";
import { WorkingCopies } from "./workingCopies";

/**
 * What a computer that runs work takes away once its home removed it
 * (docs/helper.md, "Removed"): everything Firstmate set up for that home -
 * its own sign-ins, its clones and working copies, the conversations held
 * here, the copy of Firstmate a command fetched, and the background agent -
 * and nothing the person put here. The agent and the fetched copy are only
 * what `installed.json` names; everything else is the data folder's own.
 *
 * A home brings a computer's unmerged work home before it removes one that
 * is in reach, so nothing is left to lose. A home that removed it while it
 * was out of reach could not: a working copy that still holds edits or
 * commits that never merged stays, with the clone it belongs to, and the
 * answer names where. So does one whose history cannot be read, and the
 * whole working-copies folder when it cannot be listed.
 *
 * Nothing it cannot delete stops the rest: each piece goes on its own, and a
 * folder a build left read-only is made writable to its owner first. What
 * still stays is kept on the left note (`JoinedHome.setUnfinished`), and the
 * agent and the copy it starts stay with it, so the agent's next run finishes
 * the removal (`finishRemoval`, `./run.ts`).
 *
 * The Claude logins Firstmate made here from codes the captain pasted are
 * part of what it set up: each Claude account's own folder, and the
 * terminal's login one made before accounts had folders here, are signed
 * out with the vendor's own client, and a login that was here before
 * Firstmate stays. That client keeps the logins in this user's login
 * session, so only the work's own run, which the service manager starts
 * there, signs them out (`signOutClaude`). A removal begun outside it - a
 * command over Remote Login, or a join that leaves a home - keeps the
 * accounts' records in a folder at the data folder's root
 * (`LEFT_CLAUDE_ACCOUNTS`) for the run: until then the removal has not
 * finished, and the agent stays to finish it.
 *
 * What stays in the folder while a removal has not finished, or while
 * unmerged work is kept: the note of which home removed it (`left.json`,
 * which `status` says then). Once nothing is kept and the removal has
 * finished, that note goes too, with the route, the logs and what Electron
 * itself wrote here. A file the person put in the folder stays.
 */

/**
 * The record of a Claude login Firstmate made here, which a removal before
 * accounts had folders here kept past its account's folder for the work's
 * run (`MADE_LOGIN_FILE`). A removal now keeps `LEFT_CLAUDE_ACCOUNTS`; one of
 * these an earlier version left joins it.
 */
export const LEFT_CLAUDE_LOGIN = "claude-login.json";

/**
 * The Claude accounts' records a removal kept past their vault for the
 * work's run to sign out: one folder per account, shaped as its vault
 * directory (`MADE_LOGIN_FILE`, `CLAUDE_FOLDER_FILE`).
 */
export const LEFT_CLAUDE_ACCOUNTS = "claude-accounts";

/**
 * Folders that hold sign-ins, conversations, the pieces of work in flight,
 * the tasks' command keys, the home's personal instructions and skills, a
 * moving first mate's files and a kept copy of the record, both of which can
 * hold a copy of its home's key.
 */
const ALWAYS = [
  "accounts",
  "forges",
  "pi-agent",
  "pi-base",
  "tasks",
  // A closed task's working files kept apart; no home sends their removal order after this one lets go.
  "kept-files",
  "bundles",
  "artifacts",
  "worktree-pool",
  "worktree-trash",
  "task-channel",
  HOME_ARRIVING_DIR,
  "personal",
  STANDBY_DIR,
] as const;

/** Folders a kept working copy needs: the clones it is a working copy of. */
const CLONES = ["repos", "default-workspace"] as const;

/**
 * What a finished removal also takes, beside the route the home's SSH
 * connection published: the logs, the `logs/` folder's records, Electron's own files, and the
 * `launch-fact.json` protocol 9.0 kept, which nothing reads now. None of it
 * is the person's.
 */
const LEFTOVERS = [
  "work.log",
  "service.log",
  "logs",
  "chromium",
  "display.auth",
  "launch-fact.json",
] as const;

export type CleanUpOptions = {
  dataDir: string;
  /** Where the agent was set up; null leaves launchd alone, as a test that set none up does. */
  background: BackgroundContext | null;
  /**
   * Signs out the Claude logins Firstmate made for one account here, as its
   * vault directory's records name them (`ClaudeAuthBackend.logout`). Only
   * the work's own run passes it; without it the sign-out is left for that
   * run.
   */
  signOutClaude?: (accountDir: string) => Promise<MachineLoginOutcome>;
};

/**
 * What a removal left: `kept` the working copies kept for their unmerged work
 * or unreadable history, `unreadable` the latter, and `unremoved` what it
 * meant to remove and could not yet, which its next try removes. `claude`
 * is what became of the Claude logins Firstmate made here, `later` when the
 * work's run signs them out.
 */
export type CleanUpResult = {
  kept: string[];
  unreadable?: string[];
  unremoved?: string[];
  claude?: MachineLoginOutcome | "later";
};

/** Removes what Firstmate set up here; keeps unmerged work and copies it cannot safely inspect. */
export async function cleanUp(options: CleanUpOptions): Promise<CleanUpResult> {
  const { dataDir } = options;
  const joinedHome = new JoinedHome(dataDir, () => {});
  const trial = trialPathOf(dataDir);
  const finishLater = () => {
    const unremoved = [...new Set([...(joinedHome.unfinished() ?? []), trial])];
    joinedHome.setUnfinished(unremoved);
    return { kept: [], unremoved };
  };
  try {
    if (!cancelTrialForRemoval(dataDir)) return finishLater();
  } catch {
    return finishLater();
  }
  const copies = new WorkingCopies(dataDir);
  const kept: string[] = [];
  const unreadable: string[] = [];
  const unremoved: string[] = [];
  const remove = (path: string) => {
    if (!removeAll(path)) unremoved.push(path);
  };
  // What an earlier try found it could remove and could not: a copy it began
  // to delete reads as unreadable now, so it is never read again.
  const begun = new Set(joinedHome.unfinished() ?? []);
  let listed: string[] | null = [];
  if (!begun.has(copies.worktreesDir)) {
    try {
      listed = copies.list();
    } catch {
      // Nobody can tell what any copy in it holds: the folder stays whole, with every clone.
      listed = null;
      kept.push(copies.worktreesDir);
      unreadable.push(copies.worktreesDir);
    }
  }
  for (const task of listed ?? []) {
    if (begun.has(copies.dir(task))) continue;
    // One that cannot be read is kept: nobody can tell it holds nothing.
    const status = await copies.status(task).catch(() => null);
    if (!status) unreadable.push(copies.dir(task));
    if (!status || (status.present && holdsUnmergedWork(status))) kept.push(copies.dir(task));
  }
  // Before its account's folder goes with the rest.
  const claude = await claudeLogin(dataDir, options.signOutClaude);
  for (const folder of ALWAYS) remove(join(dataDir, folder));
  if (kept.length === 0) {
    for (const folder of CLONES) remove(join(dataDir, folder));
    remove(copies.worktreesDir);
  } else {
    for (const task of listed ?? []) if (!kept.includes(copies.dir(task))) remove(copies.dir(task));
  }
  // The route, the logs and Electron's files are Firstmate's too. A failure
  // to take one joins the unfinished list, so the next run tries again. The
  // route goes under its write lock (`HomeRoute.remove`): the home's SSH
  // connection may be renewing or withdrawing it from its own process, and
  // a write it began before the delete would bring it back.
  try {
    new HomeRoute(dataDir).remove();
  } catch {
    unremoved.push(join(dataDir, ROUTE_FILE));
  }
  for (const name of LEFTOVERS) remove(join(dataDir, name));
  // The agent, and the copy it starts, go only once the rest is gone: until
  // then its next run is what finishes the removal. Its file goes first, in
  // one step, so one that stays still has the copy it starts.
  const finished = () => unremoved.length === 0 && !claude.left;
  const installed = readInstalled(dataDir);
  if (installed.service && finished())
    for (const file of serviceFiles(installed.service)) remove(file);
  if (installed.app && finished()) {
    remove(installed.app);
    // What a kept AppImage saved to go back to its package goes with it.
    remove(packageRoutePath(dataDir));
    try {
      if (readdirSync(dirname(installed.app)).length === 0) remove(dirname(installed.app));
    } catch {
      // Gone already.
    }
  }
  joinedHome.setUnfinished(claude.left ? [...unremoved, claude.left] : unremoved);
  // With nothing kept and the removal finished, the note of which home goes
  // too: status then says this user has joined nothing. While work is kept,
  // or the removal has not finished, the note stays.
  if (finished() && kept.length === 0) {
    remove(join(dataDir, "left.json"));
    remove(join(dataDir, "home.json"));
    remove(join(dataDir, HOME_ADDRESSES_FILE));
    if (!finished()) joinedHome.setUnfinished(unremoved);
  }
  const result = {
    kept,
    ...(unreadable.length > 0 ? { unreadable } : {}),
    ...(unremoved.length > 0 ? { unremoved } : {}),
    ...(claude.outcome ? { claude: claude.outcome } : {}),
  };
  if (!finished()) return result;
  forgetInstalled(dataDir);
  // Last: run from the agent itself, taking it away ends this process.
  if (installed.service && options.background)
    await stopInBackground(options.background, installed.service);
  return result;
}

/**
 * The Claude logins Firstmate made here, each account's signed out with
 * `signOut`, or with none their records kept at the folder's root (`left`)
 * for the work's run. Nothing when this user never signed in to Claude here;
 * `kept` when every login was here before Firstmate.
 */
async function claudeLogin(
  dataDir: string,
  signOut: CleanUpOptions["signOutClaude"],
): Promise<{ outcome?: CleanUpResult["claude"]; left?: string }> {
  const left = join(dataDir, LEFT_CLAUDE_ACCOUNTS);
  const vault = join(dataDir, "accounts", CLAUDE_PROVIDER_ID);
  const ids = namesIn(vault);
  // Keyed by account: a removal tried before kept the same account's records.
  const accounts = leftClaudeAccounts(dataDir);
  for (const dir of ids.map((id) => join(vault, id)))
    if (holdsRecords(dir)) accounts.set(basename(dir), dir);
  if (accounts.size === 0) return ids.length > 0 ? { outcome: "kept" } : {};
  if (!signOut) {
    try {
      for (const [id, dir] of accounts) {
        if (dir === join(left, id)) continue;
        mkdirSync(join(left, id), { recursive: true, mode: 0o700 });
        for (const record of RECORDS)
          if (existsSync(join(dir, record)))
            copyFileSync(join(dir, record), join(left, id, record));
      }
      return { outcome: "later", left };
    } catch {
      // Not kept: they can only be signed out here.
    }
  }
  return { outcome: await signOutEach([...accounts.values()], dataDir, signOut) };
}

/**
 * Signs out the Claude logins a removal kept for this run (`LEFT_CLAUDE_ACCOUNTS`,
 * and an earlier version's `LEFT_CLAUDE_LOGIN`) and removes their records:
 * nothing when it kept none.
 */
export async function signOutLeftClaude(
  dataDir: string,
  signOut: (accountDir: string) => Promise<MachineLoginOutcome>,
): Promise<MachineLoginOutcome | undefined> {
  const accounts = leftClaudeAccounts(dataDir);
  if (accounts.size === 0) return undefined;
  return signOutEach([...accounts.values()], dataDir, signOut);
}

/** The accounts' records a removal kept, by account, with an earlier version's record among them. */
function leftClaudeAccounts(dataDir: string): Map<string, string> {
  const left = join(dataDir, LEFT_CLAUDE_ACCOUNTS);
  const earlier = join(dataDir, LEFT_CLAUDE_LOGIN);
  try {
    if (existsSync(earlier)) {
      mkdirSync(join(left, "earlier"), { recursive: true, mode: 0o700 });
      renameSync(earlier, join(left, "earlier", MADE_LOGIN_FILE));
    }
  } catch {
    // Kept where it is, for the next try.
  }
  const accounts = new Map<string, string>();
  for (const id of namesIn(left))
    if (holdsRecords(join(left, id))) accounts.set(id, join(left, id));
  return accounts;
}

/** One outcome for every account's sign-out: any not signed out says so, then any signed out. */
async function signOutEach(
  dirs: readonly string[],
  dataDir: string,
  signOut: CleanUpOptions["signOutClaude"],
): Promise<MachineLoginOutcome> {
  const outcomes: MachineLoginOutcome[] = [];
  for (const dir of dirs)
    outcomes.push(
      signOut
        ? await signOut(dir).catch((): MachineLoginOutcome => "not-signed-out")
        : "not-signed-out",
    );
  removeAll(join(dataDir, LEFT_CLAUDE_ACCOUNTS));
  return outcomes.includes("not-signed-out")
    ? "not-signed-out"
    : outcomes.includes("signed-out")
      ? "signed-out"
      : "kept";
}

function holdsRecords(dir: string): boolean {
  return RECORDS.some((record) => existsSync(join(dir, record)));
}

/** What a Claude account's vault directory records about the logins Firstmate made for it. */
const RECORDS = [MADE_LOGIN_FILE, CLAUDE_FOLDER_FILE] as const;

function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
