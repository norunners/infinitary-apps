import type { AuditEvent } from "@shared/auditEvents";
import { describe, expect, it } from "vitest";
import { AUDIT_COMMAND_LEAVES_MAX, AUDIT_INPUT_MAX, orgAuditBodies } from "./auditFormats";

/**
 * Formal verification, bounded check. The rule, from the captain's answer
 * "follow" on what the audit stream carries (docs/audit-stream.md): a whole
 * address, a downloaded file's name or a call's input leaves only where the
 * managed setup turns on a tool's details, and even then no sign-in part or
 * key in it does; with the switch off, only the site and the integration's
 * names go. Every event kind and phase is crossed with the switch and with each shape of address and input below,
 * through the real formatter, and each case's expected site is typed.
 */

/** Each address shape, the site it is on, and the parts that are not the site. */
const ADDRESSES = [
  {
    url: "https://bank.example.com/statements/2026-10.pdf?month=10",
    site: "bank.example.com",
    hidden: ["/statements", "month=10"],
    secrets: [],
  },
  {
    url: "https://sam:hunter2-garden@files.example.org/share/q3-plan.xlsx",
    site: "files.example.org",
    hidden: ["/share", "q3-plan"],
    secrets: ["hunter2-garden"],
  },
  {
    url: "https://drive.example.com/d/1x?access_token=ya29.a0AfH6SMBx3kq9ZpQ7rT2vW8yN4mL1cD5eF6gH7jK",
    site: "drive.example.com",
    hidden: ["/d/1x"],
    secrets: ["ya29.a0AfH6SMBx3kq9ZpQ7rT2vW8yN4mL1cD5eF6gH7jK"],
  },
  {
    url: "http://localhost:5173/admin/users#invite",
    site: "localhost",
    hidden: ["/admin/users", "invite"],
    secrets: [],
  },
  {
    url: "zoommtg://zoom.us/join?confno=8675309",
    site: "zoommtg:",
    hidden: ["8675309"],
    secrets: [],
  },
  {
    url: "data:text/html,<h1>Payroll for October</h1>",
    site: "data:",
    hidden: ["Payroll"],
    secrets: [],
  },
] as const;

/** Each input shape, the words in it that are content, and its keys. */
const INPUTS = [
  { input: { text: "Water the ferns" }, hidden: ["Water the ferns"], secrets: [] },
  {
    input: { query: "label:invoices", api_key: "sk-live-4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c" },
    hidden: ["label:invoices"],
    secrets: ["sk-live-4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c"],
  },
  {
    input: { body: `Quarterly numbers ${"x".repeat(AUDIT_INPUT_MAX * 2)}` },
    hidden: ["Quarterly numbers"],
    secrets: [],
  },
] as const;

/** Each downloaded file's name and what of it goes with the switch on. */
const FILES = [
  { file: "export.bin", sent: "export.bin", secrets: [] },
  {
    file: "export-ghp_4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e.bin",
    sent: "export-[redacted token].bin",
    secrets: ["ghp_4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e"],
  },
] as const;

const BASE = {
  id: "3f0c1d2e-0000-4000-8000-000000000001",
  at: Date.UTC(2026, 11, 9, 16, 0),
  task: { id: "t1", key: "ACME-12" },
  role: "crewmate",
  harness: "claude",
} as const;

type Case = {
  event: AuditEvent;
  site?: string;
  file?: string;
  hidden: string[];
  secrets: string[];
};

