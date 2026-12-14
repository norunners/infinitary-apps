import { execFile } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { expect, type Page, test } from "@playwright/test";
import { decode } from "@toon-format/toon";
import { hostEnv } from "../../src/core/hostEnv";
import { SECRET_ASK_WORDS, SECRETS_CHECK_WORDS } from "../../src/core/secrets/commandWords";
import { ProtectedSecrets } from "../../src/core/secrets/protected";
import { SECRETS_COMMAND } from "../../src/core/secrets/requests";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  SECRETS_CREW_OFF_WORDS,
  SECRETS_RECOVERY_WORDS,
  SECRETS_WORDS,
  type SecretsView,
} from "../../src/shared/secrets";
import { disposableCustody } from "../helpers/disposableCustody";
import { scratchDir } from "../helpers/scratchDirs";
import type { LaunchedApp } from "./launch";
import { promptInput } from "./prompt";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { settingsSection } from "./settings";
import { commandSearch, pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

const TASK = {
  id: "secrets-cannot-confirm-task",
  title: "Check the staging deployment",
};
const SECRET = { ref: "staging-deploy", label: "Staging deployment" };
const TOKEN = "invented-cannot-confirm-token";

// Intent: INF-7715's plan, the captain's pick "Keep it for your sign-ins; turn
// off the crew's part and say why": on a computer that cannot confirm the
// person and has no approving phone or Mac, Settings -> Secrets leads with the
// notice and keeps Add secret and Move from another tool off, from the button
// and from command search, the crew's check, inject and ask answer at once with
// the reason instead of a card, and the app's own sign-in still runs.
// Data: an invented secret kept, then replaced, through the real controller, the real app,
// renderer, IPC and task command, over `launchSecrets`' disposable custody,
// with its confirmation stand-in saying the system cannot confirm anyone.
// Completion: the notice and the off buttons show, the Move command is refused
// and starts no message, the check answers confirmation, inject and ask answer
// unavailable, a hidden sign-in's own use completes, and no card goes up.
// Prerequisites: Electron and the built renderer; no account, native store or
// network. Shared resources: none beyond its own scratch folders.
test("a computer that cannot confirm the person turns off the crew's part of Secrets and says so", async () => {
  const cwd = realpathSync(scratchDir("secrets-cannot-confirm-"));
  writeFileSync(join(cwd, "check.sh"), "exit 0\n");
  const launched = await launchSecrets();
  const { app, page } = launched;
  try {
    const { shell, versions } = await app.evaluate(
      async (_electron, { task, secret, token }) => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        const services = fixture.core.services;
        await services.secrets.put({
          ...secret,
          value: token,
          expectedVersion: 0,
          expectedRevision: null,
          environment: "",
        });
        fixture.canConfirm = false;
        // Replacing a kept value still works here, and is a Secrets change
        // the window follows, as it follows every one.
        const version = async () =>
          (await services.secrets.view()).entries.find(({ ref }) => ref === secret.ref);
        const kept = await version();
        if (!kept) throw new Error("Secrets kept no secret.");
        await services.secrets.put({
          ...secret,
          value: `${token}-replaced`,
          expectedVersion: kept.version,
          expectedRevision: kept.revision,
          environment: "",
        });
        const replaced = await version();
        if (!services.taskCommands) throw new Error("No task channel in the isolated app.");
        services.tasks.create({ ...task, prompt: task.title, repoId: null });
        return {
          shell: services.taskCommands.grant("secrets-cannot-confirm", {
            secrets: services.secrets.commandFor({ task: task.id }),
          }),
          versions: { kept: kept.version, replaced: replaced?.version },
        };
      },
      { task: TASK, secret: SECRET, token: TOKEN },
    );
    // A refused replacement would still be a Secrets change; this one was kept.
    expect(versions).toEqual({ kept: 1, replaced: 2 });

    // The keyboard's Move from another tool is refused with the same reason,
    // from home, before Settings -> Secrets was ever opened.
    const search = commandSearch(page);
    await pressWindowKey(app, "k", ["meta"]);
    await search.field.fill(m.commandSecretsMove());
    const move = search.row("secrets.move");
    await expect(move).toHaveAttribute("aria-disabled", "true");
    await expect(move.locator("[data-command-refusal]")).toHaveText(SECRETS_CREW_OFF_WORDS.note);
    await pressWindowKey(app, "Enter");
    await expect(search.dialog).toBeVisible();
    await pressWindowKey(app, "Escape");
    await expect(search.dialog).toHaveCount(0);
    await expect(promptInput(page)).not.toHaveValue(m.settingsSecretsMoveDraft());

    await runFromSearch(app, page, "settings.secrets");
    const section = settingsSection(page, "secrets");
    const notice = section.locator("[data-secrets-crew-off]");
    await expect(notice).toContainText(SECRETS_CREW_OFF_WORDS.title);
    await expect(notice).toContainText(SECRETS_CREW_OFF_WORDS.body);
    await expect(section.getByText(SECRETS_CREW_OFF_WORDS.custody)).toBeVisible();
    for (const name of [SECRETS_WORDS.add, m.settingsSecretsMove()]) {
      const button = section.getByRole("button", { name, exact: true });
      await expect(button).toHaveAttribute("aria-disabled", "true");
      await expect(button).toHaveAttribute("aria-description", SECRETS_CREW_OFF_WORDS.note);
    }

    const [bin] = shell.path;
    if (!bin) throw new Error("The task channel supplied no command folder.");
    const axi = async (args: string[]) => {
      const result = await promisify(execFile)(join(bin, SECRETS_COMMAND), args, {
        cwd,
        env: {
          ...hostEnv(),
          ...shell.env,
          PATH: [...shell.path, hostEnv().PATH].join(delimiter),
        },
        encoding: "utf8",
      });
      expect(result.stdout).not.toContain(TOKEN);
      return decode(result.stdout);
    };
    const mapping = JSON.stringify({ SERVICE_TOKEN: SECRET.ref });
    expect(await axi(["check", "--env", mapping, "--", "/bin/sh", "check.sh"])).toEqual({
      check: { problem: "confirmation" },
      help: SECRETS_CHECK_WORDS.problem.confirmation,
    });
    expect(
      await axi([
        "inject",
        "--env",
        mapping,
        "--reason",
        "Check the staging deployment",
        "--id",
        "staging-proof",
        "--",
        "/bin/sh",
        "check.sh",
      ]),
    ).toMatchObject({
      receipt: { state: "unavailable" },
      help: SECRETS_CHECK_WORDS.cannotConfirm,
    });
    expect(
      await axi([
        "ask",
        "--secrets",
        JSON.stringify([{ name: "Stripe test key" }]),
        "--reason",
        "Charge the test card",
        "--id",
        "stripe-key",
      ]),
    ).toMatchObject({ help: SECRET_ASK_WORDS.cannotConfirm });

    // The app's own sign-in, kept hidden as Integrations keeps one, still runs
    // here: signing in was the consent (docs/secrets.md, "App sign-ins").
    const signedIn = await app.evaluate(async () => {
      const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
      const secrets = fixture.core.services.secrets;
      const refresh = "1//invented-cannot-confirm-refresh";
      const ref = await secrets.keepHidden({
        label: "Calendar sign-in",
        value: Buffer.from(refresh),
      });
      if (!ref) throw new Error("Secrets kept no sign-in.");
      fixture.readProbe = { deliveries: 0, credentialMatched: true };
      secrets.registerBroker(
        fixture.httpBroker({
          id: "calendar-sign-in",
          label: "Calendar sign-in",
          signIn: true,
          resolve: () => ({
            url: "https://oauth2.googleapis.com/token",
            method: "POST",
            form: { grant_type: "refresh_token" },
            credentials: {
              refresh: {
                ref,
                delivery: { kind: "form", name: "refresh_token" },
              },
            },
            operation: "Renew the calendar sign-in",
            read: false,
            result: "A new access key for the app",
          }),
          send: async (_url, options) => {
            const probe = fixture.readProbe;
            if (!probe) throw new Error("No sign-in proof was prepared.");
            probe.deliveries += 1;
            probe.credentialMatched &&=
              new URLSearchParams(String(options?.body)).get("refresh_token") === refresh;
            return new Response(JSON.stringify({ access_token: "invented-access" }));
          },
        }),
      );
      return (
        await secrets.broker({
          id: "renew-calendar",
          reason: "Renew the calendar sign-in",
          broker: "calendar-sign-in",
          input: {},
        })
      ).request;
    });
    await expect
      .poll(() =>
        app.evaluate(async (_electron, request) => {
          const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
          const view = await fixture.core.services.secrets.view();
          return {
            state: view.uses.find((use) => use.request === request)?.state,
            probe: fixture.readProbe,
          };
        }, signedIn),
      )
      .toEqual({
        state: "completed",
        probe: { deliveries: 1, credentialMatched: true },
      });
    // Every answer came before any card: none waits for the captain.
    expect(
      await app.evaluate(async () =>
        (
          await (globalThis as SecretsJourneyGlobal).secretsJourney.core.dispatch(
            "inf:cards:list",
            [],
          )
        ).map((card) => card.title),
      ),
    ).toEqual([]);
  } finally {
    await launched.close();
  }
});

