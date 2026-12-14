import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { HOME_ARRIVE_ORDER, HOME_MOVE_MANIFEST } from "@shared/homeMove";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  destination,
  filesUnder,
  finished,
  listensEverywhere,
  move,
  oldHome,
  VERSION,
} from "../../../tests/helpers/homeMoveHarness";
import {
  CLAUDE,
  CODEX,
  DEVICE,
  handOver,
  MOVE,
  reading,
  recordOf,
  row,
  world,
  writeJson,
} from "../../../tests/helpers/workTakeoverWorld";
import { HandOverEnd } from "../helper/handOverEnd";
import { AccountVault } from "../pi/accountVault";
import { STANDBY_DIR } from "../standby/keeper";
import {
  readTakeOverAsk,
  TAKE_OVER_ANSWER,
  TAKE_OVER_ASK,
  writeTakeOverAsk,
} from "../standby/takeOver";
import { git } from "../workspace/git";
import { type HandOverHost, HOME_ARRIVING_DIR, IncomingHomeMove } from "./arriving";
import { HANDED_OVER_FILE, HANDED_OVER_OUTBOX } from "./handOver";
import type { HandOverStep } from "./handOverJournal";
import { hashFile, listRecord } from "./record";
import { HOME_MOVE_WORDS } from "./words";

