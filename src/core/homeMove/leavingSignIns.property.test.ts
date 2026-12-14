import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { accountRow, leftComputer, listing, writeJson } from "../../../tests/helpers/leftComputer";
import { createKeyIdentity } from "../devices/identity";
import { SIGN_INS_LEFT_FILE, takeSignInsLeftHere } from "./leavingSignIns";
import { MOVED_AWAY_DIR } from "./record";

/**
 * INF-13044 (INF-13035's approved plan, part 3). Rules checked across cases,
 * with a fixed seed so every run tries the same ones:
 *
 * 1. No sign-in lost or doubled: after the work half takes what the first
 *    mate left, each login appears once in its accounts, every account
 *    either side held keeps its folder in the work half or set aside, every
 *    id the first mate used names a row there of the same provider, and
 *    each host where projects live is signed in once, the work half's own
 *    kept where both held one.
 * 2. Undo: a hand-over cut short at any step by a failure leaves both
 *    folders as they were; one cut short by the process ending is taken
 *    back at the next start, which then ends where an uncut one does.
 */

const SEED = 0x13044;
const CASES = 60;
/** Each cut case runs the hand-over twice for every one of its steps. */
const CUT_CASES = 6;
/** Five times the cut cases' fastest measured run on a Mac (3.2 s), rounded up to a whole 5 s. */
const CUT_TIMEOUT_MS = 20_000;
const PROVIDERS = ["anthropic-claude", "openai-codex", "xai-grok"] as const;
const LOGINS = ["builder@example.com", "sam@example.com", undefined] as const;
const HOSTS = ["github.com", "gitlab.com", "bitbucket.org"] as const;
const PROFILES = [join("Partitions", "task-browser-kept"), "task-browser-chrome-kept"] as const;

/** One home for every generated computer, so two of one seed are the same byte for byte. */
const HOME_CERT = createKeyIdentity("Home").cert;

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const pick = <T>(next: () => number, items: readonly T[]): T =>
  items[Math.floor(next() * items.length)] as T;

type Row = ReturnType<typeof accountRow>;

/** One side's accounts, each login at most once per provider, as `refuseRepeatedLogin` keeps a store. */
function rows(next: () => number, side: string, count: number): Row[] {
  const made: Row[] = [];
  for (let n = 0; n < count; n++) {
    const provider = pick(next, PROVIDERS);
    const login = pick(next, LOGINS);
    if (login && made.some((row) => row.providerId === provider && row.login === login)) continue;
    made.push(accountRow(`acct-${side}-${n}`, provider, login));
  }
  return made;
}

/** A computer the first mate left, with stores on both sides drawn from `next`. */
function generated(next: () => number) {
  const at = leftComputer(HOME_CERT);
  const own = rows(next, "home", Math.floor(next() * 4));
  const theirs = rows(next, "work", Math.floor(next() * 4));
  const sides = [
    { side: "home", dir: at.homeData, chromium: at.homeData, accounts: own },
    { side: "work", dir: at.workDir, chromium: join(at.workDir, "chromium"), accounts: theirs },
  ];
  const hosts: string[][] = [];
  for (const side of sides) {
    if (side.accounts.length || next() < 0.3)
      writeJson(join(side.dir, "accounts", "registry.json"), {
        version: 1,
        accounts: side.accounts,
        pins: Object.fromEntries(
          side.accounts.filter(() => next() < 0.4).map((row) => [row.providerId, row.id]),
        ),
      });
    for (const row of side.accounts)
      writeJson(join(side.dir, "accounts", row.providerId, row.id, "marker.json"), {
        id: row.id,
      });
    const held = HOSTS.filter(() => next() < 0.45);
    hosts.push(held);
    for (const host of held)
      writeJson(join(side.dir, "forges", host, "sign-in.json"), { side: side.side });
    for (const profile of PROFILES.filter(() => next() < 0.4)) {
      writeJson(join(side.chromium, profile, "Cookies.json"), { side: side.side });
      if (next() < 0.7)
        writeJson(join(side.dir, "web-sign-ins", `${profile.length}.example.com.json`), {});
    }
  }
  return { ...at, own, theirs, hostsOwn: hosts[0] ?? [], hostsTheirs: hosts[1] ?? [] };
}

/** Whether a generated computer left anything for its work half to take. */
function leftAnything(homeData: string): boolean {
  return ["accounts", "forges", "web-sign-ins", ...PROFILES].some((name) =>
    existsSync(join(homeData, name)),
  );
}

function markers(dir: string): string[] {
  const found: string[] = [];
  const walk = (at: string) => {
    for (const name of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, name.name);
      if (name.isDirectory()) walk(path);
      else if (name.name === "marker.json")
        found.push((JSON.parse(readFileSync(path, "utf8")) as { id: string }).id);
    }
  };
  if (existsSync(dir)) walk(dir);
  return found;
}

