import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { SECRET_ASK_CARD_WORDS, secretKeepFields } from "@shared/secrets";
import { placedSecretAskAnswerSchema, placedSecretAskInputSchema } from "@shared/workSecrets";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SecretUsesThere } from "../helper/secretUses";
import { escapeCardText } from "../orchestrator/cardText";
import type { SecretAskEnded } from "./asks";
import { SECRET_ASK_WORDS } from "./commandWords";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

// Intent: INF-4239's direction A, the captain's pick: an agent asks by name,
// place and reason; Infinitary draws its own masked field; the value goes
// straight into Secrets and the asker hears only the reference, name, place
// and version. Also chosen: an ask may replace a kept secret, naming it and
// its version; one card asks for several secrets, kept with one click. The
// spec: the ask answers at once (waiting, kept, unavailable), a spent or
// stale pass does nothing, a locked store shows Unlock on the card.
// Custody is the disposable stand-in; the native stores' own probes prove them.
const VALUE = "sk_test_invented_ask_value_4239";
type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;

function fixture(
  options: {
    asksFile?: string;
    taskOpen?: (task: string) => boolean;
    screen?: boolean | (() => Promise<boolean>);
  } = {},
) {
  const custody = disposableCustody();
  const dir = scratchDir("secret-asks-");
  const cards: Raised[] = [];
  const withdrawn: string[] = [];
  const heard: { task: string | null; ended: SecretAskEnded }[] = [];
  let unlocks = 0;
  // The store's new-keyring prompt: answered with a password, or dismissed.
  let prompt: "answered" | "dismissed" = "dismissed";
  let opens = 0;
  const make = () =>
    new SecretsSettings({
      open: (initialize) => {
        opens += 1;
        return ProtectedSecrets.open({
          dir,
          custody,
          initialize,
          environment: () => ({}),
          now: () => 1000,
          authentication: { available: async () => true, confirm: async () => true },
        });
      },
      unlock: async () => {
        unlocks += 1;
        // As the Linux Unlock: no store answers no; no keyring runs the store's prompt.
        if (custody.lacks === "no-store") return false;
        if (custody.lacks === "no-keyring") {
          if (prompt === "dismissed") return false;
          custody.lacks = undefined;
        }
        custody.state = "open";
        return true;
      },
      raise: (card) => {
        cards.push(card);
      },
      withdraw: (id) => {
        withdrawn.push(id);
      },
      changed: () => {},
      asked: (task, ended) => {
        heard.push({ task, ended });
      },
      taskTitle: () => "Wire up the checkout",
      ...(options.asksFile ? { asksFile: options.asksFile } : {}),
      ...(options.taskOpen ? { taskOpen: options.taskOpen } : {}),
      ...(options.screen === undefined
        ? {}
        : {
            screen:
              typeof options.screen === "function"
                ? options.screen
                : async () => options.screen === true,
            homeName: () => "Lab server",
          }),
      now: () => 1000,
    });
  const settings = make();
  /** The Keep in Secrets button of the newest ask card, read as the window reads it. */
  const keepOf = (card = cards.at(-1)) => {
    if (!card) throw new Error("No card was raised.");
    const keep = secretKeepFields({ ...card, author: "host" });
    if (!keep) throw new Error("The card asks for no secret.");
    return keep;
  };
  const press = async (label: string, card = cards.at(-1), controller = settings) => {
    const effect = card?.actions.find((action) => action.label === label)?.effect;
    if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
      throw new Error("No trusted action with that label.");
    await controller.decide(effect.arg);
  };
  return {
    settings,
    make,
    custody,
    dir,
    cards,
    withdrawn,
    heard,
    keepOf,
    press,
    unlocks: () => unlocks,
    answerPrompt: () => {
      prompt = "answered";
    },
    opens: () => opens,
  };
}

const STRIPE = { name: "Stripe test key", place: "Test" };

