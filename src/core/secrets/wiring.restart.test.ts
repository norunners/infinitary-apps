import { generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { SECRET_DEVICE_WORDS, SECRET_USE_CARD } from "@shared/secrets";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { INPUT } from "../../../tests/helpers/settingsHome";
import { ListedTasks } from "../tasks/listedTasks";
import { httpSecretBroker } from "./httpBroker";
import { startSecrets } from "./wiring";

// Intent: INF-12938. After Infinitary restarts, a "Let <device> approve
// Secrets uses?" card from the earlier run is taken down or works again: a
// Confirm and allow pressed on it never closes as chosen while nothing is
// saved. Its passes lived only in the earlier run's memory, and so did a use
// card's. An ask's card still comes back with a new pass.
// Custody and the system confirmation are stand-ins; the card stack is a map
// that outlives the restart, as the saved stack does.

const PHONE = { device: "8F3C2A1E-5B7D-4C9A-9E21-0D4B6F8A7C35", label: "Test iPhone" };

function home() {
  const custody = disposableCustody();
  const userData = scratchDir("secrets-restart-");
  const stack = new Map<string, Card>();
  const withdrawn: { id: string; reason: string }[] = [];
  let confirms = 0;
  const start = () => {
    let decide: ((offer: string) => Promise<void>) | undefined;
    const started = startSecrets({
      host: {
        custody,
        authentication: {
          available: async () => true,
          confirm: async () => {
            confirms += 1;
            return true;
          },
        },
      },
      userData,
      worktreesDir: join(userData, "worktrees"),
      beforeUse: async () => {},
      supervisor: {
        cards: {
          get: (id) => stack.get(id),
          values: () => stack.values(),
          hostCards: {
            raiseHostCard: (card) => {
              stack.set(card.id, {
                ...card,
                author: "host",
                priority: 0,
                status: "ready",
                createdAt: stack.get(card.id)?.createdAt ?? Date.now(),
              });
            },
            withdrawHostCard: (id, reason) => {
              if (stack.get(id)?.author !== "host") return;
              stack.delete(id);
              withdrawn.push({ id, reason });
            },
          },
        },
        steer: {
          secretsUseStarted: () => {},
          secretsUseEnded: () => {},
          secretsAskEnded: () => {},
          secretsBringEnded: () => {},
        },
        hostOps: {
          setSecretsDecision: (decision) => {
            decide = decision;
          },
        },
      },
      tasks: { get: () => undefined, onChange: () => () => {}, listedTasks: new ListedTasks() },
      emit: () => {},
    });
    started.secrets.registerBroker(
      httpSecretBroker({
        id: "calendar",
        label: "Google Calendar",
        resolve: () => ({
          url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
          method: "GET",
          credentials: {
            token: {
              ref: INPUT.ref,
              delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
            },
          },
          operation: "Read planning calendar",
          read: true,
          result: "Calendar events to the integration owner",
        }),
        send: async () => new Response("{}", { headers: { "content-type": "application/json" } }),
      }),
    );
    /** The captain's click on a card's button, as the card's chrome sends it. */
    const press = async (id: string, label: string) => {
      const effect = stack.get(id)?.actions.find((action) => action.label === label)?.effect;
      if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
        throw new Error(`No ${label} on ${id}.`);
      await decide?.(effect.arg);
    };
    return { ...started, press };
  };
  return {
    start,
    stack,
    withdrawn,
    confirms: () => confirms,
    ids: () => [...stack.keys()],
  };
}

const ENROLL_CARD = `card-secrets-enroll-${PHONE.device}`;
const offeredKey = () =>
  generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64");

describe("Secrets cards across a restart", () => {
  it("takes down a code card and a use card the earlier run raised, and keeps an ask's", async () => {
    const h = home();
    const before = h.start();
    await before.secrets.put(INPUT);
    const key = offeredKey();
    await before.secrets.enroll({ ...PHONE, key });
    await before.secrets.broker({
      id: "read-calendar",
      reason: "Read my next planning meeting",
      broker: "calendar",
      input: { calendar: "primary" },
    });
    await before.secrets.askToKeep(null, {
      id: "stripe",
      reason: "Charge the test card",
      secrets: [{ name: "Stripe test key", place: "Test" }],
    });
    const use = h.ids().find((id) => id.startsWith(SECRET_USE_CARD));
    const ask = h.ids().find((id) => id.startsWith("card-secrets-ask-"));
    expect(h.stack.get(ENROLL_CARD)?.title).toBe(SECRET_DEVICE_WORDS.enrollTitle(PHONE.label));
    expect(use).toBeDefined();
    expect(ask).toBeDefined();
    const askBefore = JSON.stringify(h.stack.get(ask ?? "")?.actions);

    // Infinitary quits and starts again on the same data and custody; the stack is restored.
    const after = h.start();
    await after.secrets.resumeAsks();

    expect(h.withdrawn).toEqual([
      { id: ENROLL_CARD, reason: SECRET_DEVICE_WORDS.restarted },
      { id: use, reason: expect.any(String) },
    ]);
    expect(h.ids()).toEqual([ask]);
    // The ask came back on its own card with a new pass.
    expect(JSON.stringify(h.stack.get(ask ?? "")?.actions)).not.toBe(askBefore);
    expect(h.confirms()).toBe(0);
    expect((await after.secrets.approvals(PHONE.device)).device).toBeNull();
  });

  it("raises a working code card when the device offers its key again after the restart", async () => {
    const h = home();
    const before = h.start();
    await before.secrets.put(INPUT);
    const key = offeredKey();
    await before.secrets.enroll({ ...PHONE, key });
    const after = h.start();
    expect(h.stack.has(ENROLL_CARD)).toBe(false);

    await after.secrets.enroll({ ...PHONE, key });
    await after.press(ENROLL_CARD, SECRET_DEVICE_WORDS.confirm);

    expect(h.confirms()).toBe(1);
    expect((await after.secrets.approvals(PHONE.device)).device?.generation).toBe(1);
  });
});
