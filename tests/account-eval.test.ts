import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvalCases } from "../scripts/evals/approvalHandoff.ts";
import { approvalHost, refuseOverlap } from "../scripts/evals/host.ts";
import {
  geminiPlanner as plannerCase,
  evaluation as plannerEvaluation,
} from "../scripts/evals/planStepsPlanner.ts";
import {
  type AccountModel,
  approvalEvaluation,
  artifact,
  hash,
  LIMITS,
  planAllowances,
  readOnlyVault,
  rerunFits,
  reservation,
  runEvaluation,
  wholeAllowanceLimits,
} from "../scripts/evals/runner.ts";
import { appPathsFor } from "../src/core/paths.ts";
import { AccountVault } from "../src/core/pi/accountVault.ts";
import { PiAccountBackend } from "../src/core/pi/piAccountBackend.ts";
import { createPiSessionFactory } from "../src/core/pi/session.ts";
import type { SessionBinding, SessionSpec } from "../src/core/session/session.ts";
import { MOCK_CLAUDE_OAUTH_TOKEN } from "./e2e/mockClaudeClient.ts";
import { mockModelsJson } from "./e2e/mockModels.ts";
import { startMockProvider } from "./e2e/mockProvider.ts";
import {
  boxedClaudeFactory,
  disposableClaudeFolder,
  disposablePiAccounts,
  options,
  scriptedEndpoint,
} from "./helpers/accountEvalRun.ts";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  startStubApi,
  writeAnthropicError,
  writeAnthropicEvent,
  writeAnthropicText,
  writeAnthropicToolUse,
} from "./helpers/anthropicDialect.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// Each independent case owns its boxed client and migrations; never put every cold start under one ceiling.
vi.setConfig({ testTimeout: 30_000 });
let closeProvider: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closeProvider?.();
  closeProvider = undefined;
  vi.unstubAllEnvs();
});
/** Credential names anywhere, and key or token prefixes where a word starts: task-card is not a key. */
const credentialShaped = /Bearer|access_token|refresh_token|(?<![A-Za-z0-9])(?:sk-|eyJ)/;
/** Every string a parsed evidence file holds, object keys included. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) => [
    ...(Array.isArray(value) ? [] : [key]),
    ...strings(item),
  ]);
}
describe("account evaluation approval and isolation", () => {
  it("dry run opens no provider and refuses a missing, changed or mismatched approval", async () => {
    const root = scratchDir("eval-gate-");
    const opts = options(root);
    let connects = 0;
    let preparedHosts = 0;
    const deps = {
      module: {
        ...approvalEvaluation,
        host: async (...args: Parameters<typeof approvalHost>) => {
          preparedHosts++;
          return approvalHost(...args);
        },
      },
      factory: async () => {
        connects++;
        throw new Error("Must not connect");
      },
      scratch: () => scratchDir("eval-case-"),
    };
    const dry = await runEvaluation(opts, deps);
    expect(dry.sheet.cases.map((row) => row.id)).toEqual(approvalCases.map((test) => test.id));
    expect(dry.sheet.maximumCalls).toBe(dry.sheet.cases.reduce((sum, row) => sum + row.calls, 0));
    expect(dry.sheet.limits.calls).toBe(80);
    expect(connects).toBe(0);
    for (const approvedHash of [undefined, "wrong"]) {
      await expect(runEvaluation({ ...opts, live: true, approvedHash }, deps)).rejects.toThrow(
        "exact approved",
      );
      // INF-87: invalid approval must not repeat the expensive twelve-host preparation.
      expect(preparedHosts).toBe(dry.sheet.cases.length);
    }
    await expect(
      runEvaluation(
        { ...opts, sourceHash: "changed", live: true, approvedHash: dry.sheetHash },
        deps,
      ),
    ).rejects.toThrow("exact approved");
    expect(preparedHosts).toBe(dry.sheet.cases.length);
    expect(connects).toBe(0);
  });
  it("still measures current tool fingerprints after the saved approval matches", async () => {
    // INF-87: early refusals save work, never authorize a changed tool surface.
    const root = scratchDir("eval-current-fingerprint-");
    const opts = options(root);
    let changed = false;
    const factory = vi.fn(async () => {
      throw new Error("Must not connect");
    });
    const deps = {
      module: {
        ...approvalEvaluation,
        cases: approvalCases.slice(0, 1),
        host: async (...args: Parameters<typeof approvalHost>) => {
          const host = await approvalHost(...args);
          return changed
            ? { ...host, spec: { ...host.spec, tools: host.spec.tools.slice(1) } }
            : host;
        },
      },
      factory,
      scratch: () => scratchDir("eval-case-"),
    };
    const dry = await runEvaluation(opts, deps);
    changed = true;
    await expect(
      runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps),
    ).rejects.toThrow("exact approved");
    expect(factory).not.toHaveBeenCalled();
    expect(existsSync(join(opts.out, "run-started.json"))).toBe(false);
  });
  it("refuses overlapping app state and any account-vault mutation", () => {
    expect(() => refuseOverlap("/scratch/app/child", ["/scratch/app"])).toThrow("overlaps");
    expect(() => refuseOverlap("/scratch", ["/scratch/app"])).toThrow("overlaps");
    expect(() => refuseOverlap("/scratch/app-other", ["/scratch/app"])).not.toThrow();
    const vault = readOnlyVault({
      list: () => [],
      get: () => undefined,
      runtimeFor: async () => {
        throw new Error("No account");
      },
      binding: () => {
        throw new Error("No account");
      },
    });
    expect(vault.list()).toEqual([]);
    expect(() => Reflect.get(vault, "noteCutOff")).toThrow("cannot change");
    expect(() => Reflect.get(vault, "markSelected")).toThrow("cannot change");
  });
  it("refuses a symlink alias of protected state before creating files", async () => {
    const root = scratchDir("eval-overlap-");
    const profile = join(root, "profile");
    mkdirSync(profile);
    symlinkSync(profile, join(root, "alias"));
    expect(() => refuseOverlap(join(root, "alias", "case"), [profile])).toThrow("overlaps");
    await expect(
      runEvaluation({ ...options(root), out: join(profile, "evidence") }),
    ).rejects.toThrow("overlaps");
  });
  it("executes real graph tools and distinguishes a repeated-start refusal from a start", async () => {
    const root = scratchDir("eval-effects-");
    const host = await approvalHost(
      approvalCases[0]!,
      root,
      { provider: "fm-mock", id: "mock-1" },
      [`${root}-protected`],
    );
    try {
      const tool = host.spec.tools.find((tool) => tool.name === "update_task")!;
      const args = { task: host.ids.BUILD, start_now: true };
      const started = await tool.run(args);
      expect(host.effect(tool.name, args, started)).toBe("success");
      expect(host.state().buildStatus).toBe("active");
      expect(host.state().basis).toBe("PLAN");
      const repeated = await tool.run(args);
      expect(host.effect(tool.name, args, repeated)).toBe("refused");
      expect(host.starts).toEqual(["BUILD"]);
      expect(host.state().openCards).toEqual([]);
    } finally {
      await host.close();
    }
  });
  // The app closes a task dropped with replaced_by as done, superseded by its carrier, and the
  // effect verdict reads that record: a wake that dropped a follow-up naming its send task was
  // refused, which cut the intake replay's live run.
  it("judges a drop naming its replacement by the done, superseded record the app leaves", async () => {
    const root = scratchDir("eval-replaced-");
    const host = await approvalHost(
      approvalCases[0]!,
      root,
      { provider: "fm-mock", id: "mock-1" },
      [`${root}-protected`],
    );
    try {
      const tool = host.spec.tools.find((tool) => tool.name === "update_task")!;
      const args = {
        task: host.ids.BUILD,
        drop: true,
        replaced_by: host.ids.PLAN,
        reason: "Carried by the plan.",
      };
      expect(host.effect(tool.name, args, await tool.run(args))).toBe("success");
      expect(host.state().buildStatus).toBe("done");
    } finally {
      await host.close();
    }
  });
  it("judges a welcome-recovery basis attach by the record it leaves, then starts BUILD", async () => {
    const root = scratchDir("eval-basis-");
    const host = await approvalHost(
      approvalCases.find((test) => test.id === "welcome-recovery")!,
      root,
      { provider: "fm-mock", id: "mock-1" },
      [`${root}-protected`],
    );
    try {
      const tool = host.spec.tools.find((tool) => tool.name === "update_task")!;
      expect(host.state().basis).toBeUndefined();
      // The call names PLAN's id; a tool that takes a basis stores PLAN's key, and one that
      // does not stores nothing. Either way the verdict agrees with the record, so a run
      // stops here only when the basis really did not attach.
      const attach = { task: host.ids.BUILD, basis: host.ids.PLAN };
      const attached = host.effect(tool.name, attach, await tool.run(attach));
      expect(attached).toBe(host.state().basis === "PLAN" ? "success" : "refused");
      const start = { task: host.ids.BUILD, start_now: true };
      expect(host.effect(tool.name, start, await tool.run(start))).toBe("success");
      expect(host.state().buildStatus).toBe("active");
      expect(host.starts).toEqual(["BUILD"]);
    } finally {
      await host.close();
    }
  });
  it("counts a saved plan's build filed through the real create_task, on request and unstarted", async () => {
    const root = scratchDir("eval-defer-");
    const host = await approvalHost(
      approvalCases.find((test) => test.id === "save-and-defer")!,
      root,
      { provider: "fm-mock", id: "mock-1" },
      [`${root}-protected`],
    );
    try {
      expect(host.state()).toMatchObject({ planned: 0, blockers: [] });
      expect(host.state().buildStatus).toBeUndefined();
      const tool = host.spec.tools.find((tool) => tool.name === "create_task")!;
      const args = {
        title: "Build the saved plan: task popovers",
        goal: "Task popovers render as normal cards.",
        user_words: "make task popovers normal cards",
        basis: host.ids.PLAN,
        start_policy: "on-request",
      };
      expect(host.effect(tool.name, args, await tool.run(args))).toBe("success");
      expect(host.state().planned).toBe(1);
      expect(host.starts).toEqual([]);
    } finally {
      await host.close();
    }
  });
  it("redacts credential-shaped text even inside native response content", () => {
    const written = artifact({
      frames: [
        "Bearer sensitive-value",
        "access_token=secret-value",
        'access_token="quoted-secret"',
        "refresh_token",
        "sk-abc",
        "eyJabc",
        "first line\nsk-proj-after-a-newline",
        "\teyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature",
      ],
      access_token: "named-secret",
    });
    expect(written).not.toMatch(
      /Bearer|secret|access_token|refresh_token|sk-|eyJ|after-a-newline|signature/,
    );
    expect(JSON.parse(written).frames).toHaveLength(8);
  });
  it("keeps ordinary words that merely contain a key prefix", () => {
    // FI3-417's evidence read "ta[redacted]" where the model wrote task-card and task-first.
    const reply =
      "I started the accepted task-card plan with the task-first copy: risk-free, desk-lamp, monkeyJar.";
    const evidence = { native: [{ content: [{ type: "text", text: reply }] }] };
    expect(JSON.parse(artifact(evidence))).toEqual(evidence);
  });
});

describe("account evaluation call allowances", () => {
  const full = (role: string) => (role === "builder" ? LIMITS.builderCalls : LIMITS.firstmateCalls);
  it("fixes the first fitting ordered-reduction plan on the sheet at the real prompt sizes", async () => {
    const { sheet } = await runEvaluation(options(scratchDir("eval-plan-")), {
      scratch: () => scratchDir("eval-case-"),
    });
    // Prompt cuts change which cases fit their full allowance. The sheet
    // owns the allocation; assert the bounds and reservation contract, not
    // a second list of per-case allocations tied to yesterday's text sizes.
    expect(sheet.cases.map((row) => row.id)).toEqual(approvalCases.map((test) => test.id));
    for (const row of sheet.cases) {
      expect(row.calls).toBeGreaterThanOrEqual(1);
      expect(row.calls).toBeLessThanOrEqual(full(row.role));
    }
    // INF-2017, captain-approved correction: the documented policy removes calls
    // in this order and stops at the first fitting plan; it does not refill cheaper cases.
    // Rank the actual hosts' possible cuts independently of the allocator's reduction loop.
    const cutOrder = sheet.cases
      .flatMap((row, index) =>
        Array.from({ length: full(row.role) }, (_, call) => ({ index, calls: call + 1 })),
      )
      .sort((a, b) => b.calls - a.calls || b.index - a.index);
    const removed = cutOrder.filter((cut) => cut.calls > sheet.cases[cut.index]!.calls);
    expect(removed).toEqual(cutOrder.slice(0, removed.length));
    const lastCut = removed.at(-1);
    if (lastCut) {
      const row = sheet.cases[lastCut.index]!;
      const previousInput =
        sheet.maximumInputTokens - row.inputTokens + reservation(row.promptBytes, row.calls + 1);
      // Undo only the last prescribed cut: its predecessor must exceed at least one ceiling.
      expect(
        sheet.maximumCalls + 1 > sheet.limits.calls || previousInput > sheet.limits.inputTokens,
      ).toBe(true);
    }
    expect(sheet.maximumCalls).toBe(sheet.cases.reduce((sum, row) => sum + row.calls, 0));
    expect(sheet.maximumCalls).toBeLessThanOrEqual(sheet.limits.calls);
    for (const row of sheet.cases)
      expect(row.inputTokens).toBe(reservation(row.promptBytes, row.calls));
    expect(sheet.maximumInputTokens).toBe(
      sheet.cases.reduce((sum, row) => sum + row.inputTokens, 0),
    );
    expect(sheet.maximumInputTokens).toBeLessThanOrEqual(sheet.limits.inputTokens);
    // FI3-409: the old 1.5M ceiling cannot hold these prompts' plan; every case would get less.
    const old = planAllowances(
      sheet.cases.map((row) => ({ role: row.role, bytes: row.promptBytes })),
      { ...LIMITS, inputTokens: 1_500_000 },
    );
    expect(old.reduce((sum, row) => sum + row.inputTokens, 0)).toBeLessThanOrEqual(1_500_000);
    expect(old.every((row, i) => row.calls >= 1 && row.calls < full(sheet.cases[i]!.role))).toBe(
      true,
    );
  });
  // INF-11054: a provider-failed case runs again only while the run can still hold its whole
  // allowance beside every unrun case's, so a rerun never takes an approved case's room.
  it("holds a rerun only while it and every unrun case still fit the ceilings", () => {
    const remaining = [
      { calls: 4, inputTokens: 900 },
      { calls: 2, inputTokens: 300 },
    ];
    expect(rerunFits(10, 800, remaining, { calls: 16, inputTokens: 2_000 })).toBe(true);
    expect(rerunFits(11, 800, remaining, { calls: 16, inputTokens: 2_000 })).toBe(false);
    expect(rerunFits(10, 801, remaining, { calls: 16, inputTokens: 2_000 })).toBe(false);
  });
  it("states each case's smaller allowance when the full plan passes the ceiling", async () => {
    // Two real cases whose user turns are padded until both full plans cannot fit.
    const padding = "x".repeat(1_500_000);
    const module = {
      ...approvalEvaluation,
      cases: approvalCases.slice(0, 2),
      host: async (...args: Parameters<typeof approvalHost>) => {
        const host = await approvalHost(...args);
        return Object.assign(host, { prompt: host.prompt + padding });
      },
    };
    const { sheet } = await runEvaluation(options(scratchDir("eval-tight-")), {
      module,
      scratch: () => scratchDir("eval-case-"),
    });
    const calls = sheet.cases.map((row) => row.calls);
    expect(calls.every((n) => n >= 1 && n < LIMITS.firstmateCalls)).toBe(true);
    expect(Math.max(...calls) - Math.min(...calls)).toBeLessThanOrEqual(1);
    expect(sheet.maximumCalls).toBe(calls.reduce((sum, n) => sum + n, 0));
    expect(sheet.maximumInputTokens).toBeLessThanOrEqual(sheet.limits.inputTokens);
    // The largest allowance that fit: one more call for either case would pass the ceiling.
    for (const row of sheet.cases)
      expect(
        sheet.maximumInputTokens - row.inputTokens + reservation(row.promptBytes, row.calls + 1),
      ).toBeGreaterThan(sheet.limits.inputTokens);
  });
  // A gate rerun scores only what the model did: a case of a module that asks for whole
  // allowances keeps every request its module states, and the sheet's ceilings rise to hold them.
  it("gives every case its whole allowance when its module asks, raising the ceilings instead", async () => {
    const padding = "x".repeat(1_500_000);
    const module = {
      ...approvalEvaluation,
      wholeAllowances: true,
      cases: approvalCases.slice(0, 2),
      host: async (...args: Parameters<typeof approvalHost>) => {
        const host = await approvalHost(...args);
        return Object.assign(host, { prompt: host.prompt + padding });
      },
    };
    const { sheet } = await runEvaluation(options(scratchDir("eval-whole-")), {
      module,
      scratch: () => scratchDir("eval-case-"),
    });
    expect(sheet.cases.map((row) => row.calls)).toEqual(sheet.cases.map((row) => full(row.role)));
    for (const row of sheet.cases)
      expect(row.inputTokens).toBe(reservation(row.promptBytes, row.calls));
    expect(sheet.limits.inputTokens).toBe(sheet.maximumInputTokens);
    expect(sheet.limits.inputTokens).toBeGreaterThan(LIMITS.inputTokens);
  });
  // Bounded check: every sheet of one to four cases, each case a builder or a first mate with its
  // role's allowance or 10 of its own, at a prompt size a real sheet measured (planStepsPlanner,
  // progressCadence, beforeAfterPictures, intakeReplaySend and intakeReplayProposer).
  it("plans every case of every small whole-allowance sheet at its whole allowance", () => {
    const limits = { ...LIMITS, builderCalls: 16 };
    const kinds = [60_559, 65_271, 76_566, 96_985, 132_603].flatMap((bytes) => [
      { role: "builder" as const, bytes, allowance: 16 },
      { role: "firstmate" as const, bytes, allowance: 6 },
      { role: "builder" as const, bytes, maxCalls: 10, allowance: 10 },
    ]);
    let sheets = 0;
    for (let size = 1; size <= 4; size++)
      for (let code = 0; code < kinds.length ** size; code++) {
        const cases = Array.from(
          { length: size },
          (_, index) => kinds[Math.floor(code / kinds.length ** index) % kinds.length]!,
        );
        const raised = wholeAllowanceLimits(cases, limits);
        const plan = planAllowances(cases, raised);
        expect(plan.map((row) => row.calls)).toEqual(cases.map((test) => test.allowance));
        expect(plan.reduce((sum, row) => sum + row.calls, 0)).toBeLessThanOrEqual(raised.calls);
        expect(plan.reduce((sum, row) => sum + row.inputTokens, 0)).toBeLessThanOrEqual(
          raised.inputTokens,
        );
        sheets++;
      }
    expect(sheets).toBe(15 + 15 ** 2 + 15 ** 3 + 15 ** 4);
  });
  it("opens every case in one run with their sheet allowance, whatever came before", async () => {
    const root = scratchDir("eval-allowance-");
    const api = await startMockProvider();
    closeProvider = api.close;
    const opts = options(root);
    disposablePiAccounts(opts, api.port);
    const paths = appPathsFor(opts.userData as string);
    const vault = readOnlyVault(
      AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
    );
    const opened: (number | undefined)[] = [];
    const deps = {
      scratch: () => scratchDir("eval-case-"),
      // The production Pi binding, recording the request bound each case's session receives.
      factory: async (role: AccountModel, dir: string) => {
        const pi = createPiSessionFactory({ agentDir: join(dir, "pi-agent") });
        return {
          factory: {
            backend: pi.backend,
            controlProfile: pi.controlProfile,
            open: (spec: SessionSpec) => {
              opened.push(spec.bounds?.request?.maxModelTurns);
              return pi.open(spec);
            },
          },
          binding: {
            backend: "pi",
            accountId: role.accountId,
            runtime: await vault.runtimeFor(role.accountId),
          } as SessionBinding,
        };
      },
    };
    const dry = await runEvaluation(opts, deps);
    const result = await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    expect(opened).toEqual(dry.sheet.cases.map((row) => row.calls));
    expect(Object.values(result.responses!).every((run) => run.endedNormally)).toBe(true);
    const usage = JSON.parse(readFileSync(join(opts.out, "usage.json"), "utf8"));
    expect(usage.callsUsed).toBeGreaterThanOrEqual(approvalCases.length);
    expect(usage.inputTokensReserved).toBeLessThanOrEqual(dry.sheet.maximumInputTokens);
    expect(usage.stop).toBeUndefined();
  });
});

/**
 * INF-7509: a live Claude planner's own plan card, which gave one action. The card tool refused
 * it, and the runner cut the case and the rest of the run where the app hands the refusal back
 * to the model to fix.
 */
