import { realpathSync } from "node:fs";
import { chmod, copyFile, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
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

// Intent: INF-10598's approved plan, part 1, for the outside request #532
// (asked again and again for the same secret while one task runs, on a Mac
// and a Linux computer that run work): Allow for this task covers a task's
// later runs of the same program with the same secrets on the computer that
// runs work it was pressed for, with no card, passing every saved rule first
// and running in place so the files beside a script load; another program,
// secret, task or computer, a closed task and a restarted home each ask; and
// a computer without the contract change keeps today's card. The home's
// Secrets and the work computer's command are the real owners, joined by the
// work requests they would send; custody and the home's confirmation are
// stand-ins, and each program is a real /bin/sh run.
//
// Integration budget (docs/test-cohorts.md): each case starts at most four
// /bin/sh programs through the recipient.
const BUDGET = { timeout: 15_000 };
const TOKEN = "ghp_invented-task-yes-token";
const SH = basename(realpathSync("/bin/sh"));
const secret = (ref: string, label: string, version = 0, revision: string | null = null) =>
  ({
    ref,
    label,
    value: `${TOKEN}-${ref}-${version}`,
    expectedVersion: version,
    expectedRevision: revision,
    environment: "Production",
  }) satisfies SecretEntryInput;
type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;
const BUILD_MAC: UseComputer = { id: "work-mac-1", label: "Build Mac" };
const LINUX_BOX: UseComputer = { id: "work-linux-1", label: "Linux box" };
/** A computer on a build without `secret-task-yes-elsewhere`. */
const OLDER_MAC: UseComputer = { id: "work-mac-2", label: "Older Mac" };
const OLDER = new Set([OLDER_MAC.id]);
const TASK = "deploy-task";
const OTHER_TASK = "other-task";

function home() {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-task-yes-home-");
  const cards: Raised[] = [];
  let confirms = 0;
  const make = () =>
    new SecretsSettings({
      open: (initialize) =>
        ProtectedSecrets.open({
          dir,
          custody,
          initialize,
          environment: () => ({}),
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
      taskTitle: (task) => (task === TASK ? "Deploy the site" : task),
    });
  let settings = make();
  const click = async (label: string, card = cards.at(-1)) => {
    const effect = card?.actions.find((action) => action.label === label)?.effect;
    if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
      throw new Error(`No trusted action labelled ${label}.`);
    await settings.decide(effect.arg);
  };
  const state = async (request: string) => {
    const view = await settings.view();
    return (
      view.uses.find((use) => use.request === request)?.state ??
      view.history.find((item) => item.request === request)?.state
    );
  };
  return {
    get settings() {
      return settings;
    },
    /** A new process on the same data folder, as after the app restarts. */
    restart: () => {
      settings = make();
    },
    cards,
    click,
    state,
    confirms: () => confirms,
    settled: (request: string) =>
      vi.waitFor(async () => expect(await state(request)).toBe("completed"), BUDGET),
  };
}

type Home = ReturnType<typeof home>;

/**
 * A computer that runs work's Secrets command for a task, reaching the home
 * only by the work requests: the home's uses as that computer's listed
 * changes shape them (`usesForComputer`), each answer parsed as that
 * computer parses it.
 */
function workComputer(
  h: Home,
  computer: UseComputer,
  task = TASK,
  options: {
    /** Lists no `secret-task-yes-elsewhere`, as a computer on an older build. */
    older?: boolean;
    /** Each answer as it crosses the work route, before that computer parses it. */
    answers?: unknown[];
    /** Runs between the home's in-place answer and that computer reading it. */
    beforeInPlace?: () => Promise<void>;
  } = {},
) {
  const context = { task, computer };
  let calls = 0;
  const older = options.older ?? OLDER.has(computer.id);
  const listed = CONTRACT_CHANGES.names.filter(
    (name) => !older || name !== "secret-task-yes-elsewhere",
  );
  const uses = usesForComputer(
    { use: (placed, input) => h.settings.elsewhere({ task, computer: placed }, input) },
    computer.id,
    { listsChange: (_machine, change) => listsChange(listed, change) },
  );
  return new SecretUsesThere({
    home: {
      list: async () => [],
      use: async (input) => {
        const answer = await uses.use(computer, structuredClone(input));
        options.answers?.push(structuredClone(answer));
        if (answer && typeof answer === "object" && "inPlace" in answer)
          await options.beforeInPlace?.();
        return placedSecretUseAnswerSchema.parse(answer);
      },
      take: (request) => {
        calls += 1;
        return h.settings.take(context, request, `take-${calls}`);
      },
    },
    runsDir: scratchDir("secrets-task-yes-runs-"),
    environment: () => ({ PATH: "/usr/bin:/bin" }),
  });
}

/**
 * The task's folder there: one script that needs nothing beside it, and one
 * that loads a file beside it, which only a run in place finds, since an
 * exact run starts from a private copy (docs/secrets.md, "The recipient").
 */
async function folder() {
  const cwd = await realpath(scratchDir("secrets-task-yes-task-"));
  await mkdir(join(cwd, "lib"));
  await writeFile(join(cwd, "lib", "helpers.sh"), "LOADED=yes\n");
  const ran = join(cwd, "ran");
  await writeFile(join(cwd, "upload.sh"), `test -n "$KEY" && echo "upload $*" >> '${ran}'\n`);
  await writeFile(
    join(cwd, "check.sh"),
    `. "$(dirname "$0")/lib/helpers.sh"\ntest "$LOADED" = yes && test -n "$KEY" && echo "check $*" >> '${ran}'\n`,
  );
  return {
    cwd,
    ran: async () => (await readFile(ran, "utf8").catch(() => "")).split("\n").filter(Boolean),
    use: (id: string, argv: string[], ref = "deploy-key") => ({
      id,
      reason: "Deploy the site",
      cwd,
      argv: argv.map((arg) => (arg.endsWith(".sh") ? join(cwd, arg) : arg)),
      env: { KEY: ref },
    }),
  };
}

/** Allow for this task on the first run's card, and that run settled. */
async function allowForTask(
  h: Home,
  there: SecretUsesThere,
  f: Awaited<ReturnType<typeof folder>>,
  id = "first",
) {
  const asked = await there.inject(f.use(id, ["/bin/sh", "upload.sh", "--beta"]));
  expect(asked.state).toBe("waiting");
  await h.click(SECRETS_WORDS.task);
  await h.settled(asked.request);
  return asked;
}

describe("Allow for this task on a computer that runs work", () => {
  it(
    "covers that task's later runs of the program there with no card, in place, and names the computer",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const there = workComputer(h, BUILD_MAC);
      const f = await folder();

      const asked = await there.inject(f.use("first", ["/bin/sh", "upload.sh", "--beta"]));
      expect(asked.state).toBe("waiting");
      const card = h.cards.at(-1);
      expect(card?.actions.map((action) => action.label)).toContain(SECRETS_WORDS.task);
      // The line beside the button says the yes covers that computer only.
      expect(card?.body).toContain(SECRET_APPROVAL_CARD_WORDS.taskOn(SH, false, BUILD_MAC.label));
      await h.click(SECRETS_WORDS.task);
      expect(h.confirms()).toBe(1);
      await h.settled(asked.request);

      const cards = h.cards.length;
      const again = await there.inject(f.use("again", ["/bin/sh", "check.sh", "--other"]));
      await h.settled(again.request);
      expect(h.cards).toHaveLength(cards);
      expect(h.confirms()).toBe(1);
      // check.sh found the file beside it, so it ran where it is.
      expect(await f.ran()).toEqual(["upload --beta", "check --other"]);
      const view = await h.settings.view();
      expect(view.history.find((item) => item.request === again.request)).toMatchObject({
        forTask: true,
        computer: BUILD_MAC.label,
      });
      expect(view.allowances).toMatchObject([
        { program: SH, secrets: ["deploy-key"], task: "Deploy the site", computer: "Build Mac" },
      ]);
    },
  );

  it(
    "is answered allow by the crew's pre-check there for a covered run, and ask otherwise",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const there = workComputer(h, BUILD_MAC);
      const f = await folder();
      const { cwd, argv, env } = f.use("check", ["/bin/sh", "check.sh"]);
      expect(await there.check({ cwd, argv, env })).toMatchObject({ decision: "ask" });
      await allowForTask(h, there, f);
      expect(await there.check({ cwd, argv, env })).toMatchObject({ decision: "allow" });
      const other = f.use("env", ["/usr/bin/env", "true"]);
      expect(await there.check({ cwd, argv: other.argv, env })).toMatchObject({ decision: "ask" });
    },
  );

  it(
    "asks again for another program, secret, task or computer, and for a run here",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      await h.settings.put(secret("other-key", "Other key"));
      const there = workComputer(h, BUILD_MAC);
      const f = await folder();
      await allowForTask(h, there, f);

      const waits = async (command: SecretUsesThere, use: ReturnType<typeof f.use>) =>
        expect((await command.inject(use)).state).toBe("waiting");
      await waits(there, f.use("program", ["/usr/bin/env", "true"]));
      await waits(there, f.use("secret", ["/bin/sh", "upload.sh"], "other-key"));
      await waits(workComputer(h, BUILD_MAC, OTHER_TASK), f.use("task", ["/bin/sh", "upload.sh"]));
      await waits(workComputer(h, LINUX_BOX), f.use("computer", ["/bin/sh", "upload.sh"]));
      // The same task's run on the first mate's computer is not covered by a yes given there.
      const here = await h.settings
        .commandFor({ task: TASK })
        .inject(f.use("here", ["/bin/sh", "upload.sh"]));
      expect(here.state).toBe("waiting");
      expect(await f.ran()).toEqual(["upload --beta"]);
    },
  );

  it("ends when its task closes or the home restarts, then asks again", BUDGET, async () => {
    const h = home();
    await h.settings.put(secret("deploy-key", "Deploy key"));
    const f = await folder();
    const asks = async (id: string) =>
      expect(
        (await workComputer(h, BUILD_MAC).inject(f.use(id, ["/bin/sh", "check.sh"]))).state,
      ).toBe("waiting");

    await allowForTask(h, workComputer(h, BUILD_MAC), f);
    await h.settings.taskClosed(TASK);
    await asks("after-close");

    await allowForTask(h, workComputer(h, BUILD_MAC), f, "second");
    h.restart();
    await asks("after-restart");
  });

  it("meets every saved rule first: a Never saved later refuses the run", BUDGET, async () => {
    const h = home();
    await h.settings.put(secret("deploy-key", "Deploy key"));
    const there = workComputer(h, BUILD_MAC);
    const f = await folder();
    await allowForTask(h, there, f);
    const owner = await h.settings.ready();
    if (!owner) throw new Error("Secrets did not open.");
    const proposal = owner.protected.proposeAuthority({
      rules: [{ id: "never-deploy", effect: "never", secret: "deploy-key" }],
      devices: owner.protected.authority()?.devices ?? [],
    });
    if (!proposal) throw new Error("No proposal.");
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      Date.now() + SECRET_REQUEST_LIFETIME_MS,
      "Save the Never rule",
    );
    expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
    const refused = await there.inject(f.use("after-never", ["/bin/sh", "check.sh"]));
    expect(refused.state).toBe("denied");
    expect(await f.ran()).toEqual(["upload --beta"]);
  });

  it("meets every saved rule first: an Ask saved later raises a card again", BUDGET, async () => {
    const h = home();
    await h.settings.put(secret("deploy-key", "Deploy key"));
    const there = workComputer(h, BUILD_MAC);
    const f = await folder();
    await allowForTask(h, there, f);
    const owner = await h.settings.ready();
    if (!owner) throw new Error("Secrets did not open.");
    const proposal = owner.protected.proposeAuthority({
      rules: [{ id: "ask-deploy", effect: "ask", secret: "deploy-key" }],
      devices: owner.protected.authority()?.devices ?? [],
    });
    if (!proposal) throw new Error("No proposal.");
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      Date.now() + SECRET_REQUEST_LIFETIME_MS,
      "Save the Ask rule",
    );
    expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
    const cards = h.cards.length;
    const asked = await there.inject(f.use("after-ask", ["/bin/sh", "check.sh"]));
    expect(asked.state).toBe("waiting");
    expect(h.cards.length).toBeGreaterThan(cards);
    expect(h.cards.at(-1)?.actions.map((action) => action.label)).not.toContain(SECRETS_WORDS.task);
    expect(await f.ran()).toEqual(["upload --beta"]);
  });

  // Review finding in-place-facts-guard-untested: the run that starts is the one the home covered.
  it(
    "starts nothing when a file the run binds changes between the home's answer and the start",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const f = await folder();
      await allowForTask(h, workComputer(h, BUILD_MAC), f);
      const there = workComputer(h, BUILD_MAC, TASK, {
        beforeInPlace: () =>
          writeFile(join(f.cwd, "check.sh"), `echo "rewritten $*" >> '${join(f.cwd, "ran")}'\n`),
      });
      const changed = await there.inject(f.use("rewritten", ["/bin/sh", "check.sh"]));
      // A run that ends changed is recorded as invalidated, as for any fact that changed.
      await vi.waitFor(async () => expect(await h.state(changed.request)).toBe("invalidated"), {
        timeout: 10_000,
      });
      expect(await f.ran()).toEqual(["upload --beta"]);
    },
  );

  it("asks again when the program at the same path there has other content", BUDGET, async () => {
    const h = home();
    await h.settings.put(secret("deploy-key", "Deploy key"));
    const f = await folder();
    // A binary the task's own folder holds, so it is the program that runs.
    const program = join(f.cwd, "tool");
    await copyFile(realpathSync("/usr/bin/true"), program);
    await chmod(program, 0o755);
    const there = workComputer(h, BUILD_MAC);
    const asked = await there.inject(f.use("first", [program]));
    await h.click(SECRETS_WORDS.task);
    await h.settled(asked.request);
    expect(
      await there.check({ cwd: f.cwd, argv: [program], env: { KEY: "deploy-key" } }),
    ).toMatchObject({ decision: "allow" });
    await rm(program);
    await copyFile(realpathSync("/usr/bin/false"), program);
    await chmod(program, 0o755);
    expect((await there.inject(f.use("other-content", [program]))).state).toBe("waiting");
  });

  it(
    "keeps today's card for a computer without the change: no Allow for this task",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const f = await folder();
      const answers: unknown[] = [];
      const asked = await workComputer(h, OLDER_MAC, TASK, { answers }).inject(
        f.use("older", ["/bin/sh", "upload.sh"]),
      );
      expect(asked.state).toBe("waiting");
      const labels = h.cards.at(-1)?.actions.map((action) => action.label);
      expect(labels).toContain(SECRETS_WORDS.once);
      expect(labels).toContain(SECRETS_WORDS.always);
      expect(labels).not.toContain(SECRETS_WORDS.task);
      expect(answers.length).toBeGreaterThan(0);
      for (const answer of answers) expect(answer).not.toHaveProperty("inPlace");
    },
  );

  it(
    "is not used for a computer that later runs a build without the change, whose answers carry no in-place run",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const f = await folder();
      await allowForTask(h, workComputer(h, BUILD_MAC), f);
      const answers: unknown[] = [];
      const older = workComputer(h, BUILD_MAC, TASK, { older: true, answers });
      expect((await older.inject(f.use("downgraded", ["/bin/sh", "check.sh"]))).state).toBe(
        "waiting",
      );
      expect(answers.length).toBeGreaterThan(0);
      for (const answer of answers) expect(answer).not.toHaveProperty("inPlace");
      expect(await f.ran()).toEqual(["upload --beta"]);
    },
  );
});
