import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { type DeviceSignIns, signInPlace } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import type { AgyCommandScenario } from "../../../tests/helpers/agyCommandStandIn";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createOwnAccounts } from "../accounts/ownAccounts";
import { servedLists, signInsReport } from "../computers/signInsReport";
import { absentKeychain } from "../host";
import { PlacedAccounts } from "../placed/placedAccounts";
import { startHomeQuota } from "../quota/homeQuota";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { computerBoardModels } from "./computerPool";
import { ModelSlots } from "./modelSlots";

/**
 * Outside issue #706: Antigravity accounts offer Gemini 4 Neon on both the
 * home and a work computer; the home's account is paused, then removed. A
 * task on the work computer routes among that computer's own accounts'
 * models (docs/helper.md, "A task's model"), so Neon and Carbon stay in its
 * pool and on the Models board, tagged with the work computer, though the
 * home's catalog keeps only the shipped Gemini 4 Hydrogen row. The home's
 * account store, quota catalog, the work computer's sign-in report,
 * PlacedAccounts and ModelSlots are the app's own; each Antigravity program
 * is the scripted stand-in, never a real sign-in.
 */

const STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyCommandStandIn.ts");
const HYDROGEN = { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" };
const NEON = { id: "gemini-4-neon", name: "Gemini 4 Neon" };
const CARBON = { id: "gemini-4-carbon", name: "Gemini 4 Carbon" };
const OFFERED = [HYDROGEN, NEON, CARBON];
const WORK = "work-pc";
const OFFERED_IDS = ["gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon"];

/** One computer's own accounts, as `createOwnAccounts` builds them, with one Antigravity sign-in. */
async function computer(name: string, accountId: string, rail: "home" | "own") {
  const dir = scratchDir(`infinitary-706-${name}-`);
  const accountsDir = join(dir, "accounts");
  mkdirSync(accountsDir, { recursive: true });
  writeFileSync(
    join(accountsDir, "registry.json"),
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: accountId,
          providerId: ANTIGRAVITY_PROVIDER_ID,
          kind: "subscription_oauth",
          label: `${name} Google`,
          enabled: true,
          createdAt: 3,
        },
      ],
      pins: {},
    }),
  );
  const scenarioPath = join(dir, "scenario.json");
  const logPath = join(dir, "agy-log.jsonl");
  writeFileSync(
    scenarioPath,
    JSON.stringify({ acp: { models: OFFERED, turns: [] } } satisfies AgyCommandScenario),
  );
  writeFileSync(logPath, "");
  const own = createOwnAccounts({
    paths: { accountsDir },
    store: {
      packaged: false,
      claudeConfigDir: () => join(dir, "no-claude"),
      rail: rail === "home" ? "home" : { protectedIds: () => [] },
    },
    claude: { access: async () => undefined, keychain: absentKeychain, mayAsk: false },
    antigravity: {
      program: () => ({ command: process.execPath, args: [STAND_IN, scenarioPath, logPath] }),
      checkTimeoutMs: 10_000,
      readUsage: async () => ({ status: "missing" }),
      log: () => {},
    },
  });
  own.antigravity.connect(
    own.vault,
    { record: () => {} },
    { latest: () => undefined, refresh: async () => undefined },
    (id, cutOff) => own.vault.noteCutOff(id, cutOff),
    { served: own.served, accountsDir },
  );
  await own.vault.status(accountId);
  await own.antigravity.checkOffers();
  return own;
}

describe("#706: a work computer's Antigravity models once the home's account is paused or removed", () => {
  it("keeps the work computer's Gemini models in its pool and on the Models board, tagged with it", async () => {
    const home = await computer("home", "acct_agy_home", "own");
    const work = await computer("work", "acct_agy_work", "home");
    const db = openInMemoryDatabase();
    const homeQuota = startHomeQuota({
      standIns: {},
      db,
      own: home,
      auth: { catalogModels: () => [] } as never,
      broadcast: () => {},
    });
    // What the work computer says of its own sign-ins (`inf:sign-ins:list`).
    const said = async () =>
      signInsReport({
        vault: work.vault,
        providers: () => [],
        allowance: () => null,
        ...servedLists(work.served),
      });
    let report = await said();
    const placed = new PlacedAccounts({
      signIns: async () => report,
      saidSignIns: () => report,
      catalogModels: () => homeQuota.catalogModels(),
      placeOf: () => signInPlace({ name: "Work PC", onThisMac: false }),
      selectors: () => computerSelectors(() => report),
      now: Date.now,
    });
    // The Models board as `startHomeRouting` composes it.
    const slots = new ModelSlots({
      settings: new SettingsStore(db),
      accounts: () => {
        const own = home.vault.availableModelsByAccount().map((row) => ({
          accountId: row.accountId,
          accountLabel: row.accountLabel,
          providerId: row.providerId,
          models: row.models,
        }));
        const device: DeviceSignIns = {
          deviceId: WORK,
          name: "Work PC",
          onThisMac: false,
          reach: "in-reach",
          signIns: report,
          asOf: Date.now(),
        };
        return [...own, ...computerBoardModels([device], own)];
      },
      quotaModels: () => undefined,
    });
    const snapshot = async () => {
      report = await said();
      const pool = await placed.served(WORK);
      const view = slots.view();
      return {
        homeCatalog: homeQuota
          .catalogModels()
          .filter((model) => model.provider === ANTIGRAVITY_PROVIDER_ID)
          .map((model) => model.id),
        workSays: (report.served ?? []).flatMap((entry) => entry.models.map((model) => model.id)),
        workPool: pool.available.map((model) => model.id),
        workRoutable: slots
          .routable(pool.available)
          .models.map((model) => `${model.id}:${model.slot}`),
        board: [...view.models, ...view.byName]
          .filter((model) => model.provider === ANTIGRAVITY_PROVIDER_ID)
          .map((model) => `${model.id}${model.place ? `@${model.place}` : ""}`),
      };
    };

    const both = await snapshot();
    expect(both.homeCatalog).toEqual(OFFERED_IDS);
    expect(both.workSays).toEqual(OFFERED_IDS);
    expect(both.workPool).toEqual(OFFERED_IDS);
    // The home's own account serves all three, so the board lists them untagged.
    expect(both.board.sort()).toEqual([...OFFERED_IDS].sort());

    home.vault.setEnabled("acct_agy_home", false);
    const paused = await snapshot();
    await home.vault.remove("acct_agy_home");
    home.served.forget("acct_agy_home");
    const removed = await snapshot();

    for (const stage of [paused, removed]) {
      // The home's catalog keeps only the shipped row; the work computer still offers all three.
      expect(stage.homeCatalog).toEqual(["gemini-4-hydrogen"]);
      expect(stage.workSays).toEqual(OFFERED_IDS);
      expect(stage.workPool.sort()).toEqual([...OFFERED_IDS].sort());
      expect(stage.workRoutable.map((entry) => entry.split(":")[0]).sort()).toEqual(
        [...OFFERED_IDS].sort(),
      );
      expect(stage.board.sort()).toEqual([
        "gemini-4-carbon@Work PC",
        "gemini-4-hydrogen@Work PC",
        "gemini-4-neon@Work PC",
      ]);
    }
  }, 10_000);
});
