import type { AccountView } from "@shared/accounts";
import type { QuotaProviderView } from "@shared/quota";
import { type ComputerSignIns, devicePlace } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { PlacedAccounts } from "../placed/placedAccounts";
import { buildModelsCatalog } from "../quota/catalog";
import { quotaGateWhere } from "./quotaGateWhere";

/**
 * INF-8661 part 3 (disagreement 10): a task waiting for an allowance's reset
 * waits on the allowance of the computer it runs on. A task on a computer
 * that runs work goes on once that computer's own sign-in has room again,
 * whatever this Mac's reads; a task here still reads this Mac's.
 *
 * INF-11366's plan, part 2 (gap 9): an account whose Use on leaves the
 * task's project out never clears its gate, on this Mac or on a computer
 * that runs work alike.
 */

const NOW = Date.parse("2026-12-04T09:00:00.000Z");
const ASTRA = { provider: "openai-codex", id: "gpt-6-astra", name: "GPT-6 Astra" };
const TASK = "task-checkout";
const PROJECT = "acme-api";

/**
 * How one sign-in's Codex reading reads: its weekly window spent or with
 * room; `split`, its five-hour window with room and its weekly window spent;
 * `unmeasured`, a reading with no windows, as a failed read gives.
 */
type Reading = "spent" | "room" | "split" | "unmeasured";

/** A Codex reading of one sign-in, as `reading` says. */
function codexReading(accountId: string, reading: Reading): QuotaProviderView {
  const weekly = { id: "weekly", label: "weekly", percentRemaining: reading === "room" ? 40 : 0 };
  return {
    provider: "codex",
    label: "Codex",
    accountId,
    status: reading === "unmeasured" ? "not_measured" : "ok",
    stale: false,
    windows:
      reading === "unmeasured"
        ? []
        : reading === "split"
          ? [{ id: "five_hour", label: "five_hour", percentRemaining: 40 }, weekly]
          : [weekly],
  };
}

/** One Codex sign-in on a computer: its Use on, and its reading (none when undefined). */
type Sign = { id: string; useOn?: string[]; reading?: Reading };

/** A computer's report of its Codex sign-ins, each serving GPT-6 Astra. */
function says(signs: readonly Sign[]): ComputerSignIns {
  const accounts = signs.map(
    (sign): AccountView => ({
      id: sign.id,
      providerId: "openai-codex",
      kind: "subscription_oauth",
      label: `${sign.id}@example.com`,
      enabled: true,
      connected: true,
      pinned: false,
      createdAt: NOW - 86_400_000,
      ...(sign.useOn ? { useOn: sign.useOn } : {}),
    }),
  );
  return {
    providers: [],
    accounts,
    quota: {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: signs.flatMap((sign) =>
        sign.reading === undefined ? [] : [codexReading(sign.id, sign.reading)],
      ),
    },
    served: signs.map((sign) => ({
      accountId: sign.id,
      models: [{ provider: ASTRA.provider, id: ASTRA.id }],
    })),
  } as ComputerSignIns;
}

/**
 * The gate as the home wires it (`startHomeCrew`), with this Mac's own
 * accounts as `home` says them and the Mac mini's as `mini` says them; every
 * task is in `PROJECT`. This Mac serves GPT-6 Astra while one of its own
 * sign-ins does, and its catalog is built from its readings, as routing's.
 */
function gateOver(home: ComputerSignIns, mini: ComputerSignIns) {
  const selectors = computerSelectors(() => mini, {
    now: () => NOW,
    home: () => home,
    projectOf: () => PROJECT,
  });
  const accounts = new PlacedAccounts({
    signIns: async () => mini,
    saidSignIns: () => mini,
    catalogModels: () => [ASTRA],
    placeOf: (deviceId) => devicePlace([{ id: "mini", name: "Mac mini" }], deviceId),
    selectors: () => selectors,
    now: () => NOW,
  });
  const readings = home.quota?.providers ?? [];
  return quotaGateWhere({
    availableModels: () =>
      home.accounts.length === 0 ? [] : [{ provider: ASTRA.provider, id: ASTRA.id }],
    slotsOf: () => ["high"],
    quota: {
      latest: () => ({ providers: readings }),
      latestModels: () => buildModelsCatalog([ASTRA], readings, new Date(NOW).toISOString(), NOW),
    },
    selectors,
    pool: (deviceId, taskId) => accounts.served(deviceId, false, taskId),
  });
}

const NONE = says([]);

