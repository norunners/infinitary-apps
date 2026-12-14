import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { join } from "node:path";
import { FETCH_APP_PATH, FETCH_SOURCE_PATH } from "@shared/connection";
import type { DeviceGrant } from "@shared/devices";
import { REMOTE_ACCESS_DISABLED } from "@shared/managedPolicy";
import { expect, it } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { debFile, PASSWORD, standInSudo } from "../../../tests/helpers/ubuntuPackage";
import { createKeyIdentity } from "../devices/identity";
import { type BackgroundContext, writeInstalled } from "./background";
import { installPackageHere } from "./packageInstall";
import { buildSourceHere } from "./sourceBuild";
import { updateHere } from "./update";

// Managed remote-off closes transfers still in progress. Cancellation is not permission to keep a partial update.
it.each(["application", "source", "package"] as const)(
  "closes an active %s fetch without committing partial bytes when the managed switch turns on",
  async (kind) => {
    const folder = scratchDir("infinitary-managed-update-");
    const dataDir = join(folder, "work");
    const current = join(folder, "Infinitary.AppImage");
    writeFileSync(current, "the installed version\n");
    const service = { label: "com.getinfinitary.work.dev", file: join(folder, "work.plist") };
    writeInstalled(dataDir, { app: current, service });
    const context: BackgroundContext = {
      flavor: "dev",
      dataDir,
      homeDir: folder,
      uid: 502,
      launchctl: async () => ({ ok: true, output: "" }),
    };
    const there = standInSudo("no-password");
    const deb = debFile(folder);
    const home = createKeyIdentity("Office Mac");
    const device = createKeyIdentity("Build station");
    const reached = deferred<string>();
    let closed = false;
    const server = createServer(
      { key: home.key, cert: home.cert, requestCert: true, rejectUnauthorized: false },
      (req, res) => {
        res.once("close", () => {
          closed = true;
        });
        res.writeHead(200, { "Content-Length": deb.length });
        res.write(deb.subarray(0, 1));
        reached.resolve(req.url ?? "");
      },
    );
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const bound = server.address();
    if (!bound || typeof bound === "string") throw new Error("Missing update listener");
    const grant: DeviceGrant = {
      at: `127.0.0.1:${bound.port}`,
      homeKey: home.pin,
      kind: "work",
      deviceId: "office-builder",
      key: device.key,
      cert: device.cert,
    };
    const policy = new AbortController();
    const options = { dataDir, grant, fetchSignal: policy.signal };
    const operation = (
      kind === "source"
        ? buildSourceHere({
            ...options,
            commit: "a".repeat(40),
            background: { context, env: {} },
            platform: "darwin",
            tools: { node: process.execPath, pnpm: process.execPath },
          })
        : kind === "package"
          ? installPackageHere({
              ...options,
              order: { size: deb.length, sha256: createHash("sha256").update(deb).digest("hex") },
              password: Buffer.from(PASSWORD),
              sudo: there.sudo,
            })
          : updateHere(options)
    ).catch((error: unknown) => error);
    try {
      const path = await Promise.race([reached.promise, operation]);
      expect(path).toBe(kind === "source" ? FETCH_SOURCE_PATH : FETCH_APP_PATH);
      policy.abort(new Error(REMOTE_ACCESS_DISABLED));
      await expect.poll(() => closed).toBe(true);
      const result = await operation;
      if (kind === "application") expect(result).toBeInstanceOf(Error);
      else expect(result).toEqual({ failed: "fetch" });
      expect(readFileSync(current, "utf8")).toBe("the installed version\n");
      expect(readdirSync(dataDir).some((name) => name.startsWith("update-"))).toBe(false);
      expect(there.installed()).toBeNull();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await operation;
    }
  },
);
