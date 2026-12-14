import { auditEventSchema } from "@shared/auditEvents";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createOrgTelemetry } from "./createOrgTelemetry";

const SIGNED = `call_1514954686452964344__thought__${"AY89a1/Ccpp30me8mb+S0Wb7Lsdt36FkK5b4otJI1p4lMsQ".repeat(14)}A=`;

function telemetry() {
  return createOrgTelemetry({
    dataDir: scratchDir("audit-call-id-"),
    version: "0.8.17",
    computer: "work",
    lastRunEndedUnexpectedly: false,
    policy: () => ({ sources: [], effective: {} }) as never,
    roleOf: () => "crewmate",
    workKindOf: () => null,
    taskKeyOf: () => null,
    names: { name: "build-pc-7", account: "runner" },
    managedSettings: undefined,
    log: () => {},
  }).telemetry;
}

describe("a shell command's call id on the audit stream", () => {
  it("keeps a signed id that is far past the schema's cap valid, and the same for a command and its job end", () => {
    const org = telemetry();
    const command = org.audit("t1", {
      name: "shell.command",
      callId: SIGNED,
      command: "echo",
      folder: ".",
      success: true,
    });
    const end = org.audit("t1", {
      name: "shell.job_end",
      callId: SIGNED,
      jobId: "job-1",
      exitCode: 0,
      durationMs: 5,
    });
    expect(SIGNED.length).toBeGreaterThan(256);
    for (const event of [command, end])
      expect(auditEventSchema.safeParse(event).success).toBe(true);
    expect(command && "callId" in command ? command.callId : "").toMatch(
      new RegExp(`^${SIGNED.slice(0, 128).replace(/[+/]/g, "\\$&")}:[0-9a-f]{64}$`),
    );
    expect(end && "callId" in end ? end.callId : "").toBe(
      command && "callId" in command ? command.callId : "x",
    );
  });

  it("leaves a short id as the harness sent it", () => {
    const event = telemetry().audit("t1", {
      name: "shell.command",
      callId: "toolu_01A09q90qw90lq917835lq9",
      command: "echo",
      folder: ".",
      success: true,
    });
    expect(event && "callId" in event ? event.callId : "").toBe("toolu_01A09q90qw90lq917835lq9");
  });
});
