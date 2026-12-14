import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvalCases } from "../scripts/evals/approvalHandoff.ts";
import {
  type AccountModel,
  approvalEvaluation,
  CLIENT_ENDED,
  claudeCrewClient,
  runEvaluation,
} from "../scripts/evals/runner.ts";
import { claudeEnvFor } from "../src/core/claude/claudeCli.ts";
import type { Ticker } from "../src/core/orchestrator/ticker.ts";
import { startMockProvider } from "./e2e/mockProvider.ts";
import { boxedClaudeFactory, disposableClaudeFolder, options } from "./helpers/accountEvalRun.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// Each independent case owns its boxed client and migrations, as in `tests/account-eval.test.ts`.
vi.setConfig({ testTimeout: 30_000 });
let closeProvider: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closeProvider?.();
  closeProvider = undefined;
  vi.unstubAllEnvs();
});
describe("a live Claude run stays under the Claude crewmate's client", () => {
  // The environment the app gives a crewmate's client, which passes it on to its shell (INF-1861).
  const crew = claudeEnvFor({ PATH: process.env.PATH });
  it("finds the crewmate's client among the run's ancestors, and nothing else", () => {
    expect(claudeCrewClient({ ...crew, CLAUDE_PID: String(process.ppid) })()).toBe(true);
    // A person's own terminal session, another program's SDK client, and a shell no Claude client started.
    for (const entrypoint of ["cli", "sdk-ts"])
      expect(
        claudeCrewClient({
          CLAUDE_CODE_ENTRYPOINT: entrypoint,
          CLAUDE_PID: String(process.ppid),
        })(),
      ).toBe(false);
    expect(claudeCrewClient(crew)()).toBe(false);
    // A live process the run does not descend from.
    const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], {
      env: { PATH: process.env.PATH },
      stdio: "ignore",
    });
    try {
      expect(claudeCrewClient({ ...crew, CLAUDE_PID: String(other.pid) })()).toBe(false);
    } finally {
      other.kill();
    }
  });
  it("lets go once the run is adopted away from the client, or the table cannot be read", () => {
    const client = { ...crew, CLAUDE_PID: "400" };
    let table = new Map([
      [process.pid, 300],
      [300, 400],
      [400, 1],
    ]);
    const holds = claudeCrewClient(client, () => table);
    expect(holds()).toBe(true);
    // The shell between them exited, or the client did: the system adopted the run.
    table = new Map([
      [process.pid, 1],
      [1, 0],
    ]);
    expect(holds()).toBe(false);
    const unreadable = claudeCrewClient(client, () => {
      throw new Error("No process table");
    });
    expect(unreadable()).toBe(false);
  });
  it("refuses outside the crewmate's client before it uses the approved sheet", async () => {
    const root = scratchDir("eval-crew-refusal-");
    const opts = options(root, "claude");
    let connects = 0;
    const deps = {
      factory: async () => {
        connects++;
        throw new Error("Must not connect");
      },
      scratch: () => scratchDir("eval-case-"),
      crewClient: () => false,
    };
    const dry = await runEvaluation(opts, deps);
    const live = { ...opts, live: true, approvedHash: dry.sheetHash };
    await expect(runEvaluation({ ...live, claudeCrewTurn: true }, deps)).rejects.toThrow(
      "Claude crewmate's own client",
    );
    await expect(
      runEvaluation({ ...live, claudeCrewTurn: false }, { ...deps, crewClient: () => true }),
    ).rejects.toThrow("Claude crewmate's own client");
    expect(connects).toBe(0);
    expect(existsSync(join(opts.out, "run-started.json"))).toBe(false);
  });
  it("stops at the next model request once the client ends, and opens no later case", async () => {
    const root = scratchDir("eval-crew-ended-");
    const api = await startMockProvider();
    closeProvider = api.close;
    const opts = options(root, "claude");
    const [first, second] = approvalCases.filter((test) => test.role === "firstmate");
    if (!first || !second) throw new Error("Approval handoff has two Firstmate cases");
    const boxed = boxedClaudeFactory(root, api.port);
    let connects = 0;
    const deps = {
      module: { ...approvalEvaluation, cases: [first, second] },
      scratch: () => scratchDir("eval-case-"),
      registryHash: () => "unchanged-disposable-registry",
      factory: (role: AccountModel, dir: string, clock: Ticker, folder?: string) => {
        connects++;
        return boxed(role, dir, clock, folder);
      },
      // The crewmate's client ends while the first model request is in flight.
      crewClient: () => api.requests() === 0,
      crewFolder: disposableClaudeFolder(root),
    };
    const dry = await runEvaluation(opts, deps);
    const result = await runEvaluation(
      { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
      deps,
    );
    expect(Object.values(result.responses ?? {}).map((run) => run.endedNormally)).toEqual([
      false,
      false,
    ]);
    const cut = JSON.parse(readFileSync(join(opts.out, `${first.id}.json`), "utf8"));
    expect(cut).toMatchObject({ ending: "bounded", reason: CLIENT_ENDED, requests: 1 });
    const never = JSON.parse(readFileSync(join(opts.out, `${second.id}.json`), "utf8"));
    expect(never).toMatchObject({ ending: "bounded", reason: CLIENT_ENDED, requests: 0 });
    expect(connects).toBe(1);
    const usage = JSON.parse(readFileSync(join(opts.out, "usage.json"), "utf8"));
    expect(usage).toMatchObject({ callsUsed: 1, stop: CLIENT_ENDED });
    expect(JSON.parse(readFileSync(join(opts.out, "run-started.json"), "utf8")).pid).toBe(
      process.pid,
    );
  });
});
