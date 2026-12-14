import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { CollectorTls } from "./collectorTlsFixture";

/**
 * An administrator's policy address for a test (docs/managed-policy.md, "A
 * policy address"): a signing key made for the run, the answer it signs,
 * and a real local HTTPS server on certificates OpenSSL made for the run,
 * answering whatever the test sets.
 */

export type SigningKey = { privateKey: KeyObject; publicKey: string };

/** An Ed25519 key pair, its public half as the base64 of its 32 raw bytes, as an administrator pins it. */
export function signingKey(): SigningKey {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  return { privateKey, publicKey: der.subarray(der.length - 32).toString("base64") };
}

/** The address's answer: the policy's exact bytes in base64 and the key's signature over them. */
export function signedAnswer(key: SigningKey, policy: Record<string, unknown>): string {
  const bytes = Buffer.from(JSON.stringify(policy));
  return JSON.stringify({
    policy: bytes.toString("base64"),
    signature: sign(null, bytes, key.privateKey).toString("base64"),
  });
}

export type SeenRequest = { method: string; url: string; headers: IncomingMessage["headers"] };

export type PolicyServer = {
  url: string;
  seen: SeenRequest[];
  /** What the next requests get. */
  answer: (handler: (request: IncomingMessage, response: ServerResponse) => void) => void;
  close: () => Promise<void>;
};

export async function policyServer(tls: CollectorTls): Promise<PolicyServer> {
  const seen: SeenRequest[] = [];
  let handler: (request: IncomingMessage, response: ServerResponse) => void = (_, response) => {
    response.statusCode = 404;
    response.end();
  };
  const server: Server = createServer(
    { cert: tls.serverCert, key: tls.serverKey },
    (request, response) => {
      seen.push({
        method: request.method ?? "",
        url: request.url ?? "",
        headers: request.headers,
      });
      handler(request, response);
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `https://127.0.0.1:${(server.address() as AddressInfo).port}/policy.json`,
    seen,
    answer: (next) => {
      handler = next;
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** A policy file on the computer naming the address and its pinned keys. */
export function namePolicyAddress(
  policyDir: string,
  address: string,
  keys: readonly string[],
  extra: Record<string, unknown> = {},
): void {
  writeFileSync(
    join(policyDir, "managed-policy.json"),
    JSON.stringify({ policyAddress: address, policyKeys: keys, ...extra }),
  );
}
