import { sign } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SECRET_CARD_ROWS, SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { decisionMessage, ROWS_DECISION_FORMAT, ROWS_DECISION_TASK } from "./approvals";
import { SECRET_REQUEST_LIFETIME_MS } from "./requests";
import {
  ask,
  boxes,
  cardOfUse,
  DEVICE,
  enrolled,
  fixture,
  passOf,
  scriptFolder,
  signRows,
} from "./settingsTestKit";

// Intent: INF-10968's approved plan, part 1, for the outside request #901
// (approving a series of secret uses asked for the Windows password seven
// times in a row): crew secret uses that wait at the same time join one
// Secrets card with ticked rows, each naming its task; one press asks the
// system once and allows exactly the ticked rows the card listed; an
// unticked row ends refused; Always allow and Allow for each task show only
// when every row offers them; a new ask revises a waiting row in place only
// for the same program and secrets. Its lab: seven tasks asking at once take
// one confirmation (S1), and one task's five different runs all run (S5).
// Custody and the system confirmation are disposable stand-ins that count;
// every program is a real one this computer runs.

describe("crew secret uses that wait together share one card", () => {
  it("seven tasks asking at once take one confirmation, and all seven run (lab S1)", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const asked = [];
    for (let i = 1; i <= 7; i++)
      asked.push(await ask(f, w, `task-${i}`, `u${i}`, ["/bin/sh", w.script, `--n${i}`]));
    expect(asked.map((one) => one.state)).toEqual(Array(7).fill("waiting"));
    const [card] = f.up();
    expect(f.up()).toHaveLength(1);
    expect(card?.title).toBe("Give secrets to 7 programs?");
    // Each row names its task, and the card belongs to no one task.
    for (let i = 1; i <= 7; i++) expect(card?.body).toContain(`Task: Title of task-${i}`);
    expect(card?.taskId).toBeUndefined();
    // Each of those tasks waits on the captain while the card is up (`ListedTasks`).
    expect(f.settings.tasksOnCard(card?.id ?? "")).toEqual(
      Array.from({ length: 7 }, (_, i) => `task-${i + 1}`),
    );
    await f.click(SECRETS_WORDS.once, card, boxes(asked.map((one) => one.request)));
    for (const one of asked) await f.ended(one.request);
    expect(f.confirms()).toBe(1);
    expect(f.reasons).toEqual(["Allow the 7 exact Secrets uses shown in Infinitary once."]);
    expect(await w.ran()).toEqual(["--n1", "--n2", "--n3", "--n4", "--n5", "--n6", "--n7"]);
  });

  it("one task's five different runs asked at once all run after one confirmation (lab S5)", async () => {
    const f = fixture();
    await f.put("release-key");
    await f.put("other-key");
    const w = await scriptFolder();
    // The script run as a program of its own, through its #! line: present on Linux and macOS alike.
    const direct = join(w.cwd, "direct.sh");
    await writeFile(direct, `#!/bin/sh\n. "${w.script}"\n`, { mode: 0o755 });
    const plan: [string[], string][] = [
      [["/bin/sh", w.script], "release-key"],
      [["/bin/bash", w.script], "release-key"],
      [["/bin/sh", w.script], "other-key"],
      [[direct], "release-key"],
      [[direct], "other-key"],
    ];
    const asked = [];
    for (const [i, [program, ref]] of plan.entries())
      asked.push(await ask(f, w, "one-task", `u${i + 1}`, [...program, `--n${i + 1}`], ref));
    expect(await Promise.all(asked.map((one) => f.state(one.request)))).toEqual(
      Array(5).fill("waiting"),
    );
    expect(f.up()).toHaveLength(1);
    // One task asked every row, so the card is that task's.
    expect(f.up()[0]?.taskId).toBe("one-task");
    await f.click(SECRETS_WORDS.once, f.up()[0], boxes(asked.map((one) => one.request)));
    for (const one of asked) await f.ended(one.request);
    expect(f.confirms()).toBe(1);
    expect(await w.ran()).toEqual(["--n1", "--n2", "--n3", "--n4", "--n5"]);
  });

  it("an ask for the same program and secrets revises its row in place; another program joins", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const first = await ask(f, w, "one-task", "a", ["/bin/sh", w.script, "--a"]);
    const again = await ask(f, w, "one-task", "b", ["/bin/sh", w.script, "--b"]);
    expect(await f.state(first.request)).toBe("cancelled");
    expect(f.up()).toHaveLength(1);
    expect(f.up()[0]?.id).toBe(`card-secrets-use-${first.request}`);
    expect(f.up()[0]?.title).not.toContain("programs");
    const other = await ask(f, w, "one-task", "c", ["/bin/bash", w.script, "--c"]);
    expect(await f.state(again.request)).toBe("waiting");
    expect(await f.state(other.request)).toBe("waiting");
    expect(f.up()).toHaveLength(1);
    expect(f.up()[0]?.title).toBe("Give secrets to 2 programs?");
  });

  // A later row's proof is spent at once, never after an earlier row's
  // whole run: each run starts while one confirmation's window is open.
  for (const label of [SECRETS_WORDS.once, SECRETS_WORDS.eachTask])
    it(`${label} starts every ticked row while the oldest row's program still runs`, async () => {
      const f = fixture();
      await f.put("release-key");
      const w = await scriptFolder();
      const release = join(w.cwd, "release");
      const hold = join(w.cwd, "hold.sh");
      await writeFile(hold, `while [ ! -f "${release}" ]; do sleep 0.05; done\n. "${w.script}"\n`);
      // A failed expectation still lets the held program end.
      onTestFinished(() => writeFile(release, ""));
      const a = await ask(f, w, "task-a", "a", ["/bin/sh", hold, "--a"]);
      const b = await ask(f, w, "task-b", "b", ["/bin/bash", w.script, "--b"]);
      const clicked = f.click(label, f.up()[0], boxes([a.request, b.request]));
      await vi.waitFor(async () => expect(await w.ran()).toEqual(["--b"]));
      expect(await f.state(a.request)).toBe("executing");
      await writeFile(release, "");
      await clicked;
      await f.ended(a.request);
      expect(await w.ran()).toEqual(["--a", "--b"]);
      expect(f.confirms()).toBe(1);
    });

  // The goal's "each use keeps every fact it binds": a row whose secret was
  // replaced after the card was drawn fails its recheck before the one
  // confirmation, which then asks for the unchanged rows only.
  it("a ticked row whose secret changed after the card was drawn ends invalidated, and the rest run under one confirmation", async () => {
    const f = fixture();
    await f.put("release-key");
    await f.put("other-key");
    const w = await scriptFolder();
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/sh", w.script, "--b"], "other-key");
    const c = await ask(f, w, "task-c", "c", ["/bin/bash", w.script, "--c"]);
    const card = f.up()[0];
    const other = (await f.settings.view()).entries.find((one) => one.ref === "other-key");
    await f.settings.put({
      ref: "other-key",
      label: "other-key",
      value: "invented-other-key-replaced",
      expectedVersion: other?.version ?? 1,
      expectedRevision: other?.revision ?? null,
      environment: "",
    });
    expect(await f.state(b.request)).toBe("waiting");
    await f.click(SECRETS_WORDS.once, card, boxes([a.request, b.request, c.request]));
    await f.ended(a.request);
    await f.ended(c.request);
    expect(await f.state(b.request)).toBe("invalidated");
    expect(f.reasons).toEqual(["Allow the 2 exact Secrets uses shown in Infinitary once."]);
    expect(await w.ran()).toEqual(["--a", "--c"]);
  });

  it("an unticked row ends refused, and its crewmate hears it", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/sh", w.script, "--b"]);
    const c = await ask(f, w, "task-c", "c", ["/bin/sh", w.script, "--c"]);
    const requests = [a, b, c].map((one) => one.request);
    await f.click(SECRETS_WORDS.once, f.up()[0], boxes(requests, [b.request]));
    for (const one of requests) await f.ended(one);
    expect(f.confirms()).toBe(1);
    expect(await f.state(b.request)).toBe("denied");
    expect(f.heard).toContainEqual({ task: "task-b", state: "denied" });
    expect(await w.ran()).toEqual(["--a", "--c"]);
    expect(f.up()).toEqual([]);
  });

  it("a use that joins after the card was drawn gets nothing from its older offer", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/sh", w.script, "--b"]);
    const shown = f.up()[0];
    const late = await ask(f, w, "task-c", "c", ["/bin/sh", w.script, "--c"]);
    // The older drawing's passes were replaced: its click spends nothing.
    await f.click(SECRETS_WORDS.once, shown, boxes([a.request, b.request]));
    expect(f.confirms()).toBe(0);
    expect(await f.state(late.request)).toBe("waiting");
    const current = f.up()[0];
    expect(current?.body).toContain("Joined while this card waited");
    await f.click(SECRETS_WORDS.once, current, boxes([a.request, b.request, late.request]));
    for (const one of [a, b, late]) await f.ended(one.request);
    expect(f.confirms()).toBe(1);
    expect(await w.ran()).toEqual(["--a", "--b", "--c"]);
  });

  it("Allow for each task gives each row its own task's allowance under one confirmation", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/bash", w.script, "--b"]);
    const card = f.up()[0];
    expect(card?.actions.map((action) => action.label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
      SECRETS_WORDS.always,
      SECRETS_WORDS.eachTask,
    ]);
    await f.click(SECRETS_WORDS.eachTask, card, boxes([a.request, b.request]));
    for (const one of [a, b]) await f.ended(one.request);
    expect(f.confirms()).toBe(1);
    // Each task's later run of its own program needs no card; another task's still asks.
    const againA = await ask(f, w, "task-a", "a2", ["/bin/sh", w.script, "--a2"]);
    const againB = await ask(f, w, "task-b", "b2", ["/bin/bash", w.script, "--b2"]);
    expect([againA.state, againB.state]).toEqual(["executing", "executing"]);
    const crossed = await ask(f, w, "task-a", "a3", ["/bin/bash", w.script, "--a3"]);
    expect(crossed.state).toBe("waiting");
    expect(f.confirms()).toBe(1);
  });

  it("a card leaves out Allow for each task when one row lacks it, here a secret set to ask every time", async () => {
    const f = fixture();
    await f.put("release-key");
    await f.put("other-key");
    const owner = await f.settings.ready();
    if (!owner) throw new Error("Secrets did not open.");
    const proposal = owner.protected.proposeAuthority({
      rules: [{ id: "ask-other", effect: "ask", secret: "other-key" }],
      devices: owner.protected.authority()?.devices ?? [],
    });
    if (!proposal) throw new Error("No proposal.");
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      Date.now() + SECRET_REQUEST_LIFETIME_MS,
      "Save the Ask rule",
    );
    expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
    const w = await scriptFolder();
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/bash", w.script, "--b"], "other-key");
    const card = f.up()[0];
    expect(f.up()).toHaveLength(1);
    expect(card?.actions.map((action) => action.label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
      SECRETS_WORDS.always,
    ]);
    await f.click(SECRETS_WORDS.once, card, boxes([a.request, b.request]));
    for (const one of [a, b]) await f.ended(one.request);
    expect(await w.ran()).toEqual(["--a", "--b"]);
  });

  it("Always allow saves each ticked row's own decision under one confirmation", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/bash", w.script, "--b"]);
    await f.click(SECRETS_WORDS.always, f.up()[0], boxes([a.request, b.request]));
    for (const one of [a, b]) await f.ended(one.request);
    expect(f.confirms()).toBe(1);
    const view = await f.settings.view();
    expect(view.rules.filter((rule) => rule.effect === "allow")).toHaveLength(2);
    // The same runs from another task need no card now.
    const sameA = await ask(f, w, "task-z", "z1", ["/bin/sh", w.script, "--a"]);
    expect(sameA.state).toBe("executing");
  });

  it("Not now refuses every listed row without asking the system", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/sh", w.script, "--b"]);
    await f.click(SECRETS_WORDS.deny, f.up()[0]);
    expect([await f.state(a.request), await f.state(b.request)]).toEqual(["denied", "denied"]);
    expect(f.confirms()).toBe(0);
    expect(f.up()).toEqual([]);
  });

  it("a cancelled row leaves the card, which is drawn again with the others", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/sh", w.script, "--b"]);
    const c = await ask(f, w, "task-c", "c", ["/bin/sh", w.script, "--c"]);
    await f.settings.action({ kind: "cancel-use", request: b.request });
    await vi.waitFor(() => expect(f.up()[0]?.title).toBe("Give secrets to 2 programs?"));
    expect(f.up()[0]?.body).not.toContain("--b");
    // Review request on any row brings that shared card forward.
    const view = await f.settings.action({ kind: "review-use", request: c.request });
    expect(view.offeredCard).toBe(`card-secrets-use-${a.request}`);
  });

  it(`a card lists at most ${SECRET_CARD_ROWS} rows; the next use starts a card that later uses join`, async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    for (let i = 1; i <= SECRET_CARD_ROWS + 2; i++)
      await ask(f, w, `task-${i}`, `u${i}`, ["/bin/sh", w.script, `--n${i}`]);
    expect(f.up().map((card) => card.title)).toEqual([
      `Give secrets to ${SECRET_CARD_ROWS} programs?`,
      "Give secrets to 2 programs?",
    ]);
  });
});

