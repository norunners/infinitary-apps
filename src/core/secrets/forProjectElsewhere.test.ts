import { mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { SECRET_APPROVAL_CARD_WORDS, SECRETS_WORDS, type SecretEntryInput } from "@shared/secrets";
import { placedSecretUseAnswerSchema } from "@shared/workSecrets";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CONTRACT_CHANGES, listsChange } from "../connection/contractChanges";
import { SecretUsesThere } from "../helper/secretUses";
import { usesForComputer } from "../orchestrator/crewToolHooks";
import { ProtectedSecrets } from "./protected";
import { SECRET_REQUEST_LIFETIME_MS, type UseComputer } from "./requests";
import { SecretsSettings } from "./settings";
import { placedCopyOf } from "./wiring";

// Intent: INF-10598's approved plan, part 2, for the outside request #532
// (asked again and again for the same secret, on a Mac and a Linux computer
// that run work), with the captain's answer to its question 1, "Every
// computer where the run is identical": Always allow on a run inside a task's
// working copy on a computer that runs work saves the project key, so a later
// task of the same project runs the unchanged script with no card, there and
// on another computer where the run is identical; an edited script, other
// arguments, another project and a copy whose real path differs from the
// roster's each ask; a decision saved before keeps matching, and a Never
// saved for the run on another computer outranks the project key's Allow
// there.
// The home's Secrets and the work computer's command are the real owners,
// joined by the work requests they would send; custody and the home's
// confirmation are stand-ins, and each program is a real /bin/sh run.
//
// Integration budget (docs/test-cohorts.md): each case starts at most four
// /bin/sh programs through the recipient.
const BUDGET = { timeout: 15_000 };
type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;

const BUILD_MAC: UseComputer = { id: "work-mac-1", label: "Build Mac", inPlace: true };
const LINUX_BOX: UseComputer = { id: "work-linux-1", label: "Linux box", inPlace: true };
/** The deploy script a project keeps: the same bytes in every task's copy, writing where it runs. */
const DEPLOY = 'test -n "$KEY" && echo "$*" >> "$PWD/ran"\n';
const REF = "deploy-key";
const KEY: SecretEntryInput = {
  ref: REF,
  label: "Deploy key",
  value: "invented-deploy-token",
  expectedVersion: 0,
  expectedRevision: null,
  environment: "Staging",
};

/** The task record's facts the home names a copy from: its repository and the computer it runs on. */
const TASKS: Record<string, { repoId: string; deviceId: string }> = {
  "task-a": { repoId: "repo-website", deviceId: BUILD_MAC.id },
  "task-b": { repoId: "repo-website", deviceId: BUILD_MAC.id },
  "task-c": { repoId: "repo-docs", deviceId: BUILD_MAC.id },
  "task-d": { repoId: "repo-website", deviceId: LINUX_BOX.id },
  "task-e": { repoId: "repo-website", deviceId: BUILD_MAC.id },
};