/**
 * INF-13042 (INF-13035's approved plan, part 1): a first mate arriving on a
 * computer whose work service already ran its tasks takes that work over,
 * so the computer is one device with one set of sign-ins and one pool of
 * tasks. Real git and real folders laid out as a work service and a
 * just-placed record keep them; no sign-in is read or started.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const TIMEOUT_MS = 15_000;
describe("a first mate arriving over a computer's work service", () => {
  it(
    "takes its sign-ins, keeping one of each login and host both hold",
    async () => {
      const at = await world();
      const { result } = await handOver(at);
      expect(result.accounts).toEqual({ "svc-claude": "own-claude", "svc-codex": "svc-codex" });
      expect(result.forges).toEqual({ moved: ["gitlab.com"], kept: ["github.com"] });
      const vault = AccountVault.create({ accountsDir: join(at.homeData, "accounts") });
      expect(
        vault
          .list()
          .map((account) => `${account.providerId} ${account.id} ${account.login}`)
          .sort(),
      ).toEqual([`${CLAUDE} own-claude builder@example.com`, `${CODEX} svc-codex b@x`]);
      expect(vault.pinnedAccount(CODEX)).toBe("svc-codex");
      expect(existsSync(join(at.homeData, "accounts", CODEX, "svc-codex", "auth.json"))).toBe(true);
      expect(
        JSON.parse(readFileSync(join(at.homeData, "forges", "github.com", "sign-in.json"), "utf8")),
      ).toEqual({ from: "first mate" });
      expect(existsSync(join(at.homeData, "forges", "gitlab.com", "sign-in.json"))).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "re-links the task's working copy to the project folder, reading the same",
    async () => {
      const at = await world();
      const before = await reading(at.copy);
      const status = await git(at.copy, ["status", "--porcelain=v1", "--untracked-files=all"]);
      const { result } = await handOver(at);
      expect(result.tasks).toEqual([{ id: "t1", copy: "linked" }]);
      expect(await reading(at.copy)).toEqual(before);
      expect(
        realpathSync(
          await git(at.copy, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
        ),
      ).toBe(realpathSync(join(at.project, ".git")));
      expect(await git(at.copy, ["status", "--porcelain=v1", "--untracked-files=all"])).toBe(
        status,
      );
      expect(await git(at.project, ["rev-parse", "inf/fix-title"])).toBe(before.head);
      expect(await git(at.project, ["config", "branch.inf/fix-title.remote"])).toBe(
        "infinitary-inf/fix-title",
      );
      expect(await git(at.project, ["for-each-ref", "refs/infinitary-hand-over"])).toBe("");
      // The service's clone went aside with the rest of its folder.
      expect(existsSync(at.clone)).toBe(false);
      expect(existsSync(join(at.homeData, "moved-away", MOVE, "work", "repos", "project"))).toBe(
        true,
      );
    },
    TIMEOUT_MS,
  );

  it(
    "carries a copy a re-link cannot by packing and unpacking it, reading the same",
    async () => {
      const at = await world({ submodules: true });
      const before = await reading(at.copy);
      const { result, lines } = await handOver(at);
      expect(result.tasks).toEqual([{ id: "t1", copy: "unpacked" }]);
      expect(lines.join("\n")).toContain("it has submodules");
      expect(await reading(at.copy)).toEqual(before);
      expect(
        realpathSync(
          await git(at.copy, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
        ),
      ).toBe(realpathSync(join(at.project, ".git")));
    },
    TIMEOUT_MS,
  );

  it(
    "keeps a copy neither way carries on the service's clone, which stays",
    async () => {
      const at = await world({ submodules: true, detached: true });
      const before = await reading(at.copy);
      const { result } = await handOver(at);
      expect(result.tasks).toEqual([{ id: "t1", copy: "clone" }]);
      expect(result.clones).toEqual([at.clone]);
      expect(existsSync(at.clone)).toBe(true);
      expect(await reading(at.copy)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  it(
    "places the task on this computer, its folders and account its own",
    async () => {
      const at = await world();
      await handOver(at);
      const record = recordOf(at.homeData);
      const own = join(at.homeData, "crewmates", "t1");
      expect(record?.deviceId).toBeNull();
      expect(record?.worktreeDir).toBe(at.copy);
      expect(record?.sessionFile).toBe(join(own, "sessions", "conv-1.jsonl"));
      expect(record?.accountId).toBe("own-claude");
      expect(record?.shape?.computer_move).toMatchObject({
        from: DEVICE,
        phase: "retiring",
        preparing: true,
        joined: true,
      });
      expect(record?.shape?.computer_move?.restartFrom).toBeUndefined();
      // What the old home never kept for good, each event once and in order.
      expect(
        readFileSync(join(own, "placed", HANDED_OVER_OUTBOX), "utf8")
          .trim()
          .split("\n")
          .map((line) => (JSON.parse(line) as { seq: number }).seq),
      ).toEqual([3, 4]);
      expect(readFileSync(join(own, "evidence", "after.png"), "utf8")).toBe("png bytes");
      expect(readFileSync(join(own, "sessions", "conv-1.jsonl"), "utf8")).toBe(
        '{"type":"session"}\n',
      );
    },
    TIMEOUT_MS,
  );

  it(
    "sets the rest of the work folder aside, keeping what the first mate starts from",
    async () => {
      const at = await world();
      // A takeover hands the work over inside its own arrive: its ask, the
      // answer the window reads and the copy it started from stay.
      writeJson(join(at.workDir, TAKE_OVER_ASK), { version: 1, id: "take-1", at: 1 });
      writeJson(join(at.workDir, TAKE_OVER_ANSWER), {
        version: 1,
        id: "take-1",
        state: "running",
        text: "",
      });
      writeJson(join(at.workDir, STANDBY_DIR, "home.json"), {});
      await handOver(at);
      const aside = join(at.homeData, "moved-away", MOVE, "work");
      for (const name of ["accounts", "forges", "route.json", "tasks", "repos"])
        expect([name, existsSync(join(aside, name))]).toEqual([name, true]);
      for (const name of [
        "app",
        "installed.json",
        "worktrees",
        "home.json",
        TAKE_OVER_ASK,
        TAKE_OVER_ANSWER,
        STANDBY_DIR,
      ])
        expect([name, existsSync(join(at.workDir, name))]).toEqual([name, true]);
      // A login both held: the service's folder for it went aside, never dropped.
      expect(existsSync(join(aside, "accounts", CLAUDE, "svc-claude", "kept.json"))).toBe(true);
      expect(existsSync(join(aside, "forges", "github.com", "sign-in.json"))).toBe(true);
    },
    TIMEOUT_MS,
  );
});

/** A work service's sign-ins and grant in the destination's work folder, as `world` lays them, with no git. */
function serviceFolder(workDir: string): void {
  writeJson(join(workDir, "accounts", "registry.json"), {
    version: 1,
    accounts: [row("svc-codex", CODEX, "b@x")],
    pins: {},
  });
  writeJson(join(workDir, "accounts", CODEX, "svc-codex", "auth.json"), {});
  writeJson(join(workDir, "forges", "gitlab.com", "sign-in.json"), { from: "service" });
  writeJson(join(workDir, "home.json"), { grant: "kept until the first mate starts" });
}

