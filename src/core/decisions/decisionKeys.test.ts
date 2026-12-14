import { rmSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { DEFAULT_DECISIONS, type DecisionQuestion, decisionModelRow } from "@shared/decisions";
import { afterEach, describe, expect, it } from "vitest";
import { integrationKeys } from "../../../tests/helpers/integrationKeys";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { IntegrationKeys } from "../integrations/secrets";
import type { SecretBroker } from "../secrets/brokers";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { type DecisionKeysDeps, decisionKeys } from "./decisionKeys";
import { JevDecisionModel } from "./jev/jevClient";
import { DecisionKeyStore } from "./jev/jevKeyStore";

/**
 * Intent: INF-11679 - the key a person gives a native decision model lives in
 * Secrets, and each decision uses it without asking, because turning the
 * model on with its key is the consent; a key an earlier version kept in its
 * own file keeps working and moves into Secrets. Secrets is the real
 * controller over disposable custody, the settings the real store, the key
 * file the real store, and Jev the real client posting to a local stand-in.
 */

const KEY = "ts-live-invented-key-for-tests";
const JEV = decisionModelRow("jev");

const stops: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (stops.length) await stops.pop()?.();
});

/** A Jev stand-in answering every question with `right`, and keeping each request's key. */
async function jevStandIn() {
  const keys: (string | undefined)[] = [];
  const server = createServer((request: IncomingMessage, response) => {
    keys.push(request.headers.authorization?.replace(/^Bearer /, ""));
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        questions: Record<string, { criteria: Record<string, string> }>;
      };
      const answers = Object.fromEntries(
        Object.entries(body.questions).map(([id, question]) => {
          const choice = "right" in question.criteria ? "right" : "";
          return [
            id,
            { type: "choice", choice, confidence: 0.95, probabilities: { [choice]: 0.95 } },
          ];
        }),
      );
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          model: "jev-1.13.0",
          answers,
          usage: { input_tokens: 412, output_tokens: 0 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stops.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/systemone`, keys };
}

const QUESTION: DecisionQuestion = {
  type: "choice",
  instructions: "Which way does the person walk?",
  criteria: { left: "towards the door", right: "away from it" },
  abstain: "unclear",
  version: "door1",
};

function setup(url: string, secrets: DecisionKeysDeps["secrets"] = integrationKeys().keys) {
  const userData = scratchDir("decision-keys-");
  stops.push(() => rmSync(userData, { recursive: true, force: true }));
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  settings.setDecisions(DEFAULT_DECISIONS);
  const files = new DecisionKeyStore(userData);
  const build = () => decisionKeys({ secrets, files, settings, endpoint: () => url });
  const savedText = () => JSON.stringify(db.prepare("SELECT key, value FROM settings").all());
  return { db, settings, files, build, savedText };
}

const create = (url: string) => (row: typeof JEV, key: string) =>
  new JevDecisionModel({ row, key: () => key, endpoint: url });

async function decide(keys: ReturnType<typeof decisionKeys>, url: string) {
  const model = keys.model(JEV, create(url));
  if (!model) return undefined;
  const run = await model.decide(
    { purpose: "test", use: "kind" },
    { facts: { place: "hall" } },
    { door: QUESTION },
    new AbortController().signal,
  );
  return run.answers.door;
}

/** Secrets as a run has it before its controller attaches: shown, but keeping nothing yet. */
function attachLater(): {
  port: DecisionKeysDeps["secrets"];
  attach: (keys: IntegrationKeys) => void;
} {
  let attached: IntegrationKeys | undefined;
  const brokers: SecretBroker[] = [];
  return {
    port: {
      shown: () => true,
      reference: async (label) => attached?.reference(label),
      keepHidden: async (input) => attached?.keepHidden(input),
      forgetHidden: async (ref) => (await attached?.forgetHidden(ref)) ?? false,
      registerBroker: (broker) => {
        if (attached) attached.registerBroker(broker);
        else brokers.push(broker);
      },
      use: async (input) => (await attached?.use(input)) ?? { state: "unavailable" as const },
    },
    attach: (keys) => {
      attached = keys;
      for (const broker of brokers.splice(0)) keys.registerBroker(broker);
    },
  };
}

describe("a decision model's key", () => {
  it("is kept in Secrets as a hidden decision-models entry, and neither the settings nor a file hold it", async () => {
    const stand = await jevStandIn();
    const secrets = integrationKeys();
    const { settings, files, build, savedText } = setup(stand.url, secrets.keys);
    const keys = build();
    await keys.set("jev", `  ${KEY}\n`);
    const entries = await secrets.entries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ discoverable: false, consumer: "decision-models" });
    expect(settings.getDecisionKeys()).toEqual({ jev: entries[0]?.ref });
    expect(savedText()).not.toContain(KEY);
    expect(files.has("jev")).toBe(false);
    expect(keys.has("jev")).toBe(true);
    expect(keys.has("gemini")).toBe(false);
  });

  it("answers each decision through Secrets with no question, sends the key only to the model, and is a line in Secrets' history", async () => {
    const stand = await jevStandIn();
    const secrets = integrationKeys({ answer: undefined });
    const { build } = setup(stand.url, secrets.keys);
    const keys = build();
    await keys.set("jev", KEY);
    expect(await decide(keys, stand.url)).toMatchObject({ value: "right", outcome: "answered" });
    expect(await decide(keys, stand.url)).toMatchObject({ value: "right", outcome: "answered" });
    expect(stand.keys).toEqual([KEY, KEY]);
    // No exact-use question and no system confirmation: turning the model on with its key was the consent.
    expect(secrets.cards).toEqual([]);
    expect(secrets.confirms()).toBe(0);
    const { history } = await secrets.keys.view();
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({ state: "completed", signIn: true });
  });

  it("replaced, forgets the earlier key; removed, forgets it and sends nothing", async () => {
    const stand = await jevStandIn();
    const secrets = integrationKeys();
    const { settings, build } = setup(stand.url, secrets.keys);
    const keys = build();
    await keys.set("jev", "ts-live-invented-first-key");
    await keys.set("jev", KEY);
    const entries = await secrets.entries();
    expect(entries).toHaveLength(1);
    expect(settings.getDecisionKeys()).toEqual({ jev: entries[0]?.ref });
    await decide(keys, stand.url);
    expect(stand.keys).toEqual([KEY]);
    await keys.remove("jev");
    expect(await secrets.entries()).toEqual([]);
    expect(settings.getDecisionKeys()).toEqual({});
    expect(keys.has("jev")).toBe(false);
    expect(keys.model(JEV, create(stand.url))).toBeUndefined();
    expect(stand.keys).toEqual([KEY]);
  });

  it("refuses a key Secrets cannot keep now, and changes nothing", async () => {
    const stand = await jevStandIn();
    const later = attachLater();
    const { settings, files, build } = setup(stand.url, later.port);
    const keys = build();
    await expect(keys.set("jev", KEY)).rejects.toThrow();
    expect(settings.getDecisionKeys()).toEqual({});
    expect(files.has("jev")).toBe(false);
    expect(keys.has("jev")).toBe(false);
  });

  it("in a run without Secrets, is kept in its own file and read from it, as before", async () => {
    const stand = await jevStandIn();
    const secrets = integrationKeys();
    const { settings, files, build } = setup(stand.url, {
      ...secrets.keys,
      shown: () => false,
      registerBroker: (broker) => secrets.keys.registerBroker(broker),
      reference: (label) => secrets.keys.reference(label),
      keepHidden: (input) => secrets.keys.keepHidden(input),
      forgetHidden: (ref) => secrets.keys.forgetHidden(ref),
      use: (input) => secrets.keys.use(input),
    });
    const keys = build();
    await keys.set("jev", KEY);
    expect(files.read("jev")).toBe(KEY);
    expect(settings.getDecisionKeys()).toEqual({});
    expect(await secrets.entries()).toEqual([]);
    expect(await decide(keys, stand.url)).toMatchObject({ value: "right" });
    expect(stand.keys).toEqual([KEY]);
    await keys.remove("jev");
    expect(files.has("jev")).toBe(false);
  });

  it("left in Secrets by a set the settings never saved is forgotten when Secrets opens, but none while the saved keys cannot be read", async () => {
    const leftOver = (secrets: ReturnType<typeof integrationKeys>) =>
      secrets.keys.keepHidden({
        label: "Jev key",
        value: Buffer.from(KEY, "utf8"),
        consumer: "decision-models",
      });
    const fresh = integrationKeys();
    const swept = await leftOver(fresh);
    setup("http://127.0.0.1:9/", fresh.keys).build();
    await fresh.keys.view();
    expect((await fresh.entries()).map((entry) => entry.ref)).not.toContain(swept);

    const damaged = integrationKeys();
    const kept = await leftOver(damaged);
    const { db, files, settings } = setup("http://127.0.0.1:9/", damaged.keys);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(
      "decision-keys",
      JSON.stringify({ keys: "not a map" }),
    );
    const keys = decisionKeys({
      secrets: damaged.keys,
      files,
      settings,
      endpoint: () => "http://127.0.0.1:9/",
    });
    await damaged.keys.view();
    expect((await damaged.entries()).map((entry) => entry.ref)).toContain(kept);
    // A row it cannot read is never written over: the set fails and keeps nothing new.
    await expect(keys.set("jev", KEY)).rejects.toThrow();
    expect((await damaged.entries()).map((entry) => entry.ref)).toEqual([kept]);
  });

  it("leaves a newer build's model's key named and kept through this build's set and remove", async () => {
    const secrets = integrationKeys();
    const newer = await secrets.keys.keepHidden({
      label: "Newer model key",
      value: Buffer.from("invented-newer-key", "utf8"),
      consumer: "decision-models",
    });
    const { db, settings, build } = setup("http://127.0.0.1:9/", secrets.keys);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(
      "decision-keys",
      JSON.stringify({ keys: { "newer-model": newer } }),
    );
    const keys = build();
    await keys.set("jev", KEY);
    await keys.remove("jev");
    expect(settings.getDecisionKeys()).toEqual({});
    expect(settings.readDecisionKeys()).toEqual([newer]);
    await secrets.keys.view();
    expect((await secrets.entries()).map((entry) => entry.ref)).toEqual([newer]);
  });
});

describe("an earlier version's key file", () => {
  it("moves into Secrets once, and the model answers with the same key", async () => {
    const stand = await jevStandIn();
    const secrets = integrationKeys();
    const { settings, files, build } = setup(stand.url, secrets.keys);
    files.set("jev", KEY);
    const keys = build();
    await keys.move();
    expect(files.has("jev")).toBe(false);
    const entries = await secrets.entries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ consumer: "decision-models", discoverable: false });
    expect(settings.getDecisionKeys()).toEqual({ jev: entries[0]?.ref });
    expect(await decide(keys, stand.url)).toMatchObject({ value: "right" });
    expect(stand.keys).toEqual([KEY]);
    expect(secrets.cards).toEqual([]);
  });

  it("keeps answering from the file while Secrets cannot take it, and moves once Secrets can", async () => {
    const stand = await jevStandIn();
    const later = attachLater();
    const { settings, files, build } = setup(stand.url, later.port);
    files.set("jev", KEY);
    const keys = build();
    await keys.move();
    expect(files.read("jev")).toBe(KEY);
    expect(keys.has("jev")).toBe(true);
    expect(await decide(keys, stand.url)).toMatchObject({ value: "right" });
    const secrets = integrationKeys();
    later.attach(secrets.keys);
    await keys.move();
    expect(files.has("jev")).toBe(false);
    expect(settings.getDecisionKeys().jev).toBe((await secrets.entries())[0]?.ref);
    expect(await decide(keys, stand.url)).toMatchObject({ value: "right" });
    expect(stand.keys).toEqual([KEY, KEY]);
  });

  it("never lands over a key the person gives while it moves", async () => {
    const stand = await jevStandIn();
    for (const order of ["move first", "set first"] as const) {
      const secrets = integrationKeys();
      const { settings, files, build } = setup(stand.url, secrets.keys);
      files.set("jev", "ts-live-invented-earlier-key");
      const keys = build();
      await (order === "move first"
        ? Promise.all([keys.move(), keys.set("jev", KEY)])
        : Promise.all([keys.set("jev", KEY), keys.move()]));
      const entries = await secrets.entries();
      expect(entries, order).toHaveLength(1);
      expect(settings.getDecisionKeys(), order).toEqual({ jev: entries[0]?.ref });
      expect(files.has("jev"), order).toBe(false);
    }
    const secrets = integrationKeys();
    const { files, build } = setup(stand.url, secrets.keys);
    files.set("jev", "ts-live-invented-earlier-key");
    const keys = build();
    await Promise.all([keys.move(), keys.set("jev", KEY)]);
    await decide(keys, stand.url);
    expect(stand.keys).toEqual([KEY]);
  });
});

/**
 * The rule, from INF-11679's constraint that existing saved keys keep
 * working after the move: whatever step a move stops at - before it saves
 * the reference, before it keeps the key, before it removes the file, or not
 * at all - and however often it stops, the key keeps answering meanwhile,
 * and the next move that finishes leaves exactly one Secrets entry holding
 * it, named by the settings, and no file.
 */
describe("the move, stopped at any step", () => {
  const STEPS = ["reference", "name", "keep", "remove", "none"] as const;
  type Step = (typeof STEPS)[number];

  /**
   * The key owner whose move stops just before `stop.at`. One owner serves
   * every start of a case: between starts it holds nothing but settled work,
   * and Secrets, the settings and the file keep the rest.
   */
  function stopping(
    stop: { at: Step },
    secrets: DecisionKeysDeps["secrets"],
    base: ReturnType<typeof setup>,
    url: string,
  ) {
    const halt = (step: Step) => {
      if (step === stop.at) throw new Error(`stopped before ${step}`);
    };
    return decisionKeys({
      secrets: {
        ...secrets,
        shown: () => secrets.shown(),
        registerBroker: (broker) => secrets.registerBroker(broker),
        use: (input) => secrets.use(input),
        forgetHidden: (ref) => secrets.forgetHidden(ref),
        reference: async (label) => {
          halt("reference");
          return secrets.reference(label);
        },
        keepHidden: async (input) => {
          halt("keep");
          return secrets.keepHidden(input);
        },
      },
      files: {
        has: (id) => base.files.has(id),
        read: (id) => base.files.read(id),
        set: (id, key) => base.files.set(id, key),
        remove: (id) => {
          halt("remove");
          base.files.remove(id);
        },
      },
      settings: {
        getDecisionKeys: () => base.settings.getDecisionKeys(),
        readDecisionKeys: () => base.settings.readDecisionKeys(),
        setDecisionKey: (id, ref) => {
          halt("name");
          base.settings.setDecisionKey(id, ref);
        },
      },
      endpoint: () => url,
    });
  }

  it("keeps the key answering and ends with one entry, named, and no file, for every pair of stops", async () => {
    const stand = await jevStandIn();
    let cases = 0;
    for (const first of STEPS)
      for (const second of STEPS) {
        const secrets = integrationKeys();
        const base = setup(stand.url, secrets.keys);
        base.files.set("jev", KEY);
        const stop: { at: Step } = { at: first };
        const keys = stopping(stop, secrets.keys, base, stand.url);
        for (const at of [first, second, "none" as const]) {
          stop.at = at;
          await keys.move();
          const label = `${first}, then ${second}, then ${at}`;
          expect(keys.has("jev"), label).toBe(true);
          stand.keys.length = 0;
          expect(await decide(keys, stand.url), label).toMatchObject({ value: "right" });
          expect(stand.keys, label).toEqual([KEY]);
        }
        const entries = await secrets.entries();
        const label = `${first}, then ${second}`;
        expect(entries, label).toHaveLength(1);
        expect(base.settings.getDecisionKeys(), label).toEqual({ jev: entries[0]?.ref });
        expect(base.files.has("jev"), label).toBe(false);
        cases += 1;
      }
    expect(cases).toBe(STEPS.length ** 2);
  }, 120_000);
});
