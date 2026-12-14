import { constants, createHash, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { RemoteApprovals, type RowsDecision, rowsDecisionMessage } from "./approvals";
import type { ApprovalDevice } from "./authority";

/**
 * INF-10968's approved plan, part 2, for the outside request #901: the rule
 * "one signature allows exactly the uses its signed list names, each once,
 * all or none; a changed list, a reused nonce or a use outside the list
 * allows nothing" (docs/secrets.md, "Remote decisions").
 *
 * A bounded check on the real `RemoteApprovals` with real keys. Three uses
 * wait, each with its own challenge. A device signs a list S of up to three
 * of them, repeats included; the decision the home receives lists D, up to
 * three rows, each naming any waiting use and any waiting use's nonce. With
 * a P-256 key every pair (S, D) runs; with Windows Hello's RSA-2048 key,
 * every S against itself and against each one-row change of it.
 *
 * The expected answer is worked out from the rule, not from the code: the
 * decision passes exactly when S names no use twice and D is S row for row,
 * each with its own nonce; then every use in S is spent and nothing else,
 * and otherwise nothing is spent. Spent is read through the public
 * `challenge`, which answers a live challenge's own nonce again and a new
 * one once it is spent.
 */

const HOME = "6f1c7f0e-2b6a-4d3e-9b7a-3f1d2c4b5a69";
const DEVICE = "2E4F6A8C-1B3D-4F5A-8C7E-9D0B1A2C3E4F";
const GENERATION = 3;
const USES = ["use-a", "use-b", "use-c"].map((request) => ({
  request,
  digest: createHash("sha256").update(request).digest("hex"),
}));
const EXPIRES = 1_900_000_000_000;
const NOW = EXPIRES - 300_000;

type Row = { use: number; nonce: number };

/** Every list of 1 to `length` picks from `0..n-1`, repeats included. */
function lists<T>(items: readonly T[], length: number): T[][] {
  const out: T[][] = [];
  const grow = (prefix: T[]) => {
    if (prefix.length > 0) out.push(prefix);
    if (prefix.length === length) return;
    for (const item of items) grow([...prefix, item]);
  };
  grow([]);
  return out;
}

const SIGNED = lists([0, 1, 2], 3);
const ROWS: Row[] = [0, 1, 2].flatMap((use) => [0, 1, 2].map((nonce) => ({ use, nonce })));
const SENT = lists(ROWS, 3);

/** The rule's own answer: whether D is exactly the signed list S, each row with its own nonce, and S names no use twice. */
function passes(signed: number[], sent: Row[]): boolean {
  return (
    new Set(signed).size === signed.length &&
    sent.length === signed.length &&
    sent.every((row, i) => row.use === signed[i] && row.nonce === signed[i])
  );
}

type Signer = { publicKey: string; sign: (message: string) => string };

function p256(): Signer {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return signer(pair.publicKey, (message) =>
    sign("sha256", Buffer.from(message), { key: pair.privateKey, dsaEncoding: "der" }),
  );
}

function hello(): Signer {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048, publicExponent: 65537 });
  return signer(pair.publicKey, (message) =>
    sign("sha256", Buffer.from(message), {
      key: pair.privateKey,
      padding: constants.RSA_PKCS1_PADDING,
    }),
  );
}

function signer(publicKey: KeyObject, signWith: (message: string) => Buffer): Signer {
  return {
    publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    sign: (message) => signWith(message).toString("base64"),
  };
}

/** One home with the three uses waiting, challenged once each. */
function home(key: Signer) {
  const remote = new RemoteApprovals(() => NOW);
  const nonces = USES.map(({ request, digest }) => {
    const challenge = remote.challenge(request, digest, EXPIRES);
    if (!challenge) throw new Error("A waiting use got no challenge");
    return challenge.nonce;
  });
  const devices: ApprovalDevice[] = [
    { device: DEVICE, label: "iPhone", generation: GENERATION, publicKey: key.publicKey },
  ];
  const message = (signed: number[]) =>
    rowsDecisionMessage({
      home: HOME,
      device: DEVICE,
      generation: GENERATION,
      uses: signed.map((i) => ({
        request: USES[i]?.request ?? "",
        digest: USES[i]?.digest ?? "",
        nonce: nonces[i] ?? "",
        expires: EXPIRES,
      })),
    });
  const signature = (signed: number[]) => key.sign(message(signed));
  const decision = (sent: Row[], signed: string): RowsDecision => ({
    device: DEVICE,
    generation: GENERATION,
    signature: signed,
    uses: sent.map((row) => ({
      request: USES[row.use]?.request ?? "",
      nonce: nonces[row.nonce] ?? "",
    })),
  });
  // As the home's decide path asks: the decision's own requests, each with the digest the home holds for it.
  const consume = (sent: Row[], signed: string) =>
    remote.consumeRows(decision(sent, signed), {
      home: HOME,
      uses: sent.map((row) => USES[row.use] ?? { request: "", digest: "" }),
      devices,
    });
  const spent = () =>
    USES.map(
      ({ request, digest }, i) => remote.challenge(request, digest, EXPIRES)?.nonce !== nonces[i],
    );
  return { remote, message, signature, consume, spent };
}

