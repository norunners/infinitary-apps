import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type RequestOptions, type Server } from "node:https";
import { join, resolve } from "node:path";
import { rootCertificates } from "node:tls";
import { customCertificateText } from "@shared/customCertificateFile";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { customApiCaFixture } from "../../../tests/helpers/customApiCaFixture";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import {
  approvedCustomApiCertificates,
  reviewCustomApiCertificateChoice,
  reviewCustomApiCertificates,
} from "./customApiCertificates";
import { type CustomConnectionCandidate, customModelFingerprint } from "./customApiCheck";
import { type CustomApiTransport, createCustomApiTransport } from "./customApiTransport";

const wire = vi.hoisted(() => ({ pinned: [] as string[], codes: [] as (string | undefined)[] }));
// Policy still validates/pins a private address. Only this test's socket
// connector substitutes loopback so no fixture reaches an actual private host.
// Host/SNI, TLS roots, hostname, chain and expiry verification are untouched.
vi.mock("node:https", async (importOriginal) => {
  const native = await importOriginal<typeof import("node:https")>();
  return {
    ...native,
    request: (
      url: URL,
      options: RequestOptions,
      callback: Parameters<typeof native.request>[2],
    ) => {
      if (!options.lookup) throw new Error("Production request must pin DNS");
      options.lookup(url.hostname, {}, (_error, address) => {
        if (typeof address !== "string") throw new Error("Missing single pinned address");
        wire.pinned.push(address);
        if (address !== "10.23.4.5")
          throw new Error("Test connector received an unapproved address");
      });
      const req = native.request(
        url,
        { ...options, lookup: (_host, _opts, done) => done(null, "127.0.0.1", 4) },
        callback,
      );
      // The error Node itself raised, before the transport names its category.
      req.on("error", (error: NodeJS.ErrnoException) => wire.codes.push(error.code));
      return req;
    },
  };
});

let dir: string;
let ca: string;
let otherCa: string;
let leaf: string;
let leafKey: string;
let expired: string;
let badSignature: string;
const servers: Server[] = [];
const MAKE_CERTS = resolve(
  __dirname,
  "../../../tests/fixtures/custom-api-certificates/make-certs.sh",
);
const transports: CustomApiTransport[] = [];

let exports: string;

beforeAll(() => {
  dir = scratchDir("custom-ca-home-");
  vi.stubEnv("HOME", dir);
  vi.stubEnv("INFINITARY_LOCAL_CODESIGN_DIR", join(dir, "signing"));
  ({ ca, otherCa, leaf, leafKey, expired, badSignature } = customApiCaFixture(dir));
  exports = join(dir, "exports");
  execFileSync("bash", [MAKE_CERTS, exports], {
    env: { ...hostEnv(), HOME: dir, INFINITARY_LOCAL_CODESIGN_DIR: join(dir, "signing") },
    stdio: "pipe",
  });
}, 15_000);

afterAll(async () => {
  for (const client of transports) client.close();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  vi.unstubAllEnvs();
});

