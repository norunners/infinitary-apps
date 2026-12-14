import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type { Card } from "@shared/cards";
import { SECRET_ASK_CARD_WORDS, secretKeepFields } from "@shared/secrets";
import { placedSecretAskAnswerSchema, placedSecretAskInputSchema } from "@shared/workSecrets";
import { decode } from "@toon-format/toon";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SecretUsesThere } from "../helper/secretUses";
import { hostEnv } from "../hostEnv";
import { SECRET_ASK_WORDS, SECRETS_STATUS_WORDS } from "../secrets/commandWords";
import { ProtectedSecrets } from "../secrets/protected";
import { SECRETS_COMMAND, type SecretsCommand } from "../secrets/requests";
import { SecretsSettings } from "../secrets/settings";
import { forkChildProcess } from "../sql/forkChildProcess";
import { AxiChannel } from "./channel";

// Intent: issue #424, reproduced by INF-11116: `status <ask id>` answered a
// bare `unavailable: true` even on a working store, which a crewmate reads as
// Secrets being down. It answers the ask's state - waiting, kept with its
// references, not kept or withdrawn - and an id the task never used answers
// words saying so. Custody is the disposable stand-in; everything else, the
// controller, its asks, the channel and the task's command process, is real.
const VALUE = "sk_test_invented_status_value_424";
const STRIPE = { name: "Stripe test key", place: "Test" };
const BIN_DIR = resolve(__dirname, "../../../resources/axi-bin");

// Five times the slowest case's fastest run, 2.0 s on a Mac, rounded up (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 15_000 });

let entry: string;
const channels: AxiChannel[] = [];
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(async () => {
  for (const channel of channels.splice(0)) channel.close();
});

function secrets() {
  const cards: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
  const dir = scratchDir("secret-ask-status-");
  const custody = disposableCustody();
  const settings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
        environment: () => ({}),
        authentication: { available: async () => true, confirm: async () => true },
      }),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
  });
  return { settings, cards };
}

async function command(tools: SecretsCommand) {
  const channel = await AxiChannel.open({
    spawner: forkChildProcess(entry),
    binDir: BIN_DIR,
    version: "9.9.9-test",
    keysDir: scratchDir("secret-ask-status-channel-"),
  });
  channels.push(channel);
  const grant = channel.grant("status-task", { secrets: tools });
  const env = { PATH: [...grant.path, hostEnv().PATH ?? ""].join(":"), ...grant.env };
  return async (...args: string[]) => {
    const { stdout } = await promisify(execFile)(
      "/bin/sh",
      ["-c", `${SECRETS_COMMAND} "$@"`, "sh", ...args],
      { env },
    );
    return decode(stdout);
  };
}

describe("reading an ask's state with status", () => {
  it("answers waiting, kept with its reference, not kept and withdrawn, and says when an id is unknown", async () => {
    const { settings, cards } = secrets();
    const run = await command(settings.commandFor({ task: "status-task" }));
    const ask = (id: string, name = STRIPE.name) =>
      run(
        "ask",
        "--name",
        name,
        "--place",
        STRIPE.place,
        "--reason",
        "Charge the card",
        "--id",
        id,
      );

    expect(await run("status", "never-asked")).toEqual({
      unknown: "never-asked",
      help: SECRETS_STATUS_WORDS.unknown,
    });

    await ask("checkout");
    expect(await run("status", "checkout")).toEqual({
      ask: { ask: "checkout", state: "waiting" },
      help: SECRET_ASK_WORDS.waiting,
    });
    const keep = secretKeepFields({ ...(cards.at(-1) as Card), author: "host" });
    if (!keep) throw new Error("The ask raised no Save.");
    expect(
      await settings.keep({ pass: keep.pass, values: [{ field: "s1", value: VALUE }] }),
    ).toEqual({ kept: true });
    const kept = await run("status", "checkout");
    expect(kept).toEqual({
      ask: {
        ask: "checkout",
        state: "kept",
        secrets: [{ ref: expect.any(String), name: STRIPE.name, place: STRIPE.place, version: 1 }],
      },
    });
    expect(JSON.stringify(kept)).not.toContain(VALUE);

    // Asked again under that name and place, it is kept at once, and status reads the same.
    await ask("again");
    expect(await run("status", "again")).toMatchObject({ ask: { state: "kept" } });

    await ask("declined", "Webhook secret");
    const dont = cards.at(-1)?.actions.find((one) => one.label === SECRET_ASK_CARD_WORDS.dontSave);
    if (dont?.effect?.kind !== "host" || !dont.effect.arg) throw new Error("No Don't save.");
    await settings.decide(dont.effect.arg);
    expect(await run("status", "declined")).toEqual({
      ask: { ask: "declined", state: "not-kept" },
    });

    await ask("dropped", "Deploy token");
    await run("cancel", "dropped");
    expect(await run("status", "dropped")).toEqual({
      ask: { ask: "dropped", state: "withdrawn", why: SECRET_ASK_WORDS.cancelled },
    });

    // An ask is its own task's: another task's command does not read it.
    const other = await command(settings.commandFor({ task: "another-task" }));
    expect(await other("status", "checkout")).toEqual({
      unknown: "checkout",
      help: SECRETS_STATUS_WORDS.unknown,
    });
  });

  it("reads an ask from a computer that runs work, and says when its home is too old to answer", async () => {
    const { settings } = secrets();
    const there = (takesStatus: boolean) => {
      const uses = new SecretUsesThere({
        home: {
          list: async () => [],
          use: async () => ({ receipt: null }),
          take: async () => ({ state: "unavailable" }),
        },
        runsDir: scratchDir("secret-ask-status-there-"),
        environment: () => ({}),
      });
      // Every order and answer crosses as the work request's published shapes.
      uses.offerAsks(
        async (input) =>
          placedSecretAskAnswerSchema.parse(
            await settings.askElsewhere(
              "status-task",
              placedSecretAskInputSchema.parse(structuredClone(input)),
            ),
          ),
        true,
        takesStatus,
      );
      return uses;
    };
    const newer = await command(there(true));
    await newer("ask", "--name", STRIPE.name, "--reason", "Charge the card", "--id", "checkout");
    expect(await newer("status", "checkout")).toEqual({
      ask: { ask: "checkout", state: "waiting" },
      help: SECRET_ASK_WORDS.waiting,
    });
    expect(await newer("status", "never-asked")).toEqual({
      unknown: "never-asked",
      help: SECRETS_STATUS_WORDS.unknown,
    });
    const older = await command(there(false));
    expect(await older("status", "checkout")).toEqual({
      unknown: "checkout",
      help: SECRETS_STATUS_WORDS.askNotRead,
    });
  });
});
