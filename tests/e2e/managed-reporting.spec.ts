import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { settingRow, settingsSection } from "./settings";
import { usageTab } from "./usage";
import { pressWindowKey } from "./windowKeys";

// The approved plan's org-telemetry part (docs/usage-report.md, "Errors, the
// heartbeat and kept batches"): with an administrator's managed Claude Code
// settings naming a collector, Settings > General's organization rows name
// its host, Settings > Usage warns while sends to it keep failing and says
// the app keeps the reports, and once it takes them the kept heartbeats
// arrive, each once.

type Arrived = { path: string; body: string; status: number };

test("Managed collector: General names its host, Usage warns while it refuses, and kept heartbeats arrive once it takes them", async () => {
  // The warning waits for a minute of failed sends, and the next try after
  // it comes two minutes later (docs/usage-report.md).
  test.setTimeout(8 * 60_000);
  const arrived: Arrived[] = [];
  let status = 503;
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      arrived.push({ path: request.url ?? "", body: text, status });
      response.statusCode = status;
      response.end("{}");
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const managed = join(scratchDir("infinitary-managed-settings-"), "managed-settings.json");
  writeFileSync(
    managed,
    JSON.stringify({
      env: {
        CLAUDE_CODE_ENABLE_TELEMETRY: "1",
        OTEL_LOGS_EXPORTER: "otlp",
        OTEL_METRICS_EXPORTER: "otlp",
        OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
        OTEL_EXPORTER_OTLP_ENDPOINT: `http://${host}`,
      },
    }),
  );
  const app = await launchApp({ env: { INFINITARY_MANAGED_CLAUDE_SETTINGS_FIXTURE: managed } });
  try {
    const { page } = app;
    await pressWindowKey(app.app, ",", ["meta"]);
    await expect(settingsSection(page, "general")).toBeVisible();

    await test.step("Settings > General names the managed collector's host", async () => {
      const row = settingRow(page, "policy-reporting");
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(row).toContainText(m.settingsPolicyReporting());
      await expect(row).toContainText(m.settingsPolicyReportingTo({ host }));
    });

    const line = usageTab(page).section.locator("[data-usage-reporting]");
    await test.step("Settings > Usage warns while the collector keeps refusing", async () => {
      await page.locator('[role="tab"][id$="-tab-usage"]').click();
      await expect(line).toHaveAttribute("data-tone", "warn", { timeout: 4 * 60_000 });
      await expect(line).toHaveAttribute("data-usage-reporting-managed", "");
      await expect(line).toHaveText(m.settingsUsageReportingManagedRefused({ host }));
      expect(arrived.length).toBeGreaterThan(0);
    });

    await test.step("once it takes them, the kept heartbeats arrive, each once", async () => {
      const refused = new Set(arrived.map((batch) => batch.body));
      expect(
        [...refused].some((body) => body.includes('"infinitary.heartbeat"')),
        "a heartbeat was refused and kept",
      ).toBe(true);
      status = 200;
      const taken = () =>
        arrived.filter((batch) => batch.status === 200).map((batch) => batch.body);
      await expect
        .poll(() => [...refused].filter((body) => !taken().includes(body)).length, {
          message: "every refused batch arrived once the collector took them",
          timeout: 4 * 60_000,
        })
        .toBe(0);
      await expect(line).not.toHaveAttribute("data-tone", "warn", { timeout: 60_000 });
      await expect(line).toHaveText(m.settingsUsageReportsTo({ host }));
      expect(new Set(taken()).size, "nothing arrived twice").toBe(taken().length);
    });
  } finally {
    await app.close();
    server.close();
  }
});