describe("asking to keep a secret", () => {
  it("raises Infinitary's own card with one masked field per secret and keeps both with one click", async () => {
    const f = fixture();
    const answer = await f.settings.askToKeep("task-a", {
      id: "checkout",
      reason: "Charge the test card in the checkout tests",
      secrets: [STRIPE, { name: "Webhook secret" }],
    });
    expect(answer).toEqual({ ask: "checkout", state: "waiting" });
    const card = f.cards.at(-1);
    expect(card?.taskId).toBe("task-a");
    // INF-6265 piece 1: the card names the crewmate that asked, which answers its thread.
    expect(card?.meta).toBe("Wire up the checkout");
    expect(card?.answeredBy).toBe("crewmate");
    const keep = f.keepOf();
    expect(keep.fields.map((field) => [field.name, field.place])).toEqual([
      ["Stripe test key", "Test"],
      ["Webhook secret", undefined],
    ]);
    const kept = await f.settings.keep({
      pass: keep.pass,
      values: [
        { field: keep.fields[0]?.id ?? "", value: VALUE },
        { field: keep.fields[1]?.id ?? "", value: "whsec_invented" },
      ],
    });
    expect(kept).toEqual({ kept: true });
    // The asker hears names, places, references and versions once: never a value.
    expect(f.heard).toHaveLength(1);
    const ended = f.heard[0]?.ended;
    expect(ended?.state).toBe("kept");
    if (ended?.state !== "kept") throw new Error("Not kept.");
    expect(ended.secrets.map(({ name, place, version }) => ({ name, place, version }))).toEqual([
      { name: "Stripe test key", place: "Test", version: 1 },
      { name: "Webhook secret", place: "", version: 1 },
    ]);
    expect(JSON.stringify(f.heard)).not.toContain(VALUE);
    expect(f.withdrawn).toContain(card?.id);
    const listed = (await f.settings.view()).entries.map((entry) => [
      entry.label,
      entry.environment,
    ]);
    expect(listed).toEqual(
      expect.arrayContaining([
        ["Stripe test key", "Test"],
        ["Webhook secret", ""],
      ]),
    );
    // The value lives only inside the sealed record: no file in Secrets' folder holds it plainly.
    for (const name of await readdir(f.dir, { recursive: true })) {
      const bytes = await readFile(join(f.dir, name)).catch(() => undefined);
      if (bytes) expect(bytes.includes(Buffer.from(VALUE))).toBe(false);
    }
  });

  it("answers kept at once, with the reference, when every secret is already kept there", async () => {
    const f = fixture();
    await f.settings.askToKeep("task-a", { id: "first", reason: "Tests", secrets: [STRIPE] });
    const keep = f.keepOf();
    await f.settings.keep({ pass: keep.pass, values: [{ field: "s1", value: VALUE }] });
    const raised = f.cards.length;
    const again = await f.settings.askToKeep("task-b", {
      id: "second",
      reason: "Tests",
      secrets: [STRIPE],
    });
    expect(again.state).toBe("kept");
    if (again.state !== "kept") throw new Error("Not kept.");
    expect(again.secrets).toEqual([
      { ref: expect.any(String), name: "Stripe test key", place: "Test", version: 1 },
    ]);
    expect(f.cards).toHaveLength(raised);
  });

  it("answers unavailable where Secrets is not offered, and raises nothing", async () => {
    const cards: Raised[] = [];
    const settings = new SecretsSettings({
      raise: (card) => {
        cards.push(card);
      },
      withdraw: () => {},
      changed: () => {},
    });
    const answer = await settings.askToKeep(null, { id: "a", reason: "r", secrets: [STRIPE] });
    expect(answer).toEqual({ ask: "a", state: "unavailable", help: SECRET_ASK_WORDS.notOffered });
    expect(cards).toEqual([]);
  });

  it("refuses an ask with no reason, no secret, or a value in it", async () => {
    const f = fixture();
    await expect(
      f.settings.askToKeep(null, { id: "a", reason: " ", secrets: [STRIPE] }),
    ).rejects.toThrow();
    await expect(
      f.settings.askToKeep(null, { id: "a", reason: "r", secrets: [] }),
    ).rejects.toThrow();
    await expect(
      f.settings.askToKeep(null, {
        id: "a",
        reason: "r",
        secrets: [{ ...STRIPE, value: VALUE } as never],
      }),
    ).rejects.toThrow();
    expect(f.cards).toEqual([]);
  });

  it("a spent pass, a missing value or a Save sent as a card choice keeps nothing", async () => {
    const f = fixture();
    await f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    const keep = f.keepOf();
    expect(
      await f.settings.keep({ pass: keep.pass, values: [{ field: "s1", value: "" }] }),
    ).toEqual({ kept: false, words: SECRET_ASK_CARD_WORDS.empty });
    // A card choice cannot spend Save: only the window's own request carries values.
    await f.settings.decide(keep.pass);
    expect(f.heard).toEqual([]);
    expect(
      await f.settings.keep({ pass: keep.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: true });
    expect(
      await f.settings.keep({ pass: keep.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: false, words: SECRET_ASK_CARD_WORDS.gone });
    expect((await f.settings.view()).entries.filter((e) => e.label === STRIPE.name)).toHaveLength(
      1,
    );
  });

  it("Don't save ends the ask, and the asker hears not-kept once", async () => {
    const f = fixture();
    await f.settings.askToKeep(null, { id: "a", reason: "Tests", secrets: [STRIPE] });
    const keep = f.keepOf();
    await f.press(SECRET_ASK_CARD_WORDS.dontSave);
    expect(f.heard).toEqual([{ task: null, ended: { ask: "a", state: "not-kept" } }]);
    expect(
      await f.settings.keep({ pass: keep.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: false, words: SECRET_ASK_CARD_WORDS.gone });
  });

  it("replaces a kept secret named by its version, and asks again when it changed since", async () => {
    const f = fixture();
    await f.settings.askToKeep("task-a", { id: "first", reason: "Tests", secrets: [STRIPE] });
    await f.settings.keep({ pass: f.keepOf().pass, values: [{ field: "s1", value: "one" }] });
    const ended = f.heard[0]?.ended;
    if (ended?.state !== "kept") throw new Error("Not kept.");
    const ref = ended.secrets[0]?.ref ?? "";
    await f.settings.askToKeep("task-a", {
      id: "rotate",
      reason: "The old key was revoked",
      secrets: [{ replace: ref }],
    });
    const offer = f.keepOf();
    expect(offer.fields[0]?.replaces).toEqual({ ref, version: 1 });
    // Settings replaces it meanwhile: the card's Save would overwrite a version it did not name.
    const entry = (await f.settings.view()).entries.find((one) => one.ref === ref);
    await f.settings.put({
      ref,
      label: STRIPE.name,
      value: "two",
      expectedVersion: entry?.version ?? 1,
      expectedRevision: entry?.revision ?? null,
      environment: "Test",
    });
    expect(
      await f.settings.keep({ pass: offer.pass, values: [{ field: "s1", value: "three" }] }),
    ).toEqual({ kept: false, words: SECRET_ASK_CARD_WORDS.stale });
    const renewed = f.keepOf();
    expect(renewed.fields[0]?.replaces).toEqual({ ref, version: 2 });
    expect(
      await f.settings.keep({ pass: renewed.pass, values: [{ field: "s1", value: "three" }] }),
    ).toEqual({ kept: true });
    expect(f.heard.at(-1)?.ended).toEqual({
      ask: "rotate",
      state: "kept",
      secrets: [{ ref, name: STRIPE.name, place: "Test", version: 3 }],
    });
  });

  // INF-7345's review, the captain's "unlock needs to be its own step that blocks
  // anything else" and "clearly shown as an error or warning": while storage is
  // locked the card heads its body with the warning and offers Unlock in Save's place.
  it("a locked store turns the card into Unlock alone, and Save comes back once unlocked", async () => {
    const f = fixture();
    // An owner already open, with a secret kept, locks under it.
    await f.settings.put({
      ref: "webhook",
      label: "Webhook secret",
      value: "whsec_invented",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    await f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    const opened = f.opens();
    f.custody.state = "locked";
    const first = f.keepOf();
    expect(
      await f.settings.keep({ pass: first.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: false, words: SECRET_ASK_CARD_WORDS.notSaved });
    const lock = SECRET_ASK_CARD_WORDS.lock(false, process.platform === "darwin");
    expect(f.cards.at(-1)?.body).toContain(lock.title);
    expect(f.cards.at(-1)?.body).toContain(escapeCardText(lock.how));
    expect(f.cards.at(-1)?.actions.map((action) => action.label)).toEqual([
      SECRET_ASK_CARD_WORDS.dontSave,
      SECRET_ASK_CARD_WORDS.unlock,
    ]);
    await f.press(SECRET_ASK_CARD_WORDS.unlock);
    expect(f.unlocks()).toBe(1);
    expect(f.cards.at(-1)?.body).not.toContain(lock.title);
    expect(f.cards.at(-1)?.actions.map((action) => action.label)).toEqual([
      SECRET_ASK_CARD_WORDS.dontSave,
      SECRET_ASK_CARD_WORDS.save(false),
    ]);
    const after = f.keepOf();
    expect(after.pass).not.toBe(first.pass);
    expect(
      await f.settings.keep({ pass: after.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: true });
    // The owner that was open stays the one in use: its waiting and running uses are not dropped.
    expect(f.opens()).toBe(opened);
  });

  it("an ask made while storage is locked comes up with Unlock, never a Save that cannot work", async () => {
    const f = fixture();
    await f.settings.put({
      ref: "webhook",
      label: "Webhook secret",
      value: "whsec_invented",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    f.custody.state = "locked";
    await f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    expect(f.cards.at(-1)?.actions.map((action) => action.label)).toEqual([
      SECRET_ASK_CARD_WORDS.dontSave,
      SECRET_ASK_CARD_WORDS.unlock,
    ]);
    expect(secretKeepFields({ ...(f.cards.at(-1) as Raised), author: "host" })).toBeUndefined();
  });

  it("a waiting ask comes back after a restart with a new pass; the old one does nothing", async () => {
    const asksFile = join(scratchDir("secret-asks-book-"), "secret-asks.json");
    const f = fixture({ asksFile });
    await f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    const before = f.keepOf();
    expect(await readFile(asksFile, "utf8")).not.toContain(VALUE);
    const restarted = f.make();
    await restarted.resumeAsks();
    const after = f.keepOf();
    expect(after.pass).not.toBe(before.pass);
    expect(
      await restarted.keep({ pass: before.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: false, words: SECRET_ASK_CARD_WORDS.gone });
    expect(
      await restarted.keep({ pass: after.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: true });
  });

  it("an ask from a task that closed keeps nothing and is withdrawn", async () => {
    let open = true;
    const f = fixture({ taskOpen: () => open });
    await f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    const keep = f.keepOf();
    open = false;
    expect(
      await f.settings.keep({ pass: keep.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: false, words: SECRET_ASK_CARD_WORDS.closed });
    expect(f.heard.at(-1)?.ended).toEqual({
      ask: "a",
      state: "withdrawn",
      why: SECRET_ASK_WORDS.closed,
    });
    expect((await f.settings.view()).entries).toEqual([]);
  });

  it("the asker's cancel withdraws its card and tells nobody", async () => {
    const f = fixture();
    await f.settings.askToKeep(null, { id: "a", reason: "Tests", secrets: [STRIPE] });
    const card = f.cards.at(-1);
    expect(f.settings.cancelAsk(null, "a")).toBe(true);
    expect(f.withdrawn).toContain(card?.id);
    expect(f.heard).toEqual([]);
    expect(f.settings.cancelAsk(null, "a")).toBe(false);
  });

  // Intent: INF-4239's piece 2: "a crewmate on a computer that runs work can
  // ask for a secret, carried by one metadata-only work request to the
  // home's ask." That computer's command is the real owner, and every ask
  // and answer crosses as the work request's published shapes would.
  it("an ask from a computer that runs work raises the task's own card here and carries no value", async () => {
    const f = fixture();
    const sent: unknown[] = [];
    const there = new SecretUsesThere({
      home: {
        list: async () => [],
        use: async () => ({ receipt: null }),
        take: async () => ({ state: "unavailable" }),
      },
      runsDir: scratchDir("secret-asks-there-"),
      environment: () => ({}),
    });
    // Without the home's word that it takes asks, that computer's command offers none.
    expect(there.ask).toBeUndefined();
    there.offerAsks(async (input) => {
      sent.push(input);
      const request = placedSecretAskInputSchema.parse(structuredClone(input));
      return placedSecretAskAnswerSchema.parse(await f.settings.askElsewhere("task-a", request));
    });
    const answer = await there.ask?.({
      id: "checkout",
      reason: "Charge the test card in the checkout tests",
      secrets: [STRIPE],
    });
    expect(answer).toEqual({ ask: "checkout", state: "waiting" });
    expect(sent).toEqual([
      {
        op: "ask",
        id: "checkout",
        reason: "Charge the test card in the checkout tests",
        secrets: [STRIPE],
      },
    ]);
    // The work request refuses a value, so none can ride an ask.
    expect(
      placedSecretAskInputSchema.safeParse({
        op: "ask",
        id: "checkout",
        reason: "Tests",
        secrets: [{ ...STRIPE, value: VALUE }],
      }).success,
    ).toBe(false);
    // The card is the asking task's, and the value typed into it reaches that task as its reference.
    expect(f.cards.at(-1)?.taskId).toBe("task-a");
    const keep = f.keepOf();
    expect(
      await f.settings.keep({ pass: keep.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: true });
    expect(f.heard).toHaveLength(1);
    expect(f.heard[0]).toMatchObject({
      task: "task-a",
      ended: { ask: "checkout", state: "kept", secrets: [{ ...STRIPE, version: 1 }] },
    });
    expect(JSON.stringify(f.heard)).not.toContain(VALUE);
    expect(await there.ask?.({ id: "again", reason: "Tests", secrets: [STRIPE] })).toMatchObject({
      state: "kept",
    });
    await there.ask?.({ id: "webhook", reason: "Tests", secrets: [{ name: "Webhook secret" }] });
    const card = f.cards.at(-1);
    expect(await there.cancelAsk?.("webhook")).toBe(true);
    expect(f.withdrawn).toContain(card?.id);
    expect(await there.cancelAsk?.("webhook")).toBe(false);
    expect(JSON.stringify(sent)).not.toContain(VALUE);
  });

  // Intent: INF-5516's plan with the captain's write-in, on a computer that
  // runs work: the asker's how-to reaches a home that lists the change, and
  // a home without it gets the ask with no how-to while the asker hears so.
  it("a how-to rides to a home that takes it, and an older home gets the ask without it", async () => {
    const how =
      '<ol><li>Open <a href="https://dashboard.stripe.com/test/apikeys">dashboard.stripe.com/test/apikeys</a>.</li></ol>';
    const offer = (takesHow: boolean) => {
      const f = fixture();
      const sent: unknown[] = [];
      const there = new SecretUsesThere({
        home: {
          list: async () => [],
          use: async () => ({ receipt: null }),
          take: async () => ({ state: "unavailable" }),
        },
        runsDir: scratchDir("secret-asks-how-there-"),
        environment: () => ({}),
      });
      there.offerAsks(async (input) => {
        sent.push(input);
        const request = placedSecretAskInputSchema.parse(structuredClone(input));
        return placedSecretAskAnswerSchema.parse(await f.settings.askElsewhere("task-a", request));
      }, takesHow);
      return { f, sent, there };
    };
    const newer = offer(true);
    expect(
      await newer.there.ask?.({ id: "checkout", reason: "Tests", secrets: [STRIPE], how }),
    ).toEqual({ ask: "checkout", state: "waiting" });
    expect(newer.sent).toEqual([
      { op: "ask", id: "checkout", reason: "Tests", secrets: [STRIPE], how },
    ]);
    expect(newer.f.cards.at(-1)?.body).toContain(SECRET_ASK_CARD_WORDS.by("task-a"));
    const older = offer(false);
    expect(
      await older.there.ask?.({ id: "checkout", reason: "Tests", secrets: [STRIPE], how }),
    ).toEqual({ ask: "checkout", state: "waiting", without: "how" });
    expect(older.sent).toEqual([{ op: "ask", id: "checkout", reason: "Tests", secrets: [STRIPE] }]);
    expect(older.f.cards.at(-1)?.body).not.toContain(SECRET_ASK_CARD_WORDS.by("task-a"));
  });
});

// Intent: issue #179, INF-7921's approved plan with the captain's answer
// "Say which store to install, then check again": on Linux a store with no
// default keyring holds Set up keyring in Save's place, no store holds Check
// again with what to install, Settings reads the same, and no answer for
// these says to try Save again.
describe("a store that lacks what a first key needs", () => {
  const labels = (card: Raised | undefined) => card?.actions.map((action) => action.label);

  it("comes up with Set up keyring, keeps it after a dismissed prompt, and saves once the keyring is made", async () => {
    const f = fixture();
    f.custody.lacks = "no-keyring";
    await f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    const first = SECRET_ASK_CARD_WORDS.setup("no-keyring", false);
    expect(labels(f.cards.at(-1))).toEqual([SECRET_ASK_CARD_WORDS.dontSave, first.button]);
    expect(f.cards.at(-1)?.body).toContain(escapeCardText(first.title));
    expect(f.cards.at(-1)?.body).toContain(escapeCardText(first.how));
    expect(secretKeepFields({ ...(f.cards.at(-1) as Raised), author: "host" })).toBeUndefined();

    await f.press(first.button);
    const still = SECRET_ASK_CARD_WORDS.setup("no-keyring", true);
    expect(f.unlocks()).toBe(1);
    expect(labels(f.cards.at(-1))).toEqual([SECRET_ASK_CARD_WORDS.dontSave, first.button]);
    expect(f.cards.at(-1)?.body).toContain(escapeCardText(still.title));

    f.answerPrompt();
    await f.press(first.button);
    expect(labels(f.cards.at(-1))).toEqual([
      SECRET_ASK_CARD_WORDS.dontSave,
      SECRET_ASK_CARD_WORDS.save(false),
    ]);
    const keep = f.keepOf();
    expect(
      await f.settings.keep({ pass: keep.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: true });
    expect(f.custody.writes).toContain("root");
  });

  it("comes up with Check again and the install words, and Check again runs no prompt", async () => {
    const f = fixture();
    f.custody.lacks = "no-store";
    await f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    const first = SECRET_ASK_CARD_WORDS.setup("no-store", false);
    expect(labels(f.cards.at(-1))).toEqual([SECRET_ASK_CARD_WORDS.dontSave, first.button]);
    expect(f.cards.at(-1)?.body).toContain(escapeCardText(first.how));

    await f.press(first.button);
    expect(f.unlocks()).toBe(0);
    expect(f.cards.at(-1)?.body).toContain(
      escapeCardText(SECRET_ASK_CARD_WORDS.setup("no-store", true).title),
    );

    // A store installed and started since: Check again finds its missing keyring.
    f.custody.lacks = "no-keyring";
    await f.press(first.button);
    expect(labels(f.cards.at(-1))).toEqual([
      SECRET_ASK_CARD_WORDS.dontSave,
      SECRET_ASK_CARD_WORDS.setup("no-keyring", false).button,
    ]);
  });

  it("a Save that meets a missing keyring turns the card to Set up keyring, never try Save again", async () => {
    const f = fixture();
    await f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    const keep = f.keepOf();
    f.custody.lacks = "no-keyring";
    const answer = await f.settings.keep({
      pass: keep.pass,
      values: [{ field: "s1", value: VALUE }],
    });
    expect(answer).toEqual({ kept: false, words: SECRET_ASK_CARD_WORDS.notSaved });
    expect(labels(f.cards.at(-1))).toEqual([
      SECRET_ASK_CARD_WORDS.dontSave,
      SECRET_ASK_CARD_WORDS.setup("no-keyring", false).button,
    ]);
    expect(f.cards.at(-1)?.body).not.toContain(escapeCardText(SECRET_ASK_CARD_WORDS.unavailable));
  });

  it("Settings reads the same, and its button says when the keyring is still missing", async () => {
    const f = fixture();
    f.custody.lacks = "no-keyring";
    expect((await f.settings.view()).setup).toBe("no-keyring");
    const after = await f.settings.action({ kind: "unlock" });
    expect(f.unlocks()).toBe(1);
    expect(after.setup).toBe("no-keyring");
    expect(after.message).toBe(SECRET_ASK_CARD_WORDS.setup("no-keyring", true).title);
    f.answerPrompt();
    expect((await f.settings.action({ kind: "unlock" })).setup).toBeUndefined();

    const none = fixture();
    none.custody.lacks = "no-store";
    expect((await none.settings.view()).setup).toBe("no-store");
    const checked = await none.settings.action({ kind: "unlock" });
    expect(none.unlocks()).toBe(0);
    expect(checked.message).toBe(SECRET_ASK_CARD_WORDS.setup("no-store", true).title);
  });
});

// Intent: the approved plan for a first mate's computer with no screen (part 4,
// keyring-from-window): where the store's prompt has nowhere to show, an ask
// card opens no prompt nobody sees; it says so and names that computer.
describe("an ask on a first mate's computer with no screen", () => {
  const labels = (card: Raised | undefined) => card?.actions.map((action) => action.label);

  it("offers no Unlock or Set up keyring and says that computer's screen is missing", async () => {
    const locked = fixture({ screen: false });
    await locked.settings.put({
      ref: "webhook",
      label: "Webhook secret",
      value: "whsec_invented",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    locked.custody.state = "locked";
    await locked.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    const lockedCard = locked.cards.at(-1);
    expect(labels(lockedCard)).not.toContain(SECRET_ASK_CARD_WORDS.unlock);
    expect(lockedCard?.body).toContain(
      escapeCardText(SECRET_ASK_CARD_WORDS.noScreen("Lab server")),
    );

    const none = fixture({ screen: false });
    none.custody.lacks = "no-keyring";
    await none.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    const noneCard = none.cards.at(-1);
    expect(labels(noneCard)).not.toContain(SECRET_ASK_CARD_WORDS.setup("no-keyring", false).button);
    expect(noneCard?.body).toContain(escapeCardText(SECRET_ASK_CARD_WORDS.noScreen("Lab server")));
    expect(locked.unlocks() + none.unlocks()).toBe(0);
  });

  it("keeps Unlock on the card where the desktop session has a screen", async () => {
    const f = fixture({ screen: true });
    await f.settings.put({
      ref: "webhook",
      label: "Webhook secret",
      value: "whsec_invented",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    f.custody.state = "locked";
    await f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    expect(labels(f.cards.at(-1))).toContain(SECRET_ASK_CARD_WORDS.unlock);
    await f.press(SECRET_ASK_CARD_WORDS.unlock);
    expect(f.unlocks()).toBe(1);
  });

  // Review INF-10221: the screen reading waits on systemctl, so two raises of
  // one ask overlap; only the newest may raise its card, and an ended ask none.
  it("raises only the newest card of an ask whose screen reading was overtaken", async () => {
    const readings: ((screen: boolean) => void)[] = [];
    const f = fixture({ screen: () => new Promise<boolean>((answer) => readings.push(answer)) });
    await f.settings.put({
      ref: "webhook",
      label: "Webhook secret",
      value: "whsec_invented",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    f.custody.state = "locked";
    const asked = f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    await expect.poll(() => readings.length).toBe(1);
    const resumed = f.settings.resumeAsks();
    await expect.poll(() => readings.length).toBe(2);
    readings[1]?.(false);
    await resumed;
    expect(f.cards).toHaveLength(1);
    // The overtaken reading answers a screen now; its raise yields.
    readings[0]?.(true);
    await asked;
    expect(f.cards).toHaveLength(1);
    expect(labels(f.cards.at(-1))).not.toContain(SECRET_ASK_CARD_WORDS.unlock);
    await f.press(SECRET_ASK_CARD_WORDS.dontSave);
    expect(f.heard.at(-1)?.ended.state).toBe("not-kept");
  });

  it("raises no card for an ask that ended while its screen was read", async () => {
    const readings: ((screen: boolean) => void)[] = [];
    const f = fixture({ screen: () => new Promise<boolean>((answer) => readings.push(answer)) });
    f.custody.lacks = "no-keyring";
    const asked = f.settings.askToKeep("task-a", { id: "a", reason: "Tests", secrets: [STRIPE] });
    await expect.poll(() => readings.length).toBe(1);
    expect(f.settings.cancelAsk("task-a", "a")).toBe(true);
    readings[0]?.(false);
    await asked;
    expect(f.cards).toHaveLength(0);
  });
});
