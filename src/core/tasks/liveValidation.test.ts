import { createHash } from "node:crypto";
import {
  acceptedValidation,
  checkApproval,
  type KeptValidationInput,
  type LiveValidation,
  observationEvidence,
  proofAwaitingReader,
  proofReadHold,
  runWithCarried,
  type ValidationScenario,
} from "@shared/liveValidation";
import { liveValidationSummary } from "@shared/liveValidationSummary";
import { presentationValidation } from "@shared/presentationValidation";
import { describe, expect, it } from "vitest";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { pipelineAttestationSection } from "../forge/pipelineAttestation";
import { presentationMarkdownText } from "../forge/presentationText";
import { validationCard, validationMarkdown } from "../forge/presentationValidation";
import {
  decideValidation,
  recordValidation,
  retiredCheckAsks,
  validationCodeClearance,
} from "./liveValidation";

// INF-125's accepted plan: proof is exact-version, while a captain's exception covers the unchanged gap.
const head = "a".repeat(40);
const later = "b".repeat(40);
const scenario: ValidationScenario = {
  id: "keyboard-close",
  source: "Keep card controls reachable from the keyboard.",
  importance: "required",
  action: "Press the focused Close button with Enter.",
  expected: "The card closes and focus returns to the message box.",
  adverse: "A frame must not activate the merge control.",
  environment: "Hermetic Electron app with a throwaway HOME.",
  signal: "The card is absent and the message box owns focus.",
  boundary: "Electron window and sandboxed card frame",
};
const ctx = { head, deviceId: null, at: 1 };
const plan = () =>
  recordValidation(
    undefined,
    {
      kind: "plan",
      previousRevision: 0,
      reason: "The captain asked for keyboard access.",
      scenarios: [scenario],
    },
    ctx,
  );
const run = (state: LiveValidation, version = head, gap = false, id = "run-1") =>
  recordValidation(
    state,
    {
      kind: "run",
      id,
      head: version,
      scenarioRevision: state.scenarioRevision,
      completion: "complete",
      verdict: gap ? "inconclusive" : "go",
      reason: gap
        ? "The actual target cannot be reached."
        : "The actual app completed the keyboard action.",
      observations: [
        {
          scenario: scenario.id,
          result: gap ? "untested" : "pass",
          live: !gap,
          actual: gap
            ? "The device was unavailable."
            : "The card disappeared and the message box took focus.",
          evidence: gap ? [] : ["recording"],
          standIns: [],
          unproven: gap ? ["Device keyboard input"] : [],
          attempted: gap ? ["The isolated simulator cannot exercise the device input."] : [],
          ...(gap
            ? { missingCapability: "Actual target device", reason: "No device is connected." }
            : {}),
        },
      ],
      evidence: gap
        ? []
        : [
            {
              id: "recording",
              description: "The keyboard action and focus recovery",
              file: "builder-proof.mp4",
              digest: "c".repeat(64),
              bytes: 1024,
            },
          ],
    },
    { ...ctx, head: version },
  );
const review = (
  state: LiveValidation,
  version = head,
  overrides: Partial<Extract<KeptValidationInput, { kind: "review" }>> = {},
) =>
  recordValidation(
    state,
    {
      kind: "review",
      head: version,
      revision: state.runs.at(-1)?.revision ?? 0,
      code: "clear",
      coverage: "complete",
      coverageReason: "The scenarios cover the captain's requested result.",
      effects: state.permissions
        .filter((p) => p.request.kind === "effect")
        .map((p) => p.request.id),
      omitted: [],
      verdict: state.runs.at(-1)?.verdict ?? "inconclusive",
      reason: "Read the complete change and the kept proof.",
      ...overrides,
    },
    {
      ...ctx,
      head: version,
      reviewer: "reviewer",
      assignment: {
        head: version,
        revision: state.runs.at(-1)?.revision ?? 0,
        scenarioRevision: state.scenarioRevision,
        effects: state.permissions.map((p) => p.request.id),
      },
    },
  );
function askGap(state: LiveValidation, id = "no-device") {
  return recordValidation(
    state,
    {
      kind: "request",
      request: {
        kind: "gap",
        id,
        head,
        scenario: scenario.id,
        missingCapability: "Actual target device",
        reason: "No device is connected.",
        alternatives: [
          { attempted: "Hermetic simulator", result: "Cannot demonstrate actual target input." },
        ],
        remedies: ["Connect a disposable test device."],
      },
    },
    ctx,
  );
}
function approve(state: LiveValidation, request: string) {
  const bound = recordValidation(
    state,
    { kind: "decision", request, card: "ask", action: "accept" },
    { ...ctx, decision: { offer: "shown-offer" } },
  );
  return decideValidation(bound, {
    card: "ask",
    offer: "shown-offer",
    action: "accept",
    label: "Accept this specific gap",
    head,
    at: 3,
  });
}