function events(): Case[] {
  const cases: Case[] = [];
  for (const address of ADDRESSES) {
    const at = { site: address.site, hidden: [...address.hidden], secrets: [...address.secrets] };
    for (const outcome of ["opened", "refused"] as const)
      cases.push({ ...at, event: { ...BASE, name: "browser.page", url: address.url, outcome } });
    for (const named of FILES)
      for (const phase of ["start", "end"] as const)
        cases.push({
          ...at,
          hidden: [...at.hidden, "export"],
          secrets: [...at.secrets, ...named.secrets],
          file: named.sent,
          event: {
            ...BASE,
            name: "browser.download",
            phase,
            url: address.url,
            file: named.file,
            bytes: 2048,
            ...(phase === "end" ? { outcome: "completed" as const, sha256: "a".repeat(64) } : {}),
          },
        });
  }
  for (const input of INPUTS)
    for (const outcome of ["ran", "refused", "unknown", "asked"] as const)
      cases.push({
        hidden: [...input.hidden],
        secrets: [...input.secrets],
        event: {
          ...BASE,
          name: "integration.call",
          kind: "mcp",
          connection: "Notes",
          action: "add_note",
          effect: "changes",
          caller: "task",
          approval: "none",
          outcome,
          input: input.input,
        },
      });
  return cases;
}

const COMPUTER = { kind: "home", name: "design-mac", account: "ada" } as const;

function sent(event: AuditEvent, content: boolean) {
  const bodies = orgAuditBodies([{ event, computer: COMPUTER }], {
    resource: { "service.name": "infinitary" },
    person: { "user.email": "sam@example.com" },
    content,
  });
  const logs = bodies.logs as
    | { resourceLogs: { scopeLogs: { logRecords: unknown[] }[] }[] }
    | undefined;
  const record = logs?.resourceLogs[0]?.scopeLogs[0]?.logRecords[0] as {
    attributes: { key: string; value: { stringValue?: string } }[];
  };
  const flat = Object.fromEntries(
    record.attributes.map((a) => [a.key, a.value.stringValue ?? JSON.stringify(a.value)]),
  );
  return { text: JSON.stringify(bodies), flat };
}

describe("what of an audit event leaves (bounded check)", () => {
  const cases = events();
  it(`covers every kind, phase and outcome with each address and input shape: ${cases.length * 2} cases`, () => {
    expect(cases).toHaveLength(ADDRESSES.length * (2 + FILES.length * 2) + INPUTS.length * 4);
    for (const { event, site, file, hidden, secrets } of cases) {
      const off = sent(event, false);
      for (const words of [...hidden, ...secrets])
        expect(off.text, `${event.name} off`).not.toContain(words);
      expect(off.flat).not.toHaveProperty("url.full");
      expect(off.flat).not.toHaveProperty("integration.input");
      expect(off.flat).not.toHaveProperty("file.name");
      if (site) expect(off.flat["url.domain"]).toBe(site);

      const on = sent(event, true);
      for (const words of secrets) expect(on.text, `${event.name} on`).not.toContain(words);
      if (site) {
        expect(on.flat["url.domain"]).toBe(site);
        expect(on.flat["url.full"]).toContain(hidden[0]);
        if (file) expect(on.flat["file.name"]).toBe(file);
      } else {
        expect(on.flat["integration.input"]).toContain(hidden[0]);
        expect((on.flat["integration.input"] ?? "").length).toBeLessThanOrEqual(AUDIT_INPUT_MAX);
      }
    }
  });
});

/**
 * Formal verification, bounded check. The rule, from the same answer: a
 * shell command leaves whole only where the managed setup turns on a tool's
 * details, with every key the observer's redaction recognizes hidden and cut
 * at 2,000 characters; with it off only the program goes, never an argument
 * or the folder. Every command shape below is crossed with the switch and
 * with each way a call answers, and each case's program is typed.
 */
