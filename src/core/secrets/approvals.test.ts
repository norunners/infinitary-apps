import { constants, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  approvalCode,
  approvalKey,
  decisionMessage,
  type FreshAuthentication,
  LocalApprovals,
  RemoteApprovals,
  type RemoteDecision,
  rowsDecisionMessage,
  verifyDecision,
  verifyRowsDecision,
} from "./approvals";
import type { ApprovalDevice } from "./authority";
import { sha256 } from "./custody";

// Intent: INF-1105 - trusted approvals: fresh system authentication for a human
// Allow, and authenticated remote decisions bound to exact digest, nonce,
// expiry, enrollment generation and enforcing home (docs/secrets.md).
const DIGEST = sha256("checked: /bin/sh scripts/deploy-staging.sh with staging-deploy v2");

describe("local fresh approval", () => {
  it("makes a proof only from the system's confirmation, passing once for its subject and digest", async () => {
    let now = 1_000;
    const reasons: string[] = [];
    const system: FreshAuthentication = {
      available: async () => true,
      confirm: async (reason) => {
        reasons.push(reason);
        return true;
      },
    };
    const approvals = new LocalApprovals(system, () => now);
    const proof = await approvals.confirm("use:r1", DIGEST, 301_000, "run deploy-staging.sh");
    expect(reasons).toEqual(["run deploy-staging.sh"]);
    expect(approvals.consume({ kind: "local" }, "use:r1", DIGEST)).toBe(false);
    expect(approvals.consume(proof, "use:r2", DIGEST)).toBe(false);
    expect(approvals.consume(proof, "use:r1", sha256("another operation"))).toBe(false);
    expect(approvals.consume(proof, "use:r1", DIGEST)).toBe(true);
    expect(approvals.consume(proof, "use:r1", DIGEST)).toBe(false);

    const late = await approvals.confirm("use:r3", DIGEST, 301_000, "run again");
    now = 301_000;
    expect(approvals.consume(late, "use:r3", DIGEST)).toBe(false);
  });

  it("approves nothing when the system declines, fails, or cannot confirm the person", async () => {
    const declined = new LocalApprovals({
      available: async () => true,
      confirm: async () => false,
    });
    const failed = new LocalApprovals({
      available: async () => true,
      confirm: async () => {
        throw new Error("LAErrorUserCancel");
      },
    });
    // INF-7687: polkit without the app's action answers both questions no.
    let unregisteredAsked = 0;
    const unregistered = new LocalApprovals({
      available: async () => false,
      confirm: async () => {
        unregisteredAsked += 1;
        return false;
      },
    });
    const headless = new LocalApprovals(undefined);
    for (const approvals of [declined, failed, unregistered, headless])
      expect(
        await approvals.confirm("use:r1", DIGEST, Date.now() + 300_000, "run"),
      ).toBeUndefined();
    expect(await headless.available()).toBe(false);
    expect(unregisteredAsked).toBe(0);
  });
});

type Device = { record: ApprovalDevice; privateKey: KeyObject };

function device(id: string, generation: number, curve = "prime256v1"): Device {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: curve });
  return {
    record: {
      device: id,
      label: "Kun's iPhone",
      generation,
      publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    },
    privateKey,
  };
}

function decide(
  signer: Device,
  fields: { home: string; request: string; digest: string; nonce: string; expires: number },
  generation = signer.record.generation,
): RemoteDecision {
  const message = decisionMessage({ ...fields, device: signer.record.device, generation });
  return {
    kind: "remote",
    device: signer.record.device,
    generation,
    nonce: fields.nonce,
    signature: sign("sha256", Buffer.from(message), {
      key: signer.privateKey,
      dsaEncoding: "der",
    }).toString("base64"),
  };
}