async function fixture(cert = leaf, key = leafKey) {
  const server = createServer({ key, cert }, (_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end('{"data":[{"id":"synthetic-model"}]}');
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture address");
  return `https://gateway.example.test:${address.port}/operator`;
}
function approval(pem = ca) {
  return {
    pem,
    fingerprints: reviewCustomApiCertificates(pem).map((certificate) => certificate.fingerprint),
  };
}
function client(baseUrl: string, approved?: ReturnType<typeof approval>) {
  const result = createCustomApiTransport(
    {
      baseUrl,
      mode: "private",
      credential: { kind: "bearer", key: "synthetic-only" },
      ...(approved ? { certificates: approved } : {}),
    },
    async () => ["10.23.4.5"],
  );
  transports.push(result);
  return result;
}

it("reviews bounded public CA identities and refuses keys, leaf certificates, duplicates and mismatched approval", () => {
  const view = reviewCustomApiCertificates(ca);
  expect(view).toHaveLength(1);
  expect(view[0]).toMatchObject({
    subject: "CN=Firstmate synthetic CA",
    fingerprint: expect.stringMatching(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/),
  });
  for (const material of [
    leafKey,
    `${ca}\n${leafKey}`,
    leaf,
    `${ca}\n${ca}`,
    "garbage",
    "x".repeat(64 * 1024 + 1),
  ]) {
    expect(() => reviewCustomApiCertificates(material)).toThrow();
  }
  expect(() =>
    approvedCustomApiCertificates({ pem: ca, fingerprints: ["wrong"] }, "private"),
  ).toThrow();
  expect(() => approvedCustomApiCertificates(approval(), "public")).toThrow();
  expect(() => approvedCustomApiCertificates(approval(), "local")).toThrow();
  expect(approvedCustomApiCertificates(approval(), "private")).toHaveLength(1);
});

it("keeps actual TLS trust scoped with normal hostname, chain and expiry validation", async () => {
  const beforeRoots = [...rootCertificates];
  const base = await fixture();
  const trusted = client(base, approval());
  expect(await (await trusted.request("models")).json()).toEqual({
    data: [{ id: "synthetic-model" }],
  });
  await expect(client(base).request("models")).rejects.toMatchObject({ category: "certificate" });
  await expect(client(base, approval(otherCa)).request("models")).rejects.toMatchObject({
    category: "certificate",
  });
  await expect(
    client(base.replace("gateway.example.test", "wrong.example.test"), approval()).request(
      "models",
    ),
  ).rejects.toMatchObject({ category: "certificate" });
  await expect(client(await fixture(expired), approval()).request("models")).rejects.toMatchObject({
    category: "certificate",
  });
  expect(rootCertificates).toEqual(beforeRoots);
  expect(wire.pinned.every((address) => address === "10.23.4.5")).toBe(true);
  console.info(
    "CUSTOM_API_SCOPED_TLS",
    JSON.stringify({
      approved: true,
      untrustedRefused: true,
      siblingCaRefused: true,
      wrongNameRefused: true,
      expiredRefused: true,
      globalRootsUnchanged: true,
      socketConnectorOnly: "fixture loopback",
      productionPinnedAddress: "10.23.4.5",
    }),
  );
});

// INF-674: Node rejects a certificate whose signature the approved CA does not
// verify with CERT_SIGNATURE_FAILURE; the person is told the certificate could
// not be verified, never that the server could not be reached.
it("refuses a certificate the approved CA did not sign as a certificate failure", async () => {
  const base = await fixture(badSignature);
  const seen = wire.codes.length;
  await expect(client(base, approval()).request("models")).rejects.toMatchObject({
    category: "certificate",
  });
  expect(wire.codes.slice(seen)).toEqual(["CERT_SIGNATURE_FAILURE"]);
});

it("public material can restart under the same approval, removal/replacement changes proof and closing is terminal", async () => {
  const base = await fixture();
  const saved = JSON.stringify(approval());
  const restarted = client(base, JSON.parse(saved));
  expect(await (await restarted.request("models")).json()).toHaveProperty("data");
  const config: CustomConnectionCandidate = {
    baseUrl: base,
    mode: "private",
    credential: { kind: "bearer", key: "synthetic-only" },
    credentialRevision: "key-1",
    certificates: approval(),
    protocol: "openai-completions",
    model: "synthetic-model",
    limits: { context: 8192, output: 512 },
    storage: { kind: "no-store" },
  };
  const fingerprint = customModelFingerprint(config);
  expect(customModelFingerprint({ ...config, certificates: undefined })).not.toBe(fingerprint);
  expect(customModelFingerprint({ ...config, certificates: approval(otherCa) })).not.toBe(
    fingerprint,
  );
  restarted.close();
  await expect(restarted.request("models")).rejects.toMatchObject({ category: "closed" });
  await expect(client(base).request("models")).rejects.toMatchObject({ category: "certificate" });
});

// Outside issue #352, claim 1 (reproduced in INF-9893, built as part
// certificate-refusals of INF-9929's plan): a refused CA file comes back with
// why as a closed reason; the files people export - DER, UTF-16, OpenSSL's
// attribute lines, comments - give their CA; and a bundle's server
// certificate, old CA or second copy is left out, named, and never trusted.
// make-certs.sh writes the lab's files.
describe("an organization's certificate file", () => {
  const file = (name: string) => readFileSync(join(exports, name), "utf8");
  /** The file's bytes as the form reads them, so a binary DER export goes through as PEM. */
  const chosen = (name: string) => customCertificateText(readFileSync(join(exports, name)));
  /** OpenSSL's own SHA-256 fingerprint of a certificate file, colon-separated as Node writes it. */
  const fingerprint = (name: string) =>
    execFileSync(
      "openssl",
      ["x509", "-in", join(exports, name), "-noout", "-fingerprint", "-sha256"],
      {
        env: hostEnv(),
        encoding: "utf8",
      },
    )
      .trim()
      .split("=")[1] ?? "";
  const ROOT = "CN=Example Corp Root CA";

  it("names why each refused file is refused", () => {
    const refused: [string, string][] = [
      ["key-and-cert.pem", "private-key"],
      ["root.p7b", "pkcs7"],
      ["root-p7b.der", "pkcs7"],
      ["leaf.pem", "server-only"],
      ["expired.pem", "expired"],
      ["future.pem", "expired"],
      ["nine.pem", "too-many"],
      ["unreadable.pem", "unreadable"],
      ["with-request.pem", "unreadable"],
    ];
    for (const [name, reason] of refused)
      expect([name, reviewCustomApiCertificateChoice(chosen(name))]).toEqual([
        name,
        { certificates: [], certificateRefusal: reason },
      ]);
    expect(
      reviewCustomApiCertificateChoice(`${file("root.pem")}\n${"#".repeat(64 * 1024)}`),
    ).toEqual({
      certificates: [],
      certificateRefusal: "too-large",
    });
  });

  it("takes the root CA from every shape an export gives it", () => {
    const root = fingerprint("root.pem");
    for (const name of [
      "root.pem",
      "root-crlf.pem",
      "root-bom.pem",
      "root.der",
      "root-utf16.pem",
      "root-bag.pem",
      "root-comment.pem",
    ]) {
      const review = reviewCustomApiCertificateChoice(chosen(name));
      expect([name, review.certificates.map((view) => [view.subject, view.fingerprint])]).toEqual([
        name,
        [[ROOT, root]],
      ]);
      expect([name, review.skipped]).toEqual([name, []]);
      expect(new X509Certificate(review.pem ?? "").fingerprint256).toBe(root);
    }
    expect(reviewCustomApiCertificateChoice(file("eight.pem")).certificates).toHaveLength(8);
  });

  it("leaves out a bundle's server certificate, old CA and second copy, and names each", () => {
    const leafSubject = "CN=gateway.example.test";
    const cases: [string, { subject: string; reason: string }[]][] = [
      ["chain-with-leaf.pem", [{ subject: leafSubject, reason: "server" }]],
      ["with-expired.pem", [{ subject: "CN=Example Corp Old Root CA", reason: "expired" }]],
      ["duplicate.pem", [{ subject: ROOT, reason: "duplicate" }]],
      [
        "mixed-bundle.pem",
        [
          { subject: leafSubject, reason: "server" },
          { subject: "CN=Example Corp Old Root CA", reason: "expired" },
          { subject: ROOT, reason: "duplicate" },
        ],
      ],
    ];
    for (const [name, skipped] of cases) {
      const review = reviewCustomApiCertificateChoice(file(name));
      expect([name, review.certificates.map((view) => view.subject), review.skipped]).toEqual([
        name,
        [ROOT],
        skipped,
      ]);
    }
  });

  it("saves and trusts only the reviewed CA from a mixed bundle, over real TLS", async () => {
    const review = reviewCustomApiCertificateChoice(file("mixed-bundle.pem"));
    const approval = {
      pem: review.pem ?? "",
      fingerprints: review.certificates.map((view) => view.fingerprint),
    };
    expect(approvedCustomApiCertificates(approval, "private")).toHaveLength(1);
    // The file as chosen still holds what review left out, so it is never an approval.
    expect(() =>
      approvedCustomApiCertificates({ ...approval, pem: file("mixed-bundle.pem") }, "private"),
    ).toThrow();
    const base = await fixture(file("leaf.pem"), file("leaf.key"));
    expect(await (await client(base, approval).request("models")).json()).toEqual({
      data: [{ id: "synthetic-model" }],
    });
  });

  // Formal verification, a bounded check: a private connection trusts a
  // certificate only when it was in the reviewed file, is a CA, is valid now
  // and the person approved its fingerprint; no other connection trusts any.
  // Every file of one to four certificates drawn from five real ones, each
  // with and without export lines, and four approvals of each file.
  it("trusts only reviewed, approved, valid CA certificates, in every file up to four certificates", () => {
    const pool = {
      R: { name: "root.pem", trusted: true, skip: "" },
      C: { name: "ca1.pem", trusted: true, skip: "" },
      L: { name: "leaf.pem", trusted: false, skip: "server" },
      E: { name: "expired.pem", trusted: false, skip: "expired" },
      F: { name: "future.pem", trusted: false, skip: "expired" },
    } as const;
    type Label = keyof typeof pool;
    const labels = Object.keys(pool) as Label[];
    const each = (read: (name: string) => string): Record<Label, string> => ({
      R: read(pool.R.name),
      C: read(pool.C.name),
      L: read(pool.L.name),
      E: read(pool.E.name),
      F: read(pool.F.name),
    });
    const text = each(file);
    const print = each(fingerprint);
    const files: Label[][] = [[]];
    for (let size = 1; size <= 4; size++)
      for (const prefix of files.filter((entry) => entry.length === size - 1))
        for (const label of labels) files.push([...prefix, label]);
    let cases = 0;
    for (const picked of files.slice(1))
      for (const lines of [false, true]) {
        cases++;
        const pem = picked
          .map(
            (label) =>
              `${lines ? "Bag Attributes\n    friendlyName: x\n# copy\n" : ""}${text[label]}`,
          )
          .join("");
        // Worked out from the labels alone: first copies of a valid CA are kept, in order.
        const seen = new Set<Label>();
        const expectedSkips: string[] = [];
        const expectedKept: string[] = [];
        for (const label of picked) {
          if (seen.has(label)) expectedSkips.push("duplicate");
          else if (pool[label].trusted) expectedKept.push(print[label]);
          else expectedSkips.push(pool[label].skip);
          seen.add(label);
        }
        const review = reviewCustomApiCertificateChoice(pem);
        const where = `${picked.join("")}${lines ? " with lines" : ""}`;
        if (expectedKept.length === 0) {
          expect([where, review.certificateRefusal]).toEqual([
            where,
            picked.some((label) => label === "E" || label === "F") ? "expired" : "server-only",
          ]);
          expect(() =>
            approvedCustomApiCertificates({ pem, fingerprints: [] }, "private"),
          ).toThrow();
          continue;
        }
        expect([where, review.certificates.map((view) => view.fingerprint)]).toEqual([
          where,
          expectedKept,
        ]);
        expect([where, review.skipped?.map((skip) => skip.reason)]).toEqual([where, expectedSkips]);
        const approval = { pem: review.pem ?? "", fingerprints: expectedKept };
        const trusted = approvedCustomApiCertificates(approval, "private").map(
          (certificate) => new X509Certificate(certificate).fingerprint256,
        );
        expect([where, trusted]).toEqual([where, expectedKept]);
        for (const mode of ["public", "local"] as const)
          expect(() => approvedCustomApiCertificates(approval, mode)).toThrow();
        // An approval naming one fewer, or any certificate review left out, trusts nothing.
        expect(() =>
          approvedCustomApiCertificates(
            { ...approval, fingerprints: expectedKept.slice(1) },
            "private",
          ),
        ).toThrow();
        expect(() =>
          approvedCustomApiCertificates(
            { ...approval, fingerprints: [...expectedKept, print.L, print.E, print.F] },
            "private",
          ),
        ).toThrow();
        if (expectedSkips.length)
          expect(() =>
            approvedCustomApiCertificates({ pem, fingerprints: expectedKept }, "private"),
          ).toThrow();
      }
    expect(cases).toBe(2 * (5 + 25 + 125 + 625));
  });
});