// Intent: INF-10063, from outside issue #451: where Secrets needs recovery on a computer that
// cannot confirm the person, Settings -> Secrets, on that computer and in a window on another,
// says Restore and Start over need a confirmation it cannot give and names the way out, instead
// of offering both and answering "Confirmation was not accepted".
// Data: an invented secret kept by an earlier data folder whose custody the first mate's
// computer launches on, so its Secrets need recovery, with its confirmation stand-in saying the
// system cannot confirm anyone; a second app joins it as a window.
// Completion: the notice's words and way out, Start over and Restore off with their note on both
// computers, and Start over pressed anyway asking the system nothing and changing nothing.
// Prerequisites: Electron and the built renderer; no account, native store or network.
// Shared resources: none beyond its own scratch folders and the loopback link between the two.
test("Secrets needing recovery on a computer that cannot confirm the person says so on both computers", async () => {
  test.setTimeout(180_000);
  const HOME = "Build server";
  const custody = disposableCustody();
  const first = await ProtectedSecrets.open({
    dir: join(scratchDir("secrets-cannot-confirm-first-life-"), "secrets"),
    custody,
    environment: () => ({}),
    initialize: true,
  });
  await first.putSecret("left-behind", "Left behind", Buffer.from("invented-left-behind-value"));
  const home = await launchSecrets({
    leftCustody: custody.slots,
    env: { INFINITARY_DEVICE_NAME: HOME },
  });
  let desk: LaunchedApp | undefined;
  try {
    await home.app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.canConfirm = false;
    });
    const read = () =>
      home.app.evaluate(async () => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        const view = (await fixture.core.services.secrets.view()) as SecretsView;
        return { availability: view.availability, confirmations: fixture.confirmations };
      });
    const before = await read();
    expect(["lost", "tampered"]).toContain(before.availability);
    // The way out follows how this computer installed the app, which differs by platform.
    const install = await home.app.evaluate(
      async () =>
        (
          (await (
            globalThis as SecretsJourneyGlobal
          ).secretsJourney.core.services.secrets.view()) as SecretsView
        ).install,
    );

    const offered = async (page: Page, there: string | null, note: string) => {
      await openSecretsPage(page);
      const section = settingsSection(page, "secrets");
      const notice = section.locator("[data-secrets-recovery-cannot-confirm]");
      await expect(notice).toContainText(SECRETS_RECOVERY_WORDS.cannotConfirm(there));
      await expect(notice).toContainText(SECRETS_CREW_OFF_WORDS.wayOut(install));
      await expect(section.getByText(SECRETS_RECOVERY_WORDS.needed(there))).toHaveCount(0);
      const startOver = section.getByRole("button", {
        name: SECRETS_RECOVERY_WORDS.startOverButton,
        exact: true,
      });
      await expect(startOver).toHaveAttribute("aria-disabled", "true");
      await expect(startOver).toHaveAttribute("aria-description", note);
      await pressKey(
        section.getByRole("button", { name: SECRETS_RECOVERY_WORDS.options, exact: true }),
        "Enter",
      );
      const restore = section.getByRole("button", {
        name: SECRETS_RECOVERY_WORDS.restoreButton,
        exact: true,
      });
      await expect(restore).toHaveAttribute("aria-disabled", "true");
      await expect(restore).toHaveAttribute("aria-description", note);
      return startOver;
    };

    const startOver = await offered(home.page, null, SECRETS_CREW_OFF_WORDS.note);
    await pressKey(startOver, "Enter");
    // Pressed anyway, nothing asks the system and nothing starts over.
    expect(await read()).toEqual(before);

    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    desk = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: "Desk PC" } });
    await desk.page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    // Joining starts the window over, which takes longer than one look.
    await expect(desk.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 30_000 },
    );
    await offered(desk.page, HOME, SECRETS_CREW_OFF_WORDS.noteThere(HOME));
    expect(await read()).toEqual(before);
  } finally {
    await desk?.close();
    await home.close();
  }
});

/** Opens Settings -> Secrets without waiting for what its read answers. */
async function openSecretsPage(page: Page): Promise<void> {
  await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
  const tab = page.getByRole("tablist").first().getByRole("tab", { name: "Secrets", exact: true });
  await pressKey(tab, "Enter");
}
