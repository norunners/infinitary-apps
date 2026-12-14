import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it } from "vitest";
import { SECRET_REQUEST_LIFETIME_MS } from "./requests";
import {
  ask,
  cardOfUse,
  enrolled,
  type Fixture,
  fixture,
  passOf,
  type ScriptFolder,
  scriptFolder,
  signRows,
} from "./settingsTestKit";

// Intent: INF-10968's approved plan, part 3, for the outside request #901
// (approving a series of secret uses asked for the Windows password seven
// times in a row), filed on the captain's yes to its question 3: an approving
// iPhone, iPad, Mac window or Windows PC window offers Allow for this task
// beside Only this time, for a task's ask no saved rule covers; its signed
// decision names the task kind on its last line in format 2, and the home
// grants the same allowance its own window grants. On a computer that cannot
// confirm the person it is the one lasting allow; Always allow and Allow for
// 10 minutes stay on the computer. Done when a task's series of seven runs of
// one script takes one device press. The device is a real P-256 key enrolled
// through the card's own Confirm; custody and the system confirmation are
// disposable stand-ins that count.

const TASK = "release-task";

/** Whether this use ran without a card: its receipt says it started at once. */
const started = async (f: Fixture, request: string) =>
  ["executing", "completed"].includes((await f.state(request)) ?? "");

/** Saves an Ask on `ref`, so no task's use of it may be allowed for its task. */
async function askEveryTime(f: Fixture, ref: string) {
  const owner = await f.settings.ready();
  if (!owner) throw new Error("Secrets did not open.");
  const proposal = owner.protected.proposeAuthority({
    rules: [{ id: `ask-${ref}`, effect: "ask", secret: ref }],
    devices: owner.protected.authority()?.devices ?? [],
  });
  if (!proposal) throw new Error("No proposal.");
  const proof = await owner.protected.confirmAuthority(
    proposal.digest,
    Date.now() + SECRET_REQUEST_LIFETIME_MS,
    "Save the Ask rule",
  );
  expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
}

/**
 * The allowances the protected owner holds, without their id and time, each
 * secret's record named by whether it is the one this home keeps now: two
 * homes give the same secret records of their own.
 */
async function held(f: Fixture) {
  const owner = await f.settings.ready();
  const { entries } = await f.settings.view();
  return (owner?.protected.taskAllowances() ?? []).map(({ id: _id, since: _since, ...rest }) => ({
    ...rest,
    secrets: rest.secrets.map(({ ref, version, revision }) => {
      const kept = entries.find((one) => one.ref === ref);
      return { ref, version, kept: kept?.version === version && kept.revision === revision };
    }),
  }));
}

