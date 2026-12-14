import { describe, expect, it } from "vitest";
import type { SessionSpec } from "../session/session";
import { createKiroSessionFactory } from "./session";

const factory = createKiroSessionFactory({ clientVersion: "test" });

function spec(overrides: Partial<SessionSpec> = {}): SessionSpec {
  return {
    machine: "local",
    owner: "task-kiro",
    cwd: "/tmp/project",
    binding: { backend: "kiro", accountId: "account", rootDir: "/tmp/kiro-root" },
    thinking: { level: "off" },
    instructions: { base: "Answer plainly." },
    builtins: "none",
    tools: [],
    shape: { turns: "rolling", record: { dir: "/tmp/kiro-record" } },
    ...overrides,
  };
}

describe("Kiro ACP session factory", () => {
  it("rejects bindings from another backend before starting a process", async () => {
    await expect(
      factory.open({ ...spec(), binding: { backend: "pi", runtime: {} as never } }),
    ).rejects.toThrow("Kiro cannot open a pi binding");
  });

  it("rejects sessions placed on another computer", async () => {
    await expect(factory.open(spec({ machine: "laptop" }))).rejects.toThrow(
      "cannot run on machine laptop",
    );
  });

  it.each([
    { fenced: true },
    { noRepositorySkills: true },
    { approval: () => ({ mode: "ask" as const }) },
  ] as const)(
    "refuses restrictions the CLI cannot enforce before starting it: %o",
    async (restrictions) => {
      await expect(factory.open(spec(restrictions))).rejects.toThrow("cannot enforce");
    },
  );

  it("admits native steer and refuses a role that requires queued steer", async () => {
    await expect(factory.open(spec({ needs: { steer: "followup-queue" } }))).rejects.toThrow(
      "cannot steer the way this session needs",
    );
  });
});
