import { realpathSync } from "node:fs";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Card } from "@shared/cards";
import { SECRET_APPROVAL_CARD_WORDS, SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../askedFromAView";
import type { SecretChangeElsewhere } from "./fromAWindow";
import { ProtectedSecrets } from "./protected";
import type { RecoveryFiles } from "./recoveryArchive";
import { SECRET_REQUEST_LIFETIME_MS } from "./requests";
import { SecretsSettings } from "./settings";

// A `/bin/sh` script runs the real file behind /bin/sh (dash on Debian and
// Ubuntu), and an allowance names the program that runs.
const SH = basename(realpathSync("/bin/sh"));

// Intent: INF-7339's approved plan, piece 4, with the captain's answers: a
// Secrets ask waits for the captain instead of ending after five minutes; a
// new ask from the same task for the same secret revises the waiting card in
// place; Allow for this task lets one program use one secret for that task
// with any arguments or script, held in memory until the task closes, the app
// restarts, the secret is replaced or the person ends it in Settings, never
// for a secret set to ask every time, and runs the script in place so its
// imports work. Custody and confirmation are disposable stand-ins; every
// program is a real one this computer runs.

type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;

const TASK = "release-task";
const OTHER = "other-task";

function fixture() {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-for-task-");
  const cards: Raised[] = [];
  const withdrawn: string[] = [];
  const reasons = new Map<string, string | undefined>();
  const closed: string[] = [];
  const elsewhere: SecretChangeElsewhere[] = [];
  let now = 1000;
  let confirms = 0;
  let changes = 0;
  let duringConfirm: (() => Promise<void>) | undefined;
  let backup: RecoveryFiles | undefined;
  const make = () =>
    new SecretsSettings({
      recovery: {
        chooseSave: async () => async (files) => {
          backup = { archive: Buffer.from(files.archive), key: Buffer.from(files.key) };
          return "saved";
        },
        chooseRestore: async () => {
          if (!backup) throw new Error("No fixture archive.");
          return { archive: Buffer.from(backup.archive), key: Buffer.from(backup.key) };
        },
      },
      open: (initialize) =>
        ProtectedSecrets.open({
          dir,
          custody,
          initialize,
          environment: () => ({}),
          now: () => now,
          authentication: {
            available: async () => true,
            confirm: async () => {
              confirms += 1;
              const during = duringConfirm;
              duringConfirm = undefined;
              await during?.();
              return true;
            },
          },
        }),
      raise: (card) => {
        cards.push(card);
      },
      withdraw: (id, reason) => {
        withdrawn.push(id);
        reasons.set(id, reason);
      },
      changed: () => {
        changes += 1;
      },
      changedElsewhere: (change) => {
        elsewhere.push(change);
      },
      taskOpen: (task) => !closed.includes(task),
      taskTitle: (task) => (task === TASK ? "Upload the release build" : task),
      now: () => now,
    });
  let settings = make();
  const put = (ref: string, version = 0, revision: string | null = null) =>
    settings.put({
      ref,
      label: ref === "release-key" ? "Release key" : "Other key",
      value: `invented-${ref}-${version}`,
      expectedVersion: version,
      expectedRevision: revision,
      environment: "",
    });
  const click = async (label: string, card = cards.at(-1)) => {
    const effect = card?.actions.find((action) => action.label === label)?.effect;
    if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
      throw new Error(`No trusted action labelled ${label}.`);
    await settings.decide(effect.arg);
  };
  const state = async (request: string) =>
    (await settings.view()).uses.find((use) => use.request === request)?.state ??
    (await settings.view()).history.find((item) => item.request === request)?.state;
  const settled = (request: string) =>
    vi.waitFor(async () => expect(["completed", "failed"]).toContain(await state(request)));
  return {
    get settings() {
      return settings;
    },
    restart: () => {
      settings = make();
    },
    cards,
    withdrawn,
    reasons,
    closed,
    elsewhere,
    put,
    click,
    state,
    settled,
    confirms: () => confirms,
    changes: () => changes,
    /** Runs once while the next confirmation prompt is up, as the captain's other window would. */
    whileConfirming: (act: () => Promise<void>) => {
      duringConfirm = act;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

/** A working folder with a script that loads a file beside it and leaves a mark when it ran. */
async function work() {
  const cwd = await realpath(scratchDir("secrets-for-task-work-"));
  await mkdir(join(cwd, "lib"));
  await writeFile(join(cwd, "lib", "helpers.sh"), "LOADED=yes\n");
  const script = (name: string) => join(cwd, name);
  const ran = join(cwd, "ran");
  // An exact run is copied before it runs (docs/secrets.md), so only a run in place finds lib/.
  await writeFile(script("upload.sh"), `test -n "$KEY" && echo "$*" >> "${ran}"\n`);
  await writeFile(
    script("check.sh"),
    `. "$(dirname "$0")/lib/helpers.sh"\ntest "$LOADED" = yes && test -n "$KEY" && echo "$*" >> "${ran}"\n`,
  );
  return {
    cwd,
    script,
    ran: async () => (await readFile(ran, "utf8").catch(() => "")).trim().split("\n"),
  };
}

function run(
  f: ReturnType<typeof fixture>,
  w: Awaited<ReturnType<typeof work>>,
  id: string,
  argv: string[],
  options: { task?: string; ref?: string } = {},
) {
  return f.settings.commandFor({ task: options.task ?? TASK }).inject({
    id,
    reason: "Upload the signed build for review",
    cwd: w.cwd,
    argv,
    env: { KEY: options.ref ?? "release-key" },
  });
}

describe("a Secrets ask that waits for the captain", () => {
  it("can still be approved long after five minutes, and runs when no fact changed", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    expect(asked.state).toBe("waiting");
    f.advance(SECRET_REQUEST_LIFETIME_MS * 4);
    expect(await f.state(asked.request)).toBe("waiting");
    await f.click(SECRETS_WORDS.once);
    await f.settled(asked.request);
    expect(await f.state(asked.request)).toBe("completed");
  });

  it("runs nothing when the secret it would get was replaced while it waited, and the card says so", async () => {
    const f = fixture();
    const saved = await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    const card = f.cards.at(-1);
    f.advance(SECRET_REQUEST_LIFETIME_MS * 4);
    const entry = saved.entries.find((one) => one.ref === "release-key");
    await f.put("release-key", entry?.version, entry?.revision);
    await f.click(SECRETS_WORDS.once, card);
    expect(await f.state(asked.request)).toBe("invalidated");
    // No fingerprint or password is asked for a run that cannot start.
    expect(f.confirms()).toBe(0);
    expect(f.reasons.get(card?.id ?? "")).toBe(SECRET_APPROVAL_CARD_WORDS.changed);
    expect(await w.ran()).toEqual([""]);
  });

  it("still runs after another secret is written or a decision for another secret is saved while it waited", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    const card = f.cards.at(-1);
    f.advance(SECRET_REQUEST_LIFETIME_MS * 4);
    // A sign-in renewing its token writes a secret of its own; the captain saves a rule for another one.
    await f.put("other-key");
    const owner = await f.settings.ready();
    if (!owner) throw new Error("Secrets did not open.");
    const proposal = owner.protected.proposeAuthority({
      rules: [{ id: "never-other", effect: "never", secret: "other-key" }],
      devices: owner.protected.authority()?.devices ?? [],
    });
    if (!proposal) throw new Error("No proposal.");
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      SECRET_REQUEST_LIFETIME_MS * 10,
      "Save the Never rule",
    );
    expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
    await f.click(SECRETS_WORDS.once, card);
    await f.settled(asked.request);
    expect(await f.state(asked.request)).toBe("completed");
    expect(await w.ran()).toEqual(["--beta"]);
  });

  it("a new ask from the same task for the same secret revises the waiting card in place", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const first = await run(f, w, "upload-1", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    const card = f.cards.at(-1)?.id;
    const second = await run(f, w, "upload-2", ["/bin/sh", w.script("upload.sh"), "--final"]);
    expect(f.cards.at(-1)?.id).toBe(card);
    expect(f.cards.at(-1)?.body).toContain("--final");
    expect(await f.state(first.request)).toBe("cancelled");
    expect(f.withdrawn).not.toContain(card);
    // Another task's ask for the same secret joins that card as a row of its
    // own and revises nothing (INF-10968's plan, part 1).
    const third = await run(f, w, "upload-3", ["/bin/sh", w.script("upload.sh"), "--other"], {
      task: OTHER,
    });
    expect(f.cards.at(-1)?.id).toBe(card);
    expect(await f.state(second.request)).toBe("waiting");
    await f.click(SECRETS_WORDS.once, f.cards.at(-1));
    await f.settled(second.request);
    await f.settled(third.request);
    expect((await w.ran()).sort()).toEqual(["--final", "--other"]);
  });

  it("a card revised in place leaves when a recovery restore replaces protected storage", async () => {
    const f = fixture();
    await f.put("release-key");
    await f.settings.action({ kind: "backup-recovery" });
    const w = await work();
    await run(f, w, "upload-1", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    const card = f.cards.at(-1)?.id;
    await run(f, w, "upload-2", ["/bin/sh", w.script("upload.sh"), "--final"]);
    expect(f.cards.at(-1)?.id).toBe(card);
    // The restore ends every waiting use first (`pauseForRecovery`), and that end takes the card down.
    await f.settings.action({ kind: "restore-recovery" });
    expect(f.withdrawn).toContain(card);
  });
});

describe("Allow for this task", () => {
  it("lets the same program use the secret again in that task with other arguments or another script, in place", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const first = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    expect(f.cards.at(-1)?.actions.map((action) => action.label)).toContain(SECRETS_WORDS.task);
    await f.click(SECRETS_WORDS.task);
    expect(f.confirms()).toBe(1);
    await f.settled(first.request);
    const cards = f.cards.length;
    const again = await run(f, w, "check", ["/bin/sh", w.script("check.sh"), "--other", "args"]);
    await f.settled(again.request);
    expect(await f.state(again.request)).toBe("completed");
    expect(f.cards).toHaveLength(cards);
    expect(f.confirms()).toBe(1);
    // Each script found the file beside it, so each ran where it is.
    expect(await w.ran()).toEqual(["--beta", "--other args"]);
    const history = (await f.settings.view()).history;
    expect(history.find((item) => item.request === again.request)?.forTask).toBe(true);
    expect((await f.settings.view()).allowances).toMatchObject([
      { program: SH, secrets: ["release-key"], task: "Upload the release build" },
    ]);
  });

  it("asks again for another program, another secret or another task", async () => {
    const f = fixture();
    await f.put("release-key");
    await f.put("other-key");
    const w = await work();
    await f.click(
      SECRETS_WORDS.task,
      await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]).then(() => f.cards.at(-1)),
    );
    const program = await run(f, w, "env", ["/usr/bin/env", "true"]);
    expect(program.state).toBe("waiting");
    const secret = await run(f, w, "other", ["/bin/sh", w.script("upload.sh")], {
      ref: "other-key",
    });
    expect(secret.state).toBe("waiting");
    const task = await run(f, w, "elsewhere", ["/bin/sh", w.script("upload.sh")], { task: OTHER });
    expect(task.state).toBe("waiting");
  });

  // Review finding precheck-parity-home: the pre-check says what inject will do.
  it("makes the crew's pre-check answer allow for a run it covers, and ask for anything else", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const check = (argv: string[], task = TASK) =>
      f.settings.commandFor({ task }).check({ cwd: w.cwd, argv, env: { KEY: "release-key" } });
    expect(await check(["/bin/sh", w.script("check.sh")])).toMatchObject({ decision: "ask" });
    await f.click(
      SECRETS_WORDS.task,
      await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]).then(() => f.cards.at(-1)),
    );
    expect(await check(["/bin/sh", w.script("check.sh"), "--other"])).toMatchObject({
      decision: "allow",
    });
    expect(await check(["/bin/sh", w.script("check.sh")], OTHER)).toMatchObject({
      decision: "ask",
    });
    expect(await check(["/usr/bin/env", "true"])).toMatchObject({ decision: "ask" });
  });

  it("ends when its task closes, the app restarts, the secret is replaced or Settings ends it", async () => {
    const f = fixture();
    const w = await work();
    const allow = async (id: string) => {
      const asked = await run(f, w, id, ["/bin/sh", w.script("upload.sh")]);
      await f.click(SECRETS_WORDS.task);
      await f.settled(asked.request);
    };
    const asks = async (id: string) =>
      expect((await run(f, w, id, ["/bin/sh", w.script("check.sh")])).state).toBe("waiting");
    const saved = await f.put("release-key");

    await allow("before-close");
    f.closed.push(TASK);
    await f.settings.taskClosed(TASK);
    f.closed.length = 0;
    await asks("after-close");

    await allow("before-restart");
    f.restart();
    await asks("after-restart");

    await allow("before-replace");
    const entry = saved.entries.find((one) => one.ref === "release-key");
    await f.put("release-key", entry?.version, entry?.revision);
    await asks("after-replace");

    await allow("before-end");
    const [kept] = (await f.settings.view()).allowances ?? [];
    await f.settings.action({ kind: "end-allowance", id: kept?.id ?? "" });
    await asks("after-end");
  });

  // INF-7970's plan, part 1 (docs/secrets.md, "From a window on another computer"): End access
  // on a task's allowance pressed in a window on another computer ends it with one feed line.
  it("ends an allowance from a window on another computer with one feed line naming its secret", async () => {
    const f = fixture();
    const w = await work();
    await f.put("release-key");
    const asked = await run(f, w, "before-end", ["/bin/sh", w.script("upload.sh")]);
    await f.click(SECRETS_WORDS.task);
    await f.settled(asked.request);
    const [kept] = (await f.settings.view()).allowances ?? [];
    await asAView(() => f.settings.action({ kind: "end-allowance", id: kept?.id ?? "" }), {
      view: "paired-macbook-air",
    });
    expect((await f.settings.view()).allowances ?? []).toEqual([]);
    expect(f.elsewhere).toEqual([
      { window: "paired-macbook-air", kind: "ended", secret: "Release key" },
    ]);
  });

  it("lasts when another secret is written, such as a sign-in renewing its token", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const first = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    await f.click(SECRETS_WORDS.task);
    await f.settled(first.request);
    await f.put("other-key");
    const cards = f.cards.length;
    const again = await run(f, w, "check", ["/bin/sh", w.script("check.sh")]);
    await f.settled(again.request);
    expect(await f.state(again.request)).toBe("completed");
    expect(f.cards).toHaveLength(cards);
  });

  // Review G1: a secret removed and added again keeps version 1, so the yes binds the record's revision too.
  it("is not granted when its secret is removed and added again while the confirmation is up", async () => {
    const f = fixture();
    const saved = await f.put("release-key");
    const w = await work();
    const first = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    const shown = saved.entries.find((one) => one.ref === "release-key");
    f.whileConfirming(async () => {
      const owner = await f.settings.ready();
      expect(
        await owner?.protected.forgetSecret("release-key", shown?.version, shown?.revision),
      ).toBe(true);
      const added = await f.put("release-key");
      expect(added.entries.find((one) => one.ref === "release-key")?.version).toBe(shown?.version);
    });
    await f.click(SECRETS_WORDS.task);
    expect(f.confirms()).toBe(1);
    expect(await f.state(first.request)).not.toBe("completed");
    expect((await f.settings.view()).allowances ?? []).toEqual([]);
    const again = await run(f, w, "check", ["/bin/sh", w.script("check.sh")]);
    expect(again.state).toBe("waiting");
    expect(await w.ran()).toEqual([""]);
  });

  it("a closed task's waiting ask ends with it", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    f.closed.push(TASK);
    await f.settings.taskClosed(TASK);
    expect(await f.state(asked.request)).toBe("cancelled");
  });

  // Secrets' change signal means something in Secrets changed, and its readers act on each one.
  it("a closed task signals a change only when its close ended an allowance", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    await f.click(SECRETS_WORDS.task);
    await f.settled(asked.request);
    const before = f.changes();
    f.closed.push(OTHER);
    await f.settings.taskClosed(OTHER);
    expect(f.changes()).toBe(before);
    f.closed.push(TASK);
    await f.settings.taskClosed(TASK);
    expect((await f.settings.view()).allowances ?? []).toEqual([]);
    expect(f.changes()).toBe(before + 1);
  });

  it("is not offered for a secret set to ask every time", async () => {
    const f = fixture();
    await f.put("release-key");
    const owner = await f.settings.ready();
    if (!owner) throw new Error("Secrets did not open.");
    const authority = owner.protected.authority();
    const proposal = owner.protected.proposeAuthority({
      rules: [{ id: "ask-release", effect: "ask", secret: "release-key" }],
      devices: authority?.devices ?? [],
    });
    if (!proposal) throw new Error("No proposal.");
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      SECRET_REQUEST_LIFETIME_MS * 10,
      "Save the Ask rule",
    );
    expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
    const w = await work();
    expect((await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")])).state).toBe("waiting");
    const labels = f.cards.at(-1)?.actions.map((action) => action.label);
    expect(labels).toContain(SECRETS_WORDS.once);
    expect(labels).not.toContain(SECRETS_WORDS.task);
  });
});