describe("Careful's accepted live-validation contract", () => {
  it("INF-125: code clearance cannot survive new evidence or an unreviewed scenario revision", () => {
    const cleared = review(plan());
    expect(validationCodeClearance(cleared, head)?.code).toBe("clear");
    const observed = run(cleared);
    expect(validationCodeClearance(observed, head)).toBeUndefined();
    const reread = review(observed);
    expect(validationCodeClearance(reread, head)?.code).toBe("clear");
    const changed = recordValidation(
      reread,
      {
        kind: "plan",
        previousRevision: reread.scenarioRevision,
        reason: "The captain also asks to check recovery.",
        scenarios: [{ ...scenario, adverse: "Recover focus after cancelling the action." }],
      },
      ctx,
    );
    expect(validationCodeClearance(changed, head)).toBeUndefined();
  });

  it("holds missing proof, omitted coverage, a new version and new evidence until the exact pair is reviewed", () => {
    const planned = plan();
    expect(acceptedValidation(planned, head).ready).toBe(false);
    const observed = run(planned);
    expect(acceptedValidation(observed, head).ready).toBe(false);
    const omitted = review(observed, head, {
      coverage: "missing",
      omitted: ["The captain also requested frame isolation."],
    });
    expect(acceptedValidation(omitted, head).ready).toBe(false);
    const accepted = review(omitted);
    expect(acceptedValidation(accepted, head)).toMatchObject({
      ready: true,
      label: "Demonstrated for this version",
    });
    expect(acceptedValidation(accepted, later).ready).toBe(false);
    const newEvidence = run(accepted, head, false, "run-2");
    expect(acceptedValidation(newEvidence, head).ready).toBe(false);
    expect(acceptedValidation(review(newEvidence), head).ready).toBe(true);
    expect(run(newEvidence, head, false, "run-2").runs).toHaveLength(2);
  });

  // INF-3717 piece 1: a refusal names the one part of acceptance missing
  // and who supplies it, so a crewmate stops preparing the story again.
  it("names which part of acceptance is missing and who supplies it", () => {
    const missing = (state: LiveValidation) => acceptedValidation(state, head).missing;
    const planned = plan();
    expect(missing(planned)).toBe(
      "No live validation run is recorded; the crewmate runs the current scenarios and records the run.",
    );
    const observed = run(planned);
    expect(missing(observed)).toBe(
      "No independent review of run 1 at this version is recorded; the reviewer supplies it once your report of the run reaches it: the host returns that report to your open review, and the first mate starts a review when none is open.",
    );
    expect(acceptedValidation(observed, later).missing).toContain(
      "The latest run is at another version",
    );
    const finding = {
      id: "f1",
      severity: "error",
      text: "Focus is lost.",
      action: "auto-fix",
    } as const;
    expect(missing(review(observed, head, { code: "findings", findings: [finding] }))).toContain(
      "did not clear the code (code: findings); the crewmate answers its findings",
    );
    expect(
      missing(review(observed, head, { coverage: "missing", omitted: ["Frame isolation."] })),
    ).toContain("found coverage incomplete (omitted: Frame isolation.)");
    // INF-3472's stall: the proof read said go while the run said otherwise.
    const differs = review(observed);
    differs.reviews = differs.reviews.map((item) => ({ ...item, verdict: "inconclusive" }));
    expect(missing(differs)).toBe(
      "The review's verdict (inconclusive) differs from the run's (go); the reviewer re-reads the run and records the verdict it supports, or the crewmate runs the scenarios again.",
    );
    expect(acceptedValidation(review(observed), head)).not.toHaveProperty("missing");
  });

  // INF-1824 (the captain's answer to its question 5): an accepted gap ends
  // only when that check runs and fails, or leaves the list of checks.
  it("keeps captain permission separate and carries an accepted gap through rewording, later versions and restart", () => {
    const missing = review(askGap(run(plan(), head, true)));
    expect(acceptedValidation(missing, head).ready).toBe(false);
    const permitted = approve(missing, "no-device");
    expect(acceptedValidation(permitted, head)).toMatchObject({
      ready: true,
      label: "Proceeding without live proof",
    });
    expect(() => askGap(permitted, "no-device-again")).toThrow("stays accepted");
    const restarted = JSON.parse(JSON.stringify(permitted)) as LiveValidation;
    const next = review(run(restarted, later, true, "run-2"), later);
    expect(acceptedValidation(next, later).label).toBe("Proceeding without live proof");
    expect(next.runs.at(-1)?.observations[0]?.result).toBe("untested");
    const reworded = recordValidation(
      next,
      {
        kind: "plan",
        previousRevision: next.scenarioRevision,
        reason: "The same check, described more briefly.",
        scenarios: [{ ...scenario, boundary: "The actual device keyboard" }],
      },
      { ...ctx, head: later },
    );
    expect(reworded.permissions[0]?.state).toBe("approved");
    const rewordedRun = review(run(reworded, later, true, "run-3"), later);
    expect(acceptedValidation(rewordedRun, later).ready).toBe(true);
    const newReason = structuredClone(next);
    newReason.runs.at(-1)!.observations[0]!.reason = "The connected device refused access.";
    expect(acceptedValidation(newReason, later).ready).toBe(true);
    const reached = review(run(next, later, false, "device-returned"), later);
    expect(reached.permissions[0]?.state).toBe("approved");
    expect(acceptedValidation(reached, later).label).toBe("Demonstrated for this version");
    const failed = structuredClone(next);
    const {
      revision: _r,
      at: _a,
      deviceId: _d,
      ...input
    } = run(next, later, false, "x").runs.at(-1)!;
    const failedRun = recordValidation(
      failed,
      {
        ...input,
        id: "device-failed",
        verdict: "no-go",
        observations: [{ ...input.observations[0]!, result: "fail", live: true }],
      },
      { ...ctx, head: later },
    );
    expect(failedRun.permissions[0]?.state).toBe("expired");
    const removed = recordValidation(
      next,
      {
        kind: "plan",
        previousRevision: next.scenarioRevision,
        reason: "The captain dropped this check.",
        scenarios: [{ ...scenario, id: "another-check" }],
      },
      { ...ctx, head: later },
    );
    expect(removed.permissions[0]?.state).toBe("expired");
  });

  // INF-3664: on INF-3617 a reviewer re-read a run whose only gap the
  // captain had accepted and recorded go; acceptance needs the run's and the
  // review's verdicts to match, so the change stalled before its merge card.
  it("INF-3664: a review records only a verdict its run can carry, so an accepted gap's proof read stays inconclusive", () => {
    const permitted = approve(askGap(run(plan(), head, true)), "no-device");
    expect(() => review(permitted, head, { verdict: "go" })).toThrow(
      "Live validation refused: Go requires completed live proof for every required scenario, but this run lacks live proof for 1 required scenario: keyboard-close. Record verdict inconclusive until every required scenario has completed live proof. Run 1's own record rules out go, so a review of it cannot record it either; record the verdict that run can carry. The captain's accepted gap for keyboard-close leaves that proof missing, so the run and its review stay inconclusive; the host shows the gap as Proceeding without live proof.",
    );
    const read = review(permitted);
    expect(read.reviews.at(-1)?.verdict).toBe("inconclusive");
    expect(acceptedValidation(read, head)).toMatchObject({
      ready: true,
      label: "Proceeding without live proof",
    });
    // Before the captain answers, the refusal names no exception.
    const asked = askGap(run(plan(), head, true));
    expect(() => review(asked, head, { verdict: "go" })).toThrow(
      /^(?!.*accepted gap).*rules out go/,
    );
    const passed = run(plan());
    const { revision: _r, at: _a, deviceId: _d, ...input } = passed.runs[0]!;
    const failed = recordValidation(
      plan(),
      {
        ...input,
        verdict: "no-go",
        observations: [{ ...input.observations[0]!, result: "fail" }],
      },
      ctx,
    );
    expect(() => review(failed, head, { verdict: "inconclusive" })).toThrow(
      "An observed failure is no-go, never an exception or a pass. Run 1's own record rules out inconclusive",
    );
    expect(review(failed).reviews.at(-1)?.verdict).toBe("no-go");
    expect(() => review(passed, head, { verdict: "no-surface" })).toThrow(
      "No running surface contradicts an executed result.",
    );
    // A verdict the run could carry still records, so a reviewer who finds
    // the proof short says so and the builder runs it again.
    const short = review(passed, head, { verdict: "inconclusive" });
    expect(acceptedValidation(short, head).missing).toBe(
      "The review's verdict (inconclusive) differs from the run's (go); the reviewer re-reads the run and records the verdict it supports, or the crewmate runs the scenarios again.",
    );
    // The run is judged against the scenarios it ran, not a later plan's.
    const replanned = recordValidation(
      passed,
      {
        kind: "plan",
        previousRevision: passed.scenarioRevision,
        reason: "The captain also asks to check recovery.",
        scenarios: [scenario, { ...scenario, id: "focus-recovery" }],
      },
      ctx,
    );
    expect(review(replanned, head, { verdict: "go" }).reviews.at(-1)?.verdict).toBe("go");
  });

  // INF-3883: on INF-3771 the proof read cleared the code and matched the
  // run's inconclusive verdict, but recorded coverage missing with the
  // accepted gap's check omitted, so the merge card and the story's table
  // were refused and the builder was told to cover a gap it could not ask
  // about again.
  it("INF-3883: a proof read that lists only the accepted gap's check as omitted lets the change proceed", () => {
    const permitted = approve(askGap(run(plan(), head, true)), "no-device");
    const missing = {
      coverage: "missing",
      coverageReason: "The device check has no live run; the captain accepted that gap.",
      verdict: "inconclusive",
    } as const;
    expect(
      acceptedValidation(review(permitted, head, { ...missing, omitted: [scenario.id] }), head),
    ).toMatchObject({
      ready: true,
      label: "Proceeding without live proof",
    });
    // An omission the captain did not accept still sends the builder back.
    const unaccepted = review(permitted, head, {
      ...missing,
      omitted: [scenario.id, "focus-recovery"],
    });
    expect(acceptedValidation(unaccepted, head)).toMatchObject({ ready: false, by: "crewmate" });
    expect(acceptedValidation(unaccepted, head).missing).toContain(
      "(omitted: keyboard-close; focus-recovery)",
    );
    // Coverage missing with no omission named is the reviewer's own reason, never read.
    expect(
      acceptedValidation(review(permitted, head, { ...missing, omitted: [] }), head).ready,
    ).toBe(false);
    // Before the captain answers, the same omission still holds.
    const asked = askGap(run(plan(), head, true));
    expect(
      acceptedValidation(review(asked, head, { ...missing, omitted: [scenario.id] }), head).ready,
    ).toBe(false);
  });

  it("refuses fabricated go, missing observations and contradictory no-surface results", () => {
    const state = run(plan());
    const { revision: _revision, at: _at, deviceId: _device, ...input } = state.runs[0]!;
    expect(() => recordValidation(plan(), { ...input, observations: [] }, ctx)).toThrow(
      "every scenario",
    );
    expect(() => recordValidation(plan(), { ...input, verdict: "no-surface" }, ctx)).toThrow(
      "contradicts",
    );
    expect(() =>
      recordValidation(
        plan(),
        { ...input, observations: [{ ...input.observations[0]!, result: "fail" }] },
        ctx,
      ),
    ).toThrow("no-go");
    expect(() => recordValidation(plan(), { ...input, completion: "unknown" }, ctx)).toThrow(
      "completed live proof",
    );
    expect(() => recordValidation(plan(), { ...input, evidence: [] }, ctx)).toThrow("not kept");
    const unsupported = {
      ...input,
      observations: [{ ...input.observations[0]!, unproven: ["Actual device input"] }],
    };
    expect(() => recordValidation(plan(), unsupported, ctx)).toThrow("every required scenario");
  });

  it("accepts a reviewed no-surface reason without ever labelling it a live pass", () => {
    const planned = recordValidation(
      undefined,
      {
        kind: "plan",
        previousRevision: 0,
        reason: "The requested change is explanatory prose only.",
        scenarios: [],
      },
      ctx,
    );
    const observed = recordValidation(
      planned,
      {
        kind: "run",
        id: "prose",
        head,
        scenarioRevision: 1,
        completion: "complete",
        verdict: "no-surface",
        reason: "Only explanatory prose changed; there is nothing to run.",
        observations: [],
        evidence: [],
      },
      ctx,
    );
    expect(acceptedValidation(observed, head).ready).toBe(false);
    expect(acceptedValidation(review(observed), head)).toMatchObject({
      ready: true,
      label: "No running surface",
    });
  });

  it.each(["d:check-branch", "standing", "card-run-checks"])(
    "starts an exact reviewed effect once using %s without an offer",
    (allowance) => {
      const request = {
        kind: "effect" as const,
        id: "check-branch",
        head,
        scenario: scenario.id,
        action: "Push the temporary Windows check branch",
        destination: "The project’s temporary branch",
        audience: "Project collaborators",
        visibility: "others" as const,
        persistent: true,
        purpose: "Run the Windows checks",
        lastingEffects: "One short-lived branch",
        cleanup: "Delete the branch after checks",
        access: "Project branch write",
        preChange: false,
        prerequisitePublication: false,
      };
      const yes = {
        card: allowance,
        words: "Push the temporary Windows check branch without asking",
        at: 3,
        ...(allowance.startsWith("d:") ? { revision: 1 } : {}),
      };
      const allowed = { ...ctx, allowances: [yes] };
      const proposedInput = { kind: "request" as const, request: { ...request, allowance } };
      expect(() => recordValidation(plan(), proposedInput, ctx)).toThrow(
        "emit_card.validation_request",
      );
      const publication = { ...proposedInput.request, prerequisitePublication: true };
      expect(() =>
        recordValidation(plan(), { kind: "request", request: publication }, allowed),
      ).toThrow("Prerequisite publication needs its own approval");
      const { allowance: _allowance, ...cardOnly } = publication;
      const requestedPublication = recordValidation(
        plan(),
        { kind: "request", request: cardOnly },
        allowed,
      );
      expect(approve(review(requestedPublication), publication.id).permissions[0]?.state).toBe(
        "approved",
      );
      const proposed = recordValidation(plan(), proposedInput, allowed);
      const start = {
        kind: "effect-state" as const,
        request: request.id,
        state: "started" as const,
        evidence: "Push begins.",
      };
      expect(() => recordValidation(proposed, start, allowed)).toThrow("clear this exact action");
      const cleared = review(proposed);
      expect(() => recordValidation(cleared, start, ctx)).toThrow("emit_card.validation_request");
      const changed = {
        ...yes,
        at: yes.revision ? yes.at : yes.at + 1,
        ...(yes.revision ? { revision: 2 } : {}),
      };
      expect(() => recordValidation(cleared, start, { ...ctx, allowances: [changed] })).toThrow(
        "emit_card.validation_request",
      );
      const card = {
        kind: "decision" as const,
        card: "one-off",
        action: "yes",
        request: request.id,
      };
      expect(() =>
        recordValidation(cleared, card, { ...allowed, decision: { offer: "offer" } }),
      ).toThrow("without a card");
      expect(approve(cleared, request.id).permissions[0]?.state).toBe("approved");
      const started = recordValidation(cleared, start, allowed);
      expect(started.permissions[0]).toMatchObject({
        state: "started",
        yes: allowance,
        answer: { label: yes.words },
      });
      const summary = liveValidationSummary(started, head, false);
      const kind = allowance.startsWith("d:")
        ? "Your standing direction"
        : allowance === "standing"
          ? "Your standing reply"
          : "Your yes on a card";
      expect(validationCard(summary)).toContain(`${kind}: “${yes.words}” · 1 run`);
      expect(validationCard(summary)).not.toContain(`>${allowance} ·`);
      expect(validationMarkdown(summary)).not.toContain(yes.words);
      expect(started.permissions[0]?.decision).toBeUndefined();
      const unknown = recordValidation(started, { ...start, state: "unknown" }, allowed);
      expect(() => recordValidation(unknown, start, allowed)).toThrow("once");
      expect(() =>
        recordValidation(
          unknown,
          { ...proposedInput, request: { ...proposedInput.request, id: "another-id" } },
          allowed,
        ),
      ).toThrow("earlier identical write");
    },
  );

  it("asks about each persistent effect after exact code clearance and never repeats an unknown outcome", () => {
    const request = {
      kind: "effect" as const,
      id: "shared-record",
      head,
      forgeWrite: {
        host: "github.com",
        method: "POST" as const,
        path: "/repos/octo/meter/issues/1/comments",
        bodyDigest: createHash("sha256")
          .update(JSON.stringify({ body: "Keyboard validation record" }))
          .digest("hex"),
      },
      scenario: scenario.id,
      action: "Create one keyboard test record",
      destination: "Disposable shared staging project",
      audience: "Project collaborators",
      visibility: "others" as const,
      persistent: true,
      purpose: "Check the real service boundary",
      lastingEffects: "One shared record and its audit entry",
      cleanup: "Delete the record after reading the result; the audit remains",
      access: "Disposable test account",
      preChange: false,
      prerequisitePublication: false,
    };
    const proposed = recordValidation(plan(), { kind: "request", request }, ctx);
    expect(() => approve(proposed, request.id)).toThrow("reviewer must clear");
    const cleared = review(proposed);
    const granted = approve(cleared, request.id);
    const started = recordValidation(
      granted,
      {
        kind: "effect-state",
        request: request.id,
        state: "started",
        evidence: "Begin the one approved action.",
      },
      ctx,
    );
    const unknown = recordValidation(
      started,
      {
        kind: "effect-state",
        request: request.id,
        state: "unknown",
        evidence: "The service disconnected without a receipt.",
      },
      ctx,
    );
    expect(() =>
      recordValidation(
        unknown,
        { kind: "effect-state", request: request.id, state: "started", evidence: "Try it again." },
        ctx,
      ),
    ).toThrow("once");
    const repeated = { ...request, id: "another-request-id" };
    expect(() => recordValidation(unknown, { kind: "request", request: repeated }, ctx)).toThrow(
      "reconcile",
    );
    // Two independently approved requests still cannot replay an unresolved identical write.
    const second = approve(
      review(recordValidation(granted, { kind: "request", request: repeated }, ctx)),
      repeated.id,
    );
    const firstStarted = recordValidation(
      second,
      {
        kind: "effect-state",
        request: request.id,
        state: "started",
        evidence: "The first request started.",
      },
      ctx,
    );
    expect(() =>
      recordValidation(
        firstStarted,
        {
          kind: "effect-state",
          request: repeated.id,
          state: "started",
          evidence: "Try the same bytes under another identity.",
        },
        ctx,
      ),
    ).toThrow("reconcile");
    expect(() =>
      recordValidation(
        granted,
        { kind: "effect-state", request: request.id, state: "started", evidence: "Changed code." },
        { ...ctx, head: later },
      ),
    ).toThrow("current version");
    expect(() =>
      recordValidation(
        granted,
        { kind: "request", request: { ...request, destination: "Another staging project" } },
        ctx,
      ),
    ).toThrow("fresh captain answer");
    expect(acceptedValidation(granted, head).ready).toBe(false);
  });

  it("keeps old proof readable without presenting it as the current version's result", () => {
    // INF-125: an exact-version result must not describe a changed version as demonstrated.
    const state = review(run(plan()));
    const current = liveValidationSummary(state, head, false)!;
    const changed = liveValidationSummary(state, later, false)!;
    expect(changed.label).not.toBe(current.label);
    expect(changed.rows[0]!.result).not.toBe(current.rows[0]!.result);
    expect(changed.rows[0]!.evidence).toEqual(current.rows[0]!.evidence);
  });

  it("does not let a reviewer run, grant consent, or review a different assigned pair", () => {
    const state = plan();
    expect(() =>
      recordValidation(
        state,
        {
          kind: "plan",
          previousRevision: 1,
          reason: "Remove the difficult scenario.",
          scenarios: [],
        },
        { ...ctx, reviewer: "reviewer" },
      ),
    ).toThrow("never records");
    expect(() => review(run(state), head, { revision: 7 })).toThrow("assigned");
    const gap = askGap(run(state, head, true));
    const unanswered = recordValidation(
      gap,
      { kind: "decision", request: "no-device", card: "ask", action: "accept" },
      { ...ctx, decision: { offer: "shown-offer" } },
    );
    expect(
      decideValidation(unanswered, {
        card: "ask",
        offer: "another-offer",
        action: "accept",
        label: "Accept",
        head,
        at: 2,
      }).permissions[0]?.state,
    ).toBe("requested");
  });

  it("INF-1875: the typed review is the verdict, so it cannot contradict its findings, and keeps findings and risk", () => {
    const state = run(plan());
    const blocking = {
      id: "F1",
      severity: "error" as const,
      file: "src/x.ts",
      line: 12,
      text: "the flush races the read",
      action: "auto-fix" as const,
    };
    const note = {
      id: "F2",
      severity: "info" as const,
      text: "a tradeoff worth noting",
      action: "no-op" as const,
    };
    expect(() => review(state, head, { code: "clear", findings: [blocking] })).toThrow(
      "contradicts a finding that blocks",
    );
    expect(() => review(state, head, { code: "findings", findings: [note] })).toThrow(
      "needs a finding that blocks",
    );
    expect(() => review(state, head, { code: "findings" })).toThrow("needs a finding that blocks");
    const kept = review(state, head, {
      code: "findings",
      findings: [blocking, note],
      risk: { level: "medium", why: "one production line moves." },
    });
    expect(kept.reviews.at(-1)).toMatchObject({
      code: "findings",
      findings: [blocking, note],
      risk: { level: "medium", why: "one production line moves." },
    });
    // Info findings ride a clear review; a blocked review needs none.
    expect(review(state, head, { code: "clear", findings: [note] }).reviews.at(-1)?.code).toBe(
      "clear",
    );
    expect(review(state, head, { code: "blocked" }).reviews.at(-1)?.code).toBe("blocked");
  });

  // INF-2672, the captain's direction A: "review the code first, prove once, and the reviewer
  // reads that proof once"; a wording-only commit "keeps the proof already run; the reviewer
  // confirms it reaches no scenario".
  it("INF-2672: a wording commit keeps the proof a review at its version judged, and a version no review judged does not", () => {
    const proved = review(run(plan()));
    expect(acceptedValidation(proved, later).ready).toBe(false);
    const kept = review(proved, later);
    expect(acceptedValidation(kept, later)).toMatchObject({
      ready: true,
      label: "Demonstrated for this version",
    });
    expect(kept.runs).toHaveLength(1);
    expect(liveValidationSummary(kept, later, false)!.rows[0]!.result).toBe("Passed live");
    // A difference that reaches the scenario leaves it for the builder to rerun.
    const reached = review(proved, later, {
      coverage: "missing",
      omitted: ["The repair changes the Close button the scenario presses."],
      verdict: "inconclusive",
    });
    expect(acceptedValidation(reached, later).ready).toBe(false);
  });

  it("INF-2672: INF-1892's seven review rounds record one proof run and one proof read, not seven of each", () => {
    // INF-1892 took six findings rounds - two code fixes, then docs, comments, docs and
    // design wording - before its pass; each made a new version.
    const versions = ["1", "2", "3", "4", "5", "6", "7"].map((digit) => digit.repeat(40));
    const blocking = {
      id: "F1",
      severity: "warning" as const,
      text: "a stale sentence",
      action: "auto-fix" as const,
    };
    let state = plan();
    for (const version of versions.slice(0, 6))
      state = review(state, version, {
        code: "findings",
        findings: [blocking],
        coverage: "complete",
        verdict: "inconclusive",
        reason: "Proof runs after the code passes.",
      });
    const passed = versions[6]!;
    state = review(state, passed, {
      verdict: "inconclusive",
      reason: "Proof runs after the code passes.",
    });
    expect(acceptedValidation(state, passed).ready).toBe(false);
    state = review(run(state, passed), passed);
    expect(acceptedValidation(state, passed).ready).toBe(true);
    expect(state.runs).toHaveLength(1);
    expect(state.reviews.filter((item) => item.revision > 0)).toHaveLength(1);
  });
});