function check(key: Signer, signed: number[], sent: Row[]) {
  const at = home(key);
  const signature = at.signature(signed);
  const allowed = passes(signed, sent);
  const result = at.consume(sent, signature);
  const label = `signed ${signed.join(",")}; sent ${sent.map((row) => `${row.use}/${row.nonce}`).join(",")}`;
  expect(result !== undefined, label).toBe(allowed);
  expect(at.spent(), label).toEqual(USES.map((_, i) => allowed && signed.includes(i)));
  if (!result) return;
  expect(result.device, label).toBe(DEVICE);
  expect(result.proofs.length, label).toBe(signed.length);
  // The same signature again allows nothing: every nonce it names is spent.
  expect(at.consume(sent, signature), label).toBeUndefined();
  for (const [i, proof] of result.proofs.entries()) {
    const own = USES[signed[i] ?? -1];
    if (!own) throw new Error("A proof for no listed use");
    // A use outside the list, or another listed use, cannot spend this row's proof.
    for (const other of USES)
      if (other.request !== own.request)
        expect(at.remote.spend(proof, other.request, other.digest), label).toBeUndefined();
    expect(at.remote.spend(proof, own.request, `${own.digest}0`), label).toBeUndefined();
    expect(at.remote.spend(proof, own.request, own.digest), label).toBe(DEVICE);
    expect(at.remote.spend(proof, own.request, own.digest), label).toBeUndefined();
  }
}

/** S itself and every list one row away from it: a row's use or nonce changed, a row dropped, or one added. */
function nearby(signed: number[]): Row[][] {
  const own = signed.map((use) => ({ use, nonce: use }));
  const out: Row[][] = [own];
  for (const [i] of own.entries()) {
    for (const row of ROWS) out.push(own.map((one, j) => (j === i ? row : one)));
    out.push(own.filter((_, j) => j !== i));
  }
  if (own.length < 3) for (const row of ROWS) out.push([...own, row]);
  return out.filter((list) => list.length > 0);
}