describe("remote decisions", () => {
  const home = "home-9b7d";
  const phone = device("phone-1", 2);

  it("passes a decision the enrolled device signed for this home, request, digest, nonce and expiry, once", () => {
    const remote = new RemoteApprovals(() => 1_000);
    const { nonce } = remote.challenge("r1", DIGEST, 301_000) ?? { nonce: "" };
    const decision = decide(phone, {
      home,
      request: "r1",
      digest: DIGEST,
      nonce,
      expires: 301_000,
    });
    const fields = { home, request: "r1", digest: DIGEST, devices: [phone.record] };
    expect(remote.consume(decision, fields)).toBe("phone-1");
    expect(remote.consume(decision, fields)).toBeUndefined();
  });

  // Intent: INF-7339's approved plan, piece 4: a task's ask waits for the
  // captain, so a phone that reads it after its first challenge lapsed signs a
  // fresh one, while the lapsed one still passes nothing.
  it("gives a waiting use a fresh challenge once the last one lapsed, and the lapsed one passes nothing", () => {
    let now = 1_000;
    const remote = new RemoteApprovals(() => now);
    const first = remote.challenge("r1", DIGEST, 301_000);
    expect(remote.challenge("r1", DIGEST, 400_000)).toEqual(first);
    now = 301_000;
    const second = remote.challenge("r1", DIGEST, 601_000);
    expect(second?.expires).toBe(601_000);
    expect(second?.nonce).not.toBe(first?.nonce);
    const fields = { home, request: "r1", digest: DIGEST, devices: [phone.record] };
    const sign = (challenge: typeof first) =>
      decide(phone, {
        home,
        request: "r1",
        digest: DIGEST,
        nonce: challenge?.nonce ?? "",
        expires: challenge?.expires ?? 0,
      });
    expect(remote.consume(sign(first), fields)).toBeUndefined();
    expect(remote.consume(sign(second), fields)).toBe("phone-1");
  });

  const refusals: [
    string,
    (nonce: string) => { decision: RemoteDecision; devices?: ApprovalDevice[]; now?: number },
  ][] = [
    [
      "another home",
      (nonce) => ({
        decision: decide(phone, {
          home: "home-other",
          request: "r1",
          digest: DIGEST,
          nonce,
          expires: 301_000,
        }),
      }),
    ],
    [
      "an older enrollment",
      (nonce) => ({
        decision: decide(
          phone,
          { home, request: "r1", digest: DIGEST, nonce, expires: 301_000 },
          1,
        ),
      }),
    ],
    [
      "another digest",
      (nonce) => ({
        decision: decide(phone, {
          home,
          request: "r1",
          digest: sha256("changed"),
          nonce,
          expires: 301_000,
        }),
      }),
    ],
    [
      "another request",
      (nonce) => ({
        decision: decide(phone, { home, request: "r2", digest: DIGEST, nonce, expires: 301_000 }),
      }),
    ],
    [
      "another expiry",
      (nonce) => ({
        decision: decide(phone, { home, request: "r1", digest: DIGEST, nonce, expires: 900_000 }),
      }),
    ],
    [
      "a device no longer enrolled",
      (nonce) => ({
        decision: decide(phone, { home, request: "r1", digest: DIGEST, nonce, expires: 301_000 }),
        devices: [],
      }),
    ],
    [
      "a key on another curve",
      (nonce) => {
        const other = device("phone-1", 2, "secp384r1");
        return {
          decision: decide(other, { home, request: "r1", digest: DIGEST, nonce, expires: 301_000 }),
          devices: [other.record],
        };
      },
    ],
    [
      "a decision after expiry",
      (nonce) => ({
        decision: decide(phone, { home, request: "r1", digest: DIGEST, nonce, expires: 301_000 }),
        now: 301_000,
      }),
    ],
    [
      "a stale nonce",
      () => ({
        decision: decide(phone, {
          home,
          request: "r1",
          digest: DIGEST,
          nonce: "replayed",
          expires: 301_000,
        }),
      }),
    ],
  ];

  it.each(refusals)("refuses %s", (_name, build) => {
    let now = 1_000;
    const remote = new RemoteApprovals(() => now);
    const { nonce } = remote.challenge("r1", DIGEST, 301_000) ?? { nonce: "" };
    const { decision, devices, now: later } = build(nonce);
    if (later) now = later;
    expect(
      remote.consume(decision, {
        home,
        request: "r1",
        digest: DIGEST,
        devices: devices ?? [phone.record],
      }),
    ).toBeUndefined();
  });
});