describe("a wait for an allowance's reset, on the computer its task runs on", () => {
  it("clears there once that computer's sign-in has room, while this Mac's is spent", async () => {
    const cleared = gateOver(
      says([{ id: "home-codex", reading: "spent" }]),
      says([{ id: "mini-codex", reading: "room" }]),
    );
    expect(await cleared("codex", "mini", TASK)).toBe(true);
    expect(await cleared("bucket:high", "mini", TASK)).toBe(true);
    expect(await cleared("codex", null, TASK)).toBe(false);
  });

  it("holds there while that computer's sign-in is spent, though this Mac's has room", async () => {
    const cleared = gateOver(
      says([{ id: "home-codex", reading: "room" }]),
      says([{ id: "mini-codex", reading: "spent" }]),
    );
    expect(await cleared("codex", "mini", TASK)).toBe(false);
    expect(await cleared("bucket:high", "mini", TASK)).toBe(false);
    expect(await cleared("codex", null, TASK)).toBe(true);
  });

  it("holds while that computer's pool cannot be read", async () => {
    const cleared = quotaGateWhere({
      availableModels: () => [],
      slotsOf: () => ["high"],
      quota: { latest: () => undefined, latestModels: () => undefined },
      selectors: computerSelectors(() => NONE, { now: () => NOW, projectOf: () => PROJECT }),
      pool: async () => {
        throw new Error("Mac mini did not say what it serves now.");
      },
    });
    expect(await cleared("codex", "mini", TASK)).toBe(false);
  });

  it("holds there while the only sign-in with room leaves the task's project out of its Use on", async () => {
    const cleared = gateOver(
      NONE,
      says([{ id: "mini-codex", useOn: ["acme-web"], reading: "room" }]),
    );
    expect(await cleared("codex", "mini", TASK)).toBe(false);
    expect(await cleared("bucket:high", "mini", TASK)).toBe(false);
  });

  it("holds here while the only sign-in with room leaves the task's project out of its Use on", async () => {
    const cleared = gateOver(
      says([{ id: "home-codex", useOn: ["acme-web"], reading: "room" }]),
      NONE,
    );
    expect(await cleared("codex", null, TASK)).toBe(false);
    expect(await cleared("bucket:high", null, TASK)).toBe(false);
  });
});

/** Every Use on a sign-in can hold, as the task's project reads it. */
const USE_ON: readonly (string[] | undefined)[] = [undefined, [PROJECT], ["acme-web"]];
/** Every reading a sign-in can carry: none yet, and each `Reading`. */
const READINGS: readonly (Reading | undefined)[] = [
  undefined,
  "spent",
  "room",
  "split",
  "unmeasured",
];

/** Every computer holding up to two Codex sign-ins, each with every Use on and reading. */
function everyComputer(): Sign[][] {
  const one = (id: string) =>
    USE_ON.flatMap((useOn) =>
      READINGS.map((reading) => ({
        id,
        ...(useOn ? { useOn } : {}),
        ...(reading !== undefined ? { reading } : {}),
      })),
    );
  return [
    [],
    ...one("codex-a").map((a) => [a]),
    ...one("codex-a").flatMap((a) => one("codex-b").map((b) => [a, b])),
  ];
}

/** One empty computer, 15 with one sign-in, 225 with two; each read here and there. */
const CASES = (1 + 15 + 225) * 2;

const lets = (sign: Sign) => sign.useOn === undefined || sign.useOn.includes(PROJECT);

/**
 * The provider rule, worked out from the signs alone: a sign-in Use on lets
 * serve the task has a window with room.
 */
function ruleClears(signs: readonly Sign[]): boolean {
  return signs.some((sign) => lets(sign) && (sign.reading === "room" || sign.reading === "split"));
}

/**
 * The level rule, from the signs alone: among the sign-ins Use on lets serve
 * the task, one that is measured has room on every window that bounds the
 * model, or none is measured yet, since unknown headroom stays eligible
 * (`quotaGateCleared`).
 */
function bucketClears(signs: readonly Sign[]): boolean {
  const lettingIn = signs.filter(lets);
  const measured = lettingIn.filter(
    (sign) => sign.reading !== undefined && sign.reading !== "unmeasured",
  );
  return (
    lettingIn.length > 0 &&
    (measured.length === 0 || measured.some((sign) => sign.reading === "room"))
  );
}

describe("the gate rule, bounded: every computer of up to two sign-ins, here and there alike", () => {
  it("clears a provider's gate exactly when a sign-in whose Use on serves the task reads room", async () => {
    const computers = everyComputer();
    let cases = 0;
    for (const signs of computers) {
      const expected = ruleClears(signs);
      const here = gateOver(says(signs), NONE);
      const there = gateOver(NONE, says(signs));
      const what = JSON.stringify(signs);
      expect(await here("codex", null, TASK), `here ${what}`).toBe(expected);
      expect(await there("codex", "mini", TASK), `there ${what}`).toBe(expected);
      cases += 2;
    }
    expect(cases).toBe(CASES);
  });

  it("clears a slot's gate exactly when a measured sign-in whose Use on serves the task has room on every window, or none is measured", async () => {
    let cases = 0;
    for (const signs of everyComputer()) {
      const expected = bucketClears(signs);
      const what = JSON.stringify(signs);
      expect(await gateOver(says(signs), NONE)("bucket:high", null, TASK), `here ${what}`).toBe(
        expected,
      );
      expect(await gateOver(NONE, says(signs))("bucket:high", "mini", TASK), `there ${what}`).toBe(
        expected,
      );
      cases += 2;
    }
    expect(cases).toBe(CASES);
  });
});
