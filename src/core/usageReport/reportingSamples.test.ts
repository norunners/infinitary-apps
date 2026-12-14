import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AuditBody, AuditEvent } from "@shared/auditEvents";
import { auditBodySchema } from "@shared/auditEvents";
import { describe, expect, it } from "vitest";
import { SAMPLES } from "../../../tests/fixtures/policySamples";
import { resolvePlacedClaudePolicyFixture } from "../claude/claudeAccess";
import { orgAuditBodies } from "./auditFormats";
import { readManagedReporting } from "./companyDestination";
import { toolDetailsOn } from "./orgTelemetry";
import { orgErrorBodies } from "./orgTelemetryFormats";

// The approved enterprise telemetry plan's admin guide part: an administrator
// names the organization's collector in Claude Code's managed settings, from
// the samples the docs site serves beside the policy samples
// (docs-site/public/policy/claude-code/, docs/managed-policy.md "Samples").
// Each is read as the managed tier, the way the app reads an administrator's
// file, so a sample the app would not report to fails here.

const MAC_AND_LINUX = join(SAMPLES, "claude-code", "managed-settings.json");
const WINDOWS = join(SAMPLES, "claude-code", "windows", "managed-settings.json");
const COLLECTOR = join(SAMPLES, "otel-collector.yaml");

describe("the managed Claude Code settings samples", () => {
  for (const [system, path, helper] of [
    ["Mac and Linux", MAC_AND_LINUX, "/usr/local/bin/otel-headers"],
    [
      "Windows",
      WINDOWS,
      'powershell.exe -NoProfile -NonInteractive -File "C:\\Program Files\\ClaudeCode\\otel-headers.ps1"',
    ],
  ] as const) {
    it(`for ${system} name the collector for logs and metrics, its header command and the tool-details switch`, async () => {
      const reporting = await readManagedReporting({}, resolvePlacedClaudePolicyFixture(path));
      expect(reporting).toMatchObject({
        host: "otel.example.com:4318",
        headersHelper: helper,
        signals: {
          logs: {
            endpoint: "https://otel.example.com:4318/v1/logs",
            protocol: "http/protobuf",
            headers: {},
          },
          metrics: {
            endpoint: "https://otel.example.com:4318/v1/metrics",
            protocol: "http/protobuf",
            headers: {},
          },
        },
      });
      expect(reporting?.clientEnv.OTEL_RESOURCE_ATTRIBUTES).toBe("department=engineering");
      expect(toolDetailsOn(reporting?.clientEnv ?? {})).toBe(true);
    });
  }

  it("differ only in the header command", () => {
    const { otelHeadersHelper: _mac, ...macAndLinux } = JSON.parse(
      readFileSync(MAC_AND_LINUX, "utf8"),
    );
    const { otelHeadersHelper: _windows, ...windows } = JSON.parse(readFileSync(WINDOWS, "utf8"));
    expect(windows).toEqual(macAndLinux);
  });
});

/** One realistic event of each audit kind, as the crew's browser, integrations and shells hear them. */
const AUDIT_BODIES: { [Name in AuditBody["name"]]: Extract<AuditBody, { name: Name }> } = {
  "browser.page": {
    name: "browser.page",
    url: "https://docs.example.com/guide",
    outcome: "opened",
  },
  "browser.download": {
    name: "browser.download",
    phase: "end",
    url: "https://files.example.com/report.pdf",
    file: "report.pdf",
    bytes: 48_213,
    sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    outcome: "completed",
  },
  "integration.call": {
    name: "integration.call",
    kind: "github",
    connection: "Work GitHub",
    action: "create_issue",
    effect: "sends",
    caller: "task",
    approval: "captain-once",
    outcome: "ran",
    input: { title: "Broken link on the pricing page" },
  },
  "shell.command": {
    name: "shell.command",
    callId: "call-1",
    command: "npm test",
    folder: ".",
    success: true,
    exitCode: 0,
    durationMs: 5_120,
  },
  "shell.job_end": {
    name: "shell.job_end",
    callId: "call-2",
    jobId: "job-1",
    exitCode: 0,
    durationMs: 61_000,
  },
};

type OtlpLogs = {
  resourceLogs: { scopeLogs: { logRecords: { body: { stringValue: string } }[] }[] }[];
};

/** The name each log record's body carries, as a collector's filter reads it. */
const bodyNames = (bodies: ReturnType<typeof orgAuditBodies>): string[] =>
  ((bodies.logs as OtlpLogs | undefined)?.resourceLogs ?? []).flatMap((resource) =>
    resource.scopeLogs.flatMap((scope) =>
      scope.logRecords.map((record) => record.body.stringValue),
    ),
  );

describe("the collector sample", () => {
  // The names the SIEM pipeline's filter keeps, as the guide's collector
  // example writes them: `body == "<name>"`.
  const kept = [...readFileSync(COLLECTOR, "utf8").matchAll(/body == "([^"]+)"/g)].map(
    ([, name]) => name,
  );

  it("forwards every audit event the app sends, by the name it sends it under", () => {
    expect(Object.keys(AUDIT_BODIES).sort()).toEqual(
      auditBodySchema.options.map((option) => option.shape.name.value).sort(),
    );
    const events: AuditEvent[] = Object.values(AUDIT_BODIES).map((body, index) => ({
      ...body,
      id: `audit-${index}`,
      at: Date.UTC(2026, 11, 10, 17, 0),
      task: { id: "t1", key: "ACME-12" },
      role: "crewmate",
      harness: "pi",
    }));
    const sent = bodyNames(
      orgAuditBodies(
        events.map((event) => ({
          event,
          computer: { kind: "home" as const, name: "build-mac", account: "sam" },
        })),
        { resource: {}, person: {}, content: true },
      ),
    );
    expect([...kept].sort()).toEqual([...new Set(sent)].sort());
  });

  it("keeps errors out of the SIEM's pipeline", () => {
    const errors = bodyNames(
      orgErrorBodies(
        [{ source: "turn", kind: "rate_limit", message: "Too many requests", role: "crewmate" }],
        {
          resource: {},
          person: {},
          computer: { kind: "home", name: "build-mac", account: "sam" },
          withMessage: false,
          message: (text) => text,
        },
      ),
    );
    expect(errors).toEqual(["infinitary.error"]);
    expect(kept).not.toContain("infinitary.error");
  });
});
