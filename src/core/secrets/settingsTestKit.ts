import { generateKeyPairSync, sign } from "node:crypto";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { SECRET_DEVICE_WORDS, SECRET_ROW_VALUE, secretRowField } from "@shared/secrets";
import { expect, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type RowsDecisionKind, rowsDecisionMessage } from "./approvals";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

/**
 * What the Secrets controller's card tests share (settings.sharedCard.test.ts,
 * settings.deviceTask.test.ts): a real SecretsSettings over ProtectedSecrets
 * with disposable custody and a counting system confirmation, a working
 * folder with a script that notes each run, and an approving device, a real
 * P-256 key enrolled through the card's own Confirm, that signs a card's
 * rows as one list. Tests only; no app code imports it.
 */

export type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;
export type Answers = { name: string; values: string[] }[];

export function fixture(options: { canConfirm?: boolean } = {}) {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-shared-card-");
  const cards: Raised[] = [];
  const withdrawn: string[] = [];
  const heard: { task: string; state: string }[] = [];
  const reasons: string[] = [];
  let confirms = 0;
  const settings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
        environment: () => ({}),
        authentication: {
          available: async () => options.canConfirm !== false,
          confirm: async (reason) => {
            confirms += 1;
            reasons.push(reason);
            return true;
          },
        },
      }),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: (id) => {
      withdrawn.push(id);
    },
    changed: () => {},
    settled: (task, receipt) => {
      heard.push({ task, state: receipt.state });
    },
    taskOpen: () => true,
    // i18n-exempt: a test task's stand-in title, never shown to a person
    taskTitle: (task) => `Title of ${task}`,
  });
  const put = (ref: string) =>
    settings.put({
      ref,
      label: ref,
      value: `invented-${ref}`,
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
  /** The newest drawing of each card still up. */
  const up = () => {
    const newest = new Map<string, Raised>();
    for (const card of cards) newest.set(card.id, card);
    return [...newest.values()].filter((card) => !withdrawn.includes(card.id));
  };
  const click = async (label: string, card: Raised | undefined, answers?: Answers) => {
    const effect = card?.actions.find((action) => action.label === label)?.effect;
    if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
      throw new Error(`No trusted action labelled ${label} on ${card?.id}.`);
    await settings.decide(effect.arg, "card", undefined, answers);
  };
  const state = async (request: string) =>
    (await settings.view()).uses.find((use) => use.request === request)?.state ??
    (await settings.view()).history.find((item) => item.request === request)?.state;
  const ended = (request: string) =>
    vi.waitFor(async () =>
      expect(["completed", "failed", "denied", "cancelled"]).toContain(await state(request)),
    );
  return {
    settings,
    cards,
    up,
    put,
    click,
    state,
    ended,
    heard,
    reasons,
    confirms: () => confirms,
  };
}

export async function scriptFolder() {
  const cwd = await realpath(scratchDir("secrets-shared-card-work-"));
  const ran = join(cwd, "ran");
  // i18n-exempt: the test script's own shell text, never shown to a person
  await writeFile(join(cwd, "upload.sh"), `test -n "$KEY" && echo "$*" >> "${ran}"\n`);
  return {
    cwd,
    script: join(cwd, "upload.sh"),
    ran: async () =>
      (await readFile(ran, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).sort(),
  };
}

export type Fixture = ReturnType<typeof fixture>;
export type ScriptFolder = Awaited<ReturnType<typeof scriptFolder>>;

export const ask = (
  f: Fixture,
  w: ScriptFolder,
  task: string,
  id: string,
  argv: string[],
  ref = "release-key",
) =>
  f.settings
    .commandFor({ task })
    // i18n-exempt: a test run's stand-in reason, never shown to a person
    .inject({ id, reason: `Upload ${id}`, cwd: w.cwd, argv, env: { KEY: ref } });

/** A click's reading of the boxes: each listed row ticked unless named in `unticked`. */
export const boxes = (requests: readonly string[], unticked: readonly string[] = []): Answers =>
  requests.map((request) => ({
    name: secretRowField(request),
    values: unticked.includes(request) ? [] : [SECRET_ROW_VALUE],
  }));

export const DEVICE = "7C1E5B2A-3D4F-4E6A-9B8C-0D1E2F3A4B5C";

export const cardOfUse = (f: Fixture) =>
  f.up().find((one) => one.id.startsWith("card-secrets-use-"))?.id ?? "";

export async function enrolled(f: Fixture) {
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  await f.settings.enroll({
    device: DEVICE,
    label: "iPhone",
    key: key.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  });
  await f.click(
    SECRET_DEVICE_WORDS.confirm,
    f.up().find((card) => card.actions.some(({ label }) => label === SECRET_DEVICE_WORDS.confirm)),
  );
  return key.privateKey;
}

/** The pass of the card's answer as drawn now: Only this time, or Allow for this task (or for each task). */
export const passOf = (
  f: Fixture,
  card: string,
  answer: "allow-once" | "allow-task" = "allow-once",
) =>
  f
    .up()
    .find((one) => one.id === card)
    ?.actions.find(({ id }) => id.startsWith(`${answer}:`))?.id ?? "";

/**
 * What the device read, and its one signature over `signed` in that order,
 * as `kind` (Only this time by default), sent with the pass of the drawing
 * pressed (`pass`), by default the card's matching answer as it reads.
 */
export async function signRows(
  f: Fixture,
  key: ReturnType<typeof generateKeyPairSync>["privateKey"],
  signed: string[],
  pass?: string,
  kind: RowsDecisionKind = "once",
) {
  const approvals = await f.settings.approvals(DEVICE);
  if (!approvals.home || !approvals.device) throw new Error("The device is not enrolled.");
  const rows = signed.map((request) => {
    const row = approvals.waiting.find((one) => one.request === request);
    if (!row?.nonce) throw new Error(`No challenge for ${request}.`);
    return { request, digest: row.digest, nonce: row.nonce, expires: row.expires };
  });
  const signature = sign(
    "sha256",
    Buffer.from(
      rowsDecisionMessage({
        home: approvals.home,
        device: DEVICE,
        generation: approvals.device.generation,
        uses: rows,
        ...(kind === "task" ? { kind } : {}),
      }),
    ),
    key,
  ).toString("base64");
  return {
    approvals,
    input: (card: string, refused: string[]) =>
      ({
        kind: "allow-rows",
        card,
        pass: pass ?? passOf(f, card, kind === "task" ? "allow-task" : "allow-once"),
        device: DEVICE,
        generation: approvals.device?.generation ?? 0,
        uses: rows.map(({ request, nonce }) => ({ request, nonce })),
        refused,
        signature,
        ...(kind === "task" ? { allows: "task" as const } : {}),
      }) as const,
  };
}
