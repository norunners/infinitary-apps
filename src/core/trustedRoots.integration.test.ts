import { X509Certificate } from "node:crypto";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type CollectorTls, collectorTlsFixture } from "../../tests/helpers/collectorTlsFixture";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { conditionalGets, forgeSignInProviders } from "./forge";
import { createQuotaHttp } from "./quota/http";
import {
  computerRoots,
  computerTrustSettled,
  readListOffThread,
  trustComputerRootsByDefault,
  trustComputerRootsInBackground,
  useSystemRootsForTests,
} from "./trustedRoots";

/**
 * Issue #325's ask: behind a company HTTPS proxy whose root the computer
 * trusts, the platform fetch behind the ChatGPT sign-in, the allowance
 * readers and GitHub's requests reaches it, and a root the computer does not
 * trust is still refused. The proxy here is a real local HTTPS server presenting
 * only its leaf, signed by an authority OpenSSL made for the run, which the
 * stand-in system list holds as the computer's own list would.
 */

let tls: CollectorTls;
let nodeDefault: string[];
beforeAll(() => {
  tls = collectorTlsFixture(scratchDir("infinitary-trusted-roots-"));
  nodeDefault = getCACertificates("default");
});
afterAll(() => {
  setDefaultCACertificates(nodeDefault);
});

const servers: Server[] = [];
afterEach(async () => {
  useSystemRootsForTests();
  setDefaultCACertificates(nodeDefault);
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
});

async function companyProxy() {
  const received: string[] = [];
  const server = createServer({ cert: tls.serverCert, key: tls.serverKey }, (request, response) => {
    received.push(request.url ?? "");
    request.resume();
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ login: "proxied-user" }));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `https://127.0.0.1:${(server.address() as AddressInfo).port}`, received };
}

async function fetchFailureCode(url: string): Promise<unknown> {
  const failure = await fetch(url).then(
    () => undefined,
    (caught: unknown) => caught,
  );
  return (failure as { cause?: { code?: unknown } } | undefined)?.cause?.code;
}

describe("the computer's trusted list as the process default", () => {
  it("lets the platform fetch reach a proxy whose root only the computer trusts", async () => {
    useSystemRootsForTests(() => [tls.ca]);
    const proxy = await companyProxy();
    expect(await fetchFailureCode(`${proxy.url}/before`)).toBe("UNABLE_TO_VERIFY_LEAF_SIGNATURE");

    expect(await trustComputerRootsInBackground(async () => [tls.ca])).toBe(true);
    expect(await computerTrustSettled()).toBe(true);

    const allowance = await createQuotaHttp()(`${proxy.url}/api/oauth/usage`, {});
    expect(allowance.status).toBe(200);
    const [github] = forgeSignInProviders({
      packaged: false,
      env: { INFINITARY_GITHUB_API_URL: proxy.url },
      githubFetch: conditionalGets(),
    });
    expect(await github?.whoAmI("local-token")).toMatchObject({
      state: "ok",
      login: "proxied-user",
    });
    expect(proxy.received).toEqual(["/api/oauth/usage", "/user"]);
  });

  it("leaves a system root out of the computer's list once it expires, after the default holds it", () => {
    useSystemRootsForTests(() => [tls.ca]);
    expect(trustComputerRootsByDefault()).toBe(true);
    expect(getCACertificates("default")).toContain(tls.ca);

    const pastItsEnd = new X509Certificate(tls.ca).validToDate.getTime() + 1;
    expect(computerRoots(pastItsEnd)).not.toContain(tls.ca);
  });

  it("reads a list on a thread of its own as the main thread would", async () => {
    expect(await readListOffThread("bundled")).toEqual(getCACertificates("bundled"));
  });

  it("sets the default from Node's own lists when the system list cannot be read", async () => {
    useSystemRootsForTests(() => [tls.ca]);
    expect(
      await trustComputerRootsInBackground(() => Promise.reject(new Error("unreadable"))),
    ).toBe(true);
    expect(getCACertificates("default")).not.toContain(tls.ca);
  });

  it("keeps refusing a root the computer does not trust", async () => {
    useSystemRootsForTests(() => []);
    const proxy = await companyProxy();

    expect(trustComputerRootsByDefault()).toBe(true);

    expect(await fetchFailureCode(`${proxy.url}/oauth/token`)).toBe(
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    );
    expect(proxy.received).toEqual([]);
  });
});
