import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { TaskBrowsers } from "../../src/core/browser/taskBrowsers";
import { customApiCaFixture } from "../helpers/customApiCaFixture";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { closeSite } from "./taskBrowser";

// An organization's rules for the crew's browser (docs/task-browser.md, "An
// organization's rules"; the approved plan's part "browser-native rules" and
// the captain's answer "pages-only") through the built-in engine: the real
// task browsers on the real Electron host, in the hermetic launcher, with
// their rules read by the real policy reader from a stand-in policy folder.
// A blocked path is refused as an open, a page's own move and a frame, while
// a picture and a script from it still load; a header rule reaches the site's
// requests and no other site's; downloads off saves nothing; a header two
// sources give different values refuses the site; an allowed list keeps the
// browser to it, a blocked path inside it still refused; and a certificate
// that does not verify stays refused with the site allowed. The Chrome
// engine's same rules are in src/main/host/chrome/chromeEngine.integration.test.ts.

const HEADER = "X-GoogApps-Allowed-Domains";
const LETTER = "%PDF-1.7\n% Statement\n";

type Seen = { path: string; host: string; headers: IncomingHttpHeaders };
type Probe = { browsers: TaskBrowsers; reread: () => Promise<void> };

test("the organization's rules keep the crew's built-in browser from blocked pages, add its headers and save no download", async ({
  browserName,
}, info) => {
  void browserName;
  test.setTimeout(120_000);
  const dir = scratchDir("infinitary-browser-rules-");
  const evidence = join(dir, "evidence");
  const policyDir = join(dir, "policy");
  mkdirSync(join(policyDir, "managed-policy.d"), { recursive: true });
  const require = createRequire(import.meta.url);
  const fromVite = createRequire(require.resolve("vite"));
  const { build } = fromVite("esbuild") as { build: (options: unknown) => Promise<unknown> };
  const bundle = join(dir, "probe.cjs");
  await build({
    stdin: {
      contents: [
        "export { TaskBrowsers } from './src/core/browser/taskBrowsers';",
        "export { createTaskBrowserHost } from './src/main/host/taskBrowser';",
        "export { readPolicySources, systemPolicyIo } from './src/core/policy/readPolicy';",
        "export { strictestOf } from './src/shared/managedPolicy';",
        "export { browserRulesOf } from './src/shared/browserRules';",
      ].join("\n"),
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["electron"],
    tsconfig: "tsconfig.node.json",
    outfile: bundle,
  });

  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    seen.push({ path, host: req.headers.host ?? "", headers: req.headers });
    if (path === "/letter.pdf") {
      res.writeHead(200, {
        "content-type": "application/pdf",
        "content-disposition": 'attachment; filename="letter.pdf"',
        "content-length": Buffer.byteLength(LETTER),
      });
      res.end(LETTER);
      return;
    }
    if (path === "/blocked/logo.png") {
      res.writeHead(200, { "content-type": "image/svg+xml" });
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>');
      return;
    }
    if (path === "/blocked/app.js") {
      res.writeHead(200, { "content-type": "text/javascript" });
      res.end("document.title = 'Frames ready';");
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (path === "/frames") {
      res.end(
        // biome-ignore lint/plugin/e2e-frame-door: the site serves a frame the browser must refuse; the spec reads no frame.
        `<!doctype html><title>Frames</title><img src="/blocked/logo.png"><script src="/blocked/app.js"></script><iframe src="/blocked/frame"></iframe>`,
      );
      return;
    }
    if (path === "/link") {
      res.end(`<!doctype html><title>Link</title><script>location.href = "/blocked/next"</script>`);
      return;
    }
    res.end(`<!doctype html><title>Page</title><p>${path}</p>`);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no site address");
  const port = address.port;
  const site = `http://127.0.0.1:${port}`;
  const certificates = customApiCaFixture(scratchDir("browser-rules-ca-"));
  const untrusted = createSecureServer(
    { key: certificates.leafKey, cert: certificates.leaf },
    (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>Untrusted</title>");
    },
  );
  await new Promise<void>((done) => untrusted.listen(0, "127.0.0.1", done));
  const untrustedAddress = untrusted.address();
  if (!untrustedAddress || typeof untrustedAddress === "string") throw new Error("no address");
  const untrustedUrl = `https://localhost:${untrustedAddress.port}/`;

  const writePolicy = (name: string, value: unknown) =>
    writeFileSync(join(policyDir, name), JSON.stringify(value, null, 2));
  writePolicy("managed-policy.json", {
    browserBlockedUrls: [`127.0.0.1:${port}/blocked`],
    browserRequestHeaders: [{ urls: [`127.0.0.1:${port}`], name: HEADER, value: "example.com" }],
    disableBrowserDownloads: true,
  });

  const launched = await launchApp();
  const transcript: string[] = [];
  try {
    await launched.app.evaluate(
      async ({ app }, input) => {
        const { createRequire } = process.getBuiltinModule("node:module");
        const require = createRequire(`${app.getAppPath()}/package.json`);
        const {
          TaskBrowsers,
          createTaskBrowserHost,
          readPolicySources,
          systemPolicyIo,
          strictestOf,
          browserRulesOf,
        } = require(input.bundle);
        let rules: unknown;
        const reread = async () => {
          const sources = await readPolicySources({ folders: [input.policyDir] }, systemPolicyIo());
          rules = browserRulesOf(strictestOf(sources));
        };
        await reread();
        const probe: Probe = {
          reread,
          browsers: new TaskBrowsers({
            host: createTaskBrowserHost(),
            evidenceDir: () => input.evidence,
            rules: () => rules as never,
          }),
        };
        (globalThis as typeof globalThis & { __rulesProbe: Probe }).__rulesProbe = probe;
      },
      { bundle, evidence, policyDir },
    );
    const run = (step: "open" | "look" | "reread", url = "") =>
      launched.app.evaluate(
        async (_electron, args) => {
          const { browsers, reread } = (globalThis as typeof globalThis & { __rulesProbe: Probe })
            .__rulesProbe;
          if (args.step === "reread") {
            await reread();
            return "";
          }
          const browser = browsers.forTask("t1");
          if (args.step === "open") return (await browser.navigate({ url: args.url })).text;
          return (await browser.inspect({})).text;
        },
        { step, url },
      );
    const open = async (url: string) => {
      const text = await run("open", url);
      transcript.push(`open ${url}\n${text}`);
      return text;
    };
    const look = async () => {
      const text = await run("look");
      transcript.push(`look\n${text}`);
      return text;
    };
    // A notice the browser tells once rides the answer of whichever call comes
    // first after it lands, the open that caused it or a later look, so its
    // words are read from both.
    const told = async (opened: string, words: string) => {
      let said = opened;
      await expect
        .poll(async () => {
          if (!said.includes(words)) said += `\n${await look()}`;
          return said;
        })
        .toContain(words);
    };
    const reread = () => run("reread");
    const asked = (path: string) => seen.filter((request) => request.path === path);

    await test.step("a blocked path is refused before anything opens, naming the organization", async () => {
      const text = await open(`${site}/blocked`);
      expect(text).toContain(`Your organization blocks 127.0.0.1:${port}/blocked`);
      expect(text).toContain("browserBlockedUrls");
      expect(asked("/blocked")).toEqual([]);
    });

    await test.step("another path opens, with the organization's header", async () => {
      await open(`${site}/`);
      expect(asked("/").at(-1)?.headers[HEADER.toLowerCase()]).toBe("example.com");
    });

    await test.step("a frame on the blocked path is refused; its picture and script still load", async () => {
      await open(`${site}/frames`);
      await expect.poll(() => asked("/blocked/app.js").length).toBe(1);
      await expect.poll(() => asked("/blocked/logo.png").length).toBe(1);
      expect(asked("/blocked/logo.png")[0]?.headers[HEADER.toLowerCase()]).toBe("example.com");
      expect(asked("/blocked/frame")).toEqual([]);
    });

    await test.step("a page's own move to the blocked path is refused", async () => {
      const opened = await open(`${site}/link`);
      expect(asked("/link")).toHaveLength(1);
      await told(opened, "your organization's policy keeps this browser from");
      expect(asked("/blocked/next")).toEqual([]);
    });

    await test.step("another site gets no header", async () => {
      await open(`http://localhost:${port}/other`);
      const other = asked("/other").at(-1);
      expect(other?.host).toBe(`localhost:${port}`);
      expect(other?.headers[HEADER.toLowerCase()]).toBeUndefined();
    });

    await test.step("with downloads off, a file is not saved and the crewmate is told why", async () => {
      const opened = await open(`${site}/letter.pdf`);
      await expect.poll(() => asked("/letter.pdf").length).toBeGreaterThan(0);
      await told(opened, "your organization turned off downloads in this browser");
      expect(existsSync(join(evidence, "downloads", "letter.pdf"))).toBe(false);
    });

    await test.step("a second source giving the header another value refuses the site", async () => {
      writePolicy(join("managed-policy.d", "clash.json"), {
        browserRequestHeaders: [{ urls: [`127.0.0.1:${port}`], name: HEADER, value: "other.test" }],
      });
      await reread();
      const before = asked("/again").length;
      const text = await open(`${site}/again`);
      expect(text).toContain(`two values for the header ${HEADER}`);
      expect(asked("/again").length).toBe(before);
    });

    await test.step("an allowed list keeps the browser to it, a blocked path inside it still refused", async () => {
      rmSync(join(policyDir, "managed-policy.d", "clash.json"));
      writePolicy("managed-policy.json", {
        browserAllowedUrls: [`127.0.0.1:${port}/docs`, `localhost:${untrustedAddress.port}`],
        browserBlockedUrls: [`127.0.0.1:${port}/docs/secret`],
      });
      await reread();
      expect(await open(`${site}/docs/guide`)).not.toContain("Your organization");
      expect(asked("/docs/guide")).toHaveLength(1);
      expect(await open(`${site}/elsewhere`)).toContain(
        "only the addresses its browserAllowedUrls policy lists",
      );
      expect(await open(`${site}/docs/secret`)).toContain(
        `Your organization blocks 127.0.0.1:${port}/docs/secret`,
      );
      expect(asked("/elsewhere")).toEqual([]);
      expect(asked("/docs/secret")).toEqual([]);
    });

    await test.step("a certificate that does not verify stays refused on an allowed site", async () => {
      await told(await open(untrustedUrl), "certificate did not verify");
    });
  } finally {
    writeFileSync(info.outputPath("rules-transcript.txt"), transcript.join("\n\n"));
    writeFileSync(
      info.outputPath("rules-requests.json"),
      JSON.stringify(
        seen.map(({ path, host, headers }) => ({
          path,
          host,
          header: headers[HEADER.toLowerCase()],
        })),
        null,
        2,
      ),
    );
    await launched.app.evaluate(async () => {
      (
        globalThis as typeof globalThis & { __rulesProbe?: Probe }
      ).__rulesProbe?.browsers.closeAll();
    });
    await launched.close();
    await closeSite(server);
    await closeSite(untrusted);
  }
});
