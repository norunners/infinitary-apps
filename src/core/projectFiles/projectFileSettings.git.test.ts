/**
 * Settings a repository's own `.infinitary/settings.json` sets, read from
 * real git by the real reader into the real registry (INF-8221's approved
 * plan, its project-file-settings part; docs/project-files.md, "Settings").
 * The plan's rules, each checked over seeded sequences of commits, reads,
 * Applies and the captain's own edits in Settings:
 *
 * - A setting the file names equals its value at the last approved commit,
 *   and one it leaves out equals the app's saved value.
 * - A repository's settings come only from its own file.
 *
 * The working branch joined those settings in the plan for an outside
 * request (#336): a team names the branch its work goes into in the file.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Scheduler } from "@core/orchestrator/scheduler";
import { ScheduleStore } from "@core/storage/scheduleStore";
import { englishOf } from "@shared/i18n/said";
import { type ProjectFileSettings, projectSettingSaid } from "@shared/projectFiles";
import { fileSettingsSaid, type NoChecksChange, type RepoView } from "@shared/repos";
import type { Rigor } from "@shared/rigor";
import { effectiveTaskPolicies } from "@shared/taskPolicies";
import { afterEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { WorkspaceService } from "../workspace/workspaceService";
import { ProjectFileRules } from "./projectFileRules";
import { projectFolderChanges } from "./readFolder";

const SETTINGS = ".infinitary/settings.json";
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function git(dir: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
    { encoding: "utf8" },
  ).trim();
}

/** A repository on main with one empty commit, and the merges the captain clicked in it. */
function repository(id: string) {
  const dir = scratchDir(`infinitary-file-settings-${id}-`);
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, "init", "--initial-branch=main");
  git(dir, "commit", "--allow-empty", "-m", "init");
  const captainMerges: string[] = [];
  let branches = 0;
  const write = (settings: object | null) => {
    const full = join(dir, SETTINGS);
    if (settings === null) rmSync(full, { force: true });
    else {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, `${JSON.stringify(settings, null, 2)}\n`);
    }
    git(dir, "add", "-A");
  };
  return {
    id,
    dir,
    captainMerges,
    head: () => git(dir, "rev-parse", "main"),
    /** A commit straight on main: an autonomy merge, a teammate's push. */
    push(settings: object | null) {
      write(settings);
      git(dir, "commit", "--allow-empty", "-m", "change");
    },
    /** A squash merge the captain clicked: one commit on main, named by its receipt. */
    captainSquash(settings: object | null) {
      write(settings);
      git(dir, "commit", "--allow-empty", "-m", "squashed change");
      captainMerges.push(git(dir, "rev-parse", "HEAD"));
    },
    /** A merge commit the captain clicked, bringing in a branch of two commits. */
    captainMerge(first: object | null, second: object | null) {
      const branch = `topic-${branches++}`;
      git(dir, "checkout", "-q", "-b", branch);
      write(first);
      git(dir, "commit", "--allow-empty", "-m", "first");
      write(second);
      git(dir, "commit", "--allow-empty", "-m", "second");
      git(dir, "checkout", "-q", "main");
      git(dir, "merge", "-q", "--no-ff", "-m", "merge", branch);
      captainMerges.push(git(dir, "rev-parse", "HEAD"));
    },
  };
}

type Repository = ReturnType<typeof repository>;

/**
 * The real registry, Scheduler and reader over repositories that share one
 * project, the reader's settings wired to the registry as the home wires
 * them (`startHomeAutomation`).
 */
