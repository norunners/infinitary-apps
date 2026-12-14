import { execFile } from "node:child_process";
import { chmodSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { secretBringRows } from "@shared/secretBring";
import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { channelFixture, shell } from "../../../tests/helpers/axiChannelFixture";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import type { SecretAskInput } from "../secrets/asks";
import { SecretBrings } from "../secrets/bring";
import {
  SECRET_ASK_WORDS,
  SECRET_BRING_WORDS,
  SECRETS_CHECK_WORDS,
  SECRETS_ELSEWHERE_HELP,
} from "../secrets/commandWords";
import { ProtectedSecrets } from "../secrets/protected";
import { type Injection, SECRETS_COMMAND, SecretRequests } from "../secrets/requests";

const { openChannel } = channelFixture(bundleAxiProcess);

// Intent: INF-1085 piece 1 and INF-1093's accepted exact-operation boundary.
// Disposable adapters prove orchestration, NOT native custody or authentication.
describe("the Secrets command's disposable operation proof", () => {
  it("discovers, waits, executes once, withholds raw recipient output, reads status and cancels", async () => {
    const channel = await openChannel();
    const value = "invented-disposable-service-token";
    let received: Injection | undefined;
    let executions = 0;
    let captured = "";
    const owner = new SecretRequests({
      list: async () => [{ ref: "s1", label: "Disposable staging", version: "1" }],
      authenticate: async (_id, _digest, _expires, proof) => proof === "fixture-fresh-auth",
      prepare: async (input) => {
        received = input;
        if (input.env.SERVICE_TOKEN !== "s1" || input.argv[0] !== "disposable-recipient")
          return undefined;
        return {
          digest: "fixture-checked-recipient-and-version",
          rule: "ask",
          current: async () => true,
          execute: async () => {
            executions++;
            // The actual recipient receives the invented value; its raw output stays private.
            const base = hostEnv();
            const result = await new Promise<{ exitCode: number }>((resolve, reject) => {
              execFile(
                process.execPath,
                [
                  "-e",
                  "process.stdout.write(process.env.SERVICE_TOKEN); process.stderr.write(Buffer.from(process.env.SERVICE_TOKEN).toString('base64')); process.exitCode=7",
                ],
                {
                  env: { PATH: base.PATH, SERVICE_TOKEN: value },
                },
                (error, stdout, stderr) => {
                  captured = stdout + stderr;
                  expect(stdout === value).toBe(true);
                  expect(stderr === Buffer.from(value).toString("base64")).toBe(true);
                  if (error && typeof error.code !== "number") reject(error);
                  else resolve({ exitCode: error ? Number(error.code) : 0 });
                },
              );
            });
            return result;
          },
          dispose: async () => {
            captured = "";
          },
        };
      },
    });
    const grant = channel.grant("disposable-secrets", { secrets: owner });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const outputs: string[] = [];
    outputs.push((await run([])).stdout);
    expect(outputs[0]).toContain("Disposable staging");
    expect(decode((await run(["show", "s1"])).stdout)).toMatchObject({
      secret: { ref: "s1", label: "Disposable staging" },
    });
    expect(decode((await run(["show", "not-linked"])).stdout)).toEqual({ unavailable: true });
    const args = [
      "inject",
      "--env",
      '{"SERVICE_TOKEN":"s1"}',
      "--reason",
      "Check staging",
      "--id",
      "staging-1",
      "--",
      "disposable-recipient",
    ];
    const waiting = await run(args);
    expect(waiting.exitCode).toBe(0);
    const receipt = (decode(waiting.stdout) as { receipt: { request: string; state: string } })
      .receipt;
    expect(receipt.state).toBe("waiting");
    expect(executions).toBe(0);
    outputs.push(waiting.stdout);
    // The command process has exited, so another command can run while approval waits.
    outputs.push((await run(["status", receipt.request])).stdout);
    expect(received?.env).toEqual({ SERVICE_TOKEN: "s1" });
    // Relative arguments resolve from the folder the crewmate's shell ran the command in.
    expect(received?.cwd).toBe(process.cwd());
    await owner.approve(receipt.request, "fixture-fresh-auth");
    const completed = await run(["status", receipt.request]);
    expect(decode(completed.stdout)).toMatchObject({
      receipt: { state: "completed", exitCode: 7 },
    });
    outputs.push(completed.stdout, (await run(args)).stdout);
    expect(executions).toBe(1);
    expect(captured).toBe("");
    const next = await run(args.map((arg) => (arg === "staging-1" ? "staging-2" : arg)));
    const cancelled = (decode(next.stdout) as { receipt: { request: string } }).receipt;
    outputs.push((await run(["cancel", cancelled.request])).stdout);
    await owner.approve(cancelled.request, "fixture-fresh-auth");
    expect(owner.status(cancelled.request)?.state).toBe("cancelled");
    expect(executions).toBe(1);
    expect(outputs.join("\n")).not.toContain(value);
    expect(outputs.join("\n")).not.toContain(Buffer.from(value).toString("base64"));
    for (const op of ["get", "approve", "export"]) expect((await run([op])).exitCode).not.toBe(0);
    expect((await run(["inject", "--unexpected"])).exitCode).toBe(2);
    for (const mapping of [
      '{"SERVICE_TOKEN":"s1","SERVICE_TOKEN":"s2"}',
      '{"SERVICE_TOKEN":"s1","SERVICE_\\u0054OKEN":"s2"}',
      '{"NODE_OPTIONS":"s1"}',
      '{"SERVICE_TOKEN":null}',
    ]) {
      const malformed = await run(args.map((arg, i) => (i === 2 ? mapping : arg)));
      expect(malformed.exitCode).toBe(2);
    }

    const unavailable = channel.grant("ordinary-unmigrated-task", {});
    expect((await shell(unavailable, [], {}, SECRETS_COMMAND)).stdout).toContain("NO_TOOL");
  });

  // Intent: INF-1690's plan, piece 3, the captain's answer "With the crew. Every
  // request is already checked before its card": the crew checks the exact run
  // from its own shell's folder, hears which check failed in the host's words,
  // and an inject that failed its checks says so instead of a bare refusal.
  it("pre-checks the exact run from the shell's folder and names the failed check", async () => {
    const channel = await openChannel();
    const checked: unknown[] = [];
    const owner = new SecretRequests({
      list: async () => [{ ref: "s1", label: "Disposable staging", version: "1" }],
      authenticate: async () => false,
      check: async (input) => {
        checked.push(input);
        return input.argv[0] === "./missing.sh"
          ? { problem: "program" }
          : { decision: "ask", program: "/bin/sh", files: [], folder: input.cwd ?? "" };
      },
      prepare: async () => undefined,
    });
    const grant = channel.grant("checked-secrets", { secrets: owner });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const check = (program: string) =>
      run(["check", "--env", '{"SERVICE_TOKEN":"s1"}', "--", program]);
    const missing = await check("./missing.sh");
    expect(missing.exitCode).toBe(0);
    expect(decode(missing.stdout)).toEqual({
      check: { problem: "program" },
      help: SECRETS_CHECK_WORDS.problem.program,
    });
    expect(decode((await check("/bin/sh")).stdout)).toEqual({
      check: { decision: "ask", program: "/bin/sh", files: [], folder: process.cwd() },
      help: SECRETS_CHECK_WORDS.decision.ask,
    });
    expect(checked).toEqual([
      { env: { SERVICE_TOKEN: "s1" }, argv: ["./missing.sh"], cwd: process.cwd() },
      { env: { SERVICE_TOKEN: "s1" }, argv: ["/bin/sh"], cwd: process.cwd() },
    ]);
    // A check asks no one and keeps nothing: no request exists afterwards.
    expect(owner.receipts()).toEqual([]);
    expect((await run(["check", "--env", '{"NODE_OPTIONS":"s1"}', "--", "/bin/sh"])).exitCode).toBe(
      2,
    );
    const refused = await run([
      "inject",
      "--env",
      '{"SERVICE_TOKEN":"s1"}',
      "--reason",
      "Check staging",
      "--id",
      "staging-1",
      "--",
      "./missing.sh",
    ]);
    expect(decode(refused.stdout)).toMatchObject({
      receipt: { state: "unavailable" },
      help: SECRETS_CHECK_WORDS.refused,
    });
  });

  // Intent: INF-4239, direction A: a crewmate asks by name, place and reason,
  // never a value, and hears at once that the card waits; several secrets ask
  // on one card; cancel withdraws the ask by the id it asked with.
  it("asks to keep secrets by name and place, and cancels the ask by its id", async () => {
    const channel = await openChannel();
    const owner = new SecretRequests({
      list: async () => [],
      authenticate: async () => false,
      prepare: async () => undefined,
    });
    const asked: SecretAskInput[] = [];
    const waiting = new Set<string>();
    const grant = channel.grant("asking-secrets", {
      secrets: {
        list: owner.list.bind(owner),
        receipts: owner.receipts.bind(owner),
        check: owner.check.bind(owner),
        inject: owner.inject.bind(owner),
        cancel: owner.cancel.bind(owner),
        status: owner.status.bind(owner),
        ask: async (input) => {
          asked.push(input);
          waiting.add(input.id);
          return { ask: input.id, state: "waiting" };
        },
        cancelAsk: (id) => waiting.delete(id),
      },
    });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const one = await run([
      "ask",
      "--name",
      "Stripe test key",
      "--place",
      "Test",
      "--reason",
      "Charge the test card",
      "--id",
      "stripe",
    ]);
    expect(one.exitCode).toBe(0);
    expect(decode(one.stdout)).toEqual({
      ask: { ask: "stripe", state: "waiting" },
      help: SECRET_ASK_WORDS.waiting,
    });
    const many = await run([
      "ask",
      "--secrets",
      '[{"name":"Webhook secret"},{"replace":"stripe-old"}]',
      "--reason",
      "Rotate the webhook",
      "--id",
      "rotate",
    ]);
    expect(many.exitCode).toBe(0);
    expect(asked).toEqual([
      {
        id: "stripe",
        reason: "Charge the test card",
        secrets: [{ name: "Stripe test key", place: "Test" }],
      },
      {
        id: "rotate",
        reason: "Rotate the webhook",
        secrets: [{ name: "Webhook secret" }, { replace: "stripe-old" }],
      },
    ]);
    for (const args of [
      ["ask", "--name", "Key", "--id", "a"],
      ["ask", "--name", "Key", "--replace", "stripe-old", "--reason", "r", "--id", "a"],
      ["ask", "--secrets", '[{"name":"Key","value":"sk_test_x"}]', "--reason", "r", "--id", "a"],
    ])
      expect((await run(args)).exitCode).toBe(2);
    expect(asked).toHaveLength(2);
    expect(decode((await run(["cancel", "stripe"])).stdout)).toEqual({
      ask: { ask: "stripe", state: "withdrawn" },
    });
    expect(waiting.has("stripe")).toBe(false);
  });

  // Intent: INF-4718's plan, piece 1, approved by the captain: a crewmate
  // brings secrets from another tool through its own shell and never sees a
  // value - not in the bring's answer, its status or its cancel.
  it("brings secrets from another tool by name, and the shell never receives a value", async () => {
    const marker = "av_invented_channel_marker_4718";
    const project = realpathSync(scratchDir("infinitary-axi-bring-"));
    const av = join(project, "av");
    writeFileSync(av, `#!/bin/sh\nprintf 'TOKEN=${marker}\\0'\necho '${marker}' >&2\n`);
    chmodSync(av, 0o755);
    const store = await ProtectedSecrets.open({
      dir: scratchDir("infinitary-axi-bring-store-"),
      custody: disposableCustody(),
      initialize: true,
      environment: () => hostEnv(),
      authentication: { available: async () => true, confirm: async () => true },
    });
    const owner = new SecretRequests(store);
    const cards: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const brings = new SecretBrings({
      owner: async () => store,
      offered: true,
      environment: () => hostEnv(),
      raise: (card) => {
        cards.push(card);
      },
      withdraw: () => {},
      changed: () => {},
      brought: () => {},
    });
    const channel = await openChannel();
    const grant = channel.grant("bringing-secrets", {
      secrets: {
        list: owner.list.bind(owner),
        receipts: owner.receipts.bind(owner),
        check: owner.check.bind(owner),
        inject: owner.inject.bind(owner),
        cancel: owner.cancel.bind(owner),
        status: owner.status.bind(owner),
        ...brings.commandFor("bringing-secrets"),
      },
    });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const from = (secrets: string) =>
      `{"tool":"Automic Vault","source":{"run":["${av}","inject"]},"reads":"env0","secrets":${secrets}}`;
    const outputs: string[] = [];
    const asked = await run([
      "bring",
      "--from",
      from('[{"name":"TOKEN","as":"Vault token"}]'),
      "--reason",
      "Move the vault token",
      "--id",
      "vault",
    ]);
    outputs.push(asked.stdout);
    expect(asked.exitCode).toBe(0);
    expect(decode(asked.stdout)).toEqual({
      bring: { bring: "vault", state: "waiting" },
      help: SECRET_BRING_WORDS.waiting,
    });
    const refused = await run([
      "bring",
      "--from",
      from('[{"name":"TOKEN","value":"x"}]'),
      "--reason",
      "r",
      "--id",
      "other",
    ]);
    expect(refused.exitCode).toBe(2);
    expect(cards).toHaveLength(1);
    const card = cards[0];
    const offer = card && secretBringRows({ ...card, author: "host" });
    if (!offer) throw new Error("No rows on the card.");
    expect(
      await brings.bringInto({ pass: offer.pass, picked: offer.rows.map((row) => row.id) }),
    ).toEqual({
      brought: true,
    });
    const status = await run(["status", "vault"]);
    outputs.push(status.stdout);
    expect(decode(status.stdout)).toMatchObject({
      bring: {
        bring: "vault",
        state: "kept",
        secrets: [{ name: "Vault token", outcome: "kept", version: 1 }],
      },
    });
    outputs.push((await run(["list"])).stdout);
    outputs.push((await run(["cancel", "vault"])).stdout);
    const said = outputs.join("\n");
    expect(said).not.toContain(marker);
    expect(said).not.toContain(Buffer.from(marker).toString("base64"));
  });

  it("gives a task on another computer the catalog alone: list and show answer, every use is unavailable", async () => {
    // INF-1109's revision spec: "Treat all crewmates consistently ... send metadata only. Do not
    // move values, grant remote execution or construct production custody as a shortcut."
    const channel = await openChannel();
    const staging = {
      ref: "staging-db",
      label: "Staging database password",
      version: "2",
      environment: "Staging",
    };
    let lists = 0;
    const grant = channel.grant("placed-secrets", {
      secretsCatalog: {
        list: async () => {
          lists++;
          return [staging];
        },
      },
    });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    expect(decode((await run(["list"])).stdout)).toEqual({ secrets: [staging], requests: [] });
    expect(decode((await run(["show", "staging-db"])).stdout)).toEqual({ secret: staging });
    expect(lists).toBe(2);
    const inject = await run([
      "inject",
      "--env",
      '{"DATABASE_PASSWORD":"staging-db"}',
      "--reason",
      "Run the staging migration",
      "--id",
      "migrate-staging",
      "--",
      "/bin/sh",
      "./scripts/migrate.sh",
    ]);
    expect(decode(inject.stdout)).toEqual({ unavailable: true, help: SECRETS_ELSEWHERE_HELP });
    for (const op of ["status", "cancel"]) {
      expect(decode((await run([op, "migrate-staging"])).stdout)).toEqual({
        unavailable: true,
        help: SECRETS_ELSEWHERE_HELP,
      });
    }
    // A use never even read the catalog: nothing past the list is reachable from there.
    expect(lists).toBe(2);
  });
});