const COMMANDS = [
  { command: "pnpm test --filter core", program: "pnpm", hidden: ["--filter core"], secrets: [] },
  {
    command: "GITHUB_TOKEN=ghp_4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e gh pr list --state open",
    program: "gh",
    hidden: ["pr list"],
    secrets: ["ghp_4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e"],
  },
  {
    command:
      "/usr/local/bin/curl -H 'Authorization: Bearer sk-live-4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c' https://api.example.com/v1/charges",
    program: "curl",
    hidden: ["curl -H"],
    secrets: ["sk-live-4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c"],
  },
  {
    command: "cd /Users/sam/acme && rm -rf build",
    program: "cd",
    hidden: ["/Users/sam/acme", "rm -rf"],
    secrets: [],
  },
  {
    command: `echo 'Quarterly numbers ${"x".repeat(AUDIT_COMMAND_LEAVES_MAX * 2)}'`,
    program: "echo",
    hidden: ["Quarterly numbers"],
    secrets: [],
  },
] as const;

const ANSWERS = [
  { success: true, exitCode: 0, durationMs: 412 },
  { success: false, exitCode: 2, durationMs: 90 },
  { success: true, durationMs: 3_004, jobId: "a1b2c3d4" },
  { success: false },
] as const;

describe("what of a shell command leaves (bounded check)", () => {
  it(`covers every command shape with each answer: ${COMMANDS.length * ANSWERS.length * 2} cases`, () => {
    for (const shape of COMMANDS)
      for (const answer of ANSWERS) {
        const event: AuditEvent = {
          ...BASE,
          harness: "pi",
          name: "shell.command",
          callId: "toolu_01",
          command: shape.command,
          description: "Run the unit tests",
          folder: "packages/app",
          ...answer,
        };
        const off = sent(event, false);
        const label = `${shape.program} ${JSON.stringify(answer)}`;
        expect(off.text, label).toContain('"stringValue":"claude_code.tool_result"');
        expect(off.flat["event.name"], label).toBe("tool_result");
        expect(off.flat.tool_name, label).toBe("Bash");
        expect(off.flat.tool_use_id, label).toBe("toolu_01");
        expect(off.flat.success, label).toBe(answer.success ? "true" : "false");
        expect(JSON.parse(off.flat.tool_parameters ?? "{}"), label).toEqual({
          bash_command: shape.program,
        });
        expect(off.flat, label).not.toHaveProperty("tool_input");
        expect(off.flat, label).not.toHaveProperty("infinitary.shell.folder");
        for (const words of [...shape.hidden, ...shape.secrets, "packages/app", "unit tests"])
          expect(off.text, label).not.toContain(words);

        const on = sent(event, true);
        for (const words of shape.secrets) expect(on.text, label).not.toContain(words);
        const parameters = JSON.parse(on.flat.tool_parameters ?? "{}");
        expect(parameters.bash_command, label).toBe(shape.program);
        expect(parameters.full_command, label).toContain(shape.hidden[0]);
        expect(parameters.full_command.length, label).toBeLessThanOrEqual(AUDIT_COMMAND_LEAVES_MAX);
        expect(parameters.description, label).toBe("Run the unit tests");
        expect(JSON.parse(on.flat.tool_input ?? "{}").command, label).toBe(parameters.full_command);
        expect(on.flat["infinitary.shell.folder"], label).toBe("packages/app");
        expect(on.flat.duration_ms, label).toBe(
          "durationMs" in answer ? String(answer.durationMs) : undefined,
        );
        expect(on.flat["infinitary.shell.job_id"], label).toBe(
          "jobId" in answer ? answer.jobId : undefined,
        );
      }
  });

  it("names a background job's end under Infinitary's own name, with its code and time", () => {
    const { text, flat } = sent(
      {
        ...BASE,
        harness: "pi",
        name: "shell.job_end",
        callId: "toolu_01",
        jobId: "a1b2c3d4",
        exitCode: 3,
        durationMs: 61_250,
      },
      false,
    );
    expect(text).toContain('"stringValue":"infinitary.shell.job_end"');
    expect(flat).toMatchObject({
      "event.name": "shell.job_end",
      tool_use_id: "toolu_01",
      "infinitary.shell.job_id": "a1b2c3d4",
      "infinitary.shell.exit_code": JSON.stringify({ intValue: "3" }),
      success: "false",
      duration_ms: "61250",
    });
  });
});
