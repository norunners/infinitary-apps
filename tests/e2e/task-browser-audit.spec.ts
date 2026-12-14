import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import type { TaskBrowsers } from "../../src/core/browser/taskBrowsers";
import type { OrgTelemetry } from "../../src/core/usageReport/orgTelemetry";
import { closeCollectors, collector, managedSettings, records } from "../helpers/otlpCollector";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { closeSite } from "./taskBrowser";

// The audit stream (docs/audit-stream.md) through the built-in engine: the
// real task browsers on the real Electron host, in the hermetic launcher,
// send each top-level page the crewmate's browser opens or is refused,
// a redirect's hop and a download with its file's hash to a real
// organization sender, which delivers them to a local collector named by a
// stand-in managed Claude Code settings file; nothing the captain does
// while holding the browser goes. The Chrome
// engine's same case is in src/main/host/chrome/chromeEngine.integration.test.ts.
const LETTER = "%PDF-1.7\n% Notice CP2000, tax year 2025\n";
const SITE = `<!doctype html><title>Notices</title><h1>Your notices</h1>`;

test("the crew's browser sends each page, hop, refusal and download to the managed collector, and nothing while the captain holds it", async ({
  browserName,
}, info) => {
  void browserName;
  test.setTimeout(120_000);
  const dir = scratchDir("infinitary-browser-audit-");
  const evidence = join(dir, "evidence");
  const require = createRequire(import.meta.url);
  const fromVite = createRequire(require.resolve("vite"));
  const { build } = fromVite("esbuild") as { build: (options: unknown) => Promise<unknown> };
  const bundle = join(dir, "probe.cjs");
  await build({
    stdin: {
      contents: `export { TaskBrowsers } from './src/core/browser/taskBrowsers'; export { createTaskBrowserHost } from './src/main/host/taskBrowser'; export { createOrgTelemetry } from './src/core/usageReport/createOrgTelemetry';`,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["electron"],
    tsconfig: "tsconfig.node.json",
    outfile: bundle,
    // The Claude SDK finds its own place through import.meta.url, which a
    // CommonJS bundle leaves empty, so its settings resolver throws and the
    // sender sees no managed setup; it stays its own module, as in the app's build.
    plugins: [
      {
        name: "claude-sdk-outside",
        setup(build: { onResolve: (filter: { filter: RegExp }, then: () => unknown) => void }) {
          build.onResolve({ filter: /^@anthropic-ai\/claude-agent-sdk$/ }, () => ({
            path: pathToFileURL(require.resolve("@anthropic-ai/claude-agent-sdk")).href,
            external: true,
          }));
        },
      },
    ],
  });
  const server = createServer((req, res) => {
    if (req.url === "/hop") {
      res.writeHead(302, { location: "/landing" });
      res.end();
      return;
    }
    if (req.url === "/letter.pdf" || req.url === "/captain.pdf") {
      res.writeHead(200, {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${req.url.slice(1)}"`,
        "content-length": Buffer.byteLength(LETTER),
      });
      res.end(LETTER);
      return;
    }
    if (req.url === "/moved") {
      res.end(
        `<script>location.href = URL.createObjectURL(new Blob(["<p>Moved</p>"], { type: "text/html" }))</script>`,
      );
      return;
    }
    if (req.url === "/away") {
      res.end(`<script>location.href = "http://169.254.169.254/latest/"</script>`);
      return;
    }
    res.end(SITE);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no site address");
  const url = `http://127.0.0.1:${address.port}/`;
  const org = await collector();
  const settings = managedSettings(org.url, { OTEL_LOG_TOOL_DETAILS: "1" });
  const launched = await launchApp();
  const transcript: string[] = [];
  type Probe = { browsers: TaskBrowsers; telemetry: OrgTelemetry };
  try {
    await launched.app.evaluate(
      async ({ app }, input) => {
        const { createRequire } = process.getBuiltinModule("node:module");
        const require = createRequire(`${app.getAppPath()}/package.json`);
        const { TaskBrowsers, createTaskBrowserHost, createOrgTelemetry } = require(input.bundle);
        const { telemetry } = createOrgTelemetry({
          dataDir: `${input.evidence}-org`,
          version: "0.8.17",
          computer: "home",
          lastRunEndedUnexpectedly: false,
          policy: () => ({ sources: [], effective: {} }),
          roleOf: () => "crewmate",
          workKindOf: () => null,
          taskKeyOf: () => "ACME-12",
          names: { name: "design-mac", account: "ada" },
          managedSettings: input.settings,
          log: () => {},
        });
        await telemetry.start();
        const probe: Probe = {
          telemetry,
          browsers: new TaskBrowsers({
            host: createTaskBrowserHost(),
            evidenceDir: () => input.evidence,
            audit: (task: string, body: never) => telemetry.audit(task, body),
          }),
        };
        (globalThis as typeof globalThis & { __auditProbe: Probe }).__auditProbe = probe;
      },
      { bundle, evidence, settings },
    );
    const run = async (step: string, input: unknown) => {
      const result = await launched.app.evaluate(
        async (_electron, args) => {
          const { browsers } = (globalThis as typeof globalThis & { __auditProbe: Probe })
            .__auditProbe;
          if (args.step === "navigate")
            return (await browsers.forTask("t1").navigate(args.input as { url: string })).text;
          if (args.step === "take")
            return JSON.stringify(
              await browsers.takeControl("t1", { session: browsers.session, generation: 1 }),
            );
          if (args.step === "return")
            return JSON.stringify(
              await browsers.returnControl("t1", { session: browsers.session, generation: 1 }),
            );
          return JSON.stringify(
            await browsers.captainInput("t1", { kind: "open", url: args.input as string }),
          );
        },
        { step, input },
      );
      transcript.push(`${step} ${JSON.stringify(input)}\n${result}`);
      return result;
    };
    const flush = () =>
      launched.app.evaluate(() =>
        (globalThis as typeof globalThis & { __auditProbe: Probe }).__auditProbe.telemetry.flush(),
      );
    const audits = () =>
      records(org.arrived).filter((r) => String(r.name).startsWith("infinitary.browser."));

    await run("navigate", { url });
    await run("navigate", { url: `${url}hop` });
    await run("navigate", { url: `${url}away` });
    // A page's own move to a blob: address fires two engine events, and is one page.
    await run("navigate", { url: `${url}moved` });
    await run("navigate", { url: `${url}letter.pdf` });
    const letter = join(evidence, "downloads", "letter.pdf");
    await expect.poll(() => existsSync(letter)).toBe(true);
    const sha256 = createHash("sha256").update(LETTER).digest("hex");
    await expect
      .poll(async () => {
        await flush();
        return audits().some((r) => r["file.hash.sha256"] === sha256);
      })
      .toBe(true);

    // The captain takes the browser, opens a page and downloads a file, and returns it.
    expect(await run("take", null)).toContain('"ok":true');
    await run("captain", `${url}captain-settings`);
    await run("captain", `${url}captain.pdf`);
    await expect.poll(() => existsSync(join(evidence, "downloads", "captain.pdf"))).toBe(true);
    expect(await run("return", null)).toContain('"ok":true');
    await run("navigate", { url: `${url}after` });
    await expect
      .poll(async () => {
        await flush();
        return audits().some((r) => r["url.full"] === `${url}after`);
      })
      .toBe(true);

    const pages = audits()
      .filter((r) => r.name === "infinitary.browser.page")
      .map((r) => [r["url.full"], r["browser.outcome"]]);
    expect(pages).toEqual([
      [url, "opened"],
      [`${url}hop`, "opened"],
      [`${url}landing`, "opened"],
      [`${url}away`, "opened"],
      ["http://169.254.169.254/latest/", "refused"],
      [`${url}moved`, "opened"],
      [expect.stringMatching(/^blob:http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]+$/), "opened"],
      [`${url}letter.pdf`, "opened"],
      [`${url}after`, "opened"],
    ]);
    expect(
      audits()
        .filter((r) => r.name === "infinitary.browser.download")
        .map((r) => [r["download.phase"], r["file.name"], r["file.size"], r["file.hash.sha256"]]),
    ).toEqual([
      ["start", "letter.pdf", expect.any(String), undefined],
      ["end", "letter.pdf", String(Buffer.byteLength(LETTER)), sha256],
    ]);
    expect(audits()[0]).toMatchObject({
      "infinitary.task.key": "ACME-12",
      "infinitary.computer": "home",
      "host.name": "design-mac",
    });
    const sent = JSON.stringify(org.arrived);
    expect(sent).not.toContain("captain-settings");
    expect(sent).not.toContain("captain.pdf");
    expect(readFileSync(letter, "utf8")).toBe(LETTER);
  } finally {
    writeFileSync(info.outputPath("audit-transcript.txt"), transcript.join("\n\n"));
    writeFileSync(info.outputPath("audit-collector.json"), JSON.stringify(org.arrived, null, 2));
    await launched.app.evaluate(async () => {
      const probe = (globalThis as typeof globalThis & { __auditProbe?: Probe }).__auditProbe;
      probe?.browsers.closeAll();
      probe?.telemetry.stop();
    });
    await launched.close();
    await closeSite(server);
    await closeCollectors();
  }
});
