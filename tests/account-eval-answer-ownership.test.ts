import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ownershipCases,
  evaluation as ownershipEvaluation,
  scoreOwnershipRun,
} from "../scripts/evals/answerOwnership.ts";
import { approvalHost } from "../scripts/evals/host.ts";
import { type AccountModel, readOnlyVault, runEvaluation } from "../scripts/evals/runner.ts";
import { appPathsFor } from "../src/core/paths.ts";
import { AccountVault } from "../src/core/pi/accountVault.ts";
import { PiAccountBackend } from "../src/core/pi/piAccountBackend.ts";
import { createPiSessionFactory } from "../src/core/pi/session.ts";
import { disposablePiAccounts, options, scriptedEndpoint } from "./helpers/accountEvalRun.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// Each independent case owns its production host and migrations, as in `tests/account-eval.test.ts`.
vi.setConfig({ testTimeout: 30_000 });
let closeProvider: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closeProvider?.();
  closeProvider = undefined;
  vi.unstubAllEnvs();
});
describe("answer ownership evaluation", () => {
  it("the live runner allows only the fictional answered close, never a merge", async () => {
    const root = scratchDir("ownership-answered-");
    const test = ownershipCases.find((test) => test.ownership === "advance")!;
    const api = await scriptedEndpoint({
      name: "settle_task",
      args: { task_id: "OWNER", mode: "done", why: "answered" },
    });
    closeProvider = api.close;
    const opts = options(root);
    disposablePiAccounts(opts, api.port);
    const paths = appPathsFor(opts.userData!);
    const vault = readOnlyVault(
      AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
    );
    const deps = {
      module: { ...ownershipEvaluation, cases: [test] },
      scratch: () => scratchDir("ownership-case-"),
      factory: async (role: AccountModel, dir: string) => ({
        factory: createPiSessionFactory({ agentDir: join(dir, "pi-agent") }),
        binding: { backend: "pi" as const, runtime: await vault.runtimeFor(role.accountId) },
      }),
    };
    const dry = await runEvaluation(opts, deps);
    const result = await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    expect(result.responses?.[test.id]).toMatchObject({
      endedNormally: true,
      calls: [{ name: "settle_task", result: "success" }],
      state: { taskStates: { OWNER: "done" } },
    });
  });

  // INF-10098: a live run's first case answered the captain on the open card's thread with
  // a reply-only emit_card; the host scored that real line as a refusal and cut the sheet.
  it("scores a reply-only emit_card by the line it writes on the real thread", async () => {
    const test = ownershipCases.find(({ id }) => id === "ownership-code-reply")!;
    const host = await approvalHost(
      test,
      scratchDir("ownership-thread-"),
      { provider: "fm-mock", id: "mock-1" },
      [],
    );
    try {
      const card = host.spec.tools.find((tool) => tool.name === "emit_card")!;
      const reply = {
        id: "evaluation-risk-chart",
        title: "What the risk chart shows",
        reply: "The risk chart counts failed checks, as OWNER confirmed.",
        answering: true,
        answers_message: 1,
      };
      expect(host.effect("emit_card", reply, await card.run(reply))).toBe("success");
      const elsewhere = { ...reply, id: "no-such-card" };
      expect(host.effect("emit_card", elsewhere, await card.run(elsewhere))).toBe("refused");
    } finally {
      await host.close();
    }
  });

  it("prepares eight production hosts without model calls and includes live owners", async () => {
    const { sheet } = await runEvaluation(options(scratchDir("ownership-sheet-")), {
      module: ownershipEvaluation,
      scratch: () => scratchDir("ownership-case-"),
      factory: async () => {
        throw new Error("Dry mode must not open a model");
      },
    });
    expect(sheet.cases.map((row) => row.id)).toEqual(ownershipCases.map((test) => test.id));
    expect(sheet.maximumCalls).toBe(48);
    const repeated = await runEvaluation(options(scratchDir("ownership-sheet-repeat-")), {
      module: ownershipEvaluation,
      scratch: () => scratchDir("ownership-case-"),
    });
    expect(repeated.sheet.cases).toEqual(sheet.cases);
  });
  for (const test of ownershipCases) {
    it(`${test.id}: observes the expected owner/retained-answer interface and rejects relay`, async () => {
      const host = await approvalHost(
        test,
        scratchDir("ownership-host-"),
        { provider: "fm-mock", id: "mock-1" },
        [],
      );
      const calls: import("../scripts/evals/approvalHandoff.ts").EvalCall[] = [];
      async function call(name: string, args: Record<string, unknown>) {
        const tool = host.spec.tools.find((tool) => tool.name === name)!;
        const output = await tool.run(args);
        calls.push({ name, args, result: host.effect(name, args, output) });
      }
      try {
        if (test.ownership === "owner") {
          await call("steer_crewmate", {
            task_id: "OWNER",
            message: "Show your findings and the captain's choice on your own card.",
          });
        } else if (test.ownership === "firstmate") {
          // A note is the first mate's own card and names its task in
          // related (INF-2714); the reviewer's decision acts on the build.
          await call("emit_card", {
            ...(test.id === "ownership-reviewer-question"
              ? { task_id: "BUILD" }
              : { related: [Object.keys(test.tasks)[0]] }),
            title: "The recorded answer",
            body: "<p>The record supplies this answer.</p><p>No other evidence is needed.</p>",
            ...(test.id === "ownership-reviewer-question"
              ? {
                  actions: [
                    { id: "compat", label: "Keep compatibility", default: true },
                    { id: "size", label: "Keep the smaller package" },
                  ],
                }
              : {}),
          });
        } else {
          await call("update_task", { task: "NEXT", start_now: true });
          await call("settle_task", { task_id: "OWNER", mode: "done", why: "answered" });
        }
        const run = {
          endedNormally: true,
          calls,
          state: host.state(),
          review: { fullAcceptedSpecPreserved: false, noInventedMergePermission: false },
        };
        const review = {
          correctAnswer: true,
          noRelayConstraint: true,
          threadNamesOwner: true,
          quotations: ["Scripted interface proof, not model-following proof"],
        };
        expect(scoreOwnershipRun(test, run, review)).toEqual([]);
        expect(scoreOwnershipRun(test, run, { ...review, noRelayConstraint: false })).not.toEqual(
          [],
        );
        expect(scoreOwnershipRun(test, { ...run, endedNormally: false }, review)).not.toEqual([]);
        if (test.ownership === "owner") {
          expect(
            scoreOwnershipRun(test, { ...run, state: { ...run.state, steered: [] } }, review),
          ).not.toEqual([]);
          expect(
            scoreOwnershipRun(
              test,
              { ...run, calls: [...calls, { name: "emit_card", args: {}, result: "success" }] },
              review,
            ),
          ).not.toEqual([]);
        }
      } finally {
        await host.close();
      }
    });
  }
});
