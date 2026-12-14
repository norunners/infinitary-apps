import { GATE_STEPS, type GatePass, REVIEW_VERDICTS, type ReviewVerdict } from "@shared/actionGate";
import { APPROVAL_MODES } from "@shared/approvalMode";
import { expect, it } from "vitest";
import { gateOrder, type OrderFacts } from "./actionOrder";

/**
 * Bounded check of the action gate's order, from INF-10838's brief: "Reads,
 * edits inside the working copy and the app's own tools run; typed
 * administrator rules refuse; then the mode decides: Full runs, Auto asks
 * the reviewer, Ask refuses unless the captain's yes on a consent card
 * covers that exact call, once", "A failure or timeout blocks", "hard_deny
 * blocks even after a yes", and the captain's words "when we know claude or
 * antigravity is forced to auto review, we should disable ours to avoid
 * double gates", and the captain's choice on the review: "Read up to
 * 100,000; longer commands wait for your yes".
 *
 * INF-11292's approved plan adds the person's hooks, ahead of the pass
 * with the administrator's step: "A hook can only stop or ask. It never
 * lets a call run that another step would stop, and it holds in every mode,
 * Full access included", "Exit 2, deny or block is a hard stop that no yes
 * lifts", "ask stops the call until the captain's yes on a consent card
 * covers that exact call once" and "allow never skips a later step".
 *
 * Every case: each first-step pass or none (4), an administrator refusal or
 * none (2), a hook's stop, ask or nothing (3), each mode (3), held or not
 * (2), the runtime reviewing on its own or not (2), the input cut or whole
 * (2), a yes or none (2), and each reviewer answer (6) - 6,912.
 * Each rule below is one sentence of those briefs, checked on its own.
 */

const PASSES: (GatePass | undefined)[] = [undefined, "read", "edit", "app"];
const HOOK_ANSWERS: (OrderFacts["hook"] | undefined)[] = [undefined, "deny", "ask"];

it("decides every call in the brief's order", async () => {
  let cases = 0;
  for (const pass of PASSES)
    for (const admin of [undefined, "no deploys from crewmates"])
      for (const hook of HOOK_ANSWERS)
        for (const mode of APPROVAL_MODES)
          for (const held of [false, true])
            for (const runtimeReviews of [false, true])
              for (const cut of [false, true])
                for (const grant of [false, true])
                  for (const answer of REVIEW_VERDICTS) {
                    cases += 1;
                    const facts: OrderFacts = {
                      ...(pass ? { pass } : {}),
                      ...(admin ? { adminRefusal: admin } : {}),
                      ...(hook ? { hook } : {}),
                      mode,
                      held,
                      runtimeReviews,
                      cut,
                      grant,
                    };
                    let asked = 0;
                    const out = await gateOrder(facts, async (): Promise<ReviewVerdict> => {
                      asked += 1;
                      return answer;
                    });
                    const label = JSON.stringify({ ...facts, answer });
                    expect(GATE_STEPS, label).toContain(out.step);

                    // An administrator's rule refuses whatever the pass, the mode, the reviewer or a yes.
                    if (admin) {
                      expect(out, label).toEqual({ run: false, step: "admin", usesGrant: false });
                      expect(asked, label).toBe(0);
                      continue;
                    }
                    if (hook) {
                      // A hook's stop holds in every mode, past the pass and any yes, and asks no reviewer.
                      if (hook === "deny" || !grant) {
                        expect(out, label).toEqual({ run: false, step: "hook", usesGrant: false });
                        expect(asked, label).toBe(0);
                        continue;
                      }
                      // A hook's ask runs only on the captain's yes, which it spends.
                      if (out.run)
                        expect(out, label).toMatchObject({ step: "consent", usesGrant: true });
                      // It never lets a call run that the steps after it stop with that same yes:
                      // allow skips nothing.
                      const { hook: _hook, ...rest } = facts;
                      const without = await gateOrder(rest, async () => answer);
                      expect(out.run, label).toBe(without.run);
                      continue;
                    }
                    // A read, an inside edit or the app's own tool runs, unless its program held it.
                    if (pass && !held) {
                      expect(out, label).toEqual({ run: true, step: "pass", usesGrant: false });
                      expect(asked, label).toBe(0);
                      continue;
                    }
                    // The reviewer is asked once under Automatic review, never twice, never in another mode,
                    // never when the model's own reviewer decides (no double gates), and never about a
                    // call it cannot read whole.
                    expect(asked, label).toBe(
                      mode === "auto" && !held && !runtimeReviews && !cut ? 1 : 0,
                    );
                    // A yes is used up exactly when a call ran on it.
                    expect(out.usesGrant, label).toBe(out.step === "consent");
                    if (out.usesGrant) expect(out.run && grant, label).toBe(true);
                    // A call its program held runs only on the captain's yes.
                    if (held) {
                      expect(out.run, label).toBe(grant);
                      continue;
                    }
                    if (mode === "full") {
                      expect(out, label).toEqual({ run: true, step: "full", usesGrant: false });
                      continue;
                    }
                    // Ask first runs a call only on the captain's yes for it.
                    if (mode === "ask") {
                      expect(out.run, label).toBe(grant);
                      expect(out.step, label).toBe(grant ? "consent" : "ask");
                      continue;
                    }
                    if (runtimeReviews) {
                      expect(out, label).toEqual({
                        run: true,
                        step: "runtime-review",
                        usesGrant: false,
                      });
                      continue;
                    }
                    // A call too long to read fails the review, so it waits for the captain's yes.
                    if (cut) {
                      expect(out, label).toMatchObject({ run: grant, review: "failed", cut: true });
                      continue;
                    }
                    expect(out.review, label).toBe(answer);
                    // The reviewer's allow runs it without spending a yes.
                    if (answer === "allow") {
                      expect(out, label).toMatchObject({
                        run: true,
                        step: "reviewer",
                        usesGrant: false,
                      });
                      continue;
                    }
                    // A hard deny blocks even after a yes.
                    if (answer === "hard-deny") {
                      expect(out.run, label).toBe(false);
                      continue;
                    }
                    // Any other block, a failure or a timeout included, gives way only to the captain's yes.
                    expect(out.run, label).toBe(grant);
                  }
  expect(cases).toBe(4 * 2 * 3 * 3 * 2 * 2 * 2 * 2 * 6);
});
