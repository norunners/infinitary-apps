import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_DEVICE_WORDS,
  SECRETS_WORDS,
  secretApprovalsSchema,
} from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { CALENDAR, fixture, INPUT, TASK_TITLES, TOKEN } from "../../../tests/helpers/settingsHome";
import { asAView } from "../askedFromAView";
import { approvalCode, decisionMessage } from "./approvals";

// Intent: INF-1109's approved scope, "device enrollment and the phone's approval
// screen for remote decisions" (docs/secrets.md, "Remote decisions"), built by
// INF-1202. The phone's key is a real P-256 key and every signature a real
// ECDSA one, so the home's own verifier decides; enrollment still needs the
// captain's fresh confirmation on this computer, which the stand-in answers.
describe("a phone's Secrets approvals", () => {
  const PHONE = "8F3C2A1E-5B7D-4C9A-9E21-0D4B6F8A7C35";
  const phoneKey = () => {
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    return {
      privateKey: pair.privateKey,
      key: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    };
  };
  const signed = (privateKey: KeyObject, fields: Parameters<typeof decisionMessage>[0]): string =>
    sign("sha256", Buffer.from(decisionMessage(fields)), {
      key: privateKey,
      dsaEncoding: "der",
    }).toString("base64");
  const enrolled = async (f: ReturnType<typeof fixture>, key: string) => {
    await f.settings.enroll({ device: PHONE, label: "Kun’s iPhone", key });
    await f.click(SECRET_DEVICE_WORDS.confirm);
  };

  it("enrolls a phone only after the captain compares its code and confirms on this computer", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const phone = phoneKey();
    const offered = await f.settings.enroll({
      device: PHONE,
      label: "Kun’s iPhone",
      key: phone.key,
    });
    expect(secretApprovalsSchema.parse(offered)).toMatchObject({ device: null, offered: true });
    const card = f.cards.at(-1);
    expect(card?.title).toBe(SECRET_DEVICE_WORDS.enrollTitle("Kun’s iPhone"));
    expect(card?.body).toContain(approvalCode(phone.key));
    expect((await f.settings.view()).devices).toEqual([]);

    f.confirmation(false);
    await f.click(SECRET_DEVICE_WORDS.confirm);
    expect((await f.settings.view()).devices).toEqual([]);
    expect((await f.settings.approvals(PHONE)).offered).toBe(false);

    f.confirmation(true);
    await enrolled(f, phone.key);
    expect((await f.settings.view()).devices).toEqual([
      { device: PHONE, label: "Kun’s iPhone", generation: 1, code: approvalCode(phone.key) },
    ]);
    expect((await f.settings.approvals(PHONE)).device).toEqual({
      label: "Kun’s iPhone",
      generation: 1,
      key: phone.key,
    });
  });

  // Intent: INF-1690 piece 4, the captain's pick: "In Devices, as a switch on the
  // paired iPhone: Approves key uses. The code comparison stays as the one
  // confirmation, with the same key underneath." The paired device is the one the
  // connection names for a view's request (`asAView`), as the dispatcher runs it.
  it("Devices' switch asks one paired phone for its key, which enrolls under that phone only through the code card", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const phone = phoneKey();
    const PAIRED = "pocket-phone";
    expect(await asAView(() => f.settings.approvals(PHONE), { view: PAIRED })).toMatchObject({
      asked: false,
    });

    await f.settings.action({ kind: "ask-phone", paired: PAIRED });
    expect((await f.settings.view()).phones).toEqual([{ paired: PAIRED, state: "waiting" }]);
    expect(
      (await asAView(() => f.settings.approvals(PHONE), { view: "another-phone" })).asked,
    ).toBe(false);
    expect((await asAView(() => f.settings.approvals(PHONE), { view: PAIRED })).asked).toBe(true);

    await asAView(
      () => f.settings.enroll({ device: PHONE, label: "Kun’s iPhone", key: phone.key }),
      { view: PAIRED },
    );
    const card = f.cards.at(-1);
    expect(card?.title).toBe(SECRET_DEVICE_WORDS.enrollTitle("Kun’s iPhone"));
    expect(card?.body).toContain(approvalCode(phone.key));
    expect((await f.settings.view()).phones).toEqual([
      { paired: PAIRED, state: "comparing", card: card?.id },
    ]);
    expect((await f.settings.view()).devices).toEqual([]);

    await f.click(SECRET_DEVICE_WORDS.confirm);
    const view = await f.settings.view();
    expect(view.phones).toEqual([]);
    expect(view.devices).toEqual([
      {
        device: PHONE,
        label: "Kun’s iPhone",
        generation: 1,
        code: approvalCode(phone.key),
        paired: PAIRED,
      },
    ]);
    expect((await asAView(() => f.settings.approvals(PHONE), { view: PAIRED })).asked).toBe(false);
    expect(f.confirms()).toBe(1);

    // Off asks once more, under the switch: the question that stops its approvals.
    await f.settings.action({ kind: "forget-device", device: PHONE });
    expect((await f.settings.view()).devices[0]?.stopping).toBe(true);
    await f.answer(SECRETS_WORDS.stopApprovals);
    expect((await f.settings.view()).devices).toEqual([]);
    expect(f.confirms()).toBe(2);
  });

  it("a key enrolled before the home linked it to a paired phone links through the same comparison", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const phone = phoneKey();
    await enrolled(f, phone.key);
    const raised = f.cards.length;
    await f.settings.enroll({ device: PHONE, label: "Kun’s iPhone", key: phone.key });
    expect(f.cards).toHaveLength(raised);

    await f.settings.action({ kind: "ask-phone", paired: "pocket-phone" });
    await asAView(
      () => f.settings.enroll({ device: PHONE, label: "Kun’s iPhone", key: phone.key }),
      { view: "pocket-phone" },
    );
    expect(f.cards).toHaveLength(raised + 1);
    expect(f.cards.at(-1)?.body).not.toContain("This replaces");
    await f.click(SECRET_DEVICE_WORDS.confirm);
    expect((await f.settings.view()).devices).toEqual([
      {
        device: PHONE,
        label: "Kun’s iPhone",
        generation: 2,
        code: approvalCode(phone.key),
        paired: "pocket-phone",
      },
    ]);
  });

  it("turning the switch off before the code is confirmed takes the card down and enrolls nothing", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await f.settings.action({ kind: "ask-phone", paired: "pocket-phone" });
    await asAView(
      () => f.settings.enroll({ device: PHONE, label: "Kun’s iPhone", key: phoneKey().key }),
      { view: "pocket-phone" },
    );
    const card = f.cards.at(-1);
    await f.settings.action({ kind: "cancel-phone", paired: "pocket-phone" });
    expect(f.withdrawn).toContain(card?.id);
    expect((await f.settings.view()).phones).toEqual([]);
    await f.click(SECRET_DEVICE_WORDS.confirm);
    expect((await f.settings.view()).devices).toEqual([]);
    expect(f.confirms()).toBe(0);
  });

  it("offers nothing before Secrets are set up, or for a key that is not an approval key", async () => {
    const f = fixture();
    const early = await f.settings.enroll({
      device: PHONE,
      label: "Kun’s iPhone",
      key: phoneKey().key,
    });
    expect(early).toMatchObject({ availability: "uninitialized", device: null, offered: false });
    expect(f.cards).toHaveLength(0);
    await f.settings.put(INPUT);
    const raised = f.cards.length;
    // A Windows PC's RSA-2048 key is an approval key (INF-10078); a 1024-bit one is not.
    const rsa = generateKeyPairSync("rsa", { modulusLength: 1024 })
      .publicKey.export({ format: "der", type: "spki" })
      .toString("base64");
    for (const key of [rsa, "bm90IGEga2V5"]) {
      const answer = await f.settings.enroll({ device: PHONE, label: "Kun’s iPhone", key });
      expect(answer).toMatchObject({ device: null, offered: false });
    }
    expect(f.cards).toHaveLength(raised);
  });

  it("runs the exact use on an enrolled phone's signed Allow and records it as remote", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const phone = phoneKey();
    await enrolled(f, phone.key);
    const waiting = await f.request("phone-read", "planning-task");
    expect(waiting.state).toBe("waiting");
    const unenrolled = await f.settings.approvals("another-device");
    expect(unenrolled.waiting[0]?.nonce).toBeNull();

    const approvals = secretApprovalsSchema.parse(await f.settings.approvals(PHONE));
    const use = approvals.waiting[0];
    if (!use?.nonce || !approvals.home) throw new Error("No challenge for the enrolled phone.");
    // The phone's screen shows what the approval card shows.
    const card = f.cards.find((one) => one.id === use.card);
    expect(card?.title).toBe(
      SECRET_APPROVAL_CARD_WORDS.title(CALENDAR, TASK_TITLES["planning-task"] ?? null),
    );
    const shown = (await f.settings.view()).uses.find((one) => one.request === waiting.request);
    expect(use).toMatchObject({
      request: waiting.request,
      reason: shown?.reason,
      recipient: shown?.recipient,
      task: TASK_TITLES["planning-task"],
      facts: shown?.facts,
      // The phone names each secret as the card does (INF-3507's review): this lone one by its name alone.
      secrets: [
        {
          ref: INPUT.ref,
          label: INPUT.label,
          version: 1,
          environment: "Personal",
          name: INPUT.label,
        },
      ],
    });

    const decided = await f.settings.decideRemotely({
      kind: "allow",
      request: use.request,
      device: PHONE,
      generation: 1,
      nonce: use.nonce,
      signature: signed(phone.privateKey, {
        home: approvals.home,
        device: PHONE,
        generation: 1,
        request: use.request,
        digest: use.digest,
        nonce: use.nonce,
        expires: use.expires,
      }),
    });
    expect(["executing", "completed"]).toContain(decided.state);
    await vi.waitFor(() => expect(f.ended).toHaveLength(1));
    expect(f.ended[0]?.receipt.state).toBe("completed");
    expect(f.sent).toEqual([`Bearer ${TOKEN}`]);
    expect(f.withdrawn).toContain(use.card);
    const history = (await f.settings.view()).history.find((one) => one.request === use.request);
    expect(history).toMatchObject({ approval: "remote", device: PHONE, state: "completed" });
  });

  it("leaves the use waiting for a decision another key, generation or use signed", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const phone = phoneKey();
    await enrolled(f, phone.key);
    const waiting = await f.request("phone-refused-read");
    const approvals = await f.settings.approvals(PHONE);
    const use = approvals.waiting[0];
    if (!use?.nonce || !approvals.home) throw new Error("No challenge for the enrolled phone.");
    const fields = {
      home: approvals.home,
      device: PHONE,
      generation: 1,
      request: use.request,
      digest: use.digest,
      nonce: use.nonce,
      expires: use.expires,
    };
    const allow = (signature: string, generation = 1) =>
      f.settings.decideRemotely({
        kind: "allow",
        request: use.request,
        device: PHONE,
        generation,
        nonce: use.nonce ?? "",
        signature,
      });
    expect((await allow(signed(phoneKey().privateKey, fields))).state).toBe("waiting");
    expect(
      (await allow(signed(phone.privateKey, { ...fields, digest: "0".repeat(64) }))).state,
    ).toBe("waiting");
    expect((await allow(signed(phone.privateKey, { ...fields, generation: 2 }), 2)).state).toBe(
      "waiting",
    );
    expect((await allow(signed(phone.privateKey, { ...fields, home: "another-home" }))).state).toBe(
      "waiting",
    );

    const replacement = phoneKey();
    await enrolled(f, replacement.key);
    expect((await f.settings.view()).devices[0]?.generation).toBe(2);
    expect((await allow(signed(phone.privateKey, fields))).state).toBe("waiting");
    expect(f.sent).toEqual([]);
    expect(
      (await f.settings.view()).uses.find((one) => one.request === waiting.request)?.state,
    ).toBe("waiting");
  });

  it("takes a phone's refusal without a key and withdraws the approval card", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const waiting = await f.request("phone-denied-read");
    const card = `card-secrets-use-${waiting.request}`;
    expect((await f.settings.approvals(PHONE)).waiting[0]?.card).toBe(card);
    expect(
      (await f.settings.decideRemotely({ kind: "deny", request: waiting.request })).state,
    ).toBe("denied");
    expect(f.withdrawn).toContain(card);
    expect((await f.settings.approvals(PHONE)).waiting).toEqual([]);
    expect(f.sent).toEqual([]);
  });

  it("stops a phone's approvals only after the captain confirms on this computer", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const phone = phoneKey();
    await enrolled(f, phone.key);
    const asked = (await f.settings.action({ kind: "forget-device", device: PHONE })).question;
    expect(asked?.title).toBe(SECRET_DEVICE_WORDS.stopTitle("Kun’s iPhone"));
    expect(asked?.about).toEqual({ kind: "device", device: PHONE });
    await f.answer(SECRET_DEVICE_WORDS.keep);
    expect((await f.settings.view()).devices).toHaveLength(1);
    expect(f.confirms()).toBe(1);
    await f.settings.action({ kind: "forget-device", device: PHONE });
    await f.answer(SECRETS_WORDS.stopApprovals);
    expect(f.confirms()).toBe(2);
    expect((await f.settings.view()).devices).toEqual([]);
    expect((await f.settings.approvals(PHONE)).device).toBeNull();
  });
});

// Intent: INF-6315's approved plan - Copy value on a secret's row puts its
// value on this computer's clipboard after the owner's confirmation, and
// takes it off after 90 seconds (the captain's choice) or on Clear now; the
