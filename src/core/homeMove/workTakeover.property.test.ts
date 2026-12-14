import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CLAUDE, CODEX, handOver, MOVE, world } from "../../../tests/helpers/workTakeoverWorld";
import { madeSinceOf } from "./handOver";
import { HandOverJournal, handOverStepSchema, undoHandOver } from "./handOverJournal";
import { handOverAccounts, handOverForges, REGISTRY_FILE } from "./handOverSignIns";
import { MOVED_AWAY_DIR, RECORD_ROOTS, removePlaced, restoreAside, setAsideRecord } from "./record";

/**
 * INF-13042 (INF-13035's approved plan, part 1). Two rules checked across
 * cases, with a fixed seed so every run tries the same ones:
 *
 * 1. Undo: a hand-over cut short at any step, or finished and then refused
 *    because the first mate did not start, is taken back by the arrive's own
 *    undo from its journal alone, as a restart reads it from `arriving.json`,
 *    leaving every file of the work service and the first mate's data folder
 *    as it was before the arrive.
 * 2. No sign-in lost or doubled: after a hand-over each login appears once
 *    in the first mate's accounts, every account either side held keeps its
 *    folder somewhere, every id the service used names a row that is there,
 *    and each host where projects live is signed in once, the first mate's
 *    own kept where both held one.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const TIMEOUT_MS = 100_000;
const SIGN_INS_TIMEOUT_MS = 20_000;
const SEED = 0x13042;
const CASES = 300;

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

/**
 * Every file, link and folder under `root`, with what each holds and its
 * mode, leaving out git's object stores, where a hand-over only ever adds
 * unreachable objects that git's own cleanup removes, and an empty
 * `moved-away` folder, which the arrive's set-aside makes and its undo
 * leaves, hand-over or not.
 */
function listing(root: string): string[] {
  const lines: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (path.endsWith(`${sep}.git${sep}objects`)) continue;
      if (name === MOVED_AWAY_DIR && readdirSync(path).length === 0) continue;
      const info = lstatSync(path);
      const at = relative(root, path);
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

/**
 * The arrive as the hand-over finds it: the first mate's own record set
 * aside under the move (`setAsideRecord`) and the arriving one placed, here
 * a copy of the one set aside.
 */
function placeRecord(homeData: string): void {
  const aside = setAsideRecord(homeData, MOVE);
  for (const each of RECORD_ROOTS) {
    const path = join(homeData, ...each.split("/"));
    for (const at of [path, `${path}-wal`, `${path}-shm`]) {
      const kept = join(aside, relative(homeData, at));
      if (existsSync(kept)) cpSync(kept, at, { recursive: true });
    }
  }
}

/** Each way a working copy is handed over: re-linked, packed and unpacked anew, or left on its clone. */
const WAYS = [
  { copy: "linked", world: {} },
  { copy: "unpacked", world: { submodules: true } },
  { copy: "clone", world: { submodules: true, detached: true } },
] as const;

describe("a hand-over taken back", () => {
  it.each(WAYS)(
    "leaves every file as it was, cut short at any step or refused once done, with a copy $copy",
    async (way) => {
      const at = await world(way.world);
      const before = listing(at.root);
      const journalFile = join(scratchDir("infinitary-work-takeover-journal-"), "arriving.json");
      const save = (steps: readonly unknown[]) => writeFileSync(journalFile, JSON.stringify(steps));
      /** The arrive's undo from what a restart reads, in `IncomingHomeMove.undo`'s order. */
      const undoFromFile = () => {
        const steps = z
          .array(handOverStepSchema)
          .parse(existsSync(journalFile) ? JSON.parse(readFileSync(journalFile, "utf8")) : []);
        undoHandOver(steps, madeSinceOf(at.homeData, MOVE), (line) => {
          throw new Error(line);
        });
        removePlaced(at.homeData);
        restoreAside(at.homeData, MOVE);
        rmSync(journalFile, { force: true });
      };

      // Finished, then refused: the first mate did not start.
      placeRecord(at.homeData);
      const done = await handOver(at, undefined, save);
      expect(done.result.tasks).toEqual([{ id: "t1", copy: way.copy }]);
      const total = done.journal.steps.length;
      undoFromFile();
      expect(listing(at.root)).toEqual(before);

      const cut = new Error("cut here");
      for (let step = 0; step < total; step++) {
        placeRecord(at.homeData);
        await handOver(
          at,
          (index) => {
            if (index === step) throw cut;
          },
          save,
        ).catch((caught: unknown) => {
          if (caught !== cut) throw caught;
        });
        undoFromFile();
        expect([step, listing(at.root)]).toEqual([step, before]);
      }
      // Taken back each time, the hand-over still runs whole.
      placeRecord(at.homeData);
      expect((await handOver(at)).result.tasks).toEqual([{ id: "t1", copy: way.copy }]);
    },
    TIMEOUT_MS,
  );
});

type Row = {
  id: string;
  providerId: string;
  kind: string;
  label: string;
  enabled: boolean;
  createdAt: number;
  login?: string;
};

const PROVIDERS = [CLAUDE, CODEX, "google-gemini-cli"];
const LOGINS = ["builder@example.com", "kun@example.com", "team@example.com", undefined];
const HOSTS = ["github.com", "gitlab.com", "bitbucket.org", "git.example.com"];

/** One store's accounts, each provider and login at most once, as a vault's sign-ins leave it. */
function accounts(next: () => number, prefix: string, count: number): Row[] {
  const rows: Row[] = [];
  for (let n = 0; n < count; n++) {
    const providerId = pick(next, PROVIDERS);
    const login = pick(next, LOGINS);
    if (login && rows.some((row) => row.providerId === providerId && row.login === login)) continue;
    rows.push({
      id: `${prefix}-${n}`,
      providerId,
      kind: "oauth",
      label: login ?? "Account",
      enabled: true,
      createdAt: n,
      ...(login ? { login } : {}),
    });
  }
  return rows;
}

function lay(dir: string, rows: Row[], pins: Record<string, string>): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, REGISTRY_FILE), JSON.stringify({ version: 1, accounts: rows, pins }));
  for (const row of rows) {
    mkdirSync(join(dir, row.providerId, row.id), { recursive: true });
    writeFileSync(join(dir, row.providerId, row.id, "marker"), `${dir} ${row.id}`);
  }
}