function world(repos: Repository[]) {
  const db = freshDatabase();
  cleanups.push(() => db.close());
  const registry = new RepoRegistry(db, scratchDir("infinitary-fleet-"));
  const [first, ...rest] = repos as [Repository, ...Repository[]];
  seedProject(db, { id: first.id, name: first.id, path: first.dir, rigor: "quick", key: "HAR" });
  const projectId = registry.projectOf(first.id)?.id as string;
  for (const repo of rest)
    seedProject(db, {
      id: repo.id,
      name: repo.id,
      path: repo.dir,
      rigor: "quick",
      project: projectId,
    });
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: () => null,
    broadcastEvent: () => {},
    now: () => Date.parse("2026-12-01T12:00:00Z"),
  });
  const reader = new ProjectFileRules({
    scheduler,
    repositories: () =>
      registry
        .list()
        .filter((repo) => repo.kind !== "personal")
        .map((repo) => ({ id: repo.id, name: repo.name, path: repo.path })),
    projectOf: (repoId) => registry.projectOf(repoId),
    head: async (dir) => git(dir, "rev-parse", "main"),
    captainMerges: (repoId) => repos.find((repo) => repo.id === repoId)?.captainMerges ?? [],
    notify: () => {},
    now: () => Date.parse("2026-12-01T12:00:00Z"),
    zone: () => "America/Los_Angeles",
    settings: {
      applied: (repoId) => registry.fileSettings(repoId),
      apply: (repoId, commit, settings) => {
        registry.applyFileSettings(repoId, commit, settings);
      },
      wait: (repoId, pending) => registry.waitFileSettings(repoId, pending),
    },
  });
  const read = (repo: Repository) => reader.read(repo.id, { fetch: false });
  const view = (repo: Repository) => registry.get(repo.id) as RepoView;
  return { registry, reader, read, view };
}

/** A new task's rigor in a repository, as every brief and guard reads it. */
function newTaskRigor(repo: RepoView): Rigor | undefined {
  return effectiveTaskPolicies({ kind: "work", status: "planned", shape: { kind: "work" } }, repo)
    ?.rigor.value;
}