// Intent: INF-10078's approved plan, part windows-hello-approver: "a Windows PC
// that controls the first mate approves a Secrets use as a Mac does", with a key
// Windows Hello holds, and "a Windows PC's decision passes only when its
// current-generation key signed this exact request". Windows Hello's key is
// RSA-2048 and signs RSASSA-PKCS1-v1_5 over SHA-256 (KeyCredential.RequestSignAsync);
// these keys are real RSA-2048 keys of that kind, made here, signing as Hello does.
describe("a Windows PC's decision", () => {
  const home = "home-9b7d";
  const DEVICE = "pc-1";
  const pc = rsaDevice(DEVICE, 2);
  const otherPc = rsaDevice("pc-2", 1);

  function rsaDevice(id: string, generation: number, modulusLength = 2048) {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength });
    return {
      record: {
        device: id,
        label: "Studio PC",
        generation,
        publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
      } satisfies ApprovalDevice,
      privateKey,
    };
  }
  /** What Windows Hello's RequestSignAsync gives back: PKCS#1 v1.5 over SHA-256 of the bytes. */
  const helloSign = (key: KeyObject, message: string, padding = constants.RSA_PKCS1_PADDING) =>
    sign("sha256", Buffer.from(message), { key, padding }).toString("base64");

  const ALTERED = [
    "home",
    "device",
    "generation",
    "request",
    "digest",
    "nonce",
    "expires",
    "key",
  ] as const;
  type Altered = (typeof ALTERED)[number];

  /** The decision the PC sends, with each named input taken from another use, device or key. */
  function decisionWith(
    altered: ReadonlySet<Altered>,
    challenge: { nonce: string; expires: number },
  ) {
    const generation = altered.has("generation") ? 1 : 2;
    const message = decisionMessage({
      home: altered.has("home") ? "home-other" : home,
      device: altered.has("device") ? "pc-2" : DEVICE,
      generation,
      request: altered.has("request") ? "r2" : "r1",
      digest: altered.has("digest") ? sha256("another operation") : DIGEST,
      nonce: altered.has("nonce") ? "nonce-of-another-use" : challenge.nonce,
      expires: altered.has("expires") ? challenge.expires + 60_000 : challenge.expires,
    });
    return {
      kind: "remote" as const,
      device: DEVICE,
      generation,
      nonce: altered.has("nonce") ? "nonce-of-another-use" : challenge.nonce,
      signature: helloSign(altered.has("key") ? otherPc.privateKey : pc.privateKey, message),
    };
  }

  // Bounded check: every subset of the eight inputs a decision binds, 256 cases,
  // each run on the real verifier. Expected by the rule alone: only the subset
  // that alters nothing passes, and it names the PC.
  it("passes only when the PC's current key signed this exact request, across every subset of altered inputs", () => {
    const outcomes: string[] = [];
    for (let mask = 0; mask < 1 << ALTERED.length; mask++) {
      const altered = new Set(ALTERED.filter((_, bit) => mask & (1 << bit)));
      const remote = new RemoteApprovals(() => 1_000);
      const challenge = remote.challenge("r1", DIGEST, 301_000);
      if (!challenge) throw new Error("no challenge");
      const passed = remote.consume(decisionWith(altered, challenge), {
        home,
        request: "r1",
        digest: DIGEST,
        devices: [pc.record, otherPc.record],
      });
      if (passed !== (altered.size === 0 ? DEVICE : undefined))
        outcomes.push(`${[...altered].join("+") || "nothing"} -> ${passed ?? "refused"}`);
    }
    expect(outcomes).toEqual([]);
  });

  it("passes once, and a second copy of the same decision passes nothing", () => {
    const remote = new RemoteApprovals(() => 1_000);
    const challenge = remote.challenge("r1", DIGEST, 301_000);
    if (!challenge) throw new Error("no challenge");
    const decision = decisionWith(new Set(), challenge);
    const fields = { home, request: "r1", digest: DIGEST, devices: [pc.record] };
    expect(remote.consume(decision, fields)).toBe(DEVICE);
    expect(remote.consume(decision, fields)).toBeUndefined();
  });

  it("refuses the PC's own key signing with another padding or another kind's encoding", () => {
    const remote = new RemoteApprovals(() => 1_000);
    const challenge = remote.challenge("r1", DIGEST, 301_000);
    if (!challenge) throw new Error("no challenge");
    const message = decisionMessage({
      home,
      device: DEVICE,
      generation: 2,
      request: "r1",
      digest: DIGEST,
      ...challenge,
    });
    const fields = { home, request: "r1", digest: DIGEST, devices: [pc.record] };
    const base = { kind: "remote" as const, device: DEVICE, generation: 2, nonce: challenge.nonce };
    const pss = helloSign(pc.privateKey, message, constants.RSA_PKCS1_PSS_PADDING);
    expect(remote.consume({ ...base, signature: pss }, fields)).toBeUndefined();
    const ecdsa = device(DEVICE, 2);
    const signedByEc = sign("sha256", Buffer.from(message), {
      key: ecdsa.privateKey,
      dsaEncoding: "der",
    }).toString("base64");
    expect(remote.consume({ ...base, signature: signedByEc }, fields)).toBeUndefined();
    expect(remote.consume({ ...base, signature: helloSign(pc.privateKey, message) }, fields)).toBe(
      DEVICE,
    );
  });

  it("enrolls Windows Hello's RSA-2048 key and P-256 keys, and no other kind or size", () => {
    expect(approvalKey(pc.record.publicKey)).toBeDefined();
    expect(approvalKey(device("phone-1", 1).record.publicKey)).toBeDefined();
    for (const modulusLength of [1024, 3072])
      expect(approvalKey(rsaDevice("pc-3", 1, modulusLength).record.publicKey)).toBeUndefined();
    const smallExponent = generateKeyPairSync("rsa", { modulusLength: 2048, publicExponent: 3 })
      .publicKey.export({ format: "der", type: "spki" })
      .toString("base64");
    expect(approvalKey(smallExponent)).toBeUndefined();
    expect(approvalKey(device("phone-2", 1, "secp384r1").record.publicKey)).toBeUndefined();
  });
});

