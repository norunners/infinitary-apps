import type { SecretAction, SecretEntryInput, SecretsView } from "@shared/secrets";
import { SECRET_QUESTION_WORDS, SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../askedFromAView";
import type { SecretClipboard } from "./clipboard";
import type { SecretChangeElsewhere } from "./fromAWindow";
import { httpSecretBroker } from "./httpBroker";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

const INPUT = {
  ref: "calendar",
  label: "Planning calendar",
  value: "ya29.invented-calendar-settings-token",
  expectedVersion: 0,
  expectedRevision: null,
  environment: "Personal",
} satisfies SecretEntryInput;
/** The first mate's computer as its paired windows name it. */
const HOME_NAME = "MacBook Pro";

/**
 * The real controller over disposable custody, with a stand-in confirmation
 * that counts each ask, and a broker whose use waits for an answer.
 */
function fixture() {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-from-a-window-");
  const elsewhere: SecretChangeElsewhere[] = [];
  let confirms = 0;
  const broker = httpSecretBroker({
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
    send: async () => new Response("{}", { headers: { "content-type": "application/json" } }),
  });
  const make = (clipboard?: SecretClipboard) => {
    const controller = new SecretsSettings({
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
      ...(clipboard ? { clipboard } : {}),
      raise: () => {},
      withdraw: () => {},
      changed: () => {},
      changedElsewhere: (change) => {
        elsewhere.push(change);
      },
      homeName: () => HOME_NAME,
    });
    controller.registerBroker(broker);
    return controller;
  };
  const settings = make();
  /** The Settings page answering the question on its row with the pass the view carried. */
  const answer = async (label: string, question: SecretsView["question"] | undefined) => {
    const pass =
      question?.confirm.label === label
        ? question.confirm.pass
        : question?.keep.label === label
          ? question.keep.pass
          : undefined;
    if (!pass) throw new Error("No question on a Settings row answers with that label.");
    return settings.action({ kind: "answer", pass });
  };
  const request = (id: string) =>
    settings.broker({
      id,
      reason: "Read my next planning meeting",
      broker: "calendar",
      input: { calendar: "primary" },
    });
  return { settings, make, elsewhere, answer, request, confirms: () => confirms };
}

// Intent: INF-7970's approved plan, part 1 - Settings -> Secrets in a window on
// another computer at the same bar as the first mate's own (the captain's pick),
// each window with its own question and status line, a feed line per change it
// makes, and Copy value, recovery, Start over and new approvers kept on the
// first mate's computer (docs/secrets.md, "From a window on another computer").
// Unlock from there is settings.keyringPassword.test.ts's.
describe("Secrets from a window on another computer", () => {
  const AIR = "paired-macbook-air";
  const fromAir = <T>(work: () => T): T => asAView(work, { view: AIR });
  const ONLY_THERE = "Only in Settings on MacBook Pro.";

  it("refuses the first mate's own acts from another window and changes nothing", async () => {
    const f = fixture();
    const held: { value: string | null } = { value: null };
    const settings = f.make({
      concealed: true,
      write: async (value) => {
        held.value = value.toString();
        return true;
      },
      clear: async () => {
        held.value = null;
      },
    });
    await settings.put(INPUT);
    const [entry] = (await settings.view()).entries;
    if (!entry) throw new Error("no row");
    const refused: SecretAction[] = [
      { kind: "copy", ref: entry.ref, version: entry.version, revision: entry.revision },
      { kind: "backup-recovery" },
      { kind: "restore-recovery" },
      { kind: "start-over" },
      { kind: "save-rules", rules: [] },
      { kind: "ask-phone", paired: "a-phone" },
    ];
    for (const action of refused) {
      const view = await fromAir(() => settings.action(action));
      expect(view.message, action.kind).toBe(ONLY_THERE);
      expect(view.question ?? null, action.kind).toBeNull();
    }
    expect(f.confirms()).toBe(0);
    expect(held.value).toBeNull();
    const home = await settings.view();
    expect(home.entries).toEqual([entry]);
    expect(home.message).toBe(SECRETS_WORDS.saved);
    expect(f.elsewhere).toEqual([]);
  });

  it("adds, replaces and forgets from another window, with its own question and a feed line each", async () => {
    const f = fixture();
    // The first mate's own window sets storage up, and its change adds no feed line.
    await f.settings.put({ ...INPUT, ref: "deploy", label: "Deploy token", environment: "" });
    const added = await fromAir(() => f.settings.put(INPUT));
    expect(added.message).toBe(SECRETS_WORDS.saved);
    expect((await f.settings.view()).message).toBe(SECRETS_WORDS.saved);
    const entry = added.entries.find((one) => one.ref === INPUT.ref);
    if (!entry) throw new Error("no row");
    await fromAir(() =>
      f.settings.put({
        ...INPUT,
        value: "ya29.invented-replacement",
        expectedVersion: entry.version,
        expectedRevision: entry.revision,
      }),
    );

    const asked = (await fromAir(() => f.settings.action({ kind: "forget", ref: INPUT.ref })))
      .question;
    expect(asked?.title).toBe("Forget the Planning calendar secret?");
    // The secret is kept on the first mate's computer, not the one the window is on.
    expect(asked?.lines[0]).toBe(
      "Infinitary removes it from MacBook Pro, and no task can use it after this.",
    );
    expect(asked?.keep.label).toBe(SECRET_QUESTION_WORDS.keepSecret);
    expect((await f.settings.view()).question).toBeNull();
    if (!asked) throw new Error("no question");
    // The first mate's own window cannot spend the other window's pass.
    await f.settings.action({ kind: "answer", pass: asked.confirm.pass });
    expect((await f.settings.view()).entries.map((one) => one.ref)).toContain(INPUT.ref);
    expect((await fromAir(() => f.settings.view())).question?.confirm.pass).toBe(
      asked.confirm.pass,
    );

    const forgotten = await fromAir(() => f.answer(SECRET_QUESTION_WORDS.forget, asked));
    expect(forgotten.entries.map((one) => one.ref)).toEqual(["deploy"]);
    expect(forgotten.message).toBe("Secret forgotten on MacBook Pro.");
    expect((await f.settings.view()).message).toBe(SECRETS_WORDS.saved);
    expect(f.elsewhere).toEqual([
      { window: AIR, kind: "added", secret: "Planning calendar" },
      { window: AIR, kind: "replaced", secret: "Planning calendar" },
      { window: AIR, kind: "forgot", secret: "Planning calendar" },
    ]);
  });

  it("keeps one question per window: asking in one leaves the other's open", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const home = (await f.settings.action({ kind: "delete-history" })).question;
    const air = (await fromAir(() => f.settings.action({ kind: "forget", ref: INPUT.ref })))
      .question;
    expect((await f.settings.view()).question).toEqual(home);
    expect(air?.about).toEqual({ kind: "forget", ref: INPUT.ref });
    if (!air) throw new Error("no question");
    const kept = await fromAir(() => f.answer(SECRET_QUESTION_WORDS.keepSecret, air));
    expect(kept.question).toBeNull();
    expect(kept.entries.map((one) => one.ref)).toEqual([INPUT.ref]);
    expect((await f.settings.view()).question).toEqual(home);
    expect(f.elsewhere).toEqual([]);
  });

  it("cancels a waiting use and deletes history from another window, naming each in the feed", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const receipt = await f.request("waiting-use");
    const cancelled = await fromAir(() =>
      f.settings.action({ kind: "cancel-use", request: receipt.request }),
    );
    expect(cancelled.uses.find((use) => use.request === receipt.request)?.state).toBe("cancelled");
    const asked = (await fromAir(() => f.settings.action({ kind: "delete-history" }))).question;
    expect(asked?.keep.label).toBe(SECRET_QUESTION_WORDS.keepHistory);
    const deleted = await fromAir(() => f.answer(SECRET_QUESTION_WORDS.deleteHistory, asked));
    expect(deleted.message).toBe(SECRET_QUESTION_WORDS.historyDeleted);
    expect(deleted.history).toEqual([]);
    expect(f.elsewhere).toEqual([
      { window: AIR, kind: "cancelled", secret: "Planning calendar" },
      { window: AIR, kind: "history" },
    ]);
  });

  // INF-8018's review: Review request brings the card forward in the window that pressed it, and
  // no read or action of another window follows it there.
  it("names the card Review request brought forward only in that window's own reply", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const receipt = await f.request("reviewed-use");
    const reviewed = await fromAir(() =>
      f.settings.action({ kind: "review-use", request: receipt.request }),
    );
    expect(reviewed.offeredCard).toBe(`card-secrets-use-${receipt.request}`);
    expect((await f.settings.view()).offeredCard).toBeNull();
    const refused = await asAView(() => f.settings.action({ kind: "unlock" }), { view: "studio" });
    expect(refused.offeredCard).toBeNull();
  });

  it("never sets storage up from another window", async () => {
    const f = fixture();
    const view = await fromAir(() => f.settings.put(INPUT));
    expect(view.message).toBe(ONLY_THERE);
    expect(view.availability).toBe("uninitialized");
    expect(f.confirms()).toBe(0);
    expect(f.elsewhere).toEqual([]);
  });
});