// Formal verification, bounded check (INF-10968's plan, part 1): one press on
// a shared card allows exactly the ticked uses its offer listed. Every case
// up to the bound runs on the real controller: each card size from 2 to
// SHARED_BOUND rows, each subset of ticked rows, and with or without a use
// that joined after the press's drawing.
const SHARED_BOUND = 5;

describe("one confirmation allows exactly the ticked uses its offer listed", () => {
  const cases: { rows: number; ticked: number[]; late: boolean }[] = [];
  for (let rows = 2; rows <= SHARED_BOUND; rows++)
    for (let mask = 0; mask < 2 ** rows; mask++)
      for (const late of [false, true])
        cases.push({
          rows,
          ticked: [...Array(rows).keys()].filter((i) => mask & (2 ** i)),
          late,
        });

  it(`holds for every card of 2 to ${SHARED_BOUND} rows, every ticked subset, with and without a later use (${cases.length} cases)`, async () => {
    for (const { rows, ticked, late } of cases) {
      const f = fixture();
      await f.put("release-key");
      const w = await scriptFolder();
      const listed = [];
      for (let i = 0; i < rows; i++)
        listed.push(
          (await ask(f, w, `task-${i}`, `u${i}`, ["/bin/sh", w.script, `--n${i}`])).request,
        );
      const drawn = f.up()[0];
      const answers = boxes(
        listed,
        listed.filter((_, i) => !ticked.includes(i)),
      );
      const joined = late
        ? (await ask(f, w, "task-late", "late", ["/bin/sh", w.script, "--late"])).request
        : undefined;
      await f.click(SECRETS_WORDS.once, drawn, answers);
      const label = `${rows} rows, ticked [${ticked}], ${late ? "a use joined later" : "no later use"}`;
      if (late || ticked.length === 0) {
        // The older drawing's offer, or a press with no row ticked, allows nothing.
        expect(f.confirms(), label).toBe(0);
        for (const request of [...listed, ...(joined ? [joined] : [])])
          expect(await f.state(request), label).toBe("waiting");
        expect(await w.ran(), label).toEqual([]);
        continue;
      }
      for (const request of listed) await f.ended(request);
      expect(f.confirms(), label).toBe(1);
      expect(await w.ran(), label).toEqual(ticked.map((i) => `--n${i}`).sort());
      for (const [i, request] of listed.entries())
        expect(await f.state(request), label).toBe(ticked.includes(i) ? "completed" : "denied");
    }
  }, 600_000);
});

