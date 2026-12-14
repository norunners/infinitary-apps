import { generateKeyPairSync } from "node:crypto";
import type { Card } from "@shared/cards";
import { SECRET_DEVICE_WORDS } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../askedFromAView";
import { SECRET_APPROVER_FROM_CONTROLLER, type SecretChangeElsewhere } from "./fromAWindow";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

// Intent: outside request #372 - a first mate on a Linux computer with no
// screen, controlled from a Mac and later a Windows PC, could not set up
// Secrets' first approving device. The approved plan's part B: while the
// first mate's computer cannot confirm the person, setting up an approving
// device is confirmed on a paired computer that controls it, with that
// computer's own system confirmation, as Reset from a controlling computer
// is; never a phone, a computer that only runs work, a page or the command.
// A home that can confirm keeps today's flow. The record names the computer
// that confirmed, and Activity names it.
// The real controller, protected store and authority over disposable custody;
// the system confirmation is a stand-in that counts each ask; keys are real P-256.

type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;
/** A Mac whose window controls the first mate's computer. */
const AIR = "paired-macbook-air";
/** A Windows PC whose window controls it too. */
const PC = "paired-studio-pc";
/** A paired phone, and a computer that only runs work: neither controls it. */
const PHONE = "paired-iphone";
const WORKER = "paired-build-mac";
const CONTROLLERS = new Set([AIR, PC]);
const NAMES: Record<string, string> = {
  [AIR]: "MacBook Air",
  [PC]: "Studio PC",
  [PHONE]: "Planning iPhone",
  [WORKER]: "Build Mac",
};
const HOME_NAME = "Basement server";
const LISTS = [SECRET_APPROVER_FROM_CONTROLLER];

function approvalKey(): string {
  return generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64");
}

function fixture() {
  const dir = scratchDir("secrets-from-controller-");
  const custody = disposableCustody();
  const cards: Raised[] = [];
  const withdrawn: { id: string; reason: string }[] = [];
  const elsewhere: SecretChangeElsewhere[] = [];
  let canConfirm = true;
  let confirms = 0;
  const settings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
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
    withdraw: (id, reason) => {
      withdrawn.push({ id, reason });
    },
    changed: () => {},
    changedElsewhere: (change) => {
      elsewhere.push(change);
    },
    homeName: () => HOME_NAME,
    computerName: (device) => NAMES[device],
    controller: (device) => CONTROLLERS.has(device),
  });
  /** A request from a paired device's window or program; "" is the home's own window. */
  const from = <T>(view: string, work: () => T): T =>
    view ? asAView(work, { view, changes: LISTS }) : work();
  const devices = async () => (await settings.view()).devices;
  /** The approving devices the protected record holds, with what each recorded. */
  const authority = async () => (await settings.ready())?.protected.authority()?.devices ?? [];
  const card = (device: string) =>
    cards.findLast((one) => one.id === `card-secrets-enroll-${device}`);
  /** The pass the home handed to `view`'s program for `device`'s card, if any. */
  const passFor = async (view: string, device: string) =>
    (await from(view, () => settings.approvals(device))).confirmHere?.find(
      (one) => one.card === `card-secrets-enroll-${device}`,
    )?.pass;
  return {
    settings,
    cards,
    withdrawn,
    elsewhere,
    from,
    devices,
    authority,
    card,
    passFor,
    confirms: () => confirms,
    setCanConfirm: (value: boolean) => {
      canConfirm = value;
    },
    /** Storage set up on the home while it could still confirm, then the confirmation gone, as on a Linux computer with no screen. */
    open: async () => {
      await settings.put({
        ref: "website-staging",
        label: "Website deployment",
        value: "invented-staging-deploy-token",
        expectedVersion: 0,
        expectedRevision: null,
        environment: "Staging",
      });
      canConfirm = false;
    },
  };
}

