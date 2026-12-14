import { constants, createPublicKey, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { chmodSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostEnv } from "@core/hostEnv";
import { approvalCode, ROWS_DECISION_TASK } from "@core/secrets/approvals";
import { SecretBrings } from "@core/secrets/bring";
import { SECRET_APPROVER_FROM_CONTROLLER, SIGNED_SECRET_REMOVALS } from "@core/secrets/fromAWindow";
import { httpSecretBroker } from "@core/secrets/httpBroker";
import { ProtectedSecrets } from "@core/secrets/protected";
import { SecretsSettings } from "@core/secrets/settings";
import type { Card } from "@shared/cards";
import {
  type SecretBringAnswer,
  type SecretBringInput,
  secretBringRows,
} from "@shared/secretBring";
import {
  SECRET_DEVICE_WORDS,
  SECRET_MAC_WORDS,
  SECRET_PC_WORDS,
  SECRET_ROWS_WORDS,
  SECRETS_WORDS,
  type SecretApprovals,
  type SecretEntryInput,
  secretRowField,
} from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../../core/askedFromAView";
import { createWindowsHelloSigner, type WindowsHelloApi } from "../host/windowsHelloKey";
import { MacApprover } from "./macApprover";

// Intent: INF-4207 piece 6, decision 8: "Another Mac approving secret uses with
// its own Touch ID: yes, set up once on the home, like a phone". The captain's
// checks: "an approval from a second Mac, a refusal for a Mac never set up".
// The home's Secrets are the real owner and the Mac's approver the real one,
// joined as the view's link joins them (every request asked as that paired
// view); both custodies and both confirmations are stand-ins, so no Keychain
// or Touch ID is reached. INF-7282's approved plan, part 2: "MacApprover does
// the same for another Mac's window" for a bring that hands a kept key to its
// program, which runs here as a real /bin/sh program. INF-9917, grown from
// outside report #347 ("on the phone without naming which device"): where the
// home cannot confirm the person, a window names the devices that can allow
// and never sends the person to the home or to a setup the home refuses.
// INF-10078's approved plan, part windows-hello-approver: a Windows PC that
// controls the first mate approves as a Mac does, with a key Windows Hello
// holds and signs with only after Windows Hello; a PC without Windows Hello
// keeps no key and its row on the home says to set Windows Hello up.
const TOKEN = "ya29.invented-mac-approver-token";
const INPUT = {
  ref: "calendar",
  label: "Planning calendar",
  value: TOKEN,
  expectedVersion: 0,
  expectedRevision: null,
  environment: "Personal",
} satisfies SecretEntryInput;
type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;
/** The paired Mac's id on the home: what the connection names for its requests. */
const PAIRED = "studio-mac";

function world() {
  const cards: Raised[] = [];
  const sent: string[] = [];
  let homeConfirms = 0;
  let homeCanConfirm = true;
  const settings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir: scratchDir("mac-approver-home-"),
        custody: disposableCustody(),
        initialize,
        environment: () => ({}),
        authentication: {
          available: async () => homeCanConfirm,
          confirm: async () => {
            homeConfirms += 1;
            return homeCanConfirm;
          },
        },
      }),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
    keyBrings: (nonce) => brings.keyBrings(nonce),
    // The paired Mac's window controls the home; the phone does not.
    controller: (device) => device === PAIRED,
    homeName: () => "MacBook Pro",
  });
  const brings: SecretBrings = new SecretBrings({
    owner: async (initialize) => (await settings.ready(initialize))?.protected,
    offered: true,
    environment: () => hostEnv(),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
    brought: () => {},
  });
  settings.registerBroker(
    httpSecretBroker({
      id: "calendar",
      label: "Google Calendar",
      resolve: () => ({
        url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
        method: "GET",
        credentials: {
          token: {
            ref: "calendar",
            delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
          },
        },
        operation: "Read planning calendar",
        read: true,
        result: "Calendar events to the integration owner",
      }),
      send: async (_url, init) => {
        sent.push(new Headers(init.headers).get("authorization") ?? "");
        return new Response("{}", { headers: { "content-type": "application/json" } });
      },
    }),
  );
  /** What the view's link does: each request reaches the home as this paired Mac's. */
  const invoke = async (channel: string, args: unknown[]): Promise<unknown> =>
    asAView(
      () => {
        const [input] = args as [never];
        if (channel === "inf:secrets:approvals")
          return settings.approvals((input as { device: string }).device);
        if (channel === "inf:secrets:enroll") return settings.enroll(input);
        if (channel === "inf:secrets:decide") return settings.decideRemotely(input);
        if (channel === "inf:secrets:bring") return brings.bringInto(input);
        throw new Error(`Not a Secrets request: ${channel}`);
      },
      { view: PAIRED },
    );
  const macCustody = disposableCustody();
  let touchId = true;
  let macConfirms = 0;
  const approver = (able = true, custody = macCustody, reach = invoke) =>
    new MacApprover({
      host: () =>
        able
          ? {
              custody,
              authentication: {
                available: async () => true,
                confirm: async () => {
                  macConfirms += 1;
                  return touchId;
                },
              },
            }
          : undefined,
      label: () => "Studio Mac",
      home: () => "MacBook Pro",
      invoke: (channel, args) => reach(channel, args),
    });
  const pass = (label: string, card = cards.at(-1)) => {
    const action = card?.actions.find((one) => one.label === label);
    if (!action) throw new Error("No action with that label.");
    return { card: card?.id ?? "", action: action.id };
  };
  const ask = async () => {
    const receipt = await settings.broker({
      id: `read-${cards.length}`,
      reason: "Read my next planning meeting",
      broker: "calendar",
      input: { calendar: "primary" },
    });
    expect(receipt.state).toBe("waiting");
    return receipt;
  };
  const state = async (request: string) =>
    (await settings.view()).uses.find((one) => one.request === request)?.state;
  /** A bring whose program needs the kept calendar token as its unlock key; it notes when it ran. */
  const keyBring = async () => {
    const folder = realpathSync(scratchDir("mac-approver-bring-"));
    const program = join(folder, "export-json");
    writeFileSync(
      program,
      `#!/bin/sh\ntouch ran\n[ "$VAULT_SESSION" = '${TOKEN}' ] || exit 4\nprintf '{"login":"vault-invented-login"}'\n`,
    );
    chmodSync(program, 0o755);
    const started = await brings.commandFor("task-a").bring({
      id: `key-bring-${cards.length}`,
      reason: "Move the staging login out of the vault",
      from: {
        tool: "Test vault",
        source: { run: [program], folder },
        reads: "json",
        secrets: [{ name: "login" }],
        uses: { VAULT_SESSION: "calendar" },
      },
    });
    expect(started.state).toBe("waiting");
    const card = cards.at(-1);
    const offer = card && secretBringRows({ ...card, author: "host" });
    if (!offer) throw new Error("The card offers no rows.");
    return { card, pass: offer.pass, ran: () => existsSync(join(folder, "ran")) };
  };
  /** Bring into Secrets in that Mac's window, as its view backend sends it. */
  const pressBring = async (
    mac: MacApprover,
    input: SecretBringInput,
  ): Promise<SecretBringAnswer> => {
    const signed = await mac.bring(input);
    if ("answer" in signed) return signed.answer;
    return (await invoke("inf:secrets:bring", [signed.input])) as SecretBringAnswer;
  };
  return {
    settings,
    cards,
    sent,
    invoke,
    approver,
    pass,
    ask,
    state,
    keyBring,
    pressBring,
    macCustody,
    homeConfirms: () => homeConfirms,
    macConfirms: () => macConfirms,
    touchId: (value: boolean) => {
      touchId = value;
    },
    homeCanConfirm: (value: boolean) => {
      homeCanConfirm = value;
    },
  };
}