describe("the sign-ins a first mate left, taken by its computer's work half", () => {
  it("are never lost or doubled, whatever both sides held", () => {
    const next = random(SEED);
    for (let n = 0; n < CASES; n++) {
      const at = generated(next);
      const where = `case ${n}`;
      const left = leftAnything(at.homeData);
      const taken = takeSignInsLeftHere({
        workDir: at.workDir,
        homeKey: at.homeKey,
        log: () => {},
      });
      expect([where, taken.kind]).toEqual([where, left ? "taken" : "none"]);
      const registryFile = join(at.workDir, "accounts", "registry.json");
      const merged = existsSync(registryFile)
        ? (JSON.parse(readFileSync(registryFile, "utf8")) as { accounts: Row[] })
        : { accounts: [] };
      const logins = merged.accounts.flatMap((row) =>
        row.login ? [`${row.providerId} ${row.login}`] : [],
      );
      expect([where, logins.length]).toEqual([where, new Set(logins).size]);
      for (const row of [...at.own, ...at.theirs].filter((each) => each.login))
        expect([where, logins]).toEqual([
          where,
          expect.arrayContaining([`${row.providerId} ${row.login}`]),
        ]);
      for (const row of at.theirs)
        expect([where, merged.accounts.find((each) => each.id === row.id)]).toEqual([where, row]);
      const ids = taken.kind === "taken" ? taken.accounts : {};
      for (const row of at.own) {
        const kept = merged.accounts.find((each) => each.id === ids[row.id]);
        expect([where, row.id, kept?.providerId]).toEqual([where, row.id, row.providerId]);
      }
      expect([where, new Set(merged.accounts.map((row) => row.id)).size]).toEqual([
        where,
        merged.accounts.length,
      ]);
      // Every row the work half holds has its folder there; every folder either side held is somewhere.
      const inWork = markers(join(at.workDir, "accounts"));
      expect([where, merged.accounts.map((row) => row.id).sort()]).toEqual([where, inWork.sort()]);
      expect([where, [...inWork, ...markers(join(at.homeData, MOVED_AWAY_DIR))].sort()]).toEqual([
        where,
        [...at.own, ...at.theirs].map((row) => row.id).sort(),
      ]);
      const hosts = existsSync(join(at.workDir, "forges"))
        ? readdirSync(join(at.workDir, "forges")).sort()
        : [];
      expect([where, hosts]).toEqual([
        where,
        [...new Set([...at.hostsOwn, ...at.hostsTheirs])].sort(),
      ]);
      for (const host of at.hostsTheirs)
        expect([
          where,
          readFileSync(join(at.workDir, "forges", host, "sign-in.json"), "utf8"),
        ]).toEqual([where, expect.stringContaining('"work"')]);
      // The main folder keeps none of its stores once they were taken.
      expect([where, leftAnything(at.homeData)]).toEqual([where, false]);
      rmSync(join(at.homeData, ".."), { recursive: true, force: true });
    }
  });

  it(
    "cut short at any step are taken back, at once or at the next start",
    () => {
      const next = random(SEED + 1);
      for (let n = 0; n < CUT_CASES; n++) {
        const seed = Math.floor(next() * 2 ** 31);
        const fresh = () => generated(random(seed));
        // The uncut hand-over: its steps, and where it ends.
        const whole = fresh();
        let steps = 0;
        takeSignInsLeftHere({
          workDir: whole.workDir,
          homeKey: whole.homeKey,
          log: () => {},
          beforeStep: () => {
            steps++;
          },
        });
        const ended = listing(whole.homeData);
        rmSync(join(whole.homeData, ".."), { recursive: true, force: true });
        for (let cut = 0; cut < steps; cut++) {
          const where = `case ${n}, cut at step ${cut} of ${steps}`;
          // A failure at the step: both folders as they were.
          const failed = fresh();
          const before = listing(failed.homeData);
          const answer = takeSignInsLeftHere({
            workDir: failed.workDir,
            homeKey: failed.homeKey,
            log: () => {},
            beforeStep: (index) => {
              if (index === cut) throw new Error("The disk refused.");
            },
          });
          expect([where, answer.kind]).toEqual([where, "undone"]);
          expect([where, listing(failed.homeData)]).toEqual([where, before]);
          rmSync(join(failed.homeData, ".."), { recursive: true, force: true });

          // The process ends at the step: what it left, journal included, as the next start finds it.
          const stopped = fresh();
          const snapshot = join(stopped.homeData, "..", "snapshot");
          takeSignInsLeftHere({
            workDir: stopped.workDir,
            homeKey: stopped.homeKey,
            log: () => {},
            beforeStep: (index) => {
              if (index === cut) cpSync(stopped.homeData, snapshot, { recursive: true });
            },
          });
          rmSync(stopped.homeData, { recursive: true, force: true });
          cpSync(snapshot, stopped.homeData, { recursive: true });
          rmSync(snapshot, { recursive: true, force: true });
          if (cut > 0)
            expect([where, existsSync(join(stopped.workDir, SIGN_INS_LEFT_FILE))]).toEqual([
              where,
              true,
            ]);
          const again = takeSignInsLeftHere({
            workDir: stopped.workDir,
            homeKey: stopped.homeKey,
            log: () => {},
          });
          expect([where, again.kind]).toEqual([where, "taken"]);
          expect([where, listing(stopped.homeData)]).toEqual([where, ended]);
          rmSync(join(stopped.homeData, ".."), { recursive: true, force: true });
        }
      }
    },
    CUT_TIMEOUT_MS,
  );
});