describe("an approving device's Allow for this task", () => {
  it("lets a task's series of seven runs of one script take one device press", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const key = await enrolled(f);
    const first = await ask(f, w, TASK, "u1", ["/bin/sh", w.script, "--n1"]);
    const card = cardOfUse(f);
    expect(
      f
        .up()
        .find((one) => one.id === card)
        ?.actions.map(({ label }) => label),
    ).toEqual([SECRETS_WORDS.once, SECRETS_WORDS.deny, SECRETS_WORDS.always, SECRETS_WORDS.task]);
    const confirms = f.confirms();
    const signed = await signRows(f, key, [first.request], undefined, "task");
    const answer = await f.settings.decideRemotely(signed.input(card, []));
    expect(["executing", "completed"]).toContain(answer.state);
    await f.ended(first.request);
    const later = [];
    for (let i = 2; i <= 7; i++)
      later.push(await ask(f, w, TASK, `u${i}`, ["/bin/sh", w.script, `--n${i}`]));
    for (const one of later) await f.ended(one.request);
    expect(f.confirms()).toBe(confirms);
    expect(await w.ran()).toEqual(["--n1", "--n2", "--n3", "--n4", "--n5", "--n6", "--n7"]);
    expect(f.up().filter((one) => one.id.startsWith("card-secrets-use-"))).toEqual([]);
    const { history, allowances } = await f.settings.view();
    expect(history.find((one) => one.request === first.request)?.approval).toBe("remote");
    expect(allowances?.map(({ secrets, task }) => ({ secrets, task }))).toEqual([
      { secrets: ["release-key"], task: `Title of ${TASK}` },
    ]);
    // Another task running the same script still asks.
    const other = await ask(f, w, "other-task", "o1", ["/bin/sh", w.script, "--o1"]);
    expect(await f.state(other.request)).toBe("waiting");
    expect(cardOfUse(f)).not.toBe("");
  });

  it("is the one lasting allow on a computer that cannot confirm the person", async () => {
    const options = { canConfirm: true };
    const f = fixture(options);
    await f.put("release-key");
    const w = await scriptFolder();
    const key = await enrolled(f);
    options.canConfirm = false;
    const first = await ask(f, w, TASK, "u1", ["/bin/sh", w.script, "--n1"]);
    const card = cardOfUse(f);
    const drawn = f.up().find((one) => one.id === card);
    expect(drawn?.actions.map(({ label }) => label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
      SECRETS_WORDS.task,
    ]);
    // Pressed in this computer's own window it asks the system nothing and runs nothing.
    const confirms = f.confirms();
    await f.click(SECRETS_WORDS.task, drawn);
    expect(f.confirms()).toBe(confirms);
    expect(await f.state(first.request)).toBe("waiting");
    const signed = await signRows(f, key, [first.request], undefined, "task");
    await f.settings.decideRemotely(signed.input(cardOfUse(f), []));
    await f.ended(first.request);
    const second = await ask(f, w, TASK, "u2", ["/bin/sh", w.script, "--n2"]);
    await f.ended(second.request);
    expect(await w.ran()).toEqual(["--n1", "--n2"]);
    expect(f.confirms()).toBe(confirms);
  });

  it("allows each task's row of a shared card for its own task with one signature", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const key = await enrolled(f);
    const a = await ask(f, w, "task-a", "a1", ["/bin/sh", w.script, "--a1"]);
    const b = await ask(f, w, "task-b", "b1", ["/bin/bash", w.script, "--b1"]);
    const card = cardOfUse(f);
    expect(
      f
        .up()
        .find((one) => one.id === card)
        ?.actions.map(({ label }) => label),
    ).toContain(SECRETS_WORDS.eachTask);
    const signed = await signRows(f, key, [a.request, b.request], undefined, "task");
    await f.settings.decideRemotely(signed.input(card, []));
    for (const one of [a, b]) await f.ended(one.request);
    const again = [
      await ask(f, w, "task-a", "a2", ["/bin/sh", w.script, "--a2"]),
      await ask(f, w, "task-b", "b2", ["/bin/bash", w.script, "--b2"]),
    ];
    for (const one of again) await f.ended(one.request);
    expect(await w.ran()).toEqual(["--a1", "--a2", "--b1", "--b2"]);
    expect((await held(f)).map(({ task }) => task).sort()).toEqual(["task-a", "task-b"]);
  });

  it("allows nothing when the signature's kind and the pressed answer differ", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const key = await enrolled(f);
    const use = await ask(f, w, TASK, "u1", ["/bin/sh", w.script, "--n1"]);
    const card = cardOfUse(f);
    // A task signature sent with the Only this time pass, a once signature
    // sent as a task yes, and a task yes on a pass the card never offered.
    const task = await signRows(f, key, [use.request], passOf(f, card), "task");
    const once = await signRows(f, key, [use.request], passOf(f, card, "allow-task"));
    const forged = { ...once.input(card, []), allows: "task" as const };
    const unoffered = await signRows(f, key, [use.request], "allow-task:never-offered", "task");
    for (const input of [task.input(card, []), forged, unoffered.input(card, [])])
      expect((await f.settings.decideRemotely(input)).state).toBe("waiting");
    expect(await held(f)).toEqual([]);
    expect(await w.ran()).toEqual([]);
  });

  it("is not offered, and a signed task yes grants nothing, for a secret set to ask every time", async () => {
    const f = fixture();
    await f.put("release-key");
    await askEveryTime(f, "release-key");
    const w = await scriptFolder();
    const key = await enrolled(f);
    const use = await ask(f, w, TASK, "u1", ["/bin/sh", w.script, "--n1"]);
    const card = cardOfUse(f);
    expect(
      f
        .up()
        .find((one) => one.id === card)
        ?.actions.map(({ label }) => label),
    ).toEqual([SECRETS_WORDS.once, SECRETS_WORDS.deny, SECRETS_WORDS.always]);
    const signed = await signRows(f, key, [use.request], passOf(f, card), "task");
    expect((await f.settings.decideRemotely(signed.input(card, []))).state).toBe("waiting");
    expect(await held(f)).toEqual([]);
    expect(await f.state(use.request)).toBe("waiting");
  });
});