/** Every account folder under `dir`, as `provider/id: marker`. */
function folders(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name !== REGISTRY_FILE)
    .flatMap((provider) =>
      readdirSync(join(dir, provider)).map(
        (id) => `${provider}/${id}: ${readFileSync(join(dir, provider, id, "marker"), "utf8")}`,
      ),
    )
    .sort();
}

describe("sign-ins handed over", () => {
  it(
    "are never lost or doubled, whatever both stores held",
    () => {
      const next = random(SEED);
      for (let n = 0; n < CASES; n++) {
        const root = scratchDir("infinitary-sign-ins-handed-");
        const work = join(root, "work", "accounts");
        const own = join(root, "accounts");
        const ownRows = accounts(next, "own", Math.floor(next() * 4));
        const theirRows = accounts(next, "svc", Math.floor(next() * 5));
        // Now and then the service holds a row the first mate's store holds too, by its id.
        if (ownRows.length && next() < 0.2) {
          const copied = pick(next, ownRows);
          if (
            !theirRows.some(
              (row) => row.providerId === copied.providerId && row.login === copied.login,
            )
          )
            theirRows.push({ ...copied });
        }
        const pinsOf = (rows: Row[]) =>
          Object.fromEntries(
            rows.filter(() => next() < 0.4).map((row) => [row.providerId, row.id]),
          );
        const ownPins = pinsOf(ownRows);
        const theirPins = pinsOf(theirRows);
        lay(work, theirRows, theirPins);
        if (ownRows.length || next() < 0.5) lay(own, ownRows, ownPins);
        const foldersBefore = [...folders(work), ...folders(own)].sort();
        const hostsOwn = HOSTS.filter(() => next() < 0.4);
        const hostsTheirs = HOSTS.filter(() => next() < 0.5);
        for (const [dir, hosts] of [
          [join(root, "forges"), hostsOwn],
          [join(root, "work", "forges"), hostsTheirs],
        ] as const)
          for (const host of hosts) {
            mkdirSync(join(dir, host), { recursive: true });
            writeFileSync(join(dir, host, "sign-in.json"), dir);
          }

        const journal = new HandOverJournal([], () => {}, join(root, "made-since"));
        const ids = handOverAccounts(work, own, journal);
        handOverForges(join(root, "work", "forges"), join(root, "forges"), journal);
        const merged = existsSync(join(own, REGISTRY_FILE))
          ? (JSON.parse(readFileSync(join(own, REGISTRY_FILE), "utf8")) as {
              accounts: Row[];
              pins: Record<string, string>;
            })
          : { accounts: [], pins: {} };
        const where = `case ${n}`;

        const logins = merged.accounts.flatMap((row) =>
          row.login ? [`${row.providerId} ${row.login}`] : [],
        );
        expect([where, logins.length]).toEqual([where, new Set(logins).size]);
        for (const row of [...ownRows, ...theirRows].filter((each) => each.login))
          expect([where, logins]).toEqual([
            where,
            expect.arrayContaining([`${row.providerId} ${row.login}`]),
          ]);
        for (const row of ownRows)
          expect([where, merged.accounts.find((each) => each.id === row.id)]).toEqual([where, row]);
        for (const row of theirRows) {
          const kept = merged.accounts.find((each) => each.id === ids[row.id]);
          expect([where, row.id, kept?.providerId]).toEqual([where, row.id, row.providerId]);
          if (row.login) expect([where, kept?.login]).toEqual([where, row.login]);
        }
        expect([where, new Set(merged.accounts.map((row) => row.id)).size]).toEqual([
          where,
          merged.accounts.length,
        ]);
        for (const row of merged.accounts)
          expect([where, existsSync(join(own, row.providerId, row.id, "marker"))]).toEqual([
            where,
            true,
          ]);
        expect([where, [...folders(work), ...folders(own)].sort()]).toEqual([where, foldersBefore]);
        for (const [provider, id] of Object.entries(ownPins))
          expect([where, merged.pins[provider]]).toEqual([where, id]);
        for (const [provider, id] of Object.entries(theirPins))
          if (!(provider in ownPins))
            expect([where, merged.pins[provider]]).toEqual([where, ids[id]]);

        const hosts = existsSync(join(root, "forges"))
          ? readdirSync(join(root, "forges")).sort()
          : [];
        expect([where, hosts]).toEqual([where, [...new Set([...hostsOwn, ...hostsTheirs])].sort()]);
        for (const host of hostsOwn)
          expect([where, readFileSync(join(root, "forges", host, "sign-in.json"), "utf8")]).toEqual(
            [where, join(root, "forges")],
          );
        const left = existsSync(join(root, "work", "forges"))
          ? readdirSync(join(root, "work", "forges")).sort()
          : [];
        expect([where, left]).toEqual([
          where,
          hostsTheirs.filter((host) => hostsOwn.includes(host)).sort(),
        ]);
        rmSync(root, { recursive: true, force: true });
      }
    },
    SIGN_INS_TIMEOUT_MS,
  );
});
