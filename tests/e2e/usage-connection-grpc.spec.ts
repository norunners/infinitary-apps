import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { USAGE_CONNECTION_FILE } from "../../src/core/usageReport/usageConnection";
import * as m from "../../src/shared/i18n/messages.generated";
import { type GrpcReceived, grpcCollectorStandIn } from "../helpers/otlpProto";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import { leaveSettings } from "./handoverCards";
import { ANSWER_PROMPT_MARKER, MOCK_ANSWER_TITLE } from "./mockProvider";
import { promptInput } from "./prompt";
import { launchSecrets } from "./secretsHarness";
import { settingRow } from "./settings";
import { focusOn, pressKey, pressWindowKey, typeInto } from "./windowKeys";

const TOKEN = "glc_invented-grafana-cloud-token";

/** Each metric's name in the Export calls the collector took. */
function metricNames(received: GrpcReceived[]): string[] {
  return received
    .filter((call) => call.signal === "metrics")
    .flatMap((call) => call.body.resourceMetrics)
    .flatMap(
      (resource: { scopeMetrics: { metrics: { name: string }[] }[] }) => resource.scopeMetrics,
    )
    .flatMap((scope) => scope.metrics.map((metric) => metric.name));
}

/**
 * INF-10595's approved plan, part 2 (docs/usage-report.md, "The person's
 * reporting connection"): the person chooses OTLP/gRPC for their reporting
 * connection in Settings → Intelligence, reached by keys, with an
 * Authorization header kept in Secrets; Edit shows the choice again, and
 * quitting sends the crew's turn to their collector as OTLP/gRPC Export
 * calls carrying the header, applied inside Secrets. The app, its Secrets
 * controller and its sending are real; custody is the Secrets harness's
 * disposable stand-in, the model is the mock provider and the collector a
 * local gRPC server this test owns, decoding with the official protos.
 */
test("the person's reporting connection sends over OTLP/gRPC with its kept header", async () => {
  test.setTimeout(4 * 60_000);
  const collector = await grpcCollectorStandIn();
  const host = new URL(collector.origin).host;
  const userDataDir = scratchDir("infinitary-usage-connection-grpc-");
  let launched: Awaited<ReturnType<typeof launchSecrets>> | undefined = await launchSecrets({
    userDataDir,
  });
  try {
    const { app, page } = launched;
    const row = settingRow(page, "usage-connection");
    const openForm = async () => {
      await pressWindowKey(app, ",", ["meta"]);
      const intelligence = page.locator('[role="tab"][id$="-tab-subscriptions"]');
      await focusOn(intelligence);
      await pressKey(intelligence, "Enter");
    };

    await test.step("OTLP/gRPC chosen under Protocol and saved by keys", async () => {
      await openForm();
      await pressKey(row.getByRole("button", { name: m.settingsUsageConnectionAdd() }), "Enter");
      const form = row.locator("[data-usage-connection-form]");
      const address = form.getByLabel(m.settingsUsageConnectionAddress());
      await expect(address).toBeFocused();
      await typeInto(address, collector.origin);
      await pressKey(address, "Tab");
      const protocol = form.getByLabel(m.settingsUsageConnectionProtocol());
      await expect(protocol).toBeFocused();
      // A closed native select opens a system menu Playwright cannot drive; the
      // value is picked on the focused control as its keys would.
      await protocol.selectOption("grpc");
      await expect(form).toContainText(m.settingsUsageConnectionAddressHintGrpc());
      await pressKey(
        form.getByRole("button", { name: m.settingsUsageConnectionAddHeader() }),
        "Enter",
      );
      const name = form.getByLabel(m.settingsUsageConnectionHeaderName());
      await expect(name).toBeFocused();
      await typeInto(name, "Authorization");
      await pressKey(name, "Tab");
      const value = form.getByLabel(m.settingsUsageConnectionHeaderValue());
      await typeInto(value, `Bearer ${TOKEN}`);
      await pressKey(value, "Enter");
      await expect(row).toContainText(m.settingsUsageConnectionStandard({ host }));
      await expect(form).toHaveCount(0);
      const saved = JSON.parse(readFileSync(join(userDataDir, USAGE_CONNECTION_FILE), "utf8"));
      expect(saved).toMatchObject({ endpoint: collector.origin, protocol: "grpc" });
      expect(JSON.stringify(saved)).not.toContain(TOKEN);
    });

    await test.step("Edit shows OTLP/gRPC still chosen", async () => {
      await pressKey(row.getByRole("button", { name: m.settingsUsageConnectionEdit() }), "Enter");
      const form = row.locator("[data-usage-connection-form]");
      await expect(form.getByLabel(m.settingsUsageConnectionProtocol())).toHaveValue("grpc");
      await pressKey(
        form.getByRole("button", { name: m.settingsUsageConnectionCancel() }),
        "Enter",
      );
      await expect(form).toHaveCount(0);
    });

    await test.step("the crew takes a turn", async () => {
      await leaveSettings(page);
      const input = promptInput(page);
      await expect(input).toBeEnabled();
      await input.fill(`please ${ANSWER_PROMPT_MARKER}: tally the idle meter`);
      await input.press("Enter");
      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.cards.list())).some(
              (card) => card.title === MOCK_ANSWER_TITLE,
            ),
          { timeout: 30_000 },
        )
        .toBe(true);
      await waitForFirstmateIdle(page);
    });

    await test.step("quitting sends Export calls with the kept header", async () => {
      expect(collector.calls).toBe(0);
      await launched?.close();
      launched = undefined;
      expect(collector.received.map((call) => call.signal)).toEqual(
        expect.arrayContaining(["metrics", "traces"]),
      );
      for (const call of collector.received)
        expect(call.metadata.authorization).toBe(`Bearer ${TOKEN}`);
      expect(metricNames(collector.received)).toContain("gen_ai.client.token.usage");
    });
  } finally {
    await launched?.close();
    await collector.close();
  }
});