// INF-1824's accepted plan, built from the three records that drew it: one
// approval per check, a version's gaps on one checklist, accepted gaps that last.
describe("INF-1824: one approval per check and one card for a version's gaps", () => {
  const third = "d".repeat(40);
  const claudeCheck: ValidationScenario = {
    id: "claude-real-turn",
    source: "Prove a real Claude crewmate follows the new instruction.",
    importance: "required",
    action: "Run one crewmate turn on a real Claude model through the app.",
    expected: "The crewmate records one typed request instead of a prose ask.",
    adverse: "A scripted model would prove only the host's behavior.",
    environment: "Hermetic app home with the captain's own Claude sign-in.",
    signal: "The task record holds the typed request.",
    boundary: "A real Claude model",
    resources: "Your Claude sign-in, through the app, for real model turns",
    cost: "One crewmate turn of your Claude plan's allowance, about five minutes",
  };
  const codexCheck: ValidationScenario = {
    ...claudeCheck,
    id: "codex-real-turn",
    action: "Run one crewmate turn on a real Codex model through the app.",
    boundary: "A real Codex model",
    resources: "Your Codex sign-in, through the app, for real model turns",
    cost: "One crewmate turn of your Codex plan's allowance, about five minutes",
  };
  const planned = (scenarios: ValidationScenario[], state?: LiveValidation, at = head) =>
    recordValidation(
      state,
      {
        kind: "plan",
        previousRevision: state?.scenarioRevision ?? 0,
        reason: "The captain asked for proof on real models.",
        scenarios,
      },
      { ...ctx, head: at },
    );
  // The yeses the task keeps, as TaskDeliveries.decideLiveValidation keeps
  // each yes to a check (INF-4446), none taken back.
  const kept = (state: LiveValidation) =>
    state.permissions.flatMap((item) =>
      item.yes
        ? [{ card: item.yes, words: item.answer?.label ?? "", at: item.answer?.at ?? 0 }]
        : [],
    );
  const observed = (
    state: LiveValidation,
    at: string,
    id: string,
    untested: string[] = [],
    allowances: (ReturnType<typeof kept>[number] & { revision?: number })[] = kept(state),
  ) =>
    recordValidation(
      state,
      {
        kind: "run",
        id,
        head: at,
        scenarioRevision: state.scenarioRevision,
        completion: "complete",
        verdict: untested.length ? "inconclusive" : "go",
        reason: "Ran each check that could run.",
        observations: state.scenarios.map((check) =>
          untested.includes(check.id)
            ? {
                scenario: check.id,
                result: "untested" as const,
                live: false,
                actual: "It could not run here.",
                evidence: [],
                standIns: [],
                unproven: [check.expected],
                attempted: ["A hermetic stand-in, which cannot reach the boundary."],
                missingCapability: check.boundary,
                reason: `${check.boundary} is not reachable from this computer.`,
              }
            : {
                scenario: check.id,
                result: "pass" as const,
                live: true,
                actual: check.expected,
                evidence: ["transcript"],
                standIns: [],
                unproven: [],
                attempted: [],
              },
        ),
        evidence: [
          {
            id: "transcript",
            description: "The run's transcript",
            file: "transcript.txt",
            digest: "e".repeat(64),
            bytes: 2048,
          },
        ],
      },
      { ...ctx, head: at, allowances },
    );
  const ask = (state: LiveValidation, request: KeptValidationInput, at = head) =>
    recordValidation(state, request, { ...ctx, head: at, allowances: kept(state) });
  function decide(
    state: LiveValidation,
    card: string,
    requests: string[],
    at = head,
    ticked?: string[],
  ) {
    let bound = state;
    for (const request of requests)
      bound = recordValidation(
        bound,
        { kind: "decision", request, card, action: "accept" },
        { ...ctx, head: at, decision: { offer: `${card}-offer` } },
      );
    return decideValidation(bound, {
      card,
      offer: `${card}-offer`,
      action: "accept",
      label: "Accept",
      head: at,
      at: 5,
      ...(ticked ? { ticked } : {}),
    });
  }
  const answeredCards = (state: LiveValidation) =>
    new Set(state.permissions.flatMap((item) => (item.answer ? [item.decision?.card] : []))).size;
  const gapRequest = (state: LiveValidation, scenarioId: string, id: string, at = head) => {
    const observation = state.runs
      .at(-1)!
      .observations.find((item) => item.scenario === scenarioId)!;
    return {
      kind: "request" as const,
      request: {
        kind: "gap" as const,
        id,
        head: at,
        scenario: scenarioId,
        missingCapability: observation.missingCapability!,
        reason: observation.reason!,
        alternatives: [
          { attempted: "A hermetic stand-in", result: "It cannot reach the boundary." },
        ],
        remedies: ["Run it where the boundary is reachable."],
      },
    };
  };

  it("INF-1723: script fixes and reruns ride the first approval, so its checks take two approvals, not eight", () => {
    let state = planned([claudeCheck]);
    expect(() => observed(state, head, "before-approval")).toThrow("needs your approval");
    state = decide(
      ask(state, {
        kind: "request",
        request: { kind: "check", id: "claude-run", head, scenario: claudeCheck.id },
      }),
      "approve-claude-run",
      ["claude-run"],
    );
    // Script fixes, a rerun and a model the captain picked: no new ask.
    state = observed(state, head, "first-run");
    state = observed(state, later, "after-script-fix");
    state = observed(state, later, "run-once-more");
    state = observed(
      planned([{ ...claudeCheck, action: "Run one turn on Sonnet, as you picked." }], state, third),
      third,
      "sonnet-run",
    );
    expect(() =>
      ask(
        state,
        {
          kind: "request",
          request: { kind: "check", id: "claude-again", head: third, scenario: claudeCheck.id },
        },
        third,
      ),
    ).toThrow("without asking again");
    // A check that declares another sign-in asks once.
    state = planned([claudeCheck, codexCheck], state, third);
    expect(() => observed(state, third, "codex-unapproved")).toThrow(codexCheck.id);
    state = decide(
      ask(
        state,
        {
          kind: "request",
          request: { kind: "check", id: "codex-run", head: third, scenario: codexCheck.id },
        },
        third,
      ),
      "codex-run-consent",
      ["codex-run"],
      third,
    );
    state = observed(state, third, "both-models");
    expect(answeredCards(state)).toBe(2);
    // Declaring a run that costs more ends the approval until a new answer.
    const costlier = planned(
      [{ ...claudeCheck, cost: "Ten crewmate turns of your Claude plan's allowance" }, codexCheck],
      state,
      third,
    );
    expect(costlier.permissions.find((item) => item.request.id === "claude-run")?.state).toBe(
      "expired",
    );
    expect(() => observed(costlier, third, "costlier")).toThrow(claudeCheck.id);
  });

  it("INF-5122: a run that passed before its check approval is this version's proof once approved, with no second run", () => {
    // INF-4941: a Linux packages check passed on the reviewed version before its approval
    // and ran again for 113 minutes after it, on the same version, only to count.
    let state = planned([claudeCheck]);
    expect(() => observed(state, head, "passed-before-approval")).toThrow(
      "record that same run then",
    );
    state = decide(
      ask(state, {
        kind: "request",
        request: { kind: "check", id: "claude-run", head, scenario: claudeCheck.id },
      }),
      "approve-claude-run",
      ["claude-run"],
    );
    state = observed(state, head, "passed-before-approval");
    expect(state.runs.map((item) => [item.id, item.checkApprovals])).toEqual([
      ["passed-before-approval", ["claude-run"]],
    ]);
    // The proof read of that one run accepts the version.
    state = recordValidation(
      state,
      {
        kind: "review",
        head,
        revision: state.runs.at(-1)!.revision,
        code: "clear",
        coverage: "complete",
        coverageReason: "The check covers the captain's words.",
        effects: [],
        omitted: [],
        verdict: "go",
        reason: "The kept transcript shows the check passing at this version.",
      },
      {
        ...ctx,
        reviewer: "reviewer",
        assignment: {
          head,
          revision: state.runs.at(-1)!.revision,
          scenarioRevision: state.scenarioRevision,
          effects: [],
        },
      },
    );
    expect(acceptedValidation(state, head)).toMatchObject({
      ready: true,
      label: "Demonstrated for this version",
    });
  });

  // INF-11899 part G: a gap's yes counts after a commit too, while the gap it
  // showed still stands, so a builder's fix need not wait on its gap card.
  it("INF-6250 finding 2: a yes to a check or a standing gap counts after the crewmate commits again", () => {
    // INF-2279: the crewmate committed a repair while its check card waited,
    // and the captain's Allow click approved nothing.
    let state = observed(planned([claudeCheck, codexCheck]), head, "no-sign-ins", [
      claudeCheck.id,
      codexCheck.id,
    ]);
    state = ask(state, gapRequest(state, claudeCheck.id, "claude-gap"));
    state = ask(state, {
      kind: "request",
      request: { kind: "check", id: "codex-run", head, scenario: codexCheck.id },
    });
    for (const [request, card] of [
      ["claude-gap", "gap-card"],
      ["codex-run", "check-card"],
    ] as const)
      state = recordValidation(
        state,
        { kind: "decision", request, card, action: "accept" },
        { ...ctx, decision: { offer: `${card}-offer` } },
      );
    const click = (card: string) =>
      decideValidation(state, {
        card,
        offer: `${card}-offer`,
        action: "accept",
        label: "Allow",
        head: later,
        at: 5,
      });
    state = click("gap-card");
    expect(state.permissions.find((item) => item.request.id === "claude-gap")?.state).toBe(
      "approved",
    );
    state = click("check-card");
    expect(state.permissions.find((item) => item.request.id === "codex-run")).toMatchObject({
      state: "approved",
      yes: "check-card",
    });
    state = observed(state, later, "codex-at-repair", [claudeCheck.id]);
    expect(state.runs.at(-1)?.checkApprovals).toEqual(["codex-run"]);
  });

  // INF-9366 finding 2: on INF-8992 the crewmate reworded only its check's
  // signal while the card waited, and the captain's Allow 37 minutes later
  // was refused over words the card never showed.
  it("INF-9366 finding 2: a check card's yes counts through a rewording of fields it did not show", () => {
    let state = planned([claudeCheck]);
    state = recordValidation(
      ask(state, {
        kind: "request",
        request: { kind: "check", id: "claude-run", head, scenario: claudeCheck.id },
      }),
      { kind: "decision", request: "claude-run", card: "check-card", action: "accept" },
      { ...ctx, decision: { offer: "check-card-offer" } },
    );
    const reworded = planned(
      [
        {
          ...claudeCheck,
          signal: "The saved sheet's picture matches the copied one.",
          expected: "The copied sheet saves as a picture.",
        },
      ],
      state,
    );
    expect(retiredCheckAsks(state, reworded)).toEqual([]);
    state = decideValidation(reworded, {
      card: "check-card",
      offer: "check-card-offer",
      action: "accept",
      label: "Allow the check",
      head,
      at: 5,
    });
    expect(state.permissions.find((item) => item.request.id === "claude-run")).toMatchObject({
      state: "approved",
      yes: "check-card",
    });
    expect(observed(state, head, "after-rewording").runs.at(-1)?.checkApprovals).toEqual([
      "claude-run",
    ]);
  });

  it("INF-9366 finding 2: a plan that changes what a waiting check card showed, or drops the check, expires its ask then", () => {
    let state = planned([claudeCheck, codexCheck]);
    for (const [request, check, card] of [
      ["claude-run", claudeCheck, "claude-card"],
      ["codex-run", codexCheck, "codex-card"],
    ] as const)
      state = recordValidation(
        ask(state, {
          kind: "request",
          request: { kind: "check", id: request, head, scenario: check.id },
        }),
        { kind: "decision", request, card, action: "accept" },
        { ...ctx, decision: { offer: `${card}-offer` } },
      );
    const replanned = planned(
      [{ ...claudeCheck, action: "Run two crewmate turns on a real Claude model." }],
      state,
    );
    expect(retiredCheckAsks(state, replanned)).toEqual([
      {
        request: "claude-run",
        scenario: claudeCheck.id,
        card: { id: "claude-card", offer: "claude-card-offer" },
        changed: ["action"],
      },
      {
        request: "codex-run",
        scenario: codexCheck.id,
        card: { id: "codex-card", offer: "codex-card-offer" },
        changed: [],
      },
    ]);
    expect(replanned.permissions.map((item) => [item.request.id, item.state, item.answer])).toEqual(
      [
        ["claude-run", "expired", undefined],
        ["codex-run", "expired", undefined],
      ],
    );
    // A late click on the old card approves nothing.
    const late = decideValidation(replanned, {
      card: "claude-card",
      offer: "claude-card-offer",
      action: "accept",
      label: "Allow the check",
      head,
      at: 5,
    });
    expect(late.permissions.find((item) => item.request.id === "claude-run")?.state).toBe(
      "expired",
    );
    // A cost change is a shown field too.
    const costlier = planned(
      [{ ...claudeCheck, cost: "Two crewmate turns of your Claude plan's allowance" }, codexCheck],
      state,
    );
    expect(retiredCheckAsks(state, costlier).map((item) => [item.request, item.changed])).toEqual([
      ["claude-run", ["cost"]],
    ]);
  });

  // Formal verification, bounded check: every subset of five fields reworded
  // while the card waits, three the card shows and two it does not.
  it("INF-9366 finding 2: a waiting check card's yes counts exactly when no field it showed changed", () => {
    const rewordings: [keyof ValidationScenario, string][] = [
      ["action", "Run two crewmate turns on a real Claude model."],
      ["resources", "Your Claude and Codex sign-ins, through the app"],
      ["cost", "Two crewmate turns of your Claude plan's allowance"],
      ["signal", "The saved transcript names the typed request."],
      ["expected", "The crewmate records the request on its first turn."],
    ];
    const shown = new Set(["action", "resources", "cost"]);
    const asked = recordValidation(
      ask(planned([claudeCheck]), {
        kind: "request",
        request: { kind: "check", id: "claude-run", head, scenario: claudeCheck.id },
      }),
      { kind: "decision", request: "claude-run", card: "check-card", action: "accept" },
      { ...ctx, decision: { offer: "check-card-offer" } },
    );
    for (let mask = 0; mask < 1 << rewordings.length; mask++) {
      const changed = rewordings.filter((_, bit) => mask & (1 << bit));
      const reworded = planned(
        [{ ...claudeCheck, ...Object.fromEntries(changed) } as ValidationScenario],
        asked,
      );
      const changedShown = changed.map(([key]) => key).filter((key) => shown.has(key));
      expect(retiredCheckAsks(asked, reworded).map((item) => item.changed)).toEqual(
        changedShown.length ? [changedShown] : [],
      );
      const clicked = decideValidation(reworded, {
        card: "check-card",
        offer: "check-card-offer",
        action: "accept",
        label: "Allow the check",
        head,
        at: 5,
      });
      expect(clicked.permissions[0]?.state, `rewording ${changed.map(([key]) => key)}`).toBe(
        changedShown.length ? "expired" : "approved",
      );
    }
  });

  it("INF-9366 finding 2: a gap's click still compares every field of its check", () => {
    let state = observed(planned([claudeCheck]), head, "no-sign-in", [claudeCheck.id]);
    state = recordValidation(
      ask(state, gapRequest(state, claudeCheck.id, "claude-gap")),
      { kind: "decision", request: "claude-gap", card: "gap-card", action: "accept" },
      { ...ctx, decision: { offer: "gap-card-offer" } },
    );
    const reworded = planned(
      [{ ...claudeCheck, signal: "The saved sheet's picture matches the copied one." }],
      state,
    );
    expect(() =>
      decideValidation(reworded, {
        card: "gap-card",
        offer: "gap-card-offer",
        action: "accept",
        label: "Accept",
        head,
        at: 5,
      }),
    ).toThrow("The validation scenario changed");
  });

  it("FIRS-3: four gaps of one version share one checklist and the next round's gap takes a second card", () => {
    const checks = [
      "outside-prs-quick",
      "full-ci-label",
      "other-labels-inert",
      "main-newest-only",
    ].map((id) => ({ ...scenario, id, action: `Prove ${id} on the real repository's workflows.` }));
    let state = observed(
      planned(checks),
      head,
      "r1",
      checks.map((check) => check.id),
    );
    for (const check of checks) state = ask(state, gapRequest(state, check.id, `gap-${check.id}`));
    const ids = checks.map((check) => `gap-${check.id}`);
    // The captain unticks one row: it stays held.
    const partial = decide(state, "gaps-r1", ids, head, ids.slice(0, 3));
    expect(partial.permissions.map((item) => item.state)).toEqual([
      "approved",
      "approved",
      "approved",
      "declined",
    ]);
    state = decide(state, "gaps-r1", ids, head, ids);
    expect(state.permissions.every((item) => item.state === "approved")).toBe(true);
    const fork = { ...scenario, id: "trusted-write-fork", action: "Prove a fork cannot write." };
    state = observed(planned([...checks, fork], state, later), later, "r2", [
      ...checks.map((check) => check.id),
      fork.id,
    ]);
    state = decide(
      ask(state, gapRequest(state, fork.id, "gap-fork", later), later),
      "gaps-r2",
      ["gap-fork"],
      later,
    );
    expect(answeredCards(state)).toBe(2);
    expect(acceptedValidation(review(state, later), later).label).toBe(
      "Proceeding without live proof",
    );
    // An effect never rides a gap checklist.
    const single = observed(planned([checks[0]!]), head, "single", [checks[0]!.id]);
    const withGap = ask(single, gapRequest(single, checks[0]!.id, "gap-one"));
    const effect = recordValidation(
      withGap,
      {
        kind: "request",
        request: {
          kind: "effect",
          id: "shared-comment",
          head,
          scenario: checks[0]!.id,
          action: "Comment once on a test pull request",
          destination: "The project's repository",
          audience: "Project collaborators",
          visibility: "others",
          persistent: true,
          purpose: "Check the real workflow trigger",
          lastingEffects: "One comment",
          cleanup: "Delete the comment",
          access: "The app's GitHub sign-in",
          preChange: true,
          prerequisitePublication: false,
        },
      },
      ctx,
    );
    expect(() => decide(effect, "both", ["gap-one", "shared-comment"])).toThrow("only one");
  });

  it("INF-1731: a reworded check keeps its accepted gap, so the gap is asked about once", () => {
    const twoComputers = {
      ...scenario,
      id: "gap-two-computers",
      action: "Place a task on a second computer and read its result at home.",
      boundary: "Two real computers paired with each other",
    };
    let state = observed(planned([twoComputers]), head, "r1", [twoComputers.id]);
    state = decide(
      ask(state, gapRequest(state, twoComputers.id, "gap-two-computers")),
      "accept-4pm",
      ["gap-two-computers"],
    );
    state = planned(
      [
        {
          ...twoComputers,
          expected: "The result arrives.",
          signal: "It arrives.",
          boundary: "Two computers",
        },
      ],
      state,
      later,
    );
    state = review(observed(state, later, "r2", [twoComputers.id]), later);
    expect(acceptedValidation(state, later).label).toBe("Proceeding without live proof");
    expect(() =>
      ask(state, gapRequest(state, twoComputers.id, "gap-two-computers-r4", later), later),
    ).toThrow("stays accepted");
    expect(state.permissions.filter((item) => item.request.kind === "gap")).toHaveLength(1);
  });

  // INF-3751: an approval covers the captain's own words for what a run uses
  // and costs. Built from INF-3565's record, whose third plan paraphrased its
  // two approved checks' words and whose fourth put them back word for word.
  const forkCheck: ValidationScenario = {
    id: "reviewed-fork-approval",
    source:
      "Accepted piece A: a crewmate reads a fork and the captain's merge click queues that exact source/version.",
    importance: "required",
    action:
      "In the isolated actual app, review the fixture contribution, verify no queue mark before the captain's key, queue it and observe the approved version's later merge.",
    expected:
      "Only the reviewed source/version is queued and merged, with the approval durably retained.",
    adverse: "A changed source or later push cannot reuse the old approval.",
    environment:
      "Actual Electron app and git with scripted model and private HTTP host stand-ins on Linux.",
    signal: "Saved approval and receipt, exact-head queue mark and one merge payload.",
    boundary:
      "The app's review, consent, persistence and forge adapters; not real-host permissions or real-model judgment.",
    resources:
      "One task-branch journeys.yml request selecting only tests/e2e/request-merge.spec.ts on the project's existing Linux CI route, with disposable app homes, authored git data, local HTTP stand-ins and retained recordings/transcripts. The workflow run and artifacts are visible to project collaborators; no real contributor project, account data, signing or release resource is used.",
    cost: "One selected Linux journey workflow run and its artifact storage, using the project's existing runner capacity and CI allowance. No purchase, new paid service or release job is authorized. Exact dispatch requires separate reviewed effect consent.",
  };
  const storyCheck: ValidationScenario = {
    id: "contributor-story-preservation",
    source:
      "Accepted piece A and crew-title choice: keep contributor words and put the crew story in a comment and merged commit.",
    importance: "required",
    action:
      "Use the actual app on both host stand-ins to prepare and publish the fork story, queue the reviewed version and observe the final squash payload.",
    expected:
      "Contributor title/description stay unchanged, one story comment is confirmed, and the squash uses the crew story's title and summary.",
    adverse:
      "Lost publication responses are reconciled without duplicate comments; another source or version is refused.",
    environment:
      "Actual Electron app, git and publisher with private GitHub/GitLab HTTP stand-ins on Linux.",
    signal:
      "Host snapshots of request text, comments, queue mark, saved approval/receipt and squash payload.",
    boundary:
      "Actual app publication and approval paths with host stand-ins, not real-host authorization/event delivery.",
    resources:
      "The same single selected Linux journey run declared by reviewed-fork-approval, not a second request, plus local edited-test rounds under a declared load. It uses only disposable app data and local host stand-ins; workflow artifacts are visible to project collaborators.",
    cost: "No additional workflow request beyond the shared selected run. Local test rounds consume this computer's declared capacity. No purchase, real host project creation, signing or release job is authorized.",
  };
  const paraphrased = [
    {
      ...forkCheck,
      resources:
        "Existing approved isolated Linux workflow resources for this task; no real contributor account or request.",
      cost: "No more than one previously approved selected workflow run per execution.",
    },
    {
      ...storyCheck,
      resources:
        "Same previously approved isolated Linux resources and per-run cost for this task.",
      cost: "No more than one previously approved selected workflow run per execution.",
    },
  ];
  const checkAsk = (id: string, check: ValidationScenario, at = head): KeptValidationInput => ({
    kind: "request",
    request: { kind: "check", id, head: at, scenario: check.id },
  });
  const approvalStates = (state: LiveValidation) =>
    state.permissions.filter((item) => item.request.kind === "check").map((item) => item.state);
  const approvedThenParaphrased = () => {
    let state = planned([forkCheck, storyCheck]);
    state = decide(ask(state, checkAsk("piece-a-fork-proof-resources", forkCheck)), "fork", [
      "piece-a-fork-proof-resources",
    ]);
    state = decide(ask(state, checkAsk("piece-a-story-proof-resources", storyCheck)), "story", [
      "piece-a-story-proof-resources",
    ]);
    return planned(paraphrased, state);
  };

  it("INF-3751: a plan that puts the approved words back restores both approvals, with no new question", () => {
    const paraphrase = approvedThenParaphrased();
    expect(approvalStates(paraphrase)).toEqual(["expired", "expired"]);
    expect(() => observed(paraphrase, head, "paraphrased")).toThrow(forkCheck.id);
    const restored = planned([forkCheck, storyCheck], paraphrase, later);
    expect(approvalStates(restored)).toEqual(["approved", "approved"]);
    expect(observed(restored, later, "restored-words").runs.at(-1)?.id).toBe("restored-words");
    expect(() => ask(restored, checkAsk("fork-asked-again", forkCheck, later), later)).toThrow(
      "without asking again",
    );
    expect(answeredCards(restored)).toBe(2);
  });

  it("INF-3751: a record an earlier build left expired heals on its next write", () => {
    // The earlier build's fourth plan put the words back and left both
    // approvals expired, as INF-3565's saved record holds them.
    const saved = structuredClone(approvedThenParaphrased());
    saved.scenarioRevision += 1;
    saved.scenarios = [forkCheck, storyCheck];
    saved.plans.push({
      revision: saved.scenarioRevision,
      reason: "Restore the exact resource/cost wording for the two already approved checks.",
      scenarios: saved.scenarios,
      at: 1,
    });
    expect(approvalStates(saved)).toEqual(["expired", "expired"]);
    const healed = observed(saved, later, "after-restore");
    expect(approvalStates(healed)).toEqual(["approved", "approved"]);
    expect(healed.scenarioRevision).toBe(saved.scenarioRevision);
    expect(healed.stateRevision).toBeGreaterThan(saved.stateRevision ?? 0);
  });

  it("INF-3751: a newer no to the same words, the no itself and an ask whose card ended are never restored", () => {
    let state = planned([forkCheck, storyCheck]);
    for (const [id, check] of [
      ["fork-yes", forkCheck],
      ["fork-no", forkCheck],
      ["story-withdrawn", storyCheck],
    ] as const)
      state = recordValidation(
        ask(state, checkAsk(id, check)),
        { kind: "decision", request: id, card: id, action: "accept" },
        { ...ctx, decision: { offer: `${id}-offer` } },
      );
    const answered = (card: string, action: string, at: number) =>
      decideValidation(state, { card, offer: `${card}-offer`, action, label: action, head, at });
    state = answered("fork-yes", "accept", 5);
    state = answered("fork-no", "keep-held", 6);
    // As TaskDeliveries.expireValidationDecision leaves an ask whose card ended unanswered.
    const withdrawn = state.permissions.find((item) => item.request.id === "story-withdrawn");
    if (withdrawn) withdrawn.state = "expired";
    const restored = planned([forkCheck, storyCheck], planned(paraphrased, state));
    expect(approvalStates(restored)).toEqual(["expired", "declined", "expired"]);
    expect(() => observed(restored, head, "unapproved")).toThrow(forkCheck.id);
  });

  it("records repeated runner use under the same current direction, then refuses a revised direction even in the same timestamp", () => {
    const yes = {
      card: "d:windows-runners",
      at: 2,
      revision: 1,
      words: "Use the project's Windows runners without asking",
    };
    const approved = recordValidation(
      planned([claudeCheck]),
      {
        kind: "request",
        request: {
          kind: "check",
          id: "runner-approval",
          head,
          scenario: claudeCheck.id,
          allowance: yes.card,
        },
      },
      { ...ctx, allowances: [yes] },
    );
    expect(approved.permissions[0]?.decision).toBeUndefined();
    const first = observed(approved, head, "runner-one", [], [yes]);
    const second = observed(first, later, "runner-two", [], [yes]);
    expect(second.runs.map((run) => run.checkApprovals)).toEqual([
      ["runner-approval"],
      ["runner-approval"],
    ]);
    expect(() => observed(second, later, "revised", [], [{ ...yes, revision: 2 }])).toThrow(
      "captain still keeps",
    );
  });

  // INF-4446: a yes the captain already gave approves the check a crewmate
  // names it for, never past what the captain said since or a costlier run.
  it("INF-4446: a kept yes approves its named check only for the declared cost, and never over the captain's newer no", () => {
    const yes = { card: "card-yes", words: "Use my plan for real turns", at: 2 };
    const named = (state: LiveValidation, id: string) =>
      recordValidation(
        state,
        {
          kind: "request",
          request: { kind: "check", id, head, scenario: claudeCheck.id, allowance: yes.card },
        },
        { ...ctx, allowances: [yes] },
      );
    const approved = named(planned([claudeCheck]), "claude-yes");
    expect(checkApproval(approved, claudeCheck, [yes])?.answer?.label).toBe(yes.words);
    // A run that costs more than the check declared is not what the yes was named for.
    const costlierCheck = { ...claudeCheck, cost: "Ten turns of your plan" };
    const costlier = planned([costlierCheck], approved);
    expect(checkApproval(costlier, costlierCheck, [yes])).toBeUndefined();
    // The captain declined this check on a card after the yes.
    const asked = recordValidation(
      ask(planned([claudeCheck]), {
        kind: "request",
        request: { kind: "check", id: "claude-asked", head, scenario: claudeCheck.id },
      }),
      { kind: "decision", request: "claude-asked", card: "ask", action: "accept" },
      { ...ctx, decision: { offer: "ask-offer" } },
    );
    const declined = decideValidation(asked, {
      card: "ask",
      offer: "ask-offer",
      action: "keep-held",
      label: "Not now",
      head,
      at: yes.at + 1,
    });
    expect(() => named(declined, "claude-yes")).toThrow("declined this check after that yes");
  });
});

