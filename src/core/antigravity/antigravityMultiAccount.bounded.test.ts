import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createAccountStore } from "../models/accountStore";
import type { PushedWindow } from "../quota/pushedQuota";
import { recordCutOff } from "../quota/spentAllowance";
import { AntigravityHome } from "./antigravityHome";
import { AntigravityAllowance, antigravityAccounts } from "./antigravityUsage";

/**
 * Formal verification (bounded check, INF-9071 part 3):
 * Rule: "For every combination of up to three Antigravity accounts (each
 * enabled or paused, signed in or signed out) and every choice of active
 * account (including none), background working reads and background offer
 * checks never touch an inactive account, recording a spent refusal on the
 * active account reads each other enabled signed-in account exactly once per
 * run-out episode, an unchanged allowance reading keeps the standing spent
 * hold, and a reading showing more room ends the hold early and starts a fresh
 * episode."
 */

const FUTURE_RESET_MS = 1_900_000_000_000;
const NOW_MS = 1_800_000_000_000;

const WEEKLY: PushedWindow = {
  windowId: "seven_day",
  status: "allowed",
  utilization: 0.2,
  resetsAt: FUTURE_RESET_MS,
  at: NOW_MS,
};

type AccountState = { id: string; enabled: boolean; signedOut: boolean };

function allAccountStates(ids: readonly string[]): AccountState[][] {
  const results: AccountState[][] = [];
  const total = 1 << (ids.length * 2);
  for (let mask = 0; mask < total; mask++) {
    const combo: AccountState[] = [];
    for (let i = 0; i < ids.length; i++) {
      const bits = (mask >> (i * 2)) & 0b11;
      const id = ids[i];
      if (!id) continue;
      combo.push({
        id,
        enabled: (bits & 1) === 1,
        signedOut: (bits & 2) === 2,
      });
    }
    results.push(combo);
  }
  return results;
}

function snapshotWithWeekly(accounts: readonly AccountState[]): QuotaSnapshotView {
  return {
    generatedAt: new Date(NOW_MS).toISOString(),
    fetchedAt: NOW_MS,
    providers: accounts.map((a) => ({
      provider: "antigravity",
      accountId: a.id,
      accountLabel: a.id,
      label: "Antigravity",
      status: "ok",
      stale: false,
      measuredAt: NOW_MS,
      windows: [
        {
          id: "seven_day",
          label: "Weekly",
          percentRemaining: 80,
          resetsAtMs: FUTURE_RESET_MS,
        },
      ],
    })),
  };
}

