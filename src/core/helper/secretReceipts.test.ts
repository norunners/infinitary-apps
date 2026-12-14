import { readFileSync } from "node:fs";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { SECRETS_WORDS, type SecretEntryInput } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { SecretCustody } from "../secrets/custody";
import { ProtectedSecrets } from "../secrets/protected";
import { SecretsSettings } from "../secrets/settings";
import { PlacedTasks } from "./placedTasks";
import { SecretUsesThere } from "./secretUses";

// Intent: INF-11366's plan, part 7, approved by the captain: "a work
// computer's secret receipts for a task live in memory and empty at restart:
// keep them on disk there, never a value, so status answers after a restart
// as the home's durable receipt does". The home's Secrets and that computer's
// command are the real owners, joined by the work requests they would send;
// the task's folder there is the real `PlacedTasks` folder, and a restart
// there is a new command over the same folder, as the app makes one. Custody
// and the home's confirmation are stand-ins, and the program is a real
// /bin/sh run of an invented token.
//
// Integration budget (docs/test-cohorts.md): each case starts at most one
// /bin/sh program through the recipient's private copies.
const BUDGET = { timeout: 15_000 };
// The program runs in its own process and the use ends after it exits, with no
// promise the test holds; a loaded computer takes seconds, not the default one.
const SETTLED = { timeout: 10_000 };
const TOKEN = "ghp_invented-receipts-11366-token";
const INPUT = {
  ref: "deploy-token",
  label: "Deploy token",
  value: TOKEN,
  expectedVersion: 0,
  expectedRevision: null,
  environment: "Production",
} satisfies SecretEntryInput;
const BUILD_MAC = { id: "work-mac-1", label: "Build Mac" };
const TASK = "deploy-task";
type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;

/** The home's Secrets over one folder; `again` opens the same folder as a restarted home does. */
function home(
  dir = scratchDir("secret-receipts-home-"),
  custody: SecretCustody = disposableCustody(),
) {
  const cards: Raised[] = [];
  const ended: string[] = [];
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
    settled: (_task, receipt) => {
      ended.push(receipt.request);
    },
    changed: () => {},
    taskTitle: () => "Deploy the site",
  });
  const click = async (label: string) => {
    const effect = cards.at(-1)?.actions.find((action) => action.label === label)?.effect;
    if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
      throw new Error("No trusted action with that label.");
    await settings.decide(effect.arg);
  };
  return { settings, ended, click, again: () => home(dir, custody) };
}

/** That computer's task folder, and its command for the task as the app makes one. */
function workComputer() {
  const tasks = new PlacedTasks(scratchDir("secret-receipts-work-"));
  tasks.ensure(TASK);
  const runsDir = scratchDir("secret-receipts-runs-");
  const command = (settings: SecretsSettings) => {
    const context = { task: TASK, computer: BUILD_MAC };
    let calls = 0;
    return new SecretUsesThere({
      home: {
        list: async () => [],
        use: (input) => settings.elsewhere(context, structuredClone(input)),
        take: (request) => {
          calls += 1;
          return settings.take(context, request, `take-${calls}`);
        },
      },
      runsDir,
      environment: () => ({ PATH: "/usr/bin:/bin" }),
      kept: {
        read: () => tasks.secretReceipts(TASK),
        write: (receipts) => tasks.keepSecretReceipts(TASK, receipts),
      },
    });
  };
  const file = () => readFileSync(join(tasks.folders(TASK).root, "secret-receipts.json"), "utf8");
  return { command, file };
}

async function program() {
  const cwd = await realpath(scratchDir("secret-receipts-task-"));
  const out = join(cwd, "received.txt");
  const script = join(cwd, "deploy.sh");
  await writeFile(script, `printf '%s' "$DEPLOY_TOKEN" > '${out}'\n`);
  return {
    use: (id: string) => ({
      id,
      reason: "Deploy the site",
      cwd,
      argv: ["/bin/sh", script],
      env: { DEPLOY_TOKEN: INPUT.ref },
    }),
    received: () => readFile(out, "utf8").catch(() => ""),
  };
}

describe("a work computer's Secrets receipts across a restart there", () => {
  it(
    "lists and answers a completed use after that computer starts again, keeping no value",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(INPUT);
      const work = workComputer();
      const run = await program();
      const first = work.command(h.settings);
      const asked = await first.inject(run.use("deploy"));
      expect(asked.state).toBe("waiting");
      await h.click(SECRETS_WORDS.once);
      await vi.waitFor(() => expect(h.ended).toEqual([asked.request]), SETTLED);
      expect(await run.received()).toBe(TOKEN);
      expect(await first.status(asked.request)).toEqual({
        request: asked.request,
        state: "completed",
        exitCode: 0,
      });

      // That computer started again: the home hears its conversation there is gone.
      h.settings.elsewhereGone({ task: TASK, computer: BUILD_MAC.id });
      const again = work.command(h.settings);
      expect(again.receipts()).toEqual([
        { request: asked.request, state: "completed", exitCode: 0 },
      ]);
      expect(await again.status(asked.request)).toEqual({
        request: asked.request,
        state: "completed",
        exitCode: 0,
      });
      expect(work.file()).not.toContain(TOKEN);
      expect(work.file()).not.toContain(Buffer.from(TOKEN).toString("base64"));

      // The home started again too, and no longer knows the use as this task's there.
      const restarted = work.command(h.again().settings);
      expect(await restarted.status(asked.request)).toEqual({
        request: asked.request,
        state: "completed",
        exitCode: 0,
      });
    },
  );

  it(
    "answers the home's own ending of a use left waiting when only that computer started again",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(INPUT);
      const work = workComputer();
      const run = await program();
      const asked = await work.command(h.settings).inject(run.use("deploy-cut-off"));
      expect(asked.state).toBe("waiting");

      // That computer started again while the home ran on: the home withdrew the use.
      h.settings.elsewhereGone({ task: TASK, computer: BUILD_MAC.id });
      const again = work.command(h.settings);
      await vi.waitFor(
        async () =>
          expect(await again.status(asked.request)).toEqual({
            request: asked.request,
            state: "cancelled",
          }),
        SETTLED,
      );
      expect(again.receipts()).toEqual([{ request: asked.request, state: "cancelled" }]);
      expect(await run.received()).toBe("");
    },
  );

  it(
    "reads a use still waiting when that computer stopped as the home's journal reads one",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(INPUT);
      const work = workComputer();
      const run = await program();
      const asked = await work.command(h.settings).inject(run.use("deploy-waiting"));
      expect(asked.state).toBe("waiting");

      // Both sides started again: nothing follows the use, and the home's journal ended it.
      const restarted = work.command(h.again().settings);
      expect(restarted.receipts()).toEqual([{ request: asked.request, state: "invalidated" }]);
      expect(await restarted.status(asked.request)).toEqual({
        request: asked.request,
        state: "invalidated",
      });
      expect(await run.received()).toBe("");
    },
  );
});