describe("settings from a repository's own files", () => {
  // INF-8221's plan, part 3's first Done when: a file setting Careful makes
  // new tasks Careful, and its scope reaches the first mate's context, which
  // reads each repository's scope from the registry's list (`projectScopes`).
  it("makes new tasks Careful and gives its scope once the captain merged the file", async () => {
    const repo = repository("harbour");
    const { read, view, registry } = world([repo]);
    await read(repo);
    expect(newTaskRigor(view(repo))).toBe("quick");
    repo.captainSquash({ scope: "The harbour tide tables.", rigor: "reviewed" });
    await read(repo);
    expect(newTaskRigor(view(repo))).toBe("reviewed");
    expect(registry.list().find((one) => one.id === "harbour")?.scope).toBe(
      "The harbour tide tables.",
    );
  });

  // Part 3's second Done when: Settings shows both read-only, and removing
  // the key returns the app's value.
  it("refuses an edit to what the file sets, naming the file, and returns the app's value when a key goes", async () => {
    const repo = repository("harbour");
    const { read, view, registry } = world([repo]);
    await read(repo);
    registry.configure(repo.id, { scope: "Tide tables, as the app keeps it." });
    repo.captainSquash({ scope: "The harbour tide tables.", rigor: "reviewed" });
    await read(repo);
    expect(() => registry.configure(repo.id, { rigor: "standard" })).toThrow(
      ".infinitary/settings.json sets rigor for harbour",
    );
    expect(() => registry.configure(repo.id, { scope: "Something else." })).toThrow(
      ".infinitary/settings.json sets scope for harbour",
    );
    expect(view(repo).fileSettings).toMatchObject({
      commit: repo.head(),
      settings: { scope: "The harbour tide tables.", rigor: "reviewed" },
      saved: { scope: "Tide tables, as the app keeps it.", rigor: "quick" },
    });
    repo.captainSquash({ rigor: "reviewed" });
    await read(repo);
    expect(view(repo)).toMatchObject({
      scope: "Tide tables, as the app keeps it.",
      rigor: "reviewed",
    });
    registry.configure(repo.id, { scope: "Tide tables and charts." });
    expect(view(repo).scope).toBe("Tide tables and charts.");
    repo.captainSquash({});
    await read(repo);
    expect(view(repo)).toMatchObject({ scope: "Tide tables and charts.", rigor: "quick" });
  });

  // The review of part 3 found the Activity line ending "at ." once the
  // applied file set nothing: the line names the commit that cleared it, and
  // says the app's own settings apply again.
  it("names the applied commit in Activity, also when the file comes to set nothing", async () => {
    const repo = repository("harbour");
    const { read, registry } = world([repo]);
    const lines: string[] = [];
    registry.onFileSettings((one, change) => {
      const line = fileSettingsSaid(one.name, change);
      if (line) lines.push(englishOf(line));
    });
    await read(repo);
    repo.captainSquash({ rigor: "reviewed" });
    await read(repo);
    const set = repo.head().slice(0, 7);
    repo.captainSquash(null);
    await read(repo);
    const cleared = repo.head().slice(0, 7);
    expect(lines).toEqual([
      `Project harbour · now uses the settings in its .infinitary/settings.json at ${set}.`,
      `Project harbour · its .infinitary/settings.json at ${cleared} sets nothing now, so the project's own saved settings apply again.`,
    ]);
  });

  // docs/forge.md, "A project with no checks": while the file sets
  // requireChecks it alone decides, so neither a crewmate's absence
  // declaration nor a check reading moves the saved record beneath it.
  it("keeps the saved no-checks record as it was while the file sets requireChecks", () => {
    const repo = repository("harbour");
    const { registry, view } = world([repo]);
    const heard: NoChecksChange[] = [];
    registry.onNoChecks((_one, change) => heard.push(change));
    const declared = { at: 1, task: "HAR-1", head: "c".repeat(40), evidence: "No workflows." };

    registry.applyFileSettings(repo.id, "a".repeat(40), { requireChecks: true });
    registry.recordNoChecks(repo.id, declared);
    expect(heard).toEqual([]);
    registry.applyFileSettings(repo.id, "b".repeat(40), {});
    expect(view(repo).noChecks).toBeUndefined();

    registry.recordNoChecks(repo.id, declared);
    registry.applyFileSettings(repo.id, "d".repeat(40), { requireChecks: false });
    registry.endNoChecks(repo.id, { check: "linux-checks", change: "#23" });
    expect(heard).toEqual([{ kind: "recorded", record: declared }]);
    registry.applyFileSettings(repo.id, "e".repeat(40), {});
    expect(view(repo).noChecks).toEqual(declared);
  });

  it("holds a change the captain did not merge for Apply, and Apply takes exactly that change", async () => {
    const repo = repository("harbour");
    const { read, view, reader } = world([repo]);
    await read(repo);
    repo.push({ rigor: "reviewed", requireChecks: false });
    await read(repo);
    expect(view(repo)).toMatchObject({ rigor: "quick" });
    expect(view(repo).noChecks).toBeUndefined();
    expect(view(repo).fileSettings?.pending).toEqual({
      commit: repo.head(),
      settings: { rigor: "reviewed", requireChecks: false },
    });
    await expect(reader.applySettings(repo.id, "0".repeat(40))).rejects.toThrow();
    await reader.applySettings(repo.id, repo.head());
    expect(view(repo)).toMatchObject({ rigor: "reviewed", noChecks: { at: expect.any(Number) } });
    expect(view(repo).fileSettings?.pending).toBeUndefined();
  });

  // The review of part 3 found each unrelated push announcing a waiting
  // change again, at a commit that did not touch the file.
  it("announces a waiting change once while unrelated pushes land, and Apply takes the newest commit", async () => {
    const repo = repository("harbour");
    const { read, view, reader, registry } = world([repo]);
    const lines: string[] = [];
    registry.onFileSettings((one, change) => {
      const line = fileSettingsSaid(one.name, change);
      if (line) lines.push(englishOf(line));
    });
    await read(repo);
    repo.push({ rigor: "reviewed" });
    await read(repo);
    const changed = repo.head().slice(0, 7);
    repo.push({ rigor: "reviewed" });
    await read(repo);
    repo.push({ rigor: "reviewed" });
    await read(repo);
    expect(lines).toEqual([
      `Project harbour · its .infinitary/settings.json changed at ${changed} in a change you did not merge. Apply it in Settings → Projects.`,
    ]);
    expect(view(repo).fileSettings?.pending?.commit).toBe(repo.head());
    await reader.applySettings(repo.id, repo.head());
    expect(view(repo).rigor).toBe("reviewed");
  });

  it("keeps what it applied when the file turns faulty, and refuses a tags key", async () => {
    const repo = repository("harbour");
    const { read, view } = world([repo]);
    repo.captainSquash({});
    await read(repo);
    repo.captainSquash({ rigor: "reviewed" });
    await read(repo);
    repo.captainSquash({ rigor: "quick", tags: ["website"] });
    await read(repo);
    expect(view(repo)).toMatchObject({ rigor: "reviewed" });
    expect(view(repo).fileSettings?.pending).toBeUndefined();
  });

  // The merge card's line reads what a change does to each setting from git.
  it("reads what a change does to each setting, and only the file when a version is faulty", async () => {
    const repo = repository("harbour");
    repo.push({ scope: "The website.", rigor: "quick" });
    const base = repo.head();
    repo.push({ rigor: "reviewed", requireChecks: false, workingBranch: "staging" });
    const changes = await projectFolderChanges(repo.dir, base, repo.head());
    expect(changes).toEqual({
      projectFiles: [{ path: SETTINGS, change: "edit" }],
      projectSettings: [
        { key: "scope", change: "remove" },
        { key: "rigor", change: "set", to: "reviewed" },
        { key: "requireChecks", change: "set", to: false },
        { key: "workingBranch", change: "set", to: "staging" },
      ],
    });
    expect(changes.projectSettings?.map((change) => englishOf(projectSettingSaid(change)))).toEqual(
      [
        "Merging returns this repository's scope to the one saved in the app.",
        "Merging sets this repository's rigor to Careful.",
        "Merging stops requiring pull request checks for this repository.",
        "Merging sets this repository's working branch to staging.",
      ],
    );
    const branched = repo.head();
    repo.push({ rigor: "reviewed", requireChecks: false });
    const removed = await projectFolderChanges(repo.dir, branched, repo.head());
    expect(removed.projectSettings?.map((change) => englishOf(projectSettingSaid(change)))).toEqual(
      ["Merging returns this repository's working branch to the one saved in the app."],
    );
    const faulty = repo.head();
    repo.push({ rigor: "reviewed", tags: ["website"] });
    expect(await projectFolderChanges(repo.dir, faulty, repo.head())).toEqual({
      projectFiles: [{ path: SETTINGS, change: "edit" }],
    });
  });

  // #336's plan, part 3: the file's workingBranch wins over the project's
  // own Working branch, which stays beneath it, and an edit of it is refused
  // naming the file.
  it("takes the file's working branch over the app's, refuses an edit naming the file, and returns the app's when the key goes", async () => {
    const repo = repository("harbour");
    const { read, view, registry } = world([repo]);
    await read(repo);
    registry.configure(repo.id, { workingBranch: "release" });
    repo.captainSquash({ workingBranch: "staging" });
    await read(repo);
    expect(view(repo).workingBranch).toBe("staging");
    expect(view(repo).fileSettings).toMatchObject({
      settings: { workingBranch: "staging" },
      saved: { workingBranch: "release" },
    });
    expect(() => registry.configure(repo.id, { workingBranch: "main" })).toThrow(
      ".infinitary/settings.json sets workingBranch for harbour",
    );
    expect(() => registry.configure(repo.id, { workingBranch: null })).toThrow(
      ".infinitary/settings.json sets workingBranch for harbour",
    );
    // A form that sends the file's own value unchanged passes and leaves the app's beneath it.
    registry.configure(repo.id, { workingBranch: "staging", rigor: "standard" });
    expect(view(repo).fileSettings?.saved.workingBranch).toBe("release");
    repo.captainSquash({});
    await read(repo);
    expect(view(repo).workingBranch).toBe("release");
  });

  // #336: a task in the project starts from the branch the file names, as
  // the home wires the workspace's working branch to the registry's view.
  it("starts a new task's working copy from the branch the file names", async () => {
    const repo = repository("harbour");
    git(repo.dir, "branch", "staging");
    git(repo.dir, "checkout", "-q", "staging");
    git(repo.dir, "commit", "--allow-empty", "-m", "staged work");
    const staging = git(repo.dir, "rev-parse", "staging");
    git(repo.dir, "checkout", "-q", "main");
    const { read, registry, reader } = world([repo]);
    const workspace = new WorkspaceService({} as never, {
      pool: false,
      workingBranch: (dir) =>
        registry.list().find((one) => realpathSync(one.path) === realpathSync(dir))?.workingBranch,
    });
    await read(repo);
    expect((await workspace.dispatchBase(repo.dir)).sha).toBe(repo.head());
    // A change the captain did not merge waits for Apply, so work still starts from main.
    repo.push({ workingBranch: "staging" });
    await read(repo);
    expect((await workspace.dispatchBase(repo.dir)).sha).toBe(repo.head());
    await reader.applySettings(repo.id, repo.head());
    expect((await workspace.dispatchBase(repo.dir)).sha).toBe(staging);
    repo.captainSquash({});
    await read(repo);
    expect((await workspace.dispatchBase(repo.dir)).sha).toBe(repo.head());
    repo.captainSquash({ workingBranch: "staging" });
    await read(repo);
    expect((await workspace.dispatchBase(repo.dir)).sha).toBe(staging);
  });

  // The plan's machine-checked rules, over seeded sequences.
  it("applies a setting only at an approved commit, keeps the app's value for the rest, and only from the repository's own file", async () => {
    const SEED = 8454;
    const CASES = 24;
    const STEPS = 10;
    const scopes = ["The website.", "Tide tables.", "Charts and the blog."];
    const rigors: Rigor[] = ["quick", "standard", "reviewed"];
    const branches = ["staging", "develop", "release"];
    const next = seededRandom(SEED);
    const randomSettings = (): ProjectFileSettings => {
      const settings: ProjectFileSettings = {};
      if (next() < 0.5) settings.scope = pickFrom(next, scopes);
      if (next() < 0.5) settings.rigor = pickFrom(next, rigors);
      if (next() < 0.4) settings.requireChecks = next() < 0.5;
      if (next() < 0.4) settings.workingBranch = pickFrom(next, branches);
      return settings;
    };
    for (let run = 0; run < CASES; run += 1) {
      const repos = [repository(`harbour${run}`), repository(`tides${run}`)];
      const { read, view, registry, reader } = world(repos);
      // The model: what each repository's file sets at its last approved
      // commit, what waits, and the app's own saved values.
      const model = new Map(
        repos.map((repo) => [
          repo.id,
          {
            file: {} as ProjectFileSettings,
            approved: undefined as ProjectFileSettings | undefined,
            waiting: undefined as { commit: string; settings: ProjectFileSettings } | undefined,
            saved: {
              scope: null as string | null,
              rigor: "quick" as Rigor,
              requireChecks: true,
              workingBranch: null as string | null,
            },
          },
        ]),
      );
      const steps: string[] = [];
      // The commit each repository's settings were last taken at, as the model counts it.
      const applied = new Map<string, string>();
      for (let step = 0; step < STEPS; step += 1) {
        const repo = pickFrom(next, repos);
        const own = model.get(repo.id) as NonNullable<ReturnType<typeof model.get>>;
        const action = pickFrom(next, [
          "push",
          "squash",
          "merge",
          "read",
          "apply",
          "edit",
        ] as const);
        let shown: string | undefined;
        steps.push(`${repo.id}:${action}`);
        if (action === "push") {
          own.file = randomSettings();
          repo.push(own.file);
        } else if (action === "squash") {
          own.file = randomSettings();
          repo.captainSquash(own.file);
        } else if (action === "merge") {
          const first = randomSettings();
          own.file = randomSettings();
          repo.captainMerge(first, own.file);
        } else if (action === "read") {
          await read(repo);
        } else if (action === "apply") {
          // Apply reads first and takes only the change Settings showed.
          shown = view(repo).fileSettings?.pending?.commit;
          if (shown) await reader.applySettings(repo.id, shown).catch(() => undefined);
        } else {
          const rigor = pickFrom(next, rigors);
          const scope = pickFrom(next, scopes);
          const workingBranch = pickFrom(next, branches);
          const managed = own.approved ?? {};
          const edit = {
            ...(managed.rigor === undefined ? { rigor } : {}),
            ...(managed.scope === undefined ? { scope } : {}),
            ...(managed.workingBranch === undefined ? { workingBranch } : {}),
          };
          registry.configure(repo.id, edit);
          if (edit.rigor) own.saved.rigor = edit.rigor;
          if (edit.scope) own.saved.scope = edit.scope;
          if (edit.workingBranch) own.saved.workingBranch = edit.workingBranch;
        }
        // The model's own reading of the plan's rule, kept apart from the reader's.
        if (action === "read" || (action === "apply" && shown)) {
          {
            const head = repo.head();
            const lastApproved = applied.get(repo.id);
            const touching = lastApproved
              ? git(repo.dir, "rev-list", `${lastApproved}..${head}`, "--", SETTINGS)
                  .split("\n")
                  .filter(Boolean)
              : undefined;
            const landed = new Set(
              repo.captainMerges.flatMap((merge) =>
                git(repo.dir, "rev-list", `${merge}^1..${merge}`).split("\n").filter(Boolean),
              ),
            );
            const isEmpty = Object.keys(own.file).length === 0;
            if (own.approved === undefined && isEmpty) {
              own.approved = {};
              own.waiting = undefined;
            } else if (own.approved && touching?.every((commit) => landed.has(commit))) {
              own.approved = own.file;
              own.waiting = undefined;
            } else if (JSON.stringify(own.approved) === JSON.stringify(own.file)) {
              own.waiting = undefined;
            } else own.waiting = { commit: head, settings: own.file };
            if (own.waiting === undefined) applied.set(repo.id, head);
          }
          if (action === "apply" && own.waiting && own.waiting.commit === shown) {
            own.approved = own.waiting.settings;
            own.waiting = undefined;
            applied.set(repo.id, repo.head());
          }
        }
        for (const other of repos) {
          const expected = model.get(other.id) as NonNullable<ReturnType<typeof model.get>>;
          const seen = view(other);
          const set = expected.approved ?? {};
          const label = `seed ${SEED} case ${run}: ${steps.join(", ")} -> ${other.id}`;
          expect(seen.rigor, label).toBe(set.rigor ?? expected.saved.rigor);
          expect(seen.scope ?? null, label).toBe(set.scope ?? expected.saved.scope);
          expect(!seen.noChecks, label).toBe(set.requireChecks ?? expected.saved.requireChecks);
          expect(seen.workingBranch ?? null, label).toBe(
            set.workingBranch ?? expected.saved.workingBranch,
          );
          expect(seen.fileSettings?.pending?.settings, label).toEqual(expected.waiting?.settings);
        }
      }
    }
  }, 50_000);
});