// Formal verification, INF-10968's plan, part 3: "a device's task yes grants
// exactly what the computer's own grants, no more". A bounded check on the
// real controller and protected owner: for every case below, one home
// answers the use with its own window's button and another with a device's
// signature for the same button; both must hold the same allowance (task,
// computer, program by real path and digest, each secret's exact record) and
// run the same later uses without a card.
//
// Bound: 2 answers (Allow for this task, Only this time) x 3 ways to run a
// script (/bin/sh with it, /bin/bash with it, the script itself through its
// #! line) x 3 secret sets ({release}, {deploy}, {release, deploy}) x whether
// a saved Ask on release-key leaves the use ineligible: 36 cases, each
// followed by 4 later uses (the same run, another script with the same
// program, another program, another task).
describe("a device's task yes grants exactly what the computer's own grants", () => {
  type Shape = "sh" | "bash" | "direct";
  const SHAPES: Shape[] = ["sh", "bash", "direct"];
  const SETS = [["release-key"], ["deploy-key"], ["release-key", "deploy-key"]];

  const argv = (shape: Shape, script: string, arg: string) =>
    shape === "sh"
      ? ["/bin/sh", script, arg]
      : shape === "bash"
        ? ["/bin/bash", script, arg]
        : [script, arg];

  async function scripts(w: ScriptFolder) {
    const direct = join(w.cwd, "direct.sh");
    await writeFile(direct, `#!/bin/sh\n. "${w.script}"\n`, { mode: 0o755 });
    const other = join(w.cwd, "other.sh");
    await writeFile(other, `#!/bin/sh\n. "${w.script}"\n`, { mode: 0o755 });
    return { direct, other };
  }

  /** One home answering the use one way, then four later uses: what it holds and which ran at once. */
  async function answered(
    how: "computer" | "device",
    answer: "task" | "once",
    shape: Shape,
    refs: string[],
    ineligible: boolean,
  ) {
    const f = fixture();
    await f.put("release-key");
    await f.put("deploy-key");
    if (ineligible) await askEveryTime(f, "release-key");
    const w = await scriptFolder();
    const { direct, other } = await scripts(w);
    const key = await enrolled(f);
    const script = shape === "direct" ? direct : w.script;
    const env = (task: string, id: string, run: string[]) =>
      f.settings.commandFor({ task }).inject({
        id,
        reason: `Upload ${id}`,
        cwd: w.cwd,
        argv: run,
        env: Object.fromEntries(refs.map((ref, i) => [`KEY${i ? i : ""}`, ref])),
      });
    const first = await env(TASK, "first", argv(shape, script, "--first"));
    const card = cardOfUse(f);
    const button = answer === "task" ? SECRETS_WORDS.task : SECRETS_WORDS.once;
    if (how === "computer") {
      const drawn = f.up().find((one) => one.id === card);
      if (drawn?.actions.some(({ label }) => label === button)) await f.click(button, drawn);
    } else {
      // The device signs its answer whatever the card offers; only the home decides.
      const pass =
        answer === "task" ? passOf(f, card, "allow-task") || passOf(f, card) : passOf(f, card);
      const signed = await signRows(f, key, [first.request], pass, answer);
      await f.settings.decideRemotely(signed.input(card, []));
    }
    const allowances = await held(f);
    const later = [
      await env(TASK, "same", argv(shape, script, "--first")),
      await env(TASK, "script", shape === "direct" ? [other, "--x"] : argv(shape, other, "--x")),
      await env(
        TASK,
        "program",
        shape === "bash" ? ["/bin/sh", w.script] : ["/bin/bash", w.script],
      ),
      await env("other-task", "task", argv(shape, script, "--first")),
    ];
    const ranAtOnce = [];
    for (const one of later) ranAtOnce.push(await started(f, one.request));
    // A first use that started may still be running its script on a busy
    // machine; its state is compared once that run has ended, so both homes
    // are read at the same point.
    if ((await f.state(first.request)) === "executing") await f.ended(first.request);
    return { allowances, ranAtOnce, first: await f.state(first.request) };
  }

  const cases = (["task", "once"] as const).flatMap((answer) =>
    SHAPES.flatMap((shape) =>
      SETS.flatMap((refs) =>
        [false, true].map((ineligible) => ({ answer, shape, refs, ineligible })),
      ),
    ),
  );

  it(`holds for every answer, run shape, secret set and eligibility (${cases.length} cases)`, async () => {
    for (const { answer, shape, refs, ineligible } of cases) {
      const label = `${answer} ${shape} ${refs.join("+")}${ineligible ? " asked every time" : ""}`;
      const computer = await answered("computer", answer, shape, refs, ineligible);
      const device = await answered("device", answer, shape, refs, ineligible);
      // Each answer is the other's: the same allowance, and the same later uses run at once.
      expect(device.allowances, label).toEqual(computer.allowances);
      expect(device.ranAtOnce, label).toEqual(computer.ranAtOnce);
      expect(device.first, label).toBe(computer.first);
      // An eligible use's task yes is granted one allowance; Only this time or an ineligible use none.
      const eligible = !ineligible || !refs.includes("release-key");
      expect(computer.allowances.length, label).toBe(answer === "task" && eligible ? 1 : 0);
    }
  }, 1_200_000);
});