describe("one signature over a list of uses (bounded: 3 waiting uses, lists of up to 3)", () => {
  it(`with a P-256 key, every signed list against every sent list (${SIGNED.length} x ${SENT.length})`, () => {
    const key = p256();
    for (const signed of SIGNED) for (const sent of SENT) check(key, signed, sent);
  });

  it("with Windows Hello's RSA-2048 key, every signed list against itself and each one-row change", () => {
    const key = hello();
    for (const signed of SIGNED) for (const sent of nearby(signed)) check(key, signed, sent);
  });

  it("allows nothing signed by another key, at another generation, or past the challenge's expiry", () => {
    const enrolled = p256();
    const all = [0, 1, 2];
    const own = all.map((use) => ({ use, nonce: use }));
    const other = home(enrolled);
    expect(other.consume(own, p256().sign(other.message(all)))).toBeUndefined();
    expect(other.consume(own, enrolled.sign("not a list"))).toBeUndefined();
    expect(other.consume(own, hello().sign(other.message(all)))).toBeUndefined();
    expect(other.spent()).toEqual([false, false, false]);

    const older = new RemoteApprovals(() => NOW);
    const nonces = USES.map(
      ({ request, digest }) => older.challenge(request, digest, EXPIRES)?.nonce ?? "",
    );
    const fields = (generation: number) => ({
      home: HOME,
      device: DEVICE,
      generation,
      uses: USES.map((use, i) => ({ ...use, nonce: nonces[i] ?? "", expires: EXPIRES })),
    });
    const devices: ApprovalDevice[] = [
      { device: DEVICE, label: "iPhone", generation: GENERATION, publicKey: enrolled.publicKey },
    ];
    const sent = (generation: number): RowsDecision => ({
      device: DEVICE,
      generation,
      signature: enrolled.sign(rowsDecisionMessage(fields(generation))),
      uses: USES.map(({ request }, i) => ({ request, nonce: nonces[i] ?? "" })),
    });
    expect(
      older.consumeRows(sent(GENERATION - 1), { home: HOME, uses: USES, devices }),
    ).toBeUndefined();

    let now = NOW;
    const late = new RemoteApprovals(() => now);
    const lateNonces = USES.map(
      ({ request, digest }) => late.challenge(request, digest, EXPIRES)?.nonce ?? "",
    );
    const lateDecision: RowsDecision = {
      device: DEVICE,
      generation: GENERATION,
      signature: enrolled.sign(
        rowsDecisionMessage({
          ...fields(GENERATION),
          uses: USES.map((use, i) => ({ ...use, nonce: lateNonces[i] ?? "", expires: EXPIRES })),
        }),
      ),
      uses: USES.map(({ request }, i) => ({ request, nonce: lateNonces[i] ?? "" })),
    };
    now = EXPIRES;
    expect(late.consumeRows(lateDecision, { home: HOME, uses: USES, devices })).toBeUndefined();
    now = EXPIRES - 1;
    const passed = late.consumeRows(lateDecision, { home: HOME, uses: USES, devices });
    expect(passed?.proofs.length).toBe(3);
    now = EXPIRES;
    const [first] = passed?.proofs ?? [];
    expect(late.spend(first, USES[0]?.request ?? "", USES[0]?.digest ?? "")).toBeUndefined();
  });
});

// INF-10968's approved plan, part 3, for the outside request #901: a device's
// Allow for this task signs the same list with `decision:allow-task` as its
// last line. A signature of one kind allows nothing as the other, and its
// proofs spend only as the kind it signed: a task proof never runs a use as
// Only this time, nor the reverse.
describe("the decision's kind on the list's last line", () => {
  it("allows a list only as the kind its signature names, and spends its proofs only as that kind", () => {
    const key = p256();
    const all = [0, 1, 2];
    const own = all.map((use) => ({ use, nonce: use }));
    for (const signedKind of ["once", "task"] as const)
      for (const sentKind of ["once", "task"] as const) {
        const remote = new RemoteApprovals(() => NOW);
        const nonces = USES.map(
          ({ request, digest }) => remote.challenge(request, digest, EXPIRES)?.nonce ?? "",
        );
        const message = rowsDecisionMessage({
          home: HOME,
          device: DEVICE,
          generation: GENERATION,
          uses: USES.map((use, i) => ({ ...use, nonce: nonces[i] ?? "", expires: EXPIRES })),
          ...(signedKind === "task" ? { kind: "task" as const } : {}),
        });
        expect(message.split("\n").at(-1)).toBe(
          signedKind === "task" ? "decision:allow-task" : "decision:allow",
        );
        const decision: RowsDecision = {
          device: DEVICE,
          generation: GENERATION,
          signature: key.sign(message),
          uses: own.map((row) => ({
            request: USES[row.use]?.request ?? "",
            nonce: nonces[row.nonce] ?? "",
          })),
          ...(sentKind === "task" ? { kind: "task" as const } : {}),
        };
        const devices: ApprovalDevice[] = [
          { device: DEVICE, label: "iPhone", generation: GENERATION, publicKey: key.publicKey },
        ];
        const label = `signed ${signedKind}; sent ${sentKind}`;
        const result = remote.consumeRows(decision, { home: HOME, uses: USES, devices });
        expect(result !== undefined, label).toBe(signedKind === sentKind);
        if (!result) continue;
        const spendAs = (proof: unknown, kind: "once" | "task", i: number) =>
          kind === "task"
            ? remote.spendTask(proof, USES[i]?.request ?? "", USES[i]?.digest ?? "")
            : remote.spend(proof, USES[i]?.request ?? "", USES[i]?.digest ?? "");
        const other = signedKind === "task" ? "once" : "task";
        for (const [i, proof] of result.proofs.entries()) {
          expect(spendAs(proof, other, i), label).toBeUndefined();
          expect(spendAs(proof, signedKind, i), label).toBe(DEVICE);
          expect(spendAs(proof, signedKind, i), label).toBeUndefined();
        }
      }
  });
});