/** The work service as the arrive asks it, noting each ask and what its folder held then. */
function serviceHost(calls: string[]) {
  return (homeData: string): HandOverHost => {
    const workDir = join(homeData, "work");
    const holds = () => existsSync(join(workDir, "accounts", "registry.json"));
    return {
      workDir,
      deviceId: () => DEVICE,
      stop: async () => {
        calls.push(`stop, its sign-ins ${holds() ? "there" : "gone"}`);
      },
      resume: () => calls.push(`resume, its sign-ins ${holds() ? "there" : "gone"}`),
      finished: () => calls.push("finished"),
      beforeStep: (index) => {
        if (index === 0) calls.push("first step");
      },
    };
  };
}

describe("the hand-over inside the arrive", () => {
  it(
    "stops the service before anything moves, and a first mate that does not start takes it all back and resumes the service",
    async () => {
      const calls: string[] = [];
      const to = destination(async () => false, undefined, undefined, serviceHost(calls));
      const workDir = join(to.homeData, "work");
      serviceFolder(workDir);
      const before = filesUnder(workDir);
      const { outgoing, progress } = move(oldHome(), to);
      await outgoing.start("mini");
      expect(await finished(progress)).toMatchObject({ stage: "failed" });
      expect(calls).toEqual([
        "stop, its sign-ins there",
        "first step",
        "resume, its sign-ins there",
      ]);
      expect(filesUnder(workDir)).toEqual(before);
      expect(existsSync(join(to.homeData, "accounts", "registry.json"))).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    "keeps a step it could not take back, and the record it placed, while the old home asks again, then takes it all back",
    async () => {
      const calls: string[] = [];
      let workDir = "";
      // While the first mate fails to start, the first mate's forges folder stops letting anything out.
      let forges = "";
      const blocked = async () => {
        if (forges) return false;
        forges = join(workDir, "..", "forges");
        chmodSync(forges, 0o500);
        onTestFinished(() => chmodSync(forges, 0o700));
        return false;
      };
      const to = destination(blocked, undefined, undefined, serviceHost(calls));
      workDir = join(to.homeData, "work");
      serviceFolder(workDir);
      const before = filesUnder(workDir);
      const { outgoing, progress } = move(oldHome(), to);
      await outgoing.start("mini");
      await vi.waitFor(
        () => expect(progress.at(-1)?.text).toBe(HOME_MOVE_WORDS.waitingFor("Mac mini")),
        { timeout: TIMEOUT_MS },
      );
      expect(calls).toEqual(["stop, its sign-ins there", "first step"]);
      const [moveId] = readdirSync(join(workDir, HOME_ARRIVING_DIR));
      const arrivingFile = join(workDir, HOME_ARRIVING_DIR, moveId as string, "arriving.json");
      expect(
        (JSON.parse(readFileSync(arrivingFile, "utf8")) as { handOver?: { steps: HandOverStep[] } })
          .handOver?.steps,
      ).toEqual([
        {
          kind: "rename",
          from: join(workDir, "forges", "gitlab.com"),
          to: join(to.homeData, "forges", "gitlab.com"),
        },
      ]);
      expect(existsSync(join(to.homeData, "forges", "gitlab.com", "sign-in.json"))).toBe(true);
      expect(existsSync(join(to.homeData, "firstmate.db"))).toBe(true);
      // Asked to arrive again meanwhile, it says the move is not undone yet.
      await expect(
        to.incoming.answer(HOME_ARRIVE_ORDER, [
          { move: moveId, homeNumber: 2, manifestSha256: "0".repeat(64) },
        ]),
      ).rejects.toThrow(
        "This computer is still putting back the work it took over, and tries again when asked.",
      );
      expect(existsSync(arrivingFile)).toBe(true);

      chmodSync(forges, 0o700);
      expect(await finished(progress)).toMatchObject({ stage: "failed" });
      expect(calls.at(-1)).toBe("resume, its sign-ins there");
      expect(filesUnder(workDir)).toEqual(before);
      expect(existsSync(join(to.homeData, "forges", "gitlab.com"))).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    "lets the service go once the first mate started, and takes that last step again after a restart cut it short",
    async () => {
      const calls: string[] = [];
      const to = destination(undefined, undefined, undefined, serviceHost(calls));
      const workDir = join(to.homeData, "work");
      serviceFolder(workDir);
      const { outgoing, progress } = move(oldHome(), to);
      await outgoing.start("mini");
      expect(await finished(progress)).toMatchObject({ stage: "moved" });
      expect(calls).toEqual(["stop, its sign-ins there", "first step", "finished"]);
      const [moveId] = readdirSync(join(workDir, HOME_ARRIVING_DIR));
      const aside = join(to.homeData, "moved-away", moveId as string, "work");
      expect(existsSync(join(workDir, "home.json"))).toBe(false);
      expect(existsSync(join(aside, "home.json"))).toBe(true);
      expect(existsSync(join(to.homeData, "accounts", CODEX, "svc-codex", "auth.json"))).toBe(true);
      expect(to.incomingAt().finishHandOvers()).toBe(false);

      // A restart between the arrival and its last step: the grant is still there.
      renameSync(join(aside, "home.json"), join(workDir, "home.json"));
      writeJson(join(workDir, HOME_ARRIVING_DIR, moveId as string, HANDED_OVER_FILE), {});
      expect(to.incomingAt().finishHandOvers()).toBe(true);
      expect(existsSync(join(aside, "home.json"))).toBe(true);
      expect(calls.at(-1)).toBe("finished");
    },
    TIMEOUT_MS,
  );

  it(
    "hands the service's work over in a takeover too, and the service ends only once that takeover started",
    async () => {
      const calls: string[] = [];
      const ended: string[] = [];
      const to = destination(undefined, undefined, undefined, (homeData) => ({
        ...serviceHost(calls)(homeData),
        finished: () => {
          calls.push("finished");
          service.finished();
        },
      }));
      const workDir = join(to.homeData, "work");
      // As the service's run wires it: its end waits on the takeover it is answering.
      const service = new HandOverEnd({
        workDir,
        inReach: () => false,
        end: () => ended.push("ended"),
        lingerMs: 60_000,
      });
      serviceFolder(workDir);
      const move = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
      writeTakeOverAsk(workDir, { version: 1, id: move, at: Date.now() });

      // The copy's files, laid out as a takeover lays them before it arrives.
      const old = oldHome();
      const files = to.incoming.filesOf(move);
      const listed: { path: string; size: number; sha256: string }[] = [];
      for (const entry of listRecord(old.userData, null)) {
        const at = join(files, ...entry.path.split("/"));
        mkdirSync(dirname(at), { recursive: true });
        copyFileSync(entry.abs, at);
        listed.push({ path: entry.path, size: entry.size, sha256: await hashFile(at) });
      }
      writeFileSync(
        join(files, HOME_MOVE_MANIFEST),
        `${JSON.stringify({
          version: 1,
          files: listed,
          projects: [],
          from: { userData: old.userData, homeDir: old.homeDir },
          name: "MacBook Pro",
        })}\n`,
      );
      const manifestSha256 = await hashFile(join(files, HOME_MOVE_MANIFEST));

      const arrived = await service.takeOver(() =>
        to.incoming.takeOver({ move, homeNumber: 2, manifestSha256 }),
      );
      expect(arrived.addresses).toEqual(["192.168.1.30:47213"]);
      expect(calls).toEqual(["stop, its sign-ins there", "first step", "finished"]);
      expect(existsSync(join(to.homeData, "accounts", CODEX, "svc-codex", "auth.json"))).toBe(true);
      expect(existsSync(join(to.homeData, "forges", "gitlab.com", "sign-in.json"))).toBe(true);
      expect(existsSync(join(to.homeData, "crewmates", "task-1", "sessions", "one.jsonl"))).toBe(
        true,
      );
      // The takeover's ask stays where its window reads the answer.
      expect(readTakeOverAsk(workDir)?.id).toBe(move);
      service.letGo();
      expect(ended).toEqual([]);
      service.takeOverStarted();
      await new Promise((resolve) => setImmediate(resolve));
      expect(ended).toEqual(["ended"]);
    },
    TIMEOUT_MS,
  );

  it(
    "takes back at the service's start a hand-over a restart cut short, or holds the service's work once the first mate began to start",
    async () => {
      const at = await world();
      const arrivingFile = join(at.workDir, HOME_ARRIVING_DIR, MOVE, "arriving.json");
      const state: Record<string, unknown> = {
        aside: true,
        homeNumber: null,
        clones: [],
        addresses: ["192.168.1.30:47213"],
      };
      const save = (steps: readonly HandOverStep[]) =>
        writeJson(arrivingFile, { ...state, handOver: { steps } });
      const cut = new Error("restarted here");
      await handOver(
        at,
        (index) => {
          if (index === 12) throw cut;
        },
        save,
      ).catch((caught: unknown) => {
        if (caught !== cut) throw caught;
      });
      // The service's own registry went over before the restart.
      expect(existsSync(join(at.workDir, "accounts", "registry.json"))).toBe(false);
      const incoming = () =>
        new IncomingHomeMove({
          homeData: at.homeData,
          arrivingDir: join(at.workDir, HOME_ARRIVING_DIR),
          homeDir: at.root,
          claudeDir: null,
          appVersion: VERSION,
          addresses: () => [],
          reach: listensEverywhere(() => []),
          background: true,
          startHome: async () => true,
          log: () => {},
        });

      // Once the first mate began to start, it may run on what was handed over.
      writeJson(arrivingFile, {
        ...JSON.parse(readFileSync(arrivingFile, "utf8")),
        starting: true,
      });
      expect(incoming().holdsHandOver()).toBe(true);
      expect(existsSync(join(at.workDir, "accounts", "registry.json"))).toBe(false);

      // Before it, the hand-over is taken back and the service loads its own.
      const { starting: _starting, ...notStarting } = JSON.parse(
        readFileSync(arrivingFile, "utf8"),
      ) as Record<string, unknown>;
      writeJson(arrivingFile, notStarting);
      // A step it cannot take back yet is kept, and the service's work stays handed over.
      const forges = join(at.homeData, "forges");
      chmodSync(forges, 0o500);
      onTestFinished(() => chmodSync(forges, 0o700));
      expect(incoming().holdsHandOver()).toBe(true);
      expect(
        (JSON.parse(readFileSync(arrivingFile, "utf8")) as { handOver?: { steps: HandOverStep[] } })
          .handOver?.steps,
      ).toEqual([
        {
          kind: "rename",
          from: join(at.workDir, "forges", "gitlab.com"),
          to: join(forges, "gitlab.com"),
        },
      ]);
      chmodSync(forges, 0o700);
      expect(incoming().holdsHandOver()).toBe(false);
      expect(
        JSON.parse(readFileSync(join(at.workDir, "accounts", "registry.json"), "utf8")),
      ).toMatchObject({
        accounts: [{ id: "svc-claude" }, { id: "svc-codex" }],
      });
      expect(JSON.parse(readFileSync(arrivingFile, "utf8"))).toEqual(state);
      expect(incoming().holdsHandOver()).toBe(false);
    },
    TIMEOUT_MS,
  );
});