describe("bounded formal verification: Antigravity multi-account read isolation", () => {
  it("never reads an inactive account during working turns, and press reads all enabled signed-in accounts sequentially (exhaustive over all 304 2- and 3-account states)", async () => {
    let cases = 0;
    for (const ids of [
      ["acct_1", "acct_2"],
      ["acct_1", "acct_2", "acct_3"],
    ]) {
      const states = allAccountStates(ids);
      const pins: (string | undefined)[] = [undefined, ...ids];
      for (const accounts of states) {
        for (const activePin of pins) {
          cases += 1;
          const readLog: string[] = [];
          let inFlight = 0;
          let maxConcurrent = 0;
          let workingCallbackCount = 0;
          const signedOutSet = new Set(accounts.filter((a) => a.signedOut).map((a) => a.id));
          const allowance = new AntigravityAllowance({
            accounts: antigravityAccounts(
              () =>
                accounts.map((a) => ({
                  id: a.id,
                  providerId: ANTIGRAVITY_PROVIDER_ID,
                  enabled: a.enabled,
                })),
              (id) => signedOutSet.has(id),
            ),
            activeAccountId: () => activePin,
            record: () => {},
            onWorkingRead: () => {
              workingCallbackCount += 1;
            },
            read: async (account) => {
              inFlight += 1;
              maxConcurrent = Math.max(maxConcurrent, inFlight);
              if (account) readLog.push(account.id);
              await Promise.resolve();
              inFlight -= 1;
              return { status: "ok", windows: [WEEKLY] };
            },
            every: () => () => {},
          });

          // 1. Working turn read: touches ONLY activePin (when enabled and signed-in).
          const activeRow = accounts.find((a) => a.id === activePin);
          const expectedWorking = activeRow?.enabled && !activeRow.signedOut ? [activeRow.id] : [];
          allowance.onTurn(true);
          await new Promise<void>((resolve) => setImmediate(resolve));
          allowance.onTurn(false);
          expect(readLog).toEqual(expectedWorking);
          expect(workingCallbackCount).toBe(expectedWorking.length);

          // 2. Person's press: reads every enabled signed-in account once, active first, never concurrently.
          readLog.length = 0;
          const eligible = accounts.filter((a) => a.enabled && !a.signedOut).map((a) => a.id);
          const expectedPress =
            activePin && eligible.includes(activePin)
              ? [activePin, ...eligible.filter((id) => id !== activePin)]
              : eligible;
          await allowance.onPress();
          expect(readLog).toEqual(expectedPress);
          expect(maxConcurrent).toBeLessThanOrEqual(1);
        }
      }
    }
    expect(cases).toBe(304);
  });

  it("background offer checks touch only the active account and recording a spent refusal on the active account reads each other enabled signed-in account exactly once per episode (exhaustive over all 304 2- and 3-account states)", async () => {
    let cases = 0;
    for (const ids of [
      ["acct_1", "acct_2"],
      ["acct_1", "acct_2", "acct_3"],
    ]) {
      const states = allAccountStates(ids);
      const pins: (string | undefined)[] = [undefined, ...ids];
      for (const accounts of states) {
        for (const activePin of pins) {
          cases += 1;
          const accountsDir = join(scratchDir("infinitary-fv-home-"), "accounts");
          mkdirSync(accountsDir, { recursive: true });
          writeFileSync(
            join(accountsDir, "registry.json"),
            JSON.stringify({
              version: 1,
              accounts: accounts.map((a, idx) => ({
                id: a.id,
                providerId: ANTIGRAVITY_PROVIDER_ID,
                kind: "subscription_oauth",
                label: `Account ${idx + 1}`,
                enabled: a.enabled,
                createdAt: idx + 1,
              })),
              pins: activePin ? { [ANTIGRAVITY_PROVIDER_ID]: activePin } : {},
              oneActiveMigrated: [ANTIGRAVITY_PROVIDER_ID],
            }),
          );

          const offerChecked: string[] = [];
          const usageRead: string[] = [];
          let readUtilization = 0.2;
          const home = new AntigravityHome({
            now: () => NOW_MS,
            readUsage: async (account) => {
              if (account) usageRead.push(account.id);
              return { status: "ok", windows: [{ ...WEEKLY, utilization: readUtilization }] };
            },
          });
          home.backend.checkOffers = async (ref) => {
            offerChecked.push(ref.accountId);
            return { outcome: "opened", offered: [], tierChanged: false };
          };
          const { vault, served } = createAccountStore(
            { accountsDir },
            {
              backends: [home.backend],
              antigravityOffers: home.offers,
              packaged: false,
              claudeConfigDir: () => join(accountsDir, "no-claude"),
              rail: { protectedIds: () => [] },
              now: () => NOW_MS,
            },
          );
          for (const a of accounts) {
            if (a.signedOut) vault.noteCutOff(a.id, { class: "signed_out" });
          }
          const snap = snapshotWithWeekly(accounts);
          home.connect(
            vault,
            { record: () => {} },
            { latest: () => snap, refresh: async () => snap },
            (accountId, cutOff) => vault.noteCutOff(accountId, cutOff),
            { served, accountsDir },
          );

          // 1. Background offer check: touches only the active account (if enabled and signed-in).
          await home.checkOffers();
          const activeRow = accounts.find((a) => a.id === activePin);
          const expectedOffer = activeRow?.enabled && !activeRow.signedOut ? [activeRow.id] : [];
          expect(offerChecked).toEqual(expectedOffer);

          // 2. Real vault + recordCutOff wiring for active account's no-reset refusal.
          if (activeRow?.enabled && !activeRow.signedOut) {
            const expectedOthers = accounts
              .filter((a) => a.id !== activeRow.id && a.enabled && !a.signedOut)
              .map((a) => a.id);

            const recordRefusal = () =>
              recordCutOff(
                {
                  providerOf: (id) => vault.get(id)?.providerId,
                  latest: () => snap,
                  sensedLeft: () => undefined,
                  hold: (id, cutOff, seen) => vault.noteCutOff(id, cutOff, seen),
                  holding: (id) => vault.cutOff(id)?.class === "no_headroom",
                  refuse: () => {},
                  refresh: () => {},
                },
                activeRow.id,
                { class: "no_headroom" },
                NOW_MS,
              );

            recordRefusal();
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(vault.cutOff(activeRow.id)?.class).toBe("no_headroom");
            expect(usageRead).toEqual(expectedOthers);

            // Second refusal in the same episode must not re-read other accounts.
            usageRead.length = 0;
            recordRefusal();
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(usageRead).toEqual([]);

            // A Recheck reading with unchanged room (80% left) keeps the hold.
            readUtilization = 0.2;
            await home.press();
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(vault.cutOff(activeRow.id)?.class).toBe("no_headroom");

            // A Recheck reading showing more room (100% left) passes through
            // AntigravityHome -> vault.noteReading, ending the hold early and
            // starting a fresh episode that reads each other account once.
            readUtilization = 0;
            await home.press();
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(vault.cutOff(activeRow.id)).toBeUndefined();
            usageRead.length = 0;
            recordRefusal();
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(usageRead).toEqual(expectedOthers);
          }
        }
      }
    }
    expect(cases).toBe(304);
  });
});