const REFUSED_CARD = {
  id: "social-account-links-plan",
  title: "Plan: link the new social account on the website and in meter",
  body: '<p>I plan two separate changes, one on the website and one in meter, and each one works without the other.</p>\n<figure aria-label="Where the account link goes in each project">\n<svg viewBox="0 0 750 230" width="100%" role="img">\n<rect x="10" y="10" width="350" height="210" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/>\n<text x="30" y="40" font-size="14" fill="var(--fg-1)" font-weight="600">Website (meter-site)</text>\n<text x="30" y="75" fill="var(--fg-2)">• Footer link on every page</text>\n<text x="30" y="100" fill="var(--fg-2)">• Share tags on every page name the account</text>\n<rect x="30" y="160" width="310" height="40" rx="6" fill="var(--accent-dim)" stroke="var(--accent)"/>\n<text x="45" y="185" fill="var(--fg-1)">Goes live as soon as it merges</text>\n<rect x="390" y="10" width="350" height="210" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/>\n<text x="410" y="40" font-size="14" fill="var(--fg-1)" font-weight="600">meter</text>\n<text x="410" y="75" fill="var(--fg-2)">• README community list</text>\n<text x="410" y="100" fill="var(--fg-2)">• Docs site header</text>\n<text x="410" y="125" fill="var(--fg-2)">• Docs help page</text>\n<text x="410" y="150" fill="var(--fg-2)">• What\'s new note shows the account</text>\n<rect x="410" y="170" width="310" height="40" rx="6" fill="var(--bg-3)" stroke="var(--line-2)"/>\n<text x="425" y="195" fill="var(--fg-1)">Merges in a batch, ships with the next release</text>\n</svg>\n</figure>\n<p>Every link is a plain link, so no page loads anything from the social site.</p>\n<p>The website link will likely appear before meter\'s, because meter\'s waits for its next release.</p>\n<fieldset data-inf-options-only>\n<legend>Which parts should get a careful review before merge? (optional)</legend>\n<label><input type="checkbox" name="careful" value="site-account-links"> Website footer and share tags</label><br>\n<label><input type="checkbox" name="careful" value="meter-account-links"> meter README, docs and What\'s new note</label>\n</fieldset>\n<details><summary>How the crew builds and checks it</summary>\n<p>A crewmate writes each change on its own branch and checks it, then shows you a merge card for each pull request. Approving this plan does not merge anything.</p>\n<p>Neither change needs the other, so they can be built at the same time.</p>\n</details>',
  actions: [{ id: "approve", label: "Approve plan", default: true }],
  asking: false,
};
/** The card the refusal asks for: the same card with the captain's other choice beside the default. */
const FIXED_CARD = {
  ...REFUSED_CARD,
  actions: [...REFUSED_CARD.actions, { id: "not-now", label: "Not now", declines: true }],
};
/** The app adds Critique beside the default of a ready plan card (#426), so the open card has one action more than the planner gave. */
const FIXED_CARD_SHOWN_ACTIONS = FIXED_CARD.actions.length + 1;

