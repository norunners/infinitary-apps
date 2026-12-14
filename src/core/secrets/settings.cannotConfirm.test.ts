import { generateKeyPairSync, sign } from "node:crypto";
import { copyFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import {
  SECRET_DEVICE_WORDS,
  SECRETS_WORDS,
  type SecretsDesktop,
  type SecretsInstall,
} from "@shared/secrets";
import { placedSecretUseAnswerSchema } from "@shared/workSecrets";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../askedFromAView";
import { CONTRACT_CHANGES, listsChange } from "../connection/contractChanges";
import { SecretUsesThere } from "../helper/secretUses";
import { usesForComputer } from "../orchestrator/crewToolHooks";
import { decisionMessage } from "./approvals";
import { SecretBrings } from "./bring";
import { SECRET_ASK_WORDS, SECRET_BRING_WORDS } from "./commandWords";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

// Intent: INF-7687's reproduction of issue #150, Secrets approvals that never
// complete on a Linux AppImage install. Without its polkit action the system
// answers available() false and confirm() false (checked on Ubuntu 22.04 with
// polkit 0.105), so every Allow the use card offered came back with "No
// confirmation was accepted" and ran nothing. A card offers no Allow its
// computer cannot carry out, says why, and nothing asks the system to confirm.
// INF-7715's approved plan, the captain's pick "Keep it for your sign-ins;
// turn off the crew's part and say why": on such a computer Settings keeps no
// new secret, the crew's check, use, ask and bring answer before any card,
// and no phone's code card goes up; a saved Allow and a task's own allowance
// still run, an ask or bring already waiting still waits, a computer that runs
// work hears the same reason (or the older answer, built before it), and an
// enrolled phone keeps every use allowable once from there.
// INF-9917, grown from outside report #347 ("on the phone without naming which
// device"): where only an enrolled phone or Mac can allow, the card names each
// by its label and the approvals answer lists them for the views' notes.
// #479, after INF-11736's reproduction: on a deb, rpm or Arch install whose
// own desktop polkit cannot reach, Settings' notice names setting up an
// approving device instead, so the view says why while the crew's part is off.
// Custody and the system confirmation are disposable stand-ins; the program is
// a real /bin/sh script and the phone's key and signature are real P-256 ones.

type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;
const PHONE = "3B9E1D52-7A4C-4F18-8D6E-2C5A9F0B7E41";

function fixture(
  installed: { install?: SecretsInstall; desktop?: () => Promise<SecretsDesktop | undefined> } = {},
) {
  const dir = scratchDir("secrets-cannot-confirm-");
  const custody = disposableCustody();
  const cards: Raised[] = [];
  let canConfirm = true;
  let confirms = 0;
  const controlOff = new Set<string>();
  const settings = new SecretsSettings({
    ...installed,
    open: (initialize) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
        approves: (paired) => !controlOff.has(paired),
        environment: () => ({}),
        authentication: {
          available: async () => canConfirm,
          confirm: async () => {
            confirms += 1;
            return canConfirm;
          },
        },
      }),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
  });
  const click = async (label: string, card = cards.at(-1)) => {
    const effect = card?.actions.find((action) => action.label === label)?.effect;
    if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
      throw new Error(`No trusted action labelled ${label}.`);
    await settings.decide(effect.arg);
  };
  const keepDeployment = () =>
    settings.put({
      ref: "website-staging",
      label: "Website deployment",
      value: "invented-staging-deploy-token",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "Staging",
    });
  const command = settings.commandFor({ task: "deploy-task" });
  const deployRun = async () => {
    const cwd = await realpath(scratchDir("secrets-cannot-confirm-run-"));
    const script = join(cwd, "deploy.sh");
    await writeFile(script, 'test -n "$DEPLOY_TOKEN"\n');
    return { cwd, argv: ["/bin/sh", script], env: { DEPLOY_TOKEN: "website-staging" } };
  };
  const deploy = async (run?: Awaited<ReturnType<typeof deployRun>>, id = "deploy-1") => {
    if (!run) await keepDeployment();
    const asked = await command.inject({
      id,
      reason: "Deploy the website to staging",
      ...(run ?? (await deployRun())),
    });
    const card = () => cards.findLast((one) => one.id === `card-secrets-use-${asked.request}`);
    const labels = () => card()?.actions.map((action) => action.label);
    const state = async () =>
      (await settings.view()).uses.find((one) => one.request === asked.request)?.state;
    return { asked, card, labels, state };
  };
  return {
    settings,
    cards,
    brings: undefined as SecretBrings | undefined,
    click,
    command,
    keepDeployment,
    deployRun,
    deploy,
    confirms: () => confirms,
    cannotConfirm: () => {
      canConfirm = false;
    },
    turnOffControl: (paired: string) => {
      controlOff.add(paired);
    },
  };
}