// Intent: INF-1109's "phone's approval screen for remote decisions", built by
// INF-1202: a decision the phone signs passes this home's own verifier. The
// fixture is the phone's real output (InfinitaryKit's ApprovalKey and
// PhoneDecision.message) over a real challenge from SecretsSettings.approvals;
// InfinitaryKit's ApprovalTests reads the same file.
describe("a decision the phone signed", () => {
  const fixture = JSON.parse(
    readFileSync(
      join(
        import.meta.dirname,
        "../../../ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/secrets.json",
      ),
      "utf8",
    ),
  ) as {
    fields: Parameters<typeof decisionMessage>[0];
    message: string;
    key: string;
    signature: string;
    code: string;
  };

  it("is the exact message this home checks, and passes its verifier", () => {
    expect(fixture.message).toBe(decisionMessage(fixture.fields));
    expect(verifyDecision(fixture.key, fixture.fields, fixture.signature)).toBe(true);
  });

  it("fails the verifier once any binding differs", () => {
    for (const binding of Object.keys(fixture.fields) as (keyof typeof fixture.fields)[]) {
      const value = fixture.fields[binding];
      const changed = {
        ...fixture.fields,
        [binding]: typeof value === "number" ? value + 1 : `${value}x`,
      };
      expect(verifyDecision(fixture.key, changed, fixture.signature), binding).toBe(false);
    }
  });

  it("shows the same code on the phone and on this computer", () => {
    expect(approvalCode(fixture.key)).toBe(fixture.code);
  });
});

// INF-10968's approved plan, part 2: one phone signature over a shared card's
// rows. Fixtures/secrets-rows.json holds three real RemoteApprovals challenges
// signed by InfinitaryKit's own signer (PhoneDecision.rowsMessage), so a byte
// that differs between the phone and this home fails here and in
// ApprovalTests.swift.
describe("a list of uses the phone signed once", () => {
  const fixture = JSON.parse(
    readFileSync(
      join(
        import.meta.dirname,
        "../../../ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/secrets-rows.json",
      ),
      "utf8",
    ),
  ) as {
    fields: Parameters<typeof rowsDecisionMessage>[0];
    message: string;
    key: string;
    signature: string;
  };

  it("is the exact message this home checks, and passes its verifier", () => {
    expect(fixture.message).toBe(rowsDecisionMessage(fixture.fields));
    expect(verifyRowsDecision(fixture.key, fixture.fields, fixture.signature)).toBe(true);
  });

  it("fails the verifier once the list or any binding differs", () => {
    const { uses } = fixture.fields;
    const [first, second, third] = uses;
    if (!first || !second || !third) throw new Error("The fixture lists three uses");
    const lists = {
      dropped: [first, second],
      reordered: [second, first, third],
      added: [...uses, { ...third, request: `${third.request}x` }],
      repeated: [first, first, third],
    };
    for (const [name, changed] of Object.entries(lists))
      expect(
        verifyRowsDecision(fixture.key, { ...fixture.fields, uses: changed }, fixture.signature),
        name,
      ).toBe(false);
    for (const binding of ["home", "device", "generation"] as const) {
      const value = fixture.fields[binding];
      const changed = {
        ...fixture.fields,
        [binding]: typeof value === "number" ? value + 1 : `${value}x`,
      };
      expect(verifyRowsDecision(fixture.key, changed, fixture.signature), binding).toBe(false);
    }
    for (const binding of ["request", "digest", "nonce", "expires"] as const) {
      const changed = uses.map((use, i) =>
        i === 1
          ? {
              ...use,
              [binding]: typeof use[binding] === "number" ? use[binding] + 1 : `${use[binding]}x`,
            }
          : use,
      );
      expect(
        verifyRowsDecision(fixture.key, { ...fixture.fields, uses: changed }, fixture.signature),
        binding,
      ).toBe(false);
    }
  });
});