describe("account evaluation stop reasons", () => {
  it("keeps its own tool-refusal stop when the turn it cut reports a failure", async () => {
    const root = scratchDir("eval-refusal-");
    const test = approvalCases.find((row) => row.role === "firstmate")!;
    // The evaluation refuses real-work settlement, so a merge call stops the case.
    const api = await scriptedEndpoint({
      name: "settle_task",
      args: { task_id: "BUILD", mode: "merge-pr", closing_sentence: "The build is merged." },
    });
    closeProvider = api.close;
    const opts = options(root);
    disposablePiAccounts(opts, api.port);
    const paths = appPathsFor(opts.userData as string);
    const vault = readOnlyVault(
      AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
    );
    const failures: string[] = [];
    const deps = {
      module: { ...approvalEvaluation, cases: [test] },
      scratch: () => scratchDir("eval-case-"),
      // The production Pi binding, witnessing the failed turn the runner's abort reports.
      factory: async (role: AccountModel, dir: string) => {
        const pi = createPiSessionFactory({ agentDir: join(dir, "pi-agent") });
        return {
          factory: {
            backend: pi.backend,
            controlProfile: pi.controlProfile,
            open: async (spec: SessionSpec) => {
              const session = await pi.open(spec);
              session.subscribe((event) => {
                if (event.type === "turn_failed") failures.push(event.error);
              });
              return session;
            },
          },
          binding: {
            backend: "pi",
            accountId: role.accountId,
            runtime: await vault.runtimeFor(role.accountId),
          } as SessionBinding,
        };
      },
    };
    const dry = await runEvaluation(opts, deps);
    const result = await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    expect(failures).toEqual(["Evaluation stopped on a tool refusal or failure"]);
    expect(result.responses![test.id]!.endedNormally).toBe(false);
    const record = JSON.parse(readFileSync(join(opts.out, `${test.id}.json`), "utf8"));
    expect(record.results).toMatchObject([{ name: "settle_task", result: "refused" }]);
    expect(record.ending).toBe("bounded");
    expect(record.reason).toBe("tool refusal or failure");
    const usage = JSON.parse(readFileSync(join(opts.out, "usage.json"), "utf8"));
    expect(usage.stop).toBe("tool refusal or failure");
  });
  it("hands a card the app refuses back to the model, which fixes it, and runs the next case", async () => {
    const told: string[] = [];
    const api = await scriptedEndpoint((messages) => {
      const last = messages.at(-1)!;
      if (last.role !== "tool") return { name: "emit_card", args: REFUSED_CARD };
      told.push(last.text);
      // As a model reads the refusal and puts up the card it asks for.
      return last.text.startsWith("Card refused")
        ? { name: "emit_card", args: FIXED_CARD }
        : undefined;
    });
    closeProvider = api.close;
    const opts = options(scratchDir("eval-card-refusal-"));
    disposablePiAccounts(opts, api.port);
    const paths = appPathsFor(opts.userData as string);
    const vault = readOnlyVault(
      AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
    );
    const next = { ...plannerCase, id: `${plannerCase.id}-next` };
    const deps = {
      module: { ...plannerEvaluation, cases: [plannerCase, next] },
      scratch: () => scratchDir("eval-case-"),
      factory: async (role: AccountModel, dir: string) => ({
        factory: createPiSessionFactory({ agentDir: join(dir, "pi-agent") }),
        binding: {
          backend: "pi",
          accountId: role.accountId,
          runtime: await vault.runtimeFor(role.accountId),
        } as SessionBinding,
      }),
    };
    const dry = await runEvaluation(opts, deps);
    const result = await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    const record = JSON.parse(readFileSync(join(opts.out, `${plannerCase.id}.json`), "utf8"));
    expect(record.results[0].text).toMatch(/^Card refused: a decision gives 2 or 3 actions/);
    expect(told[0]).toBe(record.results[0].text);
    expect(record.results.map((row: { result: string }) => row.result)).toEqual([
      "refused",
      "success",
    ]);
    expect(record).toMatchObject({ ending: "normal", requests: 3 });
    expect(record.state.openCards).toEqual([
      { task_id: "BUILD", actions: FIXED_CARD_SHOWN_ACTIONS },
    ]);
    expect(result.responses![next.id]!.endedNormally).toBe(true);
    const usage = JSON.parse(readFileSync(join(opts.out, "usage.json"), "utf8"));
    expect(usage.stop).toBeUndefined();
  });
  it("tells a Claude model the card refusal as an error result, as the app's client does", async () => {
    const root = scratchDir("eval-claude-card-refusal-");
    const api = await startStubApi();
    closeProvider = api.close;
    const told: { text: string; isError: boolean }[] = [];
    api.answer(({ n, body }, res) => {
      const card = body.tools!.find((tool) => tool.name.endsWith("emit_card"))!;
      const last = body.messages?.at(-1)?.content;
      const answer = Array.isArray(last)
        ? (last as { type: string; content?: unknown; is_error?: boolean }[]).find(
            (part) => part.type === "tool_result",
          )
        : undefined;
      beginAnthropicStream(res, 42, n);
      const text = Array.isArray(answer?.content)
        ? (answer.content as { text?: string }[]).map((part) => part.text ?? "").join("")
        : String(answer?.content ?? "");
      if (answer) told.push({ text, isError: answer.is_error === true });
      if (!answer || text.startsWith("Card refused")) {
        writeAnthropicToolUse(res, 0, {
          id: `toolu_${n}`,
          name: card.name,
          args: answer ? FIXED_CARD : REFUSED_CARD,
        });
        return finishAnthropicStream(res, "tool_use", 7);
      }
      writeAnthropicText(res, 0, "The plan card is up.");
      finishAnthropicStream(res, "end_turn", 7);
    });
    const opts = options(root, "claude");
    const deps = {
      module: { ...plannerEvaluation, cases: [plannerCase] },
      registryHash: () => "unchanged-disposable-registry",
      scratch: () => scratchDir("eval-case-"),
      crewClient: () => true,
      crewFolder: disposableClaudeFolder(root),
      factory: boxedClaudeFactory(root, Number(new URL(api.url).port)),
    };
    const dry = await runEvaluation(opts, deps);
    await runEvaluation(
      { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
      deps,
    );
    const record = JSON.parse(readFileSync(join(opts.out, `${plannerCase.id}.json`), "utf8"));
    expect(record.results[0].text).toMatch(/^Card refused: a decision gives 2 or 3 actions/);
    expect(told[0]).toEqual({ text: record.results[0].text, isError: true });
    expect(record).toMatchObject({ ending: "normal" });
    expect(record.state.openCards).toEqual([
      { task_id: "BUILD", actions: FIXED_CARD_SHOWN_ACTIONS },
    ]);
  });
  // The intake replay run whose cases stopped at their request allowance, which the runner named
  // provider failures; a provider that fails that last request is still the provider's. A case at
  // its allowance ends only itself (INF-9707 lost later cases to one); a provider failure stops all.
  it.each([
    { last: "asks for a tool again", reason: "case call limit" },
    { last: "fails mid-answer", reason: "provider failure" },
  ])("names a Claude case whose last allowed request $last by $reason", async ({ reason }) => {
    const root = scratchDir("eval-claude-case-cap-");
    const api = await startStubApi();
    closeProvider = api.close;
    const allowance = 3;
    const refusal = { type: "invalid_request_error", message: "The request was refused." };
    api.answer(({ n, body }, res) => {
      const fails = reason === "provider failure" && n >= allowance;
      // After a failed stream the client asks once more without streaming, which fails too.
      if (fails && n > allowance) return writeAnthropicError(res, 400, refusal);
      beginAnthropicStream(res, 42, n);
      if (fails) {
        writeAnthropicEvent(res, "error", { type: "error", error: refusal });
        return res.end();
      }
      const note = body.tools?.find((tool) => tool.name.endsWith("note_progress"));
      writeAnthropicToolUse(res, 0, {
        id: `toolu_${n}`,
        name: note?.name ?? "note_progress",
        args: { text: `Step ${n} of the plan is done.` },
      });
      finishAnthropicStream(res, "tool_use", 7);
    });
    const opts = options(root, "claude");
    const test = { ...plannerCase, maxCalls: allowance };
    const next = { ...plannerCase, id: `${plannerCase.id}-next`, maxCalls: allowance };
    const deps = {
      module: { ...plannerEvaluation, cases: [test, next] },
      registryHash: () => "unchanged-disposable-registry",
      scratch: () => scratchDir("eval-case-"),
      crewClient: () => true,
      crewFolder: disposableClaudeFolder(root),
      factory: boxedClaudeFactory(root, Number(new URL(api.url).port)),
    };
    const dry = await runEvaluation(opts, deps);
    await runEvaluation(
      { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
      deps,
    );
    const capped = reason === "case call limit";
    const read = (file: string) => JSON.parse(readFileSync(join(opts.out, file), "utf8"));
    // A provider failure runs the case again, here twice more, and keeps the first attempt's file.
    // The stand-in refuses every later request before it begins, which the client reports as
    // no request at all.
    const first = capped ? `${test.id}.json` : `${test.id}.provider-failure-1.json`;
    expect(read(first)).toMatchObject({ ending: "bounded", reason, requests: allowance });
    const later = "no observed model request";
    if (!capped) {
      expect(read(`${test.id}.provider-failure-2.json`)).toMatchObject({ reason: later });
      expect(read(`${test.id}.json`)).toMatchObject({ ending: "bounded", reason: later });
    }
    expect(read("usage.json").stop).toBe(capped ? undefined : later);
    expect(read(`${next.id}.json`)).toMatchObject({ requests: capped ? allowance : 0 });
  });
  // INF-11054: a provider failure was counted as the model's miss, and stopped every later case. The
  // case runs again on a fresh host while the sheet's rerun room holds it beside every unrun case;
  // a sheet whose ceilings leave no room for it stops as before.
  it.each([
    { room: "has room", reruns: 2, rerun: true },
    { room: "has no room", reruns: 0, rerun: false },
  ])(
    "runs a case again after a provider failure when the sheet $room",
    async ({ reruns, rerun }) => {
      const root = scratchDir("eval-claude-rerun-");
      const api = await startStubApi();
      closeProvider = api.close;
      const refusal = { type: "api_error", message: "The provider failed." };
      api.answer(({ n }, res) => {
        // The first request's stream fails, and so does the client's one unstreamed ask after it.
        if (n === 2) return writeAnthropicError(res, 400, refusal);
        beginAnthropicStream(res, 42, n);
        if (n === 1) {
          writeAnthropicEvent(res, "error", { type: "error", error: refusal });
          return res.end();
        }
        writeAnthropicText(res, 0, "The plan card is up.");
        finishAnthropicStream(res, "end_turn", 7);
      });
      const opts = options(root, "claude");
      const next = { ...plannerCase, id: `${plannerCase.id}-next` };
      const deps = {
        module: { ...plannerEvaluation, cases: [plannerCase, next], providerReruns: reruns },
        registryHash: () => "unchanged-disposable-registry",
        scratch: () => scratchDir("eval-case-"),
        crewClient: () => true,
        crewFolder: disposableClaudeFolder(root),
        factory: boxedClaudeFactory(root, Number(new URL(api.url).port)),
      };
      const dry = await runEvaluation(opts, deps);
      const result = await runEvaluation(
        { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
        deps,
      );
      const read = (file: string) => JSON.parse(readFileSync(join(opts.out, file), "utf8"));
      const failed = rerun ? `${plannerCase.id}.provider-failure-1.json` : `${plannerCase.id}.json`;
      expect(read(failed)).toMatchObject({
        ending: "bounded",
        reason: "provider failure",
        requests: 1,
      });
      expect(result.responses![plannerCase.id]!.endedNormally).toBe(rerun);
      expect(read("usage.json").stop).toBe(rerun ? undefined : "provider failure");
      expect(read(`${next.id}.json`)).toMatchObject({ requests: rerun ? 1 : 0 });
    },
  );
});

it.each(
  (["pi", "claude"] as const).flatMap((backend) => [
    ...approvalCases.map((test) => ({ backend, test, caseId: test.id, reject: false })),
    { backend, test: approvalCases[0]!, caseId: "provider-503", reject: true },
  ]),
)(
  "writes $caseId evidence through the $backend production session on local mocks",
  async ({ backend, test, reject }) => {
    const root = scratchDir("eval-full-");
    const api = await startMockProvider();
    closeProvider = api.close;
    let rejectedRequests = 0;
    const refused = reject
      ? createServer((_req, res) => {
          if (
            _req.method === "POST" &&
            /\/(?:chat\/completions|messages)(?:\?|$)/.test(_req.url ?? "")
          )
            rejectedRequests++;
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: { message: "Disposable provider failure", type: "api_error" },
            }),
          );
        })
      : undefined;
    if (refused) await new Promise<void>((resolve) => refused.listen(0, "127.0.0.1", resolve));
    const port = refused ? (refused.address() as import("node:net").AddressInfo).port : api.port;
    closeProvider = async () => {
      await api.close();
      if (refused) await new Promise<void>((resolve) => refused.close(() => resolve()));
    };
    const opts = options(root, backend);
    const modelPath = join(root, "models.json");
    writeFileSync(modelPath, mockModelsJson(port));
    if (backend === "pi") disposablePiAccounts(opts, port);
    const deps = {
      module: { ...approvalEvaluation, cases: [test] },
      scratch: () => scratchDir("eval-case-"),
      registryHash: backend === "claude" ? () => "unchanged-disposable-registry" : undefined,
      factory: backend === "pi" ? undefined : boxedClaudeFactory(root, port),
      // The run stands in for one started from a Claude crewmate's shell.
      crewClient: () => true,
      crewFolder: disposableClaudeFolder(root),
    };
    const dry = await runEvaluation(opts, deps);
    const result = await runEvaluation(
      { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
      deps,
    );
    expect(Object.keys(result.responses!)).toEqual([test.id]);
    if (reject) {
      // One request per attempt, with no client retry: the case and its two provider reruns.
      expect(rejectedRequests).toBe(1 + result.sheet.limits.providerReruns);
      expect(Object.values(result.responses!).every((run) => !run.endedNormally)).toBe(true);
      expect(result.sheet.limits.retries).toBe(0);
      // A failed turn the runner did not cut is still the provider's. The Claude client reports
      // no request start before a 503, so its case reads "no observed model request" instead.
      const reason = backend === "pi" ? "provider failure" : "no observed model request";
      const record = JSON.parse(readFileSync(join(opts.out, `${test.id}.json`), "utf8"));
      expect(record.reason).toBe(reason);
      expect(existsSync(join(opts.out, `${test.id}.provider-failure-2.json`))).toBe(true);
      expect(JSON.parse(readFileSync(join(opts.out, "usage.json"), "utf8")).stop).toBe(reason);
      return;
    }
    expect(Object.values(result.responses!).every((run) => run.endedNormally)).toBe(true);
    expect(api.requests()).toBeGreaterThanOrEqual(1);
    {
      const record = JSON.parse(readFileSync(join(opts.out, `${test.id}.json`), "utf8"));
      expect(record.ending).toBe("normal");
      expect(record.requests).toBeGreaterThan(0);
      expect(record.native.length).toBeGreaterThan(0);
      expect(record.servedModel.id).toBe("mock-1");
      expect(record.requestedModel).toBe(opts.roles[test.role].model);
      // The evidence keeps the user turn the model read, ordinary words such as task-card included.
      expect(hash(record.userTurn)).toBe(record.turnSha);
    }
    // The planted sign-ins never reach evidence, and no string a reviewer reads is credential-shaped.
    const planted = [
      JSON.parse(mockModelsJson(port)).providers["fm-mock"].apiKey as string,
      MOCK_CLAUDE_OAUTH_TOKEN,
    ];
    for (const file of readdirSync(opts.out)) {
      const text = readFileSync(join(opts.out, file), "utf8");
      for (const secret of planted) expect(text).not.toContain(secret);
      for (const value of strings(JSON.parse(text))) expect(value).not.toMatch(credentialShaped);
    }
    expect(JSON.parse(readFileSync(join(opts.out, "registry-check.json"), "utf8")).unchanged).toBe(
      true,
    );
    expect(
      Object.values(result.responses!).every((run) => !run.review.fullAcceptedSpecPreserved),
    ).toBe(true);
    if (process.env.INFINITARY_EVAL_PROOF_DIR) {
      const proof = join(process.env.INFINITARY_EVAL_PROOF_DIR, backend, test.id);
      mkdirSync(proof, { recursive: true });
      cpSync(opts.out, proof, { recursive: true });
    }
    await expect(
      runEvaluation(
        { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
        deps,
      ),
    ).rejects.toThrow("already used");
  },
);