/** A bring from an old vault, through the real bring owner over this fixture's Secrets. */
async function bringFrom(f: ReturnType<typeof fixture>, id: string) {
  const brings = new SecretBrings({
    owner: async () => (await f.settings.ready())?.protected,
    offered: true,
    environment: () => ({}),
    raise: (card) => {
      f.cards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
    brought: () => {},
    taskOpen: () => true,
    taskTitle: () => "Deploy the website",
  });
  f.brings ??= brings;
  return f.brings.commandFor("deploy-task").bring(
    {
      id,
      reason: "Move the staging keys from the old vault",
      from: { tool: "Old vault", source: { run: ["/usr/bin/env"] }, reads: "lines" },
    },
    await realpath(scratchDir("secrets-cannot-confirm-vault-")),
  );
}

describe("a use card on a computer that cannot confirm the person", () => {
  it("offers only Not now once the computer can no longer confirm, says why, and never asks the system", async () => {
    const f = fixture();
    const use = await f.deploy();
    expect(use.asked.state).toBe("waiting");
    // The card went up while this computer could confirm; it cannot by the press.
    f.cannotConfirm();
    await f.click(SECRETS_WORDS.always, use.card());
    expect(await use.state()).toBe("waiting");
    expect(use.labels()).toEqual([SECRETS_WORDS.deny]);
    expect(use.card()?.body).toContain(
      "This computer cannot confirm it is you, so it offers no Allow",
    );
    await f.click(SECRETS_WORDS.deny, use.card());
    expect(await use.state()).toBe("denied");
    expect(f.confirms()).toBe(0);
  });

  it("keeps Only this time for an enrolled phone, and a press here asks nothing and says where to allow", async () => {
    const f = fixture();
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const key = pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    await f.settings.put({
      ref: "calendar",
      label: "Planning calendar",
      value: "invented-calendar-token",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "Personal",
    });
    await f.settings.enroll({ device: PHONE, label: "Kun’s iPhone", key });
    await f.click(SECRET_DEVICE_WORDS.confirm);
    expect((await f.settings.view()).devices).toHaveLength(1);
    const enrolling = f.confirms();
    f.cannotConfirm();
    const use = await f.deploy();
    // A device signs Allow for this task too: here it is the one lasting allow (INF-10968's plan, part 3).
    const offered = [SECRETS_WORDS.once, SECRETS_WORDS.deny, SECRETS_WORDS.task];
    expect(use.labels()).toEqual(offered);

    await f.click(SECRETS_WORDS.once, use.card());
    expect(f.confirms()).toBe(enrolling);
    expect(await use.state()).toBe("waiting");
    expect((await f.settings.view()).message).toBe(
      "This computer cannot confirm it is you, so allow from Kun’s iPhone.",
    );
    expect(use.labels()).toEqual(offered);
    expect(use.card()?.body).toContain("allow from Kun’s iPhone.");

    // The phone carries out the Only this time this card kept.
    const approvals = await f.settings.approvals(PHONE);
    const waiting = approvals.waiting.find((one) => one.request === use.asked.request);
    if (!waiting?.nonce || !approvals.home) throw new Error("No challenge for the enrolled phone.");
    const fields = {
      home: approvals.home,
      device: PHONE,
      generation: 1,
      request: waiting.request,
      digest: waiting.digest,
      nonce: waiting.nonce,
      expires: waiting.expires,
    };
    const decided = await f.settings.decideRemotely({
      kind: "allow",
      request: waiting.request,
      device: PHONE,
      generation: 1,
      nonce: waiting.nonce,
      signature: sign("sha256", Buffer.from(decisionMessage(fields)), {
        key: pair.privateKey,
        dsaEncoding: "der",
      }).toString("base64"),
    });
    expect(["launched", "executing", "completed"]).toContain(decided.state);
  });
});

describe("Secrets on a computer that cannot confirm the person and has no approving phone or Mac", () => {
  it("reads nowhere in Settings, keeps no new secret, and still replaces one already kept", async () => {
    const f = fixture();
    await f.keepDeployment();
    f.cannotConfirm();
    const view = await f.settings.view();
    expect(view.allows).toBe("nowhere");
    const refused = await f.settings.put({
      label: "Release signing",
      value: "invented-release-signing-token",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    expect(refused.message).toBe(
      "This computer cannot confirm it is you, so no crewmate could use a new secret. Nothing was kept.",
    );
    expect(refused.entries.map((entry) => entry.label)).toEqual(["Website deployment"]);
    const replaced = await f.settings.put({
      ref: "website-staging",
      label: "Website deployment",
      value: "invented-staging-deploy-token-2",
      expectedVersion: 1,
      expectedRevision: view.entries[0]?.revision ?? null,
      environment: "Staging",
    });
    expect(replaced.message).toBe(SECRETS_WORDS.saved);
    expect(replaced.entries[0]?.version).toBe(2);
  });

  it("says why a package install's own desktop is out of reach, read only while the crew's part is off", async () => {
    let reads = 0;
    const desktop = async (): Promise<SecretsDesktop> => {
      reads += 1;
      return "none";
    };
    const f = fixture({ install: "package", desktop });
    await f.keepDeployment();
    expect((await f.settings.view()).desktop).toBeUndefined();
    expect(reads).toBe(0);
    f.cannotConfirm();
    expect((await f.settings.view()).desktop).toBe("none");

    const appImage = fixture({ install: "appimage", desktop });
    await appImage.keepDeployment();
    appImage.cannotConfirm();
    expect((await appImage.settings.view()).desktop).toBeUndefined();
    expect(reads).toBe(1);
  });

  it("answers the crew's check with confirmation, and its use raises no card", async () => {
    const f = fixture();
    await f.keepDeployment();
    f.cannotConfirm();
    const run = await f.deployRun();
    expect(await f.command.check(run)).toEqual({ problem: "confirmation" });
    const raised = f.cards.length;
    const use = await f.deploy(run);
    // The refusal itself says why, so the crew's command needs no second check.
    expect(use.asked).toMatchObject({ state: "unavailable", reason: "confirmation" });
    expect(f.cards).toHaveLength(raised);
    expect(f.confirms()).toBe(0);
  });

  it("answers a run this task's own allowance covers as before, and runs it", async () => {
    const f = fixture();
    await f.keepDeployment();
    const run = await f.deployRun();
    const first = await f.deploy(run, "deploy-first");
    await f.click(SECRETS_WORDS.task, first.card());
    await expect.poll(first.state).toBe("completed");
    f.cannotConfirm();
    // The pre-check answers allow for a run the allowance covers, as the run needs no card
    // (docs/secrets.md, "The crew's pre-check").
    expect(await f.command.check(run)).toMatchObject({ decision: "allow" });
    const raised = f.cards.length;
    const again = await f.deploy(run, "deploy-again");
    await expect.poll(again.state).toBe("completed");
    expect(f.cards).toHaveLength(raised);
  });

  // Review INF-7772's near match: an allowance for the same path and secrets
  // whose program has since changed covers nothing, so check and inject both
  // refuse it before any card, as the run itself would be refused.
  it("refuses a run whose program changed since this task's allowance, with no card", async () => {
    const f = fixture();
    await f.keepDeployment();
    const cwd = await realpath(scratchDir("secrets-cannot-confirm-binary-"));
    const program = join(cwd, "deploy");
    await copyFile("/usr/bin/true", program);
    const run = { cwd, argv: [program], env: { DEPLOY_TOKEN: "website-staging" } };
    const first = await f.deploy(run, "deploy-first");
    await f.click(SECRETS_WORDS.task, first.card());
    await expect.poll(first.state).toBe("completed");
    await copyFile("/usr/bin/false", program);
    f.cannotConfirm();
    expect(await f.command.check(run)).toEqual({ problem: "confirmation" });
    const raised = f.cards.length;
    const again = await f.deploy(run, "deploy-changed");
    expect(again.asked).toMatchObject({ state: "unavailable", reason: "confirmation" });
    expect(f.cards).toHaveLength(raised);
  });

  it("still runs a use a saved Always allow covers, with no card", async () => {
    const f = fixture();
    await f.keepDeployment();
    const run = await f.deployRun();
    const first = await f.deploy(run, "deploy-first");
    await f.click(SECRETS_WORDS.always, first.card());
    await expect.poll(first.state).toBe("completed");
    f.cannotConfirm();
    expect(await f.command.check(run)).toMatchObject({ decision: "allow" });
    const raised = f.cards.length;
    const again = await f.deploy(run, "deploy-again");
    await expect.poll(again.state).toBe("completed");
    expect(f.cards).toHaveLength(raised);
  });

  it("keeps answering waiting for an ask already raised, and refuses a new one", async () => {
    const f = fixture();
    await f.keepDeployment();
    const ask = (id: string) => ({
      id,
      reason: "Sign the release",
      secrets: [{ name: "Signing" }],
    });
    expect(await f.settings.askToKeep("deploy-task", ask("signing"))).toEqual({
      ask: "signing",
      state: "waiting",
    });
    f.cannotConfirm();
    expect(await f.settings.askToKeep("deploy-task", ask("signing"))).toEqual({
      ask: "signing",
      state: "waiting",
    });
    expect(await f.settings.askToKeep("deploy-task", ask("signing-2"))).toMatchObject({
      state: "unavailable",
    });
  });

  it("keeps answering waiting for a bring already raised, and refuses a new one", async () => {
    const f = fixture();
    await f.keepDeployment();
    expect(await bringFrom(f, "vault")).toMatchObject({ state: "waiting" });
    f.cannotConfirm();
    expect(await bringFrom(f, "vault")).toEqual({ bring: "vault", state: "waiting" });
    expect(await bringFrom(f, "vault-2")).toMatchObject({ state: "unavailable" });
  });

  it("answers a computer that runs work with the home's reason, and an older one as it reads", async () => {
    const f = fixture();
    await f.keepDeployment();
    f.cannotConfirm();
    const context = { task: "deploy-task", computer: { id: "work-mac-1", label: "Build Mac" } };
    // Each computer's hello lists the changes its build has, as the placed
    // sessions read them; the older build predates secret-use-confirmation.
    const there = (older: boolean) => {
      const listed = CONTRACT_CHANGES.names.filter(
        (name) => !older || name !== "secret-use-confirmation",
      );
      const uses = usesForComputer(
        { use: (computer, input) => f.settings.elsewhere({ ...context, computer }, input) },
        context.computer.id,
        { listsChange: (_machine, change) => listsChange(listed, change) },
      );
      return new SecretUsesThere({
        home: {
          list: async () => [],
          use: async (input) => {
            const answer = await uses.use(context.computer, structuredClone(input));
            // An older build's schema has no confirmation problem or reason.
            if (older) expect(JSON.stringify(answer)).not.toContain("confirmation");
            // What crosses the work route, parsed as that computer parses it.
            return placedSecretUseAnswerSchema.parse(answer);
          },
          take: (request) => f.settings.take(context, request, "take-1"),
        },
        runsDir: scratchDir("secrets-cannot-confirm-runs-"),
        environment: () => ({ PATH: "/usr/bin:/bin" }),
      });
    };
    const run = await f.deployRun();
    const raised = f.cards.length;
    const newer = there(false);
    expect(await newer.check(run)).toEqual({ problem: "confirmation" });
    expect(
      await newer.inject({ ...run, id: "deploy-there", reason: "Deploy the website" }),
    ).toMatchObject({ state: "unavailable", reason: "confirmation" });
    const older = there(true);
    expect(await older.check(run)).toEqual({ problem: "unavailable" });
    const olderUse = await older.inject({ ...run, id: "deploy-older", reason: "Deploy it" });
    expect(olderUse.state).toBe("unavailable");
    expect(olderUse).not.toHaveProperty("reason");
    expect(f.cards).toHaveLength(raised);
  });

  it("answers an ask to keep a secret, the first mate's ask and a bring before any card", async () => {
    const f = fixture();
    await f.keepDeployment();
    f.cannotConfirm();
    const raised = f.cards.length;
    const ask = {
      id: "signing",
      reason: "Sign the release build",
      secrets: [{ name: "Release signing" }],
    };
    const refused = { ask: "signing", state: "unavailable", help: SECRET_ASK_WORDS.cannotConfirm };
    expect(await f.settings.askToKeep("deploy-task", ask)).toEqual(refused);
    expect(await f.settings.firstMateAsks().ask(ask)).toEqual(refused);
    expect(await bringFrom(f, "vault")).toEqual({
      bring: "vault",
      state: "unavailable",
      help: SECRET_BRING_WORDS.cannotConfirm,
    });
    expect(f.cards).toHaveLength(raised);
  });

  it("raises no code card for a phone that offers its approval key", async () => {
    const f = fixture();
    await f.keepDeployment();
    f.cannotConfirm();
    const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .publicKey.export({ format: "der", type: "spki" })
      .toString("base64");
    const raised = f.cards.length;
    await f.settings.enroll({ device: PHONE, label: "Kun’s iPhone", key });
    expect(f.cards).toHaveLength(raised);
    expect((await f.settings.view()).devices).toEqual([]);
  });
});

describe("Secrets on a computer that cannot confirm the person, with an approving phone", () => {
  it("names every enrolled phone and Mac on the card and to the views, and none while it can confirm", async () => {
    const f = fixture();
    await f.keepDeployment();
    const enroll = async (device: string, label: string) => {
      const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
        .publicKey.export({ format: "der", type: "spki" })
        .toString("base64");
      await f.settings.enroll({ device, label, key });
      await f.click(SECRET_DEVICE_WORDS.confirm);
    };
    await enroll(PHONE, "Kun’s iPhone");
    await enroll("8F2C6A14-3D5B-4E97-A1C0-7B9D2E4F6A83", "Studio Mac");
    expect((await f.settings.approvals("unenrolled")).approvers).toBeUndefined();

    f.cannotConfirm();
    const use = await f.deploy(await f.deployRun());
    expect(use.card()?.body).toContain(
      "This computer cannot confirm it is you, so allow from Kun’s iPhone or Studio Mac.",
    );
    expect((await f.settings.approvals("unenrolled")).approvers).toEqual([
      "Kun’s iPhone",
      "Studio Mac",
    ]);
  });

  // INF-9920's approved plan: "A computer approves secret uses only while it
  // can control." A Mac whose Can control your first mate is off keeps its key,
  // but its window is refused, so the card never sends the person there.
  it("leaves out a Mac whose control is off, and reads nowhere when it was the only one", async () => {
    const f = fixture();
    await f.keepDeployment();
    const STUDIO = "studio-mac-paired";
    const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .publicKey.export({ format: "der", type: "spki" })
      .toString("base64");
    await asAView(
      () =>
        f.settings.enroll({
          device: "8F2C6A14-3D5B-4E97-A1C0-7B9D2E4F6A83",
          label: "Studio Mac",
          key,
        }),
      { view: STUDIO },
    );
    await f.click(SECRET_DEVICE_WORDS.confirm);
    f.cannotConfirm();
    expect((await f.settings.view()).allows).toBe("elsewhere");
    expect((await f.settings.approvals("unenrolled")).approvers).toEqual(["Studio Mac"]);

    f.turnOffControl(STUDIO);
    expect((await f.settings.view()).allows).toBe("nowhere");
    expect((await f.settings.approvals("unenrolled")).approvers).toEqual([]);
  });

  it("reads elsewhere and keeps a new secret, the crew's check and its ask on", async () => {
    const f = fixture();
    await f.keepDeployment();
    const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .publicKey.export({ format: "der", type: "spki" })
      .toString("base64");
    await f.settings.enroll({ device: PHONE, label: "Kun’s iPhone", key });
    await f.click(SECRET_DEVICE_WORDS.confirm);
    f.cannotConfirm();
    expect((await f.settings.view()).allows).toBe("elsewhere");
    const kept = await f.settings.put({
      label: "Release signing",
      value: "invented-release-signing-token",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    expect(kept.message).toBe(SECRETS_WORDS.saved);
    expect(await f.command.check(await f.deployRun())).toMatchObject({ decision: "ask" });
    expect(
      await f.settings.askToKeep("deploy-task", {
        id: "webhook",
        reason: "Check the webhook",
        secrets: [{ name: "Webhook secret" }],
      }),
    ).toEqual({ ask: "webhook", state: "waiting" });
  });
});
