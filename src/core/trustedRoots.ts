import { X509Certificate } from "node:crypto";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { Worker } from "node:worker_threads";

/**
 * This computer's trusted certificate list. Claude's usage reporting, the
 * usage report's collectors and Amazon Bedrock pass it on each connection;
 * `trustComputerRootsInBackground` makes it the default for every other
 * connection that names no list of its own.
 */

/**
 * Node's codes for a connection that failed while it was being made secure:
 * the server's certificate is not one this computer trusts, or the server
 * turned away the client certificate it was sent or missed.
 */
const SECURE_FAILURE =
  /^(?:ERR_SSL_|ERR_TLS_|UNABLE_TO_)|CERT|CRL|^(?:INVALID_CA|INVALID_PURPOSE|PATH_LENGTH_EXCEEDED|HOSTNAME_MISMATCH)$/;

/** Why a request that got no answer failed: it never connected securely, or never connected. */
export function collectorFailureOf(error: unknown): "secure-connection" | "unreachable" {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === "string" && SECURE_FAILURE.test(code)
    ? "secure-connection"
    : "unreachable";
}

let readSystemRoots: () => readonly string[] = () => getCACertificates("system");
let systemRoots: { pem: string; endsAt: number }[] | undefined;

/**
 * The computer's trusted list as Claude's client builds it: Node's own list,
 * with any `NODE_EXTRA_CA_CERTS`, and the system's, leaving out system
 * certificates past their end date. Node reads the system's list once per
 * process and keeps it, so a certificate the computer trusts only after the
 * app started is not seen until the app starts again.
 */
export function computerRoots(now = Date.now()): string[] {
  let kept = systemRoots;
  if (!kept) {
    let system: readonly string[] = [];
    try {
      system = readSystemRoots();
    } catch {
      // A system list that cannot be read leaves Node's own.
    }
    kept = keepSystemRoots(system);
  }
  const current = kept.filter((root) => root.endsAt > now).map((root) => root.pem);
  // Built from Node's own parts, never its default: once
  // `trustComputerRootsByDefault` has set the default, it holds the system
  // list as read at start, expired roots included.
  return [...new Set([...getCACertificates("bundled"), ...getCACertificates("extra"), ...current])];
}

function keepSystemRoots(system: readonly string[]): { pem: string; endsAt: number }[] {
  systemRoots = system.flatMap((pem) => {
    try {
      return [{ pem, endsAt: new X509Certificate(pem).validToDate.getTime() }];
    } catch {
      return [];
    }
  });
  return systemRoots;
}

/**
 * Reads one of Node's lists on a thread of its own and posts it back. A Mac
 * checks the trust of each keychain certificate in turn, which takes over a
 * second on some company-managed Macs, so the main thread never waits on it.
 */
const READ_LIST = `
const { parentPort, workerData } = require("node:worker_threads");
const { getCACertificates } = require("node:tls");
parentPort.postMessage(getCACertificates(workerData.list));
`;

export function readListOffThread(list: "system" | "bundled"): Promise<string[]> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(READ_LIST, { eval: true, workerData: { list } });
    } catch (error) {
      reject(error);
      return;
    }
    worker.once("message", (pems: string[]) => resolve(pems));
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("the certificate reader ended with no list")));
  });
}

let computerTrust: Promise<boolean> = Promise.resolve(false);

/**
 * Reads the system list off the main thread, then makes the computer's
 * trusted list the process default (`trustComputerRootsByDefault`). Each
 * mode that sends requests starts it once its launch goes on to start, and awaits
 * `computerTrustSettled` before its first one. A list that cannot be read
 * leaves Node's own, as `computerRoots` does. `read` stands in for the
 * thread in tests that must not read the real system list.
 */
export function trustComputerRootsInBackground(
  read: () => Promise<readonly string[]> = () => readListOffThread("system"),
): Promise<boolean> {
  computerTrust = read().then(
    (system) => {
      if (!systemRoots) keepSystemRoots(system);
      return trustComputerRootsByDefault();
    },
    () => {
      if (!systemRoots) keepSystemRoots([]);
      return trustComputerRootsByDefault();
    },
  );
  return computerTrust;
}

/** Settles once the background read has set the default, true when it did; false when none started. */
export function computerTrustSettled(): Promise<boolean> {
  return computerTrust;
}

/**
 * Makes the computer's trusted list the default for every TLS connection this
 * process makes afterwards that names no list of its own. The platform fetch
 * is the one that matters: Pi's ChatGPT sign-in, the allowance readers and
 * GitHub's requests go through it with no list. Node's own default is its
 * bundled list alone, which refuses a company proxy whose root only the
 * computer trusts, and a packaged app's fuses strip `NODE_EXTRA_CA_CERTS`,
 * so the app sets the default itself. A connection that names its own list,
 * such as a custom API's bundled roots, is unchanged. The list is read once,
 * so a root that expires while the app runs stays in the default until it
 * starts again; `computerRoots` still leaves it out. Returns false and leaves
 * the default as it was when the runtime cannot set it.
 */
export function trustComputerRootsByDefault(now = Date.now()): boolean {
  try {
    setDefaultCACertificates(computerRoots(now));
    return true;
  } catch {
    return false;
  }
}

/** Stands a list in for the system's, or restores the real one with none. */
export function useSystemRootsForTests(read?: () => readonly string[]): void {
  readSystemRoots = read ?? (() => getCACertificates("system"));
  systemRoots = undefined;
}