describe("Setting up an approver from a computer that controls a home that cannot confirm", () => {
  it("saves the Mac's own key once its window's program confirms, records it, and the home asks nothing", async () => {
    const f = fixture();
    await f.open();
    const before = f.confirms();
    // The switch on the Mac's own row, turned on in the Mac's window.
    const view = await f.from(AIR, () => f.settings.action({ kind: "ask-phone", paired: AIR }));
    expect(view.message).toBeNull();
    expect(view.phones).toEqual([{ paired: AIR, state: "waiting" }]);
    const key = approvalKey();
    await f.from(AIR, () => f.settings.enroll({ device: "air-key", label: "MacBook Air", key }));
    const card = f.card("air-key");
    // The home's own card names where it is confirmed and offers only Not now there.
    expect(card?.actions.map((action) => action.label)).toEqual([SECRET_DEVICE_WORDS.notNow]);
    expect(card?.body).toContain(
      "Basement server cannot confirm it is you, so confirm this on MacBook Air, which asks for its own confirmation.",
    );
    const offered = (await f.from(AIR, () => f.settings.approvals("air-key"))).confirmHere;
    expect(offered).toEqual([
      { card: "card-secrets-enroll-air-key", pass: expect.any(String), label: "MacBook Air" },
    ]);
    const pass = offered?.[0]?.pass ?? "";
    expect(await f.from(AIR, () => f.settings.confirmEnrollment({ pass }))).toEqual({
      saved: true,
    });
    expect(await f.devices()).toEqual([
      expect.objectContaining({ device: "air-key", label: "MacBook Air", generation: 1 }),
    ]);
    expect(await f.authority()).toEqual([
      {
        device: "air-key",
        label: "MacBook Air",
        generation: 1,
        publicKey: key,
        paired: AIR,
        confirmedOn: AIR,
      },
    ]);
    expect(f.confirms()).toBe(before);
    expect(f.elsewhere).toEqual([{ kind: "approver", window: AIR, device: "MacBook Air" }]);
    expect((await f.settings.view()).phones ?? []).toEqual([]);
    // The code card comes down everywhere once its question is answered.
    expect(f.withdrawn).toEqual([
      { id: "card-secrets-enroll-air-key", reason: SECRET_DEVICE_WORDS.enrolled("MacBook Air") },
    ]);
  });

  it("sets up a phone's row from a Windows PC's window, confirmed on the PC", async () => {
    const f = fixture();
    await f.open();
    await f.from(PC, () => f.settings.action({ kind: "ask-phone", paired: PHONE }));
    await f.from(PHONE, () =>
      f.settings.enroll({ device: "phone-key", label: "Planning iPhone", key: approvalKey() }),
    );
    expect(await f.passFor(PHONE, "phone-key")).toBeUndefined();
    const pass = (await f.passFor(PC, "phone-key")) ?? "";
    expect(pass).not.toBe("");
    expect(await f.from(PC, () => f.settings.confirmEnrollment({ pass }))).toEqual({ saved: true });
    expect(await f.authority()).toEqual([
      expect.objectContaining({ device: "phone-key", paired: PHONE, confirmedOn: PC }),
    ]);
  });

  it("refuses every other caller, a used or cancelled pass, and a home that can confirm again", async () => {
    const f = fixture();
    await f.open();
    await f.from(AIR, () => f.settings.action({ kind: "ask-phone", paired: AIR }));
    await f.from(AIR, () =>
      f.settings.enroll({ device: "air-key", label: "MacBook Air", key: approvalKey() }),
    );
    const pass = (await f.passFor(AIR, "air-key")) ?? "";
    for (const caller of ["", PHONE, WORKER, PC])
      expect(await f.from(caller, () => f.settings.confirmEnrollment({ pass }))).toEqual({
        saved: false,
      });
    // Only the window that asked is handed the pass.
    for (const caller of ["", PHONE, WORKER, PC])
      expect(await f.passFor(caller, "air-key")).toBeUndefined();
    // A window that did not list the change is not handed it either.
    expect(
      (await asAView(() => f.settings.approvals("air-key"), { view: AIR })).confirmHere,
    ).toBeUndefined();
    f.setCanConfirm(true);
    expect(await f.from(AIR, () => f.settings.confirmEnrollment({ pass }))).toEqual({
      saved: false,
    });
    f.setCanConfirm(false);
    await f.from(AIR, () => f.settings.action({ kind: "cancel-phone", paired: AIR }));
    expect(await f.from(AIR, () => f.settings.confirmEnrollment({ pass }))).toEqual({
      saved: false,
    });
    expect(await f.devices()).toEqual([]);
    expect(f.elsewhere).toEqual([]);
  });

  it("takes the spent card down when the save fails", async () => {
    const f = fixture();
    await f.open();
    await f.from(AIR, () => f.settings.action({ kind: "ask-phone", paired: AIR }));
    await f.from(AIR, () =>
      f.settings.enroll({ device: "air-key", label: "MacBook Air", key: approvalKey() }),
    );
    const pass = (await f.passFor(AIR, "air-key")) ?? "";
    // The native store fails the write, as a failed save rethrows from the protected store.
    const owner = (await f.settings.ready())?.protected;
    if (!owner) throw new Error("storage did not open");
    const save = vi
      .spyOn(owner, "saveEnrollmentConfirmedOn")
      .mockRejectedValueOnce(new Error("disk full"));
    expect(await f.from(AIR, () => f.settings.confirmEnrollment({ pass }))).toEqual({
      saved: false,
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(f.withdrawn).toEqual([
      { id: "card-secrets-enroll-air-key", reason: SECRET_DEVICE_WORDS.unchanged },
    ]);
  });

  it("answers the switch only from a computer that controls it", async () => {
    const f = fixture();
    await f.open();
    for (const caller of [PHONE, WORKER]) {
      const view = await f.from(caller, () =>
        f.settings.action({ kind: "ask-phone", paired: caller }),
      );
      expect(view.message).toBe("Only in Settings on Basement server.");
      expect(view.phones ?? []).toEqual([]);
    }
  });
});

describe("A home that can confirm the person keeps setting up on its own card", () => {
  it("refuses the switch from another window and confirms on the home", async () => {
    const f = fixture();
    await f.open();
    f.setCanConfirm(true);
    const view = await f.from(AIR, () => f.settings.action({ kind: "ask-phone", paired: AIR }));
    expect(view.message).toBe("Only in Settings on Basement server.");
    expect(view.phones ?? []).toEqual([]);
    await f.settings.action({ kind: "ask-phone", paired: AIR });
    await f.from(AIR, () =>
      f.settings.enroll({ device: "air-key", label: "MacBook Air", key: approvalKey() }),
    );
    expect(await f.passFor(AIR, "air-key")).toBeUndefined();
    const card = f.card("air-key");
    expect(card?.body).toContain("The system will ask you to confirm.");
    const confirm = card?.actions.find((action) => action.label === SECRET_DEVICE_WORDS.confirm);
    if (confirm?.effect?.kind !== "host" || !confirm.effect.arg)
      throw new Error("No Confirm on the home's card.");
    const before = f.confirms();
    await f.settings.decide(confirm.effect.arg);
    expect(f.confirms()).toBe(before + 1);
    expect(await f.authority()).toEqual([
      expect.not.objectContaining({ confirmedOn: expect.anything() }),
    ]);
  });
});

// Formal verification, a bounded check of one rule from the brief: an
// approving device is saved only after a fresh confirmation on the home or,
// only while the home cannot confirm, on a paired computer that controls it.
// Every case below runs the real controller; the expected answer is worked
// out from the rule, not read from the code.
describe("An approving device is saved only after a fresh confirmation where the rule allows", () => {
  const WINDOWS = ["", AIR, PC, PHONE, WORKER] as const;
  const ROWS = [AIR, PHONE] as const;
  const STEPS = ["none", "cancel", "replay", "home-can-confirm", "re-offer"] as const;
  const cases = WINDOWS.flatMap((asker) =>
    ROWS.flatMap((row) =>
      WINDOWS.flatMap((confirmer) =>
        [true, false].flatMap((homeConfirms) =>
          STEPS.map((step) => ({ asker, row, confirmer, homeConfirms, step })),
        ),
      ),
    ),
  );

  it(`holds in every one of ${cases.length} cases`, async () => {
    const failures: string[] = [];
    for (const c of cases) {
      const f = fixture();
      await f.open();
      f.setCanConfirm(c.homeConfirms);
      await f.from(c.asker, () => f.settings.action({ kind: "ask-phone", paired: c.row }));
      await f.from(c.row, () =>
        f.settings.enroll({ device: "row-key", label: NAMES[c.row] ?? c.row, key: approvalKey() }),
      );
      // Whichever window answers presses what it was handed; a window handed nothing tries the asker's pass.
      const pass =
        (await f.passFor(c.confirmer, "row-key")) ?? (await f.passFor(c.asker, "row-key")) ?? "";
      if (c.step === "cancel")
        await f.from(c.asker, () => f.settings.action({ kind: "cancel-phone", paired: c.row }));
      if (c.step === "home-can-confirm") f.setCanConfirm(true);
      // The device offers another key before the press: the pass in hand was for the earlier code.
      if (c.step === "re-offer")
        await f.from(c.row, () =>
          f.settings.enroll({
            device: "row-key",
            label: NAMES[c.row] ?? c.row,
            key: approvalKey(),
          }),
        );
      const homeBefore = f.confirms();
      const first = await f.from(c.confirmer, () => f.settings.confirmEnrollment({ pass }));
      const second =
        c.step === "replay"
          ? await f.from(c.confirmer, () => f.settings.confirmEnrollment({ pass }))
          : { saved: false };
      const saved = await f.authority();
      const expected =
        !c.homeConfirms &&
        CONTROLLERS.has(c.asker) &&
        c.confirmer === c.asker &&
        c.step !== "cancel" &&
        c.step !== "home-can-confirm" &&
        c.step !== "re-offer";
      const ok =
        first.saved === expected &&
        !second.saved &&
        saved.length === (expected ? 1 : 0) &&
        saved.every((device) => device.confirmedOn === c.confirmer) &&
        f.confirms() === homeBefore;
      // The home's own card's Confirm, where it offers one, saves only after the home's own confirmation.
      const confirm = f
        .card("row-key")
        ?.actions.find((action) => action.label === SECRET_DEVICE_WORDS.confirm)?.effect;
      let homeSaved = true;
      if (confirm?.kind === "host" && confirm.arg) {
        const asked = f.confirms();
        await f.settings.decide(confirm.arg);
        const now = await f.authority();
        homeSaved =
          now.length === saved.length + 1
            ? f.confirms() === asked + 1
            : now.length === saved.length;
        homeSaved &&= now.every(
          (device) => device.confirmedOn === undefined || device.confirmedOn === c.confirmer,
        );
      }
      if (!ok || !homeSaved)
        failures.push(JSON.stringify({ ...c, first, second, saved: saved.length, homeSaved }));
    }
    expect(failures).toEqual([]);
  }, 120_000);
});