// Accepted live-validation view plan: public words never supply result, count or file identity.
describe("public validation table", () => {
  const publicRows = [
    {
      id: scenario.id,
      scenario: "Close a card by keyboard",
      evidence: "The card closed and focus returned to the message box.",
    },
  ];
  it("uses recorded results and counts with public words in both renderings", () => {
    const state = review(run(plan()));
    const summary = presentationValidation(state, head, publicRows)!;
    expect(summary).toMatchObject({
      live: 1,
      total: 1,
      verdict: "go",
      rows: [
        {
          id: scenario.id,
          action: publicRows[0]?.scenario,
          result: "Passed live",
          reason: publicRows[0]?.evidence,
          evidence: [],
        },
      ],
    });
    const markdown = validationMarkdown(summary);
    const recorded = liveValidationSummary(state, head, false)?.rows[0];
    if (!recorded) throw new Error("The recorded scenario is missing.");
    const card = validationCard({
      ...summary,
      rows: summary.rows.map((row) => ({
        ...row,
        evidence: recorded.evidence,
      })),
    });
    expect(markdown).toContain("| Scenario | Result | Evidence |");
    expect(markdown).toContain("1 of 1 scenarios driven live in the product");
    expect(markdown).toContain(presentationMarkdownText(publicRows[0]!.evidence));
    expect(markdown).not.toContain("builder-proof.mp4");
    expect(card).toContain("Passed live");
    expect(card).toContain("The keyboard action and focus recovery");
    expect(pipelineAttestationSection(head, summary)).toContain(
      '"live_validation":{"verdict":"go","live":1,"total":1}',
    );
  });
  it.each([
    { rows: [] },
    { rows: [publicRows[0]!, publicRows[0]!] },
    { rows: [{ ...publicRows[0]!, id: "unknown" }] },
  ])("refuses missing, repeated or unknown public scenario ids", ({ rows }) => {
    expect(() => presentationValidation(review(run(plan())), head, rows)).toThrow(
      "one public validation row",
    );
  });
  it("keeps awaiting proof out of the table and stamp", () => {
    const summary = presentationValidation(run(plan()), head, publicRows)!;
    expect(summary.label).toBe("Awaiting live validation");
    expect(summary.rows).toEqual([]);
    expect(validationMarkdown(summary)).not.toContain("| Scenario |");
    expect(pipelineAttestationSection(head, summary)).not.toContain('"live_validation"');
  });
  it("does not turn an accepted gap into a pass", () => {
    const gap = askGap(run(plan(), head, true));
    const granted = approve(gap, "no-device");
    const summary = presentationValidation(review(granted), head, publicRows)!;
    expect(summary).toMatchObject({
      live: 0,
      total: 1,
      rows: [{ result: "Accepted without live proof" }],
    });
    expect(summary.rows[0]?.reason).toMatch(/^Accepted without live proof/);
    expect(validationMarkdown(summary)).not.toContain("✅");
  });
  it("keeps no-surface and no-record changes distinct", () => {
    const state = noSurfaceProof(head);
    const summary = presentationValidation(state, head, [])!;
    expect(summary.label).toBe("No running surface");
    expect(validationMarkdown(summary)).toContain(
      presentationMarkdownText(state.reviews[0]!.reason),
    );
    expect(validationCard(summary)).not.toContain("<table");
    expect(presentationValidation(undefined, head, undefined)).toBeUndefined();
    expect(validationMarkdown(undefined)).toBe("");
  });
  it("counts supplementary scenarios without treating their supporting proof as live", () => {
    const state = review(run(plan()));
    const supplementary = { ...scenario, id: "device-input", importance: "supplementary" as const };
    state.scenarios.push(supplementary);
    state.runs[0]!.observations.push({
      scenario: supplementary.id,
      result: "untested",
      live: false,
      actual: "No device connected.",
      evidence: [],
      standIns: [],
      unproven: ["Device input"],
      attempted: ["Used the isolated window."],
      reason: "The device is unavailable.",
    });
    const rows = [
      ...publicRows,
      {
        id: supplementary.id,
        scenario: "Try device input",
        evidence: "No device connected; only the window ran.",
      },
    ];
    const summary = presentationValidation(state, head, rows)!;
    expect(summary).toMatchObject({ live: 1, total: 2 });
    expect(summary.rows[1]).toMatchObject({ supplementary: true, result: "Not run" });
    expect(validationMarkdown(summary)).toContain("(supplementary)");
  });
});