// INF-10968's approved plan, part 2, for the same outside request #901: an
// approving phone, Mac or Windows PC answers a shared card with one signature
// over its ticked rows (`infinitary-secrets-decision/2`), beside the rows it
// read unticked. The home allows the list only when both lists together name
// exactly the rows the card shows, rechecks each signed row, and spends every
// nonce or none (docs/secrets.md, "Remote decisions"). The device is a real
// P-256 key enrolled through the card's own Confirm.
describe("an approving device answers a shared card with one signature", () => {
  it("runs every signed row and refuses the unticked one, asking this computer nothing", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const key = await enrolled(f);
    const asked = [];
    for (let i = 1; i <= 7; i++)
      asked.push(await ask(f, w, `task-${i}`, `u${i}`, ["/bin/sh", w.script, `--n${i}`]));
    const requests = asked.map((one) => one.request);
    const card = cardOfUse(f);
    const confirms = f.confirms();
    const signed = await signRows(f, key, requests.slice(0, 6));
    expect(signed.approvals.formats).toEqual([ROWS_DECISION_FORMAT, ROWS_DECISION_TASK]);
    expect(new Set(signed.approvals.waiting.map((one) => one.card))).toEqual(new Set([card]));
    const answer = await f.settings.decideRemotely(signed.input(card, requests.slice(6)));
    expect(["executing", "completed"]).toContain(answer.state);
    for (const request of requests) await f.ended(request);
    expect(f.confirms()).toBe(confirms);
    expect(await w.ran()).toEqual(["--n1", "--n2", "--n3", "--n4", "--n5", "--n6"]);
    const { history } = await f.settings.view();
    const ends = requests.map((request) => {
      const item = history.find((one) => one.request === request);
      return [item?.state, item?.approval ?? null, item?.device ?? null];
    });
    expect(ends).toEqual([
      ...Array(6).fill(["completed", "remote", DEVICE]),
      ["denied", null, null],
    ]);
    expect(f.heard).toContainEqual({ task: "task-7", state: "denied" });
    expect(f.up().filter((one) => one.id.startsWith("card-secrets-use-"))).toEqual([]);
  });

  // The reviewer's finding on part 2: a row that joined after the drawing the
  // person pressed had no box in the press, so the device signed it as ticked.
  it("allows nothing when a row joined after the drawing the press was on", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const key = await enrolled(f);
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/sh", w.script, "--b"]);
    const card = cardOfUse(f);
    const pressed = passOf(f, card);
    const c = await ask(f, w, "task-c", "c", ["/bin/sh", w.script, "--c"]);
    expect(cardOfUse(f)).toBe(card);
    const signed = await signRows(f, key, [a.request, b.request, c.request], pressed);
    expect((await f.settings.decideRemotely(signed.input(card, []))).state).toBe("waiting");
    expect(await Promise.all([a, b, c].map((one) => f.state(one.request)))).toEqual([
      "waiting",
      "waiting",
      "waiting",
    ]);
    expect(await w.ran()).toEqual([]);
  });

  it("allows nothing when the two lists do not name exactly the rows the card shows", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const key = await enrolled(f);
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/sh", w.script, "--b"]);
    const c = await ask(f, w, "task-c", "c", ["/bin/sh", w.script, "--c"]);
    const card = cardOfUse(f);
    const signed = await signRows(f, key, [a.request, b.request]);
    for (const refused of [[], [c.request, c.request], [c.request, "another-request"], [a.request]])
      expect((await f.settings.decideRemotely(signed.input(card, refused))).state).toBe("waiting");
    expect(
      (await f.settings.decideRemotely(signed.input("card-secrets-use-another", [c.request])))
        .state,
    ).toBe("waiting");
    expect(await Promise.all([a, b, c].map((one) => f.state(one.request)))).toEqual([
      "waiting",
      "waiting",
      "waiting",
    ]);
    expect(await w.ran()).toEqual([]);
    // Nothing was spent: the same signature with the card's whole list still allows its rows.
    await f.settings.decideRemotely(signed.input(card, [c.request]));
    for (const one of [a, b, c]) await f.ended(one.request);
    expect(await w.ran()).toEqual(["--a", "--b"]);
  });

  it("allows nothing when a signed row's secret changed after the device read it", async () => {
    const f = fixture();
    await f.put("release-key");
    await f.put("other-key");
    const w = await scriptFolder();
    const key = await enrolled(f);
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/sh", w.script, "--b"], "other-key");
    const card = cardOfUse(f);
    const signed = await signRows(f, key, [a.request, b.request]);
    const other = (await f.settings.view()).entries.find((one) => one.ref === "other-key");
    await f.settings.put({
      ref: "other-key",
      label: "other-key",
      value: "invented-other-key-replaced",
      expectedVersion: other?.version ?? 1,
      expectedRevision: other?.revision ?? null,
      environment: "",
    });
    await f.settings.decideRemotely(signed.input(card, []));
    expect(await f.state(a.request)).toBe("waiting");
    expect(await f.state(b.request)).toBe("invalidated");
    expect(await w.ran()).toEqual([]);
  });

  it("still allows one row of a shared card from a device that signs one use at a time", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await scriptFolder();
    const key = await enrolled(f);
    const a = await ask(f, w, "task-a", "a", ["/bin/sh", w.script, "--a"]);
    const b = await ask(f, w, "task-b", "b", ["/bin/sh", w.script, "--b"]);
    const approvals = await f.settings.approvals(DEVICE);
    const row = approvals.waiting.find((one) => one.request === a.request);
    if (!row?.nonce || !approvals.home || !approvals.device) throw new Error("No challenge.");
    const signature = sign(
      "sha256",
      Buffer.from(
        decisionMessage({
          home: approvals.home,
          device: DEVICE,
          generation: approvals.device.generation,
          request: row.request,
          digest: row.digest,
          nonce: row.nonce,
          expires: row.expires,
        }),
      ),
      key,
    ).toString("base64");
    await f.settings.decideRemotely({
      kind: "allow",
      device: DEVICE,
      generation: approvals.device.generation,
      request: a.request,
      nonce: row.nonce,
      signature,
    });
    await f.ended(a.request);
    expect(await w.ran()).toEqual(["--a"]);
    expect(await f.state(b.request)).toBe("waiting");
    expect(f.up().filter((one) => one.id.startsWith("card-secrets-use-"))).toHaveLength(1);
  });
});