async function fixture() {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-project-there-home-");
  const cards: Raised[] = [];
  let confirms = 0;
  // Each computer's working copies folder, as its roster names it.
  const rosters: Record<string, string> = {
    [BUILD_MAC.id]: await realpath(scratchDir("secrets-project-there-mac-")),
    [LINUX_BOX.id]: await realpath(scratchDir("secrets-project-there-linux-")),
  };
  /** Copies the roster names somewhere other than where they really are. */
  const moved = new Map<string, string>();
  const make = (copies: boolean) =>
    new SecretsSettings({
      open: (initialize) =>
        ProtectedSecrets.open({
          dir,
          custody,
          initialize,
          environment: () => ({}),
          ...(copies
            ? {
                placedCopy: (task: string, computer: string) =>
                  placedCopyOf(
                    TASKS[task],
                    computer,
                    moved.get(task) ?? join(rosters[computer] ?? "", task),
                  ),
              }
            : {}),
          authentication: {
            available: async () => true,
            confirm: async () => {
              confirms += 1;
              return true;
            },
          },
        }),
      raise: (card) => {
        cards.push(card);
      },
      withdraw: () => {},
      changed: () => {},
      taskOpen: () => true,
      taskTitle: (task) => task,
    });
  let settings = make(true);
  await settings.put(KEY);
  /** A task's working copy on its computer, with the project's deploy script in it. */
  const copy = async (task: string, script = DEPLOY) => {
    const computer = TASKS[task]?.deviceId ?? "";
    const root = join(rosters[computer] ?? "", task);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "deploy.sh"), script);
    return root;
  };
  /** That computer's Secrets command for a task, reaching the home only by the work requests. */
  const there = (task: string) => {
    const computer = TASKS[task]?.deviceId === LINUX_BOX.id ? LINUX_BOX : BUILD_MAC;
    let calls = 0;
    const uses = usesForComputer(
      { use: (placed, input) => settings.elsewhere({ task, computer: placed }, input) },
      computer.id,
      { listsChange: (_machine, change) => listsChange(CONTRACT_CHANGES.names, change) },
    );
    return new SecretUsesThere({
      home: {
        list: async () => [],
        use: async (input) =>
          placedSecretUseAnswerSchema.parse(await uses.use(computer, structuredClone(input))),
        take: (request) => {
          calls += 1;
          return settings.take({ task, computer }, request, `take-${calls}`);
        },
      },
      runsDir: scratchDir("secrets-project-there-runs-"),
      environment: () => ({ PATH: "/usr/bin:/bin" }),
    });
  };
  const use = (id: string, cwd: string, args: string[]) => ({
    id,
    reason: "Deploy the website to staging",
    cwd,
    argv: ["/bin/sh", join(cwd, "deploy.sh"), ...args],
    env: { KEY: REF },
  });
  const state = async (request: string) => {
    const view = await settings.view();
    return (
      view.uses.find((one) => one.request === request)?.state ??
      view.history.find((item) => item.request === request)?.state
    );
  };
  return {
    get settings() {
      return settings;
    },
    /** The app starting again, as this build. */
    restart: () => {
      settings = make(true);
    },
    /** A build before this change, which named no copy on a computer that runs work. */
    earlier: () => {
      settings = make(false);
    },
    cards,
    rosters,
    moved,
    copy,
    there,
    use,
    state,
    confirms: () => confirms,
    completed: (request: string) =>
      vi.waitFor(async () => expect(await state(request)).toBe("completed"), BUDGET),
    always: async () => {
      const effect = cards
        .at(-1)
        ?.actions.find((one) => one.label === SECRETS_WORDS.always)?.effect;
      if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
        throw new Error("No Always allow on the card.");
      await settings.decide(effect.arg);
    },
    saved: async () => (await settings.view()).rules.length,
    ran: async (root: string) => (await readFile(join(root, "ran"), "utf8").catch(() => "")).trim(),
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

/** Always allow on task A's first run, its run settled and its rule saved. */
async function allowAlways(f: Fixture) {
  const a = await f.copy("task-a");
  const first = await f.there("task-a").inject(f.use("deploy-a", a, ["--staging"]));
  expect(first.state).toBe("waiting");
  await f.always();
  await f.completed(first.request);
  await vi.waitFor(async () => expect(await f.saved()).toBe(1));
  return { a, first };
}

describe("a Secrets Always allow inside a working copy on a computer that runs work", () => {
  it(
    "lets a later task of the same project run the unchanged script with no card, there and on another computer",
    BUDGET,
    async () => {
      const f = await fixture();
      const a = await f.copy("task-a");
      const first = await f.there("task-a").inject(f.use("deploy-a", a, ["--staging"]));
      expect(first.state).toBe("waiting");
      // The line beside the button says the decision reaches the project on every computer.
      expect(f.cards.at(-1)?.body).toContain(SECRET_APPROVAL_CARD_WORDS.alwaysProject);
      await f.always();
      await f.completed(first.request);
      await vi.waitFor(async () => expect(await f.saved()).toBe(1));
      const cards = f.cards.length;
      const confirms = f.confirms();

      const b = await f.copy("task-b");
      const later = f.there("task-b");
      expect(
        await later.check({
          cwd: b,
          argv: ["/bin/sh", join(b, "deploy.sh"), "--staging"],
          env: { KEY: REF },
        }),
      ).toMatchObject({ decision: "allow" });
      const run = await later.inject(f.use("deploy-b", b, ["--staging"]));
      await f.completed(run.request);
      expect(await f.ran(b)).toBe("--staging");

      // The same run from a task of the same project on another computer.
      const d = await f.copy("task-d");
      const elsewhere = await f.there("task-d").inject(f.use("deploy-d", d, ["--staging"]));
      await f.completed(elsewhere.request);
      expect(await f.ran(d)).toBe("--staging");
      expect(f.cards).toHaveLength(cards);
      expect(f.confirms()).toBe(confirms);
    },
  );

  it(
    "still asks for other arguments, another project, an edited script or a copy whose real path differs from the roster's",
    BUDGET,
    async () => {
      const f = await fixture();
      await allowAlways(f);

      const b = await f.copy("task-b");
      expect((await f.there("task-b").inject(f.use("other-args", b, ["--production"]))).state).toBe(
        "waiting",
      );
      const c = await f.copy("task-c");
      expect((await f.there("task-c").inject(f.use("other-project", c, ["--staging"]))).state).toBe(
        "waiting",
      );
      // The roster names the copy through a link, so its real path is elsewhere.
      const e = await f.copy("task-e");
      const link = join(scratchDir("secrets-project-there-link-"), "worktrees");
      await symlink(f.rosters[BUILD_MAC.id] ?? "", link);
      f.moved.set("task-e", join(link, "task-e"));
      expect((await f.there("task-e").inject(f.use("moved", e, ["--staging"]))).state).toBe(
        "waiting",
      );
      await f.copy("task-b", `${DEPLOY}echo edited >> "$PWD/ran"\n`);
      expect((await f.there("task-b").inject(f.use("edited", b, ["--staging"]))).state).toBe(
        "waiting",
      );
      expect(await f.ran(b)).toBe("");
      expect(await f.ran(c)).toBe("");
      expect(await f.ran(e)).toBe("");
    },
  );

  it(
    "keeps a decision saved before it matching the same run in the same folder",
    BUDGET,
    async () => {
      const f = await fixture();
      f.earlier();
      const { a } = await allowAlways(f);

      f.restart();
      const cards = f.cards.length;
      const again = await f.there("task-a").inject(f.use("deploy-a-again", a, ["--staging"]));
      await f.completed(again.request);
      expect(f.cards).toHaveLength(cards);
      expect(await f.ran(a)).toBe("--staging\n--staging");
      // It named that computer and folder, so another task's copy still asks.
      const b = await f.copy("task-b");
      expect((await f.there("task-b").inject(f.use("deploy-b", b, ["--staging"]))).state).toBe(
        "waiting",
      );
    },
  );

  it(
    "refuses the run on another computer when a Never names its key there beside the project key's Allow",
    BUDGET,
    async () => {
      const f = await fixture();
      const owner = await f.settings.ready();
      if (!owner) throw new Error("Secrets did not open.");
      // The same run from task D on the Linux box, asked first: its keys there,
      // the project key, then the one bound to that computer.
      const d = await f.copy("task-d");
      const waiting = await f.there("task-d").inject(f.use("deploy-d", d, ["--staging"]));
      expect(waiting.state).toBe("waiting");
      const keys = owner.protected.describe(waiting.request)?.operations ?? [];
      expect(keys).toHaveLength(2);
      const a = await f.copy("task-a");
      const first = await f.there("task-a").inject(f.use("deploy-a", a, ["--staging"]));
      expect(owner.protected.describe(first.request)?.operations[0]).toBe(keys[0]);
      await f.always();
      await f.completed(first.request);
      await vi.waitFor(async () => expect(await f.saved()).toBe(1));
      const authority = owner.protected.authority();
      const proposal = owner.protected.proposeAuthority({
        rules: [
          ...(authority?.rules ?? []),
          { id: "never-there", effect: "never", secret: REF, operation: keys[1] },
        ],
        devices: authority?.devices ?? [],
      });
      if (!proposal) throw new Error("No proposal.");
      const proof = await owner.protected.confirmAuthority(
        proposal.digest,
        Date.now() + SECRET_REQUEST_LIFETIME_MS,
        "Save the Never rule",
      );
      expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");

      const refused = await f.there("task-d").inject(f.use("after-never", d, ["--staging"]));
      expect(refused.state).toBe("denied");
      expect((await f.ran(d)).split("\n").filter(Boolean).length).toBeLessThan(2);
      // The Never names only the Linux box: the Build Mac's later task still runs.
      const b = await f.copy("task-b");
      const run = await f.there("task-b").inject(f.use("deploy-b", b, ["--staging"]));
      await f.completed(run.request);
      expect(await f.ran(b)).toBe("--staging");
    },
  );
});

describe("a task's working copy for Secrets on a computer that runs work", () => {
  const folder = "/home/builder/.local/share/infinitary/worktrees/f0e8a058";

  it("is the folder its computer's roster names, for a task of a project on that computer", () => {
    const task = { repoId: "repo-website", deviceId: LINUX_BOX.id };
    expect(placedCopyOf(task, LINUX_BOX.id, folder)).toEqual({
      root: folder,
      project: "repo-website",
    });
    // A task recorded on another computer, a task with no project, a computer that keeps no copies.
    expect(placedCopyOf(task, BUILD_MAC.id, folder)).toBeUndefined();
    expect(placedCopyOf({ ...task, repoId: null }, LINUX_BOX.id, folder)).toBeUndefined();
    expect(placedCopyOf(task, LINUX_BOX.id, undefined)).toBeUndefined();
    expect(placedCopyOf(undefined, LINUX_BOX.id, folder)).toBeUndefined();
  });
});