// INF-11899 part F (the captain's approved plan): plan live proof the checks
// can reach and judge it once. On INF-10458 seven runs, each restating all
// seven scenarios, went to proof reads that could only say inconclusive.
describe("reachable live proof", () => {
  it("a run with an unobserved required scenario and no gap request starts no proof read", () => {
    const held = run(plan(), head, true);
    expect(proofReadHold(held)?.scenarios).toEqual([scenario.id]);
    expect(proofReadHold(held)?.words).toContain("carriedFrom 1");
    expect(acceptedValidation(held, head)).toMatchObject({ ready: false, by: "crewmate" });
    expect(proofAwaitingReader(held, head)).toBeUndefined();
    const asked = askGap(held);
    expect(proofReadHold(asked)).toBeUndefined();
    expect(proofAwaitingReader(asked, head)).toEqual({ run: 1, head });
  });

  it("a complete run starts one", () => {
    const complete = run(plan());
    expect(proofReadHold(complete)).toBeUndefined();
    expect(proofAwaitingReader(complete, head)).toEqual({ run: 1, head });
  });

  it("a carried scenario keeps its earlier evidence", () => {
    const first = run(plan());
    const carry = (state: LiveValidation, from: number, id: string) =>
      recordValidation(
        state,
        {
          kind: "run",
          id,
          head: later,
          scenarioRevision: state.scenarioRevision,
          completion: "complete",
          verdict: "go",
          reason: "The change since reaches no scenario.",
          observations: [{ scenario: scenario.id, carriedFrom: from }],
          evidence: [],
        },
        { ...ctx, head: later },
      );
    const carried = carry(first, 1, "run-2");
    const earlier = first.runs[0]!.observations[0]!;
    const kept = carried.runs[1]!.observations[0]!;
    expect(kept).toEqual({ ...earlier, carriedFrom: 1 });
    expect(observationEvidence(carried, carried.runs[1], kept).map((item) => item.id)).toEqual([
      "recording",
    ]);
    expect(liveValidationSummary(carried, later, false)?.rows[0]?.evidence[0]?.id).toBe(
      "recording",
    );
    expect(runWithCarried(carried, carried.runs[1]).map((item) => item.revision)).toEqual([1, 2]);
    expect(carry(carried, 2, "run-3").runs[2]!.observations[0]!.carriedFrom).toBe(1);
    expect(() => carry(carried, 7, "run-3")).toThrow("carriedFrom 7 names no recorded run");
    // Naming how a scenario is observed does not change what it claims.
    const observer = recordValidation(
      carried,
      {
        kind: "plan",
        previousRevision: 1,
        reason: "A journey observes it.",
        scenarios: [{ ...scenario, observedBy: "The focus journey" }],
      },
      ctx,
    );
    expect(carry(observer, 1, "run-3").runs[2]!.observations[0]!.carriedFrom).toBe(1);
    const replanned = recordValidation(
      carried,
      {
        kind: "plan",
        previousRevision: 1,
        reason: "The captain also asks for recovery.",
        scenarios: [{ ...scenario, expected: "Focus returns after a cancel too." }],
      },
      ctx,
    );
    expect(() => carry(replanned, 1, "run-3")).toThrow(
      `Scenario ${scenario.id} changed since run 1`,
    );
  });
});