/** The captain turns on the Mac's switch on the home, the Mac offers its key, and the captain confirms there. */
async function setUp(w: ReturnType<typeof world>, mac: MacApprover, label = "Studio Mac") {
  await w.settings.action({ kind: "ask-phone", paired: PAIRED });
  await mac.refresh();
  const card = w.cards.at(-1);
  expect(card?.title).toBe(SECRET_DEVICE_WORDS.enrollTitle(label));
  const effect = card?.actions.find((one) => one.label === SECRET_DEVICE_WORDS.confirm)?.effect;
  if (effect?.kind !== "host" || !effect.arg) throw new Error("No confirm action.");
  return { card, confirm: () => w.settings.decide(effect.arg as string) };
}

/**
 * A task's run of one script that reads the kept calendar token, as a crew's
 * series runs it: each run notes its argument in `ran`.
 */
async function taskRuns(w: ReturnType<typeof world>, task = "release-task") {
  const cwd = realpathSync(scratchDir("approver-task-"));
  const script = join(cwd, "release.sh");
  writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "$1" >> ran\n`);
  const run = (n: number) =>
    w.settings.commandFor({ task }).inject({
      id: `${task}-${n}`,
      reason: "Run the release step",
      cwd,
      argv: ["/bin/sh", script, `--n${n}`],
      env: { SERVICE_TOKEN: "calendar" },
    });
  const ran = () =>
    existsSync(join(cwd, "ran")) ? readFileSync(join(cwd, "ran"), "utf8").trim().split("\n") : [];
  return { run, ran };
}

/** Whether a use ran without waiting on a card. */
const runs = async (w: ReturnType<typeof world>, request: string) =>
  ["executing", "completed"].includes((await w.state(request)) ?? "");

describe("a Mac that approves Secrets uses for another computer", () => {
  it("is set up once on the home by comparing codes, then allows one use with its own confirmation", async () => {
    const w = world();
    await w.settings.put(INPUT);
    const mac = w.approver();
    const { card, confirm } = await setUp(w, mac);
    // The code the Mac shows comes from the key it keeps; the home's card shows the key it received.
    const held = JSON.parse(w.macCustody.slots.get("root")?.toString("utf8") ?? "{}") as {
      publicKey: string;
    };
    const code = approvalCode(held.publicKey);
    expect(card?.body).toContain(code);
    const [shown] = mac.shown([card]) as [Raised];
    expect(shown.body).toContain(SECRET_MAC_WORDS.code(code));
    await confirm();
    expect((await w.settings.view()).devices).toMatchObject([{ label: "Studio Mac" }]);

    const receipt = await w.ask();
    // Set up, its window offers Allow once and Don't allow, as a phone does; a lasting allowance stays the home's.
    await mac.refresh();
    const [useShown] = mac.shown([w.cards.at(-1)]) as [Raised];
    expect(useShown.actions.map((action) => action.label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
    ]);
    expect(useShown.body).toContain(SECRET_MAC_WORDS.saveOnHome("MacBook Pro"));
    expect(useShown.body).not.toContain(SECRET_MAC_WORDS.notSetUp("MacBook Pro"));
    const homeConfirms = w.homeConfirms();
    const allow = w.pass(SECRETS_WORDS.once);
    expect(await mac.act(allow.card, allow.action)).toEqual({});
    expect(w.macConfirms()).toBe(1);
    expect(w.homeConfirms()).toBe(homeConfirms);
    await vi.waitFor(async () => expect(await w.state(receipt.request)).toBe("completed"));
    expect(w.sent).toEqual([`Bearer ${TOKEN}`]);
    expect(
      (await w.settings.view()).history.find((one) => one.request === receipt.request),
    ).toMatchObject({ approval: "remote" });

    const next = await w.ask();
    w.touchId(false);
    const again = w.pass(SECRETS_WORDS.once);
    expect(await mac.act(again.card, again.action)).toEqual({
      refusal: SECRET_MAC_WORDS.notConfirmed,
    });
    expect(await w.state(next.request)).toBe("waiting");
    // A lasting allowance is the home's to give; a refusal needs no key and goes there as pressed.
    const always = w.pass(SECRETS_WORDS.short);
    expect(await mac.act(always.card, always.action)).toEqual({
      refusal: SECRET_MAC_WORDS.saveOnHome("MacBook Pro"),
    });
    const deny = w.pass(SECRETS_WORDS.deny);
    expect(await mac.act(deny.card, deny.action)).toBeUndefined();
    expect(w.sent).toHaveLength(1);
  });

  // INF-10968's approved plan, part 2, for outside request #901 (a series of
  // secret uses asked for the system password once per use): one press in a
  // Mac window signs every row of a shared card it read ticked in one list,
  // under one Touch ID, and the home refuses the row it read unticked; a home
  // whose build lists no `infinitary-secrets-decision/2` (an older one) gets
  // one row per press, oldest ticked row first, as before.
  const sharedCard = async (w: ReturnType<typeof world>, round = 1) => {
    const cwd = realpathSync(scratchDir("mac-approver-rows-"));
    const crew = (task: string) =>
      w.settings.commandFor({ task }).inject({
        id: `check-${task}-${round}`,
        reason: "Check the planning key",
        cwd,
        argv: ["/bin/sh", "-c", "exit 0", task],
        env: { SERVICE_TOKEN: "calendar" },
      });
    const rows = [await crew("task-a"), await crew("task-b"), await crew("task-c")];
    const card = w.cards.at(-1);
    expect(card?.title).toBe("Give secrets to 3 programs?");
    const boxes = (unticked: string[]) => ({
      answers: rows.map(({ request }) => ({
        name: secretRowField(request),
        values: unticked.includes(request) ? [] : ["allow"],
        changed: unticked.includes(request),
      })),
    });
    return { rows, card, boxes };
  };

  it("signs a shared card's ticked rows in one list with one confirmation, and the home refuses the unticked one", async () => {
    const w = world();
    await w.settings.put(INPUT);
    const mac = w.approver();
    await (await setUp(w, mac)).confirm();
    const { rows, card, boxes } = await sharedCard(w);
    const [a, b, c] = rows.map(({ request }) => request) as [string, string, string];
    await mac.refresh();
    const homeConfirms = w.homeConfirms();
    const allow = w.pass(SECRETS_WORDS.once, card);
    expect(await mac.act(allow.card, allow.action, boxes([a]))).toEqual({});
    expect(w.macConfirms()).toBe(1);
    expect(w.homeConfirms()).toBe(homeConfirms);
    await vi.waitFor(async () => expect(await w.state(b)).toBe("completed"));
    await vi.waitFor(async () => expect(await w.state(c)).toBe("completed"));
    const { history } = await w.settings.view();
    expect(history.find((one) => one.request === a)?.state).toBe("denied");
    expect(
      [b, c].map((request) => history.find((one) => one.request === request)?.approval),
    ).toEqual(["remote", "remote"]);
    // A press that ticks no row signs nothing.
    const { rows: more, card: next, boxes: unticked } = await sharedCard(w, 2);
    await mac.refresh();
    const none = w.pass(SECRETS_WORDS.once, next);
    expect(
      await mac.act(none.card, none.action, unticked(more.map(({ request }) => request))),
    ).toEqual({
      refusal: SECRET_ROWS_WORDS.noneTicked,
    });
    expect(w.macConfirms()).toBe(1);
  });

  it("signs one row per press, oldest ticked first, for a home that reads one use per signature", async () => {
    const w = world();
    await w.settings.put(INPUT);
    const older = async (channel: string, args: unknown[]) => {
      const answer = await w.invoke(channel, args);
      if (channel !== "inf:secrets:approvals") return answer;
      const { formats: _, ...rest } = answer as SecretApprovals;
      return rest;
    };
    const mac = w.approver(true, w.macCustody, older);
    await (await setUp(w, mac)).confirm();
    const { rows, card, boxes } = await sharedCard(w);
    const [a, b, c] = rows.map(({ request }) => request) as [string, string, string];
    await mac.refresh();
    const allow = w.pass(SECRETS_WORDS.once, card);
    expect(await mac.act(allow.card, allow.action, boxes([a]))).toEqual({});
    await vi.waitFor(async () => expect(await w.state(b)).toBe("completed"));
    expect(await w.state(a)).toBe("waiting");
    expect(await w.state(c)).toBe("waiting");
    const again = w.pass(SECRETS_WORDS.once);
    expect(await mac.act(again.card, again.action, boxes([a]))).toEqual({});
    await vi.waitFor(async () => expect(await w.state(c)).toBe("completed"));
    expect(await w.state(a)).toBe("waiting");
    expect(w.macConfirms()).toBe(2);
  });

  // INF-10968's approved plan, part 3, for outside request #901 (a series of
  // secret uses asked for the Windows password seven times in a row): a Mac
  // window offers Allow for this task beside Only this time for a task's ask
  // no saved rule covers, and signs it once; the home then runs the task's
  // later runs of that script with no card. Always allow stays the home's.
  it("allows a task's series of seven runs of one script with one press and one confirmation", async () => {
    const w = world();
    await w.settings.put(INPUT);
    const mac = w.approver();
    await (await setUp(w, mac)).confirm();
    const { run, ran } = await taskRuns(w);
    const first = await run(1);
    expect(first.state).toBe("waiting");
    await mac.refresh();
    const card = w.cards.at(-1);
    const [shown] = mac.shown([card]) as [Raised];
    expect(shown.actions.map((action) => action.label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
      SECRETS_WORDS.task,
    ]);
    expect(shown.body).toContain(SECRET_MAC_WORDS.saveOnHomeTask("MacBook Pro"));
    const always = w.pass(SECRETS_WORDS.always, card);
    expect(await mac.act(always.card, always.action)).toEqual({
      refusal: SECRET_MAC_WORDS.saveOnHomeTask("MacBook Pro"),
    });
    const homeConfirms = w.homeConfirms();
    const allow = w.pass(SECRETS_WORDS.task, card);
    expect(await mac.act(allow.card, allow.action)).toEqual({});
    expect(w.macConfirms()).toBe(1);
    await vi.waitFor(async () => expect(await w.state(first.request)).toBe("completed"));
    for (let n = 2; n <= 7; n++) {
      const later = await run(n);
      expect(await runs(w, later.request)).toBe(true);
      await vi.waitFor(async () => expect(await w.state(later.request)).toBe("completed"));
    }
    expect(ran()).toEqual(["--n1", "--n2", "--n3", "--n4", "--n5", "--n6", "--n7"]);
    expect(w.macConfirms()).toBe(1);
    expect(w.homeConfirms()).toBe(homeConfirms);
    expect((await w.settings.view()).allowances?.map(({ secrets }) => secrets)).toEqual([
      ["calendar"],
    ]);
    // Another task's run of the same script still asks.
    const other = await taskRuns(w, "other-task");
    expect((await other.run(1)).state).toBe("waiting");
  });

  it("keeps Allow for this task on a home that reads no task decision", async () => {
    const w = world();
    await w.settings.put(INPUT);
    const older = async (channel: string, args: unknown[]) => {
      const answer = await w.invoke(channel, args);
      if (channel !== "inf:secrets:approvals") return answer;
      const read = answer as SecretApprovals;
      return { ...read, formats: read.formats?.filter((one) => one !== ROWS_DECISION_TASK) };
    };
    const mac = w.approver(true, w.macCustody, older);
    await (await setUp(w, mac)).confirm();
    const { run } = await taskRuns(w);
    const first = await run(1);
    await mac.refresh();
    const card = w.cards.at(-1);
    const [shown] = mac.shown([card]) as [Raised];
    expect(shown.actions.map((action) => action.label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
    ]);
    expect(shown.body).toContain(SECRET_MAC_WORDS.saveOnHome("MacBook Pro"));
    const allow = w.pass(SECRETS_WORDS.task, card);
    expect(await mac.act(allow.card, allow.action)).toEqual({
      refusal: SECRET_MAC_WORDS.saveOnHome("MacBook Pro"),
    });
    expect(w.macConfirms()).toBe(0);
    expect(await w.state(first.request)).toBe("waiting");
  });

  it("refuses an Allow on a Mac never set up, and the home does not take that press as its own", async () => {
    const w = world();
    await w.settings.put(INPUT);
    const receipt = await w.ask();
    const allow = w.pass(SECRETS_WORDS.once);
    const refused = { refusal: SECRET_MAC_WORDS.notSetUp("MacBook Pro") };
    // A Mac that keeps a key the home never confirmed, and one that cannot keep a key at all.
    const unconfirmed = w.approver();
    await w.settings.action({ kind: "ask-phone", paired: PAIRED });
    await unconfirmed.refresh();
    const use = w.cards.find((one) => one.id === allow.card);
    const [shown] = unconfirmed.shown([use]) as [Raised];
    expect(shown.actions.map((action) => action.label)).toEqual([SECRETS_WORDS.deny]);
    expect(shown.body).toContain(SECRET_MAC_WORDS.notSetUp("MacBook Pro"));
    expect(await unconfirmed.act(allow.card, allow.action)).toEqual(refused);
    // A window that can keep no key, as on Linux, says where to answer instead of a switch it lacks.
    const unable = w.approver(false);
    const [unableShown] = unable.shown([use]) as [Raised];
    expect(unableShown.actions.map((action) => action.label)).toEqual([SECRETS_WORDS.deny]);
    expect(unableShown.body).toContain(SECRET_MAC_WORDS.cannotApprove("MacBook Pro"));
    expect(unableShown.body).not.toContain(SECRET_MAC_WORDS.notSetUp("MacBook Pro"));
    expect(await unable.act(allow.card, allow.action)).toEqual({
      refusal: SECRET_MAC_WORDS.cannotApprove("MacBook Pro"),
    });
    expect(w.macConfirms()).toBe(0);

    // The same press reaching the home from that Mac's window is left unspent.
    const homeConfirms = w.homeConfirms();
    await asAView(() => w.settings.decide(allow.action), { view: PAIRED });
    expect(w.homeConfirms()).toBe(homeConfirms);
    expect(await w.state(receipt.request)).toBe("waiting");
    expect(w.sent).toEqual([]);
    await w.settings.decide(w.pass(SECRETS_WORDS.once, use).action);
    await vi.waitFor(async () => expect(await w.state(receipt.request)).toBe("completed"));
    expect(w.sent).toEqual([`Bearer ${TOKEN}`]);
  });

  it("names the devices that can allow where the home cannot confirm, and never the home", async () => {
    const w = world();
    await w.settings.put(INPUT);
    const linux = w.approver(false);
    const otherMac = w.approver(true, disposableCustody());
    const notes = [
      SECRET_MAC_WORDS.notSetUp("MacBook Pro"),
      SECRET_MAC_WORDS.cannotApprove("MacBook Pro"),
      SECRET_MAC_WORDS.saveOnHome("MacBook Pro"),
    ];
    // No device can allow: the home's card already says so, and no window adds a line.
    await w.ask();
    const early = w.cards.at(-1);
    w.homeCanConfirm(false);
    for (const window of [linux, otherMac]) {
      await window.refresh();
      const [shown] = window.shown([early]) as [Raised];
      for (const note of notes) expect(shown.body).not.toContain(note);
    }

    w.homeCanConfirm(true);
    const studio = w.approver();
    await (await setUp(w, studio)).confirm();
    w.homeCanConfirm(false);
    const receipt = await w.ask();
    const use = w.cards.at(-1);
    expect(use?.body).toContain("allow from Studio Mac.");
    const named = "MacBook Pro cannot confirm it is you, so allow this use on Studio Mac.";
    for (const window of [linux, otherMac]) {
      await window.refresh();
      const [shown] = window.shown([use]) as [Raised];
      expect(shown.actions.map((action) => action.label)).toEqual([SECRETS_WORDS.deny]);
      expect(shown.body).toContain(named);
      for (const note of notes) expect(shown.body).not.toContain(note);
    }
    const allow = w.pass(SECRETS_WORDS.once);
    expect(await linux.act(allow.card, allow.action)).toEqual({ refusal: named });
    expect(await otherMac.act(allow.card, allow.action)).toEqual({ refusal: named });

    // The approving Mac allows once; the home saves no decision, so its window adds no line.
    await studio.refresh();
    const [studioShown] = studio.shown([use]) as [Raised];
    expect(studioShown.actions.map((action) => action.label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
    ]);
    for (const note of notes) expect(studioShown.body).not.toContain(note);
    expect(await studio.act(allow.card, allow.action)).toEqual({});
    await vi.waitFor(async () => expect(await w.state(receipt.request)).toBe("completed"));
  });

  it("brings with a kept key on its own confirmation, and a Mac not set up sends nothing", async () => {
    const w = world();
    await w.settings.put(INPUT);
    const unset = await w.keyBring();
    const notSetUp = w.approver();
    // As the phone's card does, the card itself says where to approve before anyone presses Bring.
    await notSetUp.refresh();
    const [unsetShown] = notSetUp.shown([unset.card]) as [Raised];
    expect(unsetShown.body).toContain(SECRET_MAC_WORDS.notSetUp("MacBook Pro"));
    const unable = w.approver(false);
    await unable.refresh();
    const [unableShown] = unable.shown([unset.card]) as [Raised];
    expect(unableShown.body).toContain(SECRET_MAC_WORDS.cannotApprove("MacBook Pro"));
    expect(await w.pressBring(notSetUp, { pass: unset.pass, picked: ["s1"] })).toEqual({
      brought: false,
      words: SECRET_MAC_WORDS.notSetUp("MacBook Pro"),
    });
    expect(await w.pressBring(w.approver(false), { pass: unset.pass, picked: ["s1"] })).toEqual({
      brought: false,
      words: SECRET_MAC_WORDS.cannotApprove("MacBook Pro"),
    });
    expect(unset.ran()).toBe(false);
    expect(w.macConfirms()).toBe(0);

    // Enrolling saves new approval devices, which ends a run prepared before it; the next bring is prepared after.
    const mac = w.approver();
    const { confirm } = await setUp(w, mac);
    await confirm();
    const homeConfirms = w.homeConfirms();
    const enrolled = await w.keyBring();
    await mac.refresh();
    expect(mac.shown([enrolled.card])).toEqual([enrolled.card]);
    expect(await w.pressBring(mac, { pass: enrolled.pass, picked: ["s1"] })).toEqual({
      brought: true,
    });
    expect(w.macConfirms()).toBe(1);
    expect(w.homeConfirms()).toBe(homeConfirms);
    expect(enrolled.ran()).toBe(true);
    expect((await w.settings.view()).entries.map((entry) => entry.label)).toContain("login");

    // A Touch ID the Mac did not get gives no key and sends nothing.
    const next = await w.keyBring();
    w.touchId(false);
    expect(await w.pressBring(mac, { pass: next.pass, picked: ["s1"] })).toEqual({
      brought: false,
      words: SECRET_MAC_WORDS.notConfirmed,
    });
    expect(next.ran()).toBe(false);
    expect(w.homeConfirms()).toBe(homeConfirms);
  });
});

/**
 * Windows Hello as the PC's approver meets it: it holds a real RSA-2048 key
 * per name and signs RSASSA-PKCS1-v1_5 over SHA-256, as `KeyCredential`
 * does, only when the person's stand-in confirmation passes.
 */
function windowsHello() {
  const keys = new Map<string, KeyObject>();
  const state = {
    supported: true,
    confirms: true,
    creates: 0,
    presses: 0,
    signs: 0,
    /** What showing Windows Hello's own dialog does to the window asking, such as taking its focus. */
    shown: () => {},
  };
  const spki = (key: KeyObject) =>
    createPublicKey(key).export({ format: "der", type: "spki" }) as Buffer;
  const api: WindowsHelloApi = {
    supported: async () => state.supported,
    open: async (name) => {
      const key = keys.get(name);
      return key ? { status: 0, publicKey: spki(key) } : { status: 2 };
    },
    create: async (name) => {
      state.creates += 1;
      state.shown();
      if (!state.confirms) return { status: 3 };
      const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      keys.set(name, privateKey);
      return { status: 0, publicKey: spki(privateKey) };
    },
    sign: async (name, data) => {
      state.presses += 1;
      const key = keys.get(name);
      if (!key) return { status: 2 };
      if (!state.confirms) return { status: 3 };
      state.signs += 1;
      return {
        status: 0,
        signature: sign("sha256", data, { key, padding: constants.RSA_PKCS1_PADDING }),
      };
    },
  };
  return { api, state, keys };
}

describe("a Windows PC that approves Secrets uses for another computer", () => {
  const PC = "Studio PC";
  const NAME = "Infinitary Secret Approvals";
  /** The PC's window, reaching the home as the view's link does, with signed removals listed. */
  const pcApprover = (w: ReturnType<typeof world>, hello: WindowsHelloApi) => {
    const custody = disposableCustody();
    const approver = new MacApprover({
      host: () => ({ signer: createWindowsHelloSigner(hello, custody, NAME) }),
      label: () => PC,
      home: () => "MacBook Pro",
      invoke: (channel, args) =>
        channel === "inf:secrets:view" || channel === "inf:secrets:action"
          ? asAView(
              () =>
                channel === "inf:secrets:view"
                  ? w.settings.view()
                  : w.settings.action(args[0] as never),
              { view: PAIRED, changes: [SIGNED_SECRET_REMOVALS] },
            )
          : w.invoke(channel, args),
    });
    return { approver, custody };
  };

  it("is set up once on the home with its Windows Hello key, and allows one use only after Windows Hello", async () => {
    const w = world();
    const hello = windowsHello();
    await w.settings.put(INPUT);
    const { approver: pc } = pcApprover(w, hello.api);
    const { card, confirm } = await setUp(w, pc, PC);
    // The code both sides show comes from the key Windows Hello holds; no other key exists.
    const held = hello.keys.get(NAME);
    if (!held) throw new Error("Windows Hello made no key.");
    const publicKey = (
      createPublicKey(held).export({ format: "der", type: "spki" }) as Buffer
    ).toString("base64");
    const code = approvalCode(publicKey);
    expect(card?.body).toContain(code);
    const [shown] = pc.shown([card]) as [Raised];
    expect(shown.body).toContain(SECRET_PC_WORDS.code(code));
    await confirm();
    expect((await w.settings.view()).devices).toMatchObject([{ label: PC, generation: 1 }]);

    const receipt = await w.ask();
    await pc.refresh();
    const [useShown] = pc.shown([w.cards.at(-1)]) as [Raised];
    expect(useShown.actions.map((action) => action.label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
    ]);
    expect(useShown.body).toContain(SECRET_PC_WORDS.saveOnHome("MacBook Pro"));
    const homeConfirms = w.homeConfirms();
    const allow = w.pass(SECRETS_WORDS.once);
    expect(await pc.act(allow.card, allow.action)).toEqual({});
    expect(hello.state.signs).toBe(1);
    expect(w.homeConfirms()).toBe(homeConfirms);
    await vi.waitFor(async () => expect(await w.state(receipt.request)).toBe("completed"));
    expect(w.sent).toEqual([`Bearer ${TOKEN}`]);
    expect(
      (await w.settings.view()).history.find((one) => one.request === receipt.request),
    ).toMatchObject({ approval: "remote" });

    // Windows Hello declined: nothing is signed and the use still waits.
    const next = await w.ask();
    hello.state.confirms = false;
    const again = w.pass(SECRETS_WORDS.once);
    expect(await pc.act(again.card, again.action)).toEqual({
      refusal: SECRET_PC_WORDS.notConfirmed,
    });
    expect(hello.state.signs).toBe(1);
    expect(await w.state(next.request)).toBe("waiting");
    // A lasting allowance stays the home's, and asks Windows Hello for nothing.
    const presses = hello.state.presses;
    const always = w.pass(SECRETS_WORDS.short);
    expect(await pc.act(always.card, always.action)).toEqual({
      refusal: SECRET_PC_WORDS.saveOnHome("MacBook Pro"),
    });
    expect(hello.state.presses).toBe(presses);
    expect(w.sent).toHaveLength(1);
  });

  // INF-10968's approved plan, part 2, for outside request #901, which a
  // Windows PC reported: a shared card's one press asks Windows Hello once,
  // never a password, and its RSA-2048 signature over the list allows every
  // ticked row.
  it("allows a shared card's ticked rows with one Windows Hello signature", async () => {
    const w = world();
    const hello = windowsHello();
    await w.settings.put(INPUT);
    const { approver: pc } = pcApprover(w, hello.api);
    await (await setUp(w, pc, PC)).confirm();
    const cwd = realpathSync(scratchDir("pc-approver-rows-"));
    const rows = [];
    for (const task of ["task-a", "task-b", "task-c"])
      rows.push(
        await w.settings.commandFor({ task }).inject({
          id: `check-${task}`,
          reason: "Check the planning key",
          cwd,
          argv: ["/bin/sh", "-c", "exit 0", task],
          env: { SERVICE_TOKEN: "calendar" },
        }),
      );
    await pc.refresh();
    const homeConfirms = w.homeConfirms();
    const allow = w.pass(SECRETS_WORDS.once, w.cards.at(-1));
    expect(await pc.act(allow.card, allow.action)).toEqual({});
    expect(hello.state.signs).toBe(1);
    expect(w.homeConfirms()).toBe(homeConfirms);
    for (const { request } of rows)
      await vi.waitFor(async () => expect(await w.state(request)).toBe("completed"));
  });

  // INF-10968's approved plan, part 3, for outside request #901, which a
  // Windows PC reported: Allow for this task from the PC's window asks
  // Windows Hello once for a task's whole series of one script.
  it("allows a task's series of seven runs with one Windows Hello signature", async () => {
    const w = world();
    const hello = windowsHello();
    await w.settings.put(INPUT);
    const { approver: pc } = pcApprover(w, hello.api);
    await (await setUp(w, pc, PC)).confirm();
    const { run, ran } = await taskRuns(w);
    const first = await run(1);
    await pc.refresh();
    const card = w.cards.at(-1);
    const [shown] = pc.shown([card]) as [Raised];
    expect(shown.actions.map((action) => action.label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
      SECRETS_WORDS.task,
    ]);
    expect(shown.body).toContain(SECRET_PC_WORDS.saveOnHomeTask("MacBook Pro"));
    const always = w.pass(SECRETS_WORDS.always, card);
    expect(await pc.act(always.card, always.action)).toEqual({
      refusal: SECRET_PC_WORDS.saveOnHomeTask("MacBook Pro"),
    });
    // Windows Hello declined: nothing is signed and the run still waits.
    hello.state.confirms = false;
    const allow = w.pass(SECRETS_WORDS.task, card);
    expect(await pc.act(allow.card, allow.action)).toEqual({
      refusal: SECRET_PC_WORDS.notConfirmed,
    });
    expect(hello.state.signs).toBe(0);
    expect(await w.state(first.request)).toBe("waiting");
    hello.state.confirms = true;
    expect(await pc.act(allow.card, allow.action)).toEqual({});
    await vi.waitFor(async () => expect(await w.state(first.request)).toBe("completed"));
    for (let n = 2; n <= 7; n++) {
      const later = await run(n);
      expect(await runs(w, later.request)).toBe(true);
      await vi.waitFor(async () => expect(await w.state(later.request)).toBe("completed"));
    }
    expect(ran()).toEqual(["--n1", "--n2", "--n3", "--n4", "--n5", "--n6", "--n7"]);
    expect(hello.state.signs).toBe(1);
  });

  it("keeps no key without Windows Hello, and the home's row says to set it up", async () => {
    const w = world();
    const hello = windowsHello();
    hello.state.supported = false;
    await w.settings.put(INPUT);
    const { approver: pc, custody } = pcApprover(w, hello.api);
    await w.settings.action({ kind: "ask-phone", paired: PAIRED });
    await pc.refresh();
    expect((await w.settings.view()).phones).toEqual([
      { paired: PAIRED, state: "waiting", needs: "windows-hello" },
    ]);
    expect(hello.state.creates).toBe(0);
    expect(custody.slots.size).toBe(0);
    expect(w.cards.some((card) => card.title === SECRET_DEVICE_WORDS.enrollTitle(PC))).toBe(false);

    // A use card in its window offers no Allow and says to set Windows Hello up; no password stands in.
    await w.ask();
    const use = w.cards.at(-1);
    const [shown] = pc.shown([use]) as [Raised];
    expect(shown.actions.map((action) => action.label)).toEqual([SECRETS_WORDS.deny]);
    expect(shown.body).toContain(SECRET_PC_WORDS.noHello("MacBook Pro"));
    const allow = w.pass(SECRETS_WORDS.once, use);
    expect(await pc.act(allow.card, allow.action)).toEqual({
      refusal: SECRET_PC_WORDS.noHello("MacBook Pro"),
    });
    expect(hello.state.presses).toBe(0);

    // Windows Hello set up later: the PC's window coming to the front offers a key and the row moves to comparing codes.
    hello.state.supported = true;
    pc.front(true);
    await vi.waitFor(() => expect(w.cards.at(-1)?.title).toBe(SECRET_DEVICE_WORDS.enrollTitle(PC)));
    expect((await w.settings.view()).phones).toMatchObject([
      { paired: PAIRED, state: "comparing" },
    ]);
    expect((await w.settings.view()).phones?.[0]).not.toHaveProperty("needs");
  });

  it("asks Windows Hello for a key again only when its window comes back to the front, after a decline", async () => {
    const w = world();
    const hello = windowsHello();
    await w.settings.put(INPUT);
    const { approver: pc } = pcApprover(w, hello.api);
    hello.state.confirms = false;
    // Windows Hello's dialog takes the window's focus while it is up.
    hello.state.shown = () => pc.front(false);
    await w.settings.action({ kind: "ask-phone", paired: PAIRED });
    await pc.refresh();
    expect(hello.state.creates).toBe(1);
    // Cancel gives the focus back after the decline is recorded; that asks nothing again.
    pc.front(true);
    // Each change the home pushes reads again; none raises Windows Hello again.
    await pc.refresh();
    await pc.refresh();
    expect(hello.state.creates).toBe(1);
    expect(w.cards.some((card) => card.title === SECRET_DEVICE_WORDS.enrollTitle(PC))).toBe(false);

    // The person leaves the window and comes back to it: Windows Hello is asked again.
    hello.state.confirms = true;
    hello.state.shown = () => {};
    pc.front(false);
    pc.front(true);
    await vi.waitFor(() => expect(w.cards.at(-1)?.title).toBe(SECRET_DEVICE_WORDS.enrollTitle(PC)));
    expect(hello.state.creates).toBe(2);
  });

  it("reads its key again once Windows Hello lost it, so the home can set it up anew", async () => {
    const w = world();
    const hello = windowsHello();
    await w.settings.put(INPUT);
    const { approver: pc } = pcApprover(w, hello.api);
    await (await setUp(w, pc, PC)).confirm();
    await w.ask();
    await pc.refresh();
    // As after Windows Hello was reset: the key it held is gone.
    hello.keys.clear();
    const allow = w.pass(SECRETS_WORDS.once);
    expect(await pc.act(allow.card, allow.action)).toEqual({
      refusal: SECRET_PC_WORDS.notConfirmed,
    });
    // The next press reads the key again, finds none and asks Windows Hello for nothing.
    const presses = hello.state.presses;
    const again = w.pass(SECRETS_WORDS.once);
    expect((await pc.act(again.card, again.action))?.refusal).not.toBe(
      SECRET_PC_WORDS.notConfirmed,
    );
    expect(hello.state.presses).toBe(presses);

    // The captain turns its switch on again: the PC offers a new key, without a restart.
    await w.settings.action({ kind: "ask-phone", paired: PAIRED });
    await pc.refresh();
    expect(w.cards.at(-1)?.title).toBe(SECRET_DEVICE_WORDS.enrollTitle(PC));
    expect(hello.state.creates).toBe(2);
  });

  it("stops its own approvals under its Windows Hello signature where the home cannot confirm", async () => {
    const w = world();
    const hello = windowsHello();
    await w.settings.put(INPUT);
    const { approver: pc } = pcApprover(w, hello.api);
    // Another PC whose Windows Hello holds a key the home never enrolled.
    const other = windowsHello();
    await other.api.create(NAME);
    const unenrolled = pcApprover(w, other.api);
    await unenrolled.custody.write("root", Buffer.from(JSON.stringify({ device: "other-pc" })));
    const unset = unenrolled.approver;
    await (await setUp(w, pc, PC)).confirm();
    const [enrolled] = (await w.settings.view()).devices;
    if (!enrolled) throw new Error("The PC was not enrolled.");
    w.homeCanConfirm(false);

    const fromPc = () =>
      asAView(() => w.settings.action({ kind: "forget-device", device: enrolled.device }), {
        view: PAIRED,
        changes: [SIGNED_SECRET_REMOVALS],
      });
    await pc.refresh();
    await unset.refresh();
    const view = await w.settings.view();
    expect(await pc.canSignRemoval(view, PAIRED)).toBe(true);
    // A PC whose Windows Hello holds a key the home did not enroll is not offered the removal.
    expect(await unset.canSignRemoval(view, PAIRED)).toBe(false);

    // Windows Hello declined: the question closes and the PC still approves.
    hello.state.confirms = false;
    const declined = (await fromPc()).question;
    if (!declined?.removal) throw new Error("No signed removal question.");
    expect(await pc.answerRemoval({ kind: "answer", pass: declined.confirm.pass })).toBeUndefined();
    expect((await w.settings.view()).devices).toMatchObject([{ device: enrolled.device }]);

    hello.state.confirms = true;
    const signs = hello.state.signs;
    const question = (await fromPc()).question;
    if (!question?.removal) throw new Error("No signed removal question.");
    await pc.answerRemoval({ kind: "answer", pass: question.confirm.pass });
    expect(hello.state.signs).toBe(signs + 1);
    expect((await w.settings.view()).devices).toEqual([]);
  });
});

// Intent: outside request #372 - a first mate on a Linux computer with no
// screen, controlled from a Mac and later a Windows PC, could not set up its
// first approving device. The approved plan's part B: while the home cannot
// confirm the person, the code card's Confirm in the controlling computer's
// window asks that computer's own confirmation in its main process, then
// sends the home a program-only confirm; a home that can confirm keeps its own.
describe("a computer that sets up an approver on a home that cannot confirm", () => {
  const LISTS = { view: PAIRED, changes: [SECRET_APPROVER_FROM_CONTROLLER] };
  /** The window's link to a home that lists the change, with the program-only confirm. */
  const linked =
    (w: ReturnType<typeof world>) =>
    async (channel: string, args: unknown[]): Promise<unknown> => {
      const [input] = args as [never];
      if (channel === "inf:secrets:enroll-confirm")
        return asAView(() => w.settings.confirmEnrollment(input), LISTS);
      if (channel === "inf:secrets:approvals")
        return asAView(() => w.settings.approvals((input as { device: string }).device), LISTS);
      if (channel === "inf:secrets:enroll") return asAView(() => w.settings.enroll(input), LISTS);
      return w.invoke(channel, args);
    };
  const own = (answer: { value: boolean; asked: number }) => ({
    available: async () => true,
    confirm: async () => {
      answer.asked += 1;
      return answer.value;
    },
  });

  it("confirms the Mac's own setup with this Mac's confirmation, and a decline saves nothing", async () => {
    const w = world();
    await w.settings.put(INPUT);
    w.homeCanConfirm(false);
    const answer = { value: false, asked: 0 };
    const custody = disposableCustody();
    const mac = new MacApprover({
      host: () => ({ custody, authentication: own({ value: true, asked: 0 }) }),
      label: () => "Studio Mac",
      home: () => "MacBook Pro",
      invoke: linked(w),
      authentication: () => own(answer),
    });
    const view = await asAView(
      () => w.settings.action({ kind: "ask-phone", paired: PAIRED }),
      LISTS,
    );
    expect(view.message).toBeNull();
    // The Mac offers its key, and reads its card again as the home's change asks.
    await mac.refresh();
    await mac.refresh();
    const card = w.cards.at(-1);
    expect(card?.title).toBe(SECRET_DEVICE_WORDS.enrollTitle("Studio Mac"));
    expect(card?.actions.map((action) => action.label)).toEqual([SECRET_DEVICE_WORDS.notNow]);
    const [shown] = mac.shown([card]) as [Raised];
    expect(shown.actions.map((action) => action.label)).toEqual([
      SECRET_DEVICE_WORDS.confirm,
      SECRET_DEVICE_WORDS.notNow,
    ]);
    const confirm = shown.actions[0]?.id ?? "";
    const homeConfirms = w.homeConfirms();
    expect(await mac.act(card?.id ?? "", confirm)).toEqual({
      refusal: SECRET_DEVICE_WORDS.unchanged,
    });
    expect((await w.settings.view()).devices).toEqual([]);
    answer.value = true;
    expect(await mac.act(card?.id ?? "", confirm)).toEqual({});
    expect(answer.asked).toBe(2);
    expect(w.homeConfirms()).toBe(homeConfirms);
    expect((await w.settings.ready())?.protected.authority()?.devices).toMatchObject([
      { label: "Studio Mac", paired: PAIRED, confirmedOn: PAIRED },
    ]);
    // Spent once: the window no longer offers Confirm and allow, and refuses a second press itself.
    await mac.refresh();
    expect((mac.shown([card]) as [Raised])[0]?.actions.map((action) => action.label)).toEqual([
      SECRET_DEVICE_WORDS.notNow,
    ]);
    expect(await mac.act(card?.id ?? "", confirm)).toEqual({
      refusal: SECRET_DEVICE_WORDS.unchanged,
    });
  });

  it("sets up a phone from a window that keeps no approval key, and one with no confirmation refuses Confirm and allow", async () => {
    const w = world();
    await w.settings.put(INPUT);
    w.homeCanConfirm(false);
    const answer = { value: true, asked: 0 };
    const window = (authentication?: ReturnType<typeof own>) =>
      new MacApprover({
        host: () => undefined,
        label: () => "Studio PC",
        home: () => "MacBook Pro",
        invoke: linked(w),
        ...(authentication ? { authentication: () => authentication } : {}),
      });
    const linux = window(own(answer));
    const none = window();
    expect(await linux.canSetUp()).toBe(true);
    expect(await none.canSetUp()).toBe(false);
    await asAView(() => w.settings.action({ kind: "ask-phone", paired: "an-iphone" }), LISTS);
    const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .publicKey.export({ format: "der", type: "spki" })
      .toString("base64");
    await asAView(
      () => w.settings.enroll({ device: "iphone-key", label: "Planning iPhone", key }),
      {
        view: "an-iphone",
      },
    );
    await linux.refresh();
    await none.refresh();
    const card = w.cards.at(-1);
    const [shown] = linux.shown([card]) as [Raised];
    const confirm = shown.actions[0]?.id ?? "";
    expect(shown.actions[0]?.label).toBe(SECRET_DEVICE_WORDS.confirm);
    expect(await none.act(card?.id ?? "", confirm)).toEqual({
      refusal: SECRET_DEVICE_WORDS.unchanged,
    });
    expect(await linux.act(card?.id ?? "", confirm)).toEqual({});
    expect(answer.asked).toBe(1);
    expect((await w.settings.view()).devices).toMatchObject([{ label: "Planning iPhone" }]);
  });
});
