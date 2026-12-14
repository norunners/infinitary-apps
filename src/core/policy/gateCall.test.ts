import { GATE_STEPS, type GateAction, type GateStep, type GateVerdict } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import { describe, expect, it } from "vitest";
import { gateAction } from "./actionKinds";
import { actionKey } from "./actionOrder";
import { gateCall } from "./gateCall";

/**
 * A runtime's entry point (INF-10838's brief: "A failure or timeout
 * blocks"): a call it cannot pass on its own runs only on the home's
 * verdict for that same call.
 */

const CURL = gateAction("pi", "bash", { command: "curl https://example.com" }, undefined);
const ran = (action: GateAction): GateVerdict => ({
  run: true,
  step: "reviewer",
  key: actionKey(action),
});

describe("gateCall", () => {
  it("runs a pass and Full access here without asking the home", async () => {
    const ask = async (): Promise<GateVerdict> => {
      throw new Error("asked");
    };
    const read = gateAction("pi", "read", { path: "a" }, "read");
    expect(await gateCall({ mode: "ask" }, ask, read)).toMatchObject({ run: true, step: "pass" });
    expect(await gateCall(undefined, ask, CURL)).toMatchObject({ run: true, step: "full" });
  });

  it("asks the home under Full access for a call its program held", async () => {
    const held = { ...CURL, held: true as const };
    expect(await gateCall({ mode: "full" }, undefined, held)).toMatchObject({
      run: false,
      step: "held",
    });
  });

  it("runs on the home's verdict for the same call", async () => {
    expect(await gateCall({ mode: "auto" }, async (a) => ran(a), CURL)).toMatchObject({
      run: true,
    });
  });

  it("blocks with no home, a failed ask, or a verdict for another call", async () => {
    expect(await gateCall({ mode: "auto" }, undefined, CURL)).toMatchObject({
      run: false,
      review: "failed",
    });
    const failing = async (): Promise<GateVerdict> => {
      throw new Error("timeout");
    };
    expect(await gateCall({ mode: "ask" }, failing, CURL)).toMatchObject({
      run: false,
      step: "ask",
    });
    const other = gateAction("pi", "bash", { command: "ls" }, undefined);
    expect(await gateCall({ mode: "auto" }, async () => ran(other), CURL)).toMatchObject({
      run: false,
    });
  });

  it("hands the home the approval the call is held under here", async () => {
    const seen: (CrewApproval | undefined)[] = [];
    await gateCall(
      { mode: "ask" },
      async (a, _signal, approval) => {
        seen.push(approval);
        return ran(a);
      },
      CURL,
    );
    expect(seen).toEqual([{ mode: "ask" }]);
  });
});

/**
 * The rule (docs/managed-policy.md, "A session's own computer"): a call runs
 * on a computer only by a step its own mode allows, whatever the home
 * answered. Every local mode against every step the home may answer, run
 * or not: under Ask first only the first-step pass and the captain's yes
 * run; under Automatic review also the reviewer and the model's own review;
 * under Full access also Full access itself.
 */
describe("gateCall over every local mode and home answer", () => {
  const RUNS: Record<CrewApproval["mode"], readonly GateStep[]> = {
    ask: ["pass", "consent"],
    auto: ["pass", "consent", "reviewer", "runtime-review"],
    full: ["pass", "consent", "full"],
  };
  const held = { ...CURL, held: true as const };
  it("runs a home answer only by a step the local mode allows", async () => {
    let cases = 0;
    for (const mode of ["full", "auto", "ask"] as const)
      for (const step of GATE_STEPS)
        for (const run of [true, false]) {
          // Under Full access only a held call reaches the home.
          const action = mode === "full" ? held : CURL;
          const answer = async (a: GateAction): Promise<GateVerdict> => ({
            run,
            step,
            key: actionKey(a),
          });
          const verdict = await gateCall({ mode }, answer, action);
          expect(verdict.run, JSON.stringify({ mode, step, run })).toBe(
            run && RUNS[mode].includes(step),
          );
          cases++;
        }
    expect(cases).toBe(3 * GATE_STEPS.length * 2);
  });
});

/**
 * INF-11292's approved plan, part personal-hooks: a hook's stop "holds in
 * every mode, Full access included", and the computer that ran the hook
 * holds it whatever the home answers.
 */
describe("a call a hook stopped or held", () => {
  const hook = (answer: "deny" | "ask") => ({ answer, name: "guard.sh", words: "no" });

  it("never takes the pass or Full access shortcut, and stops with no home", async () => {
    const read = { ...gateAction("pi", "read", { path: "a" }, "read"), hook: hook("deny") };
    expect(await gateCall({ mode: "full" }, undefined, read)).toMatchObject({
      run: false,
      step: "hook",
    });
  });

  it("holds a deny whatever the home answers", async () => {
    const denied = { ...CURL, hook: hook("deny") };
    expect(await gateCall({ mode: "full" }, async (a) => ran(a), denied)).toMatchObject({
      run: false,
      step: "hook",
    });
  });

  it("runs an ask only on the yes the home spent for it", async () => {
    const asked = { ...CURL, hook: hook("ask") };
    expect(await gateCall({ mode: "full" }, async (a) => ran(a), asked)).toMatchObject({
      run: false,
    });
    const consent = async (a: GateAction): Promise<GateVerdict> => ({
      run: true,
      step: "consent",
      key: actionKey(a),
    });
    expect(await gateCall({ mode: "full" }, consent, asked)).toMatchObject({ run: true });
  });
});
