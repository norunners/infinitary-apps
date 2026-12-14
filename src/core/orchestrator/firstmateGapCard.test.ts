/**
 * INF-11899 part G, the captain's approved plan: on INF-10458 the captain
 * chose to wrap up on the first mate's card, the host refused the first
 * mate's proof override because that card was not bound to the task's
 * validation, and the builder held a one-line fix so its own gap card
 * stayed valid; the captain decided twice, 1 h 33 min apart. A first mate
 * card bound to the task's recorded gap requests now records the captain's
 * exceptions on that task, an override names that route, and a builder's
 * commit that leaves the gaps' checks unchanged keeps a waiting gap card.
 * Each case drives a public door - the crewmate's report and emit_card, the
 * first mate's card and update_task, the captain's chrome click - and reads
 * the task's record.
 */

import type { ValidationScenario } from "@shared/liveValidation";
import { VALIDATION_GAPS_FIELD } from "@shared/liveValidation";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createTaskTools } from "../pi/taskTools";
import { piToolsOf } from "../pi/toolSpec";
import { seedProject } from "../workspace/seedProject";
import { type FirstmateTaskToolsHost, firstmateTaskTools } from "./firstmateTaskTools";
import { NO_AUTHORITY } from "./turnSources";

fakeCrewTimersEachTest();

/** INF-10458's four checks the wrap-up left without a live run, as its gap card named them. */
const CHECKS: ValidationScenario[] = [
  [
    "outgoing-off",
    "Restrict active and pending outgoing connections and try their public actions.",
  ],
  ["live-suspension", "Connect a peer, open Devices, turn on policy and then lift it."],
  ["local-only-start", "Start the app with restriction set and saved pairings."],
].map(([id, action]) => ({
  id: id as string,
  source: "Managed switch: stop every remote connection.",
  importance: "required",
  action: action as string,
  expected: "Every remote connection stops and stays stopped.",
  adverse: "A connection that survives the switch is a failure.",
  environment: "Two computers paired over the network",
  signal: "The peer's connection list after the switch.",
  boundary: "Two real paired computers",
}));
/** A check that runs on the captain's own peer account, which asks for its own approval. */
const PEER_ACCOUNT: ValidationScenario = {
  ...(CHECKS[0] as ValidationScenario),
  id: "peer-account",
  action: "Sign the second computer in with your own account and switch the policy on.",
  resources: "Your own account on the second computer",
  cost: "One sign-in; it changes nothing on the account",
};
const MISSING = "A second paired computer";
const WHY = "The wrap-up stops further live trials.";
const FIRST = "a".repeat(40);
const FIX = "b".repeat(40);

/** A started change task whose builder recorded the checks, a run where none ran, and a gap request for each. */
async function gapsRecorded() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  seedProject(h.db, {
    id: "remote",
    name: "remote",
    path: scratchDir("infinitary-remote-"),
    origin: "https://github.com/octo/remote.git",
    delivery: "direct-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Managed switch: stop every remote connection",
    intent: intentOf("stop every remote connection when the switch is on"),
    repoId: "remote",
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  vi.mocked(h.workspace.branchHead).mockResolvedValue(FIRST);
  const report = h.specs[0]?.onReport;
  if (!report) throw new Error("the crewmate's report is not bound");
  const plan = (scenarios: ValidationScenario[], previousRevision: number) =>
    report("The checks.", undefined, {
      validation: { kind: "plan", previousRevision, reason: "Prove the switch.", scenarios },
    });
  await plan([...CHECKS, PEER_ACCOUNT], 0);
  await report("None could run.", undefined, {
    validation: {
      kind: "run",
      id: "wrap-up",
      head: FIRST,
      scenarioRevision: 1,
      completion: "complete",
      verdict: "inconclusive",
      reason: "The wrap-up stops further live trials.",
      observations: [...CHECKS, PEER_ACCOUNT].map((check) => ({
        scenario: check.id,
        result: "untested" as const,
        live: false,
        actual: "Not run.",
        evidence: [],
        standIns: ["The automated startup regression"],
        unproven: [check.expected],
        attempted: ["The automated startup regression"],
        missingCapability: MISSING,
        reason: WHY,
      })),
      evidence: [],
    },
  });
  for (const check of CHECKS)
    await report(`${check.id} needs your answer.`, undefined, {
      validation: {
        kind: "request",
        request: {
          kind: "gap",
          id: `gap-${check.id}`,
          head: FIRST,
          scenario: check.id,
          missingCapability: MISSING,
          reason: WHY,
          alternatives: [{ attempted: "The automated regression", result: "It passed." }],
          remedies: ["Accept the gap, or keep the change held."],
        },
      },
    });
  const permissions = () => h.tasks.get(taskId)?.delivery?.liveValidation?.permissions ?? [];
  const stateOf = (request: string) =>
    permissions().find((item) => item.request.id === request)?.state;
  return { ...h, crewmate, taskId, report, plan, permissions, stateOf };
}

const GAP_IDS = CHECKS.map((check) => `gap-${check.id}`);
const ACCEPT = { id: "accept-gaps", label: "Accept the ticked gaps", default: true };
const HOLD = { id: "keep-held", label: "Keep the change held" };

function tickedClick(ticked: string[]) {
  return { answers: [{ name: VALIDATION_GAPS_FIELD, values: ticked, changed: true }] };
}

/** The builder's own gap card for the outgoing check, as it goes up beside its turn's end. */
async function builderGapCard(h: Awaited<ReturnType<typeof gapsRecorded>>) {
  const title = "Proceed without the outgoing check?";
  await h.specs[0]?.onCard?.({
    title,
    body: "<p>You chose no more live trials, so this check has no live run.</p>",
    actions: [ACCEPT, HOLD],
    validationDecision: { request: GAP_IDS[0] as string, action: ACCEPT.id },
  });
  await endTurn(h.crewmate, h.taskId, "The outgoing check's gap waits on your answer.");
  const card = h.supervisor.cards.snapshot().find((entry) => entry.title === title);
  if (!card) throw new Error("the gap card did not go up");
  return card;
}

describe("INF-11899 part G: the captain accepts a task's proof gaps on the first mate's card", () => {
  it("records the ticked gaps on the task, keeps the rest held, and tells the builder", async () => {
    const h = await gapsRecorded();
    const cardId = h.supervisor.addFirstmateCard({
      title: "Proceed without three live checks?",
      body: "<p>On the wrap-up you chose no more live trials. Tick the checks that may go ahead without live proof.</p>",
      actions: [ACCEPT, HOLD],
      taskId: h.taskId,
      validationDecision: {
        request: GAP_IDS[0] as string,
        action: ACCEPT.id,
        gaps: GAP_IDS.slice(1),
      },
    });
    const card = h.supervisor.cards.shown(cardId);
    // The host draws one checklist row per gap, with that check's own words.
    for (const check of CHECKS) expect(card?.body).toContain(check.action);
    expect(card?.body.match(new RegExp(`name="${VALIDATION_GAPS_FIELD}"`, "g"))).toHaveLength(3);

    const ticked = [GAP_IDS[0] as string, GAP_IDS[2] as string];
    h.supervisor.cardActions.act(cardId, ACCEPT.id, "chrome", tickedClick(ticked));
    await tick();

    expect(GAP_IDS.map((id) => [id, h.stateOf(id)])).toEqual([
      [GAP_IDS[0], "approved"],
      [GAP_IDS[1], "declined"],
      [GAP_IDS[2], "approved"],
    ]);
    const steered = h.crewmate.steer.mock.calls.map((call) => JSON.stringify(call[0])).join("\n");
    expect(steered).toContain(
      `Accepted without live proof: ${GAP_IDS[0]}, ${GAP_IDS[2]}. Still held: ${GAP_IDS[1]}.`,
    );
  });

  it("refuses a first mate card naming no task, a request that is not a gap or not on the task, or a merge beside it", async () => {
    const h = await gapsRecorded();
    await h.report("The check needs your approval.", undefined, {
      validation: {
        kind: "request",
        request: { kind: "check", id: "check-peer", head: FIRST, scenario: PEER_ACCOUNT.id },
      },
    });
    const card = {
      title: "Proceed without the live checks?",
      body: "<p>Tick the checks that may go ahead.</p>",
      actions: [ACCEPT, HOLD],
    };
    const before = JSON.stringify(h.permissions());
    expect(() =>
      h.supervisor.addFirstmateCard({
        ...card,
        validationDecision: { request: GAP_IDS[0] as string, action: ACCEPT.id },
      }),
    ).toThrow("Pass task_id with validation_request");
    expect(() =>
      h.supervisor.addFirstmateCard({
        ...card,
        taskId: h.taskId,
        validationDecision: { request: "check-peer", action: ACCEPT.id },
      }),
    ).toThrow("binds only a task's recorded gap requests");
    // A refusal once the task is named carries the way to ask its gaps.
    expect(() =>
      h.supervisor.addFirstmateCard({
        ...card,
        taskId: h.taskId,
        validationDecision: { request: "gap-unknown", action: ACCEPT.id },
      }),
    ).toThrow(`Gap requests a card can ask now: ${GAP_IDS.join(", ")}`);
    expect(() =>
      h.supervisor.addFirstmateCard({
        ...card,
        taskId: h.taskId,
        actions: [
          { ...ACCEPT, effect: { kind: "merge", after: "close" } },
          HOLD,
        ] as typeof card.actions,
        validationDecision: { request: GAP_IDS[0] as string, action: ACCEPT.id },
      }),
    ).toThrow("cannot also merge or send another write");
    expect(JSON.stringify(h.permissions())).toBe(before);
    expect(h.supervisor.cards.snapshot().filter((entry) => entry.author === "firstmate")).toEqual(
      [],
    );
  });

  it("records nothing from a card not bound to the task, and the override's refusal names the bound card", async () => {
    const h = await gapsRecorded();
    // INF-10458's wrap-up card: a first mate decision that no task carries.
    const wrapUp = h.supervisor.addFirstmateCard({
      title: "Wrap up the managed switch?",
      body: "<p>Test outgoing, fix the checks, and show the merge card.</p>",
      actions: [
        { id: "wrap-up", label: "Wrap up: test outgoing, fix checks, merge card", default: true },
        HOLD,
      ],
    });
    h.supervisor.cardActions.act(wrapUp, "wrap-up", "chrome");
    await tick();
    const delegate = firstmateTaskTools({
      options: { supervisor: h.supervisor, tasks: h.tasks },
      turn: { replyFacts: {}, origin: "captain-turn" },
      authority: () => ({ ...NO_AUTHORITY, origin: "captain-choice" }),
      asks: { attach: () => {} },
      noteDelivery: () => {},
    } as unknown as FirstmateTaskToolsHost);
    const updateTask = piToolsOf(createTaskTools(delegate)).find(
      (entry) => entry.name === "update_task",
    ) as unknown as {
      execute(id: string, params: unknown): Promise<{ content: { text: string }[] }>;
    };
    const answer = (
      await updateTask.execute("override", {
        task: h.taskId,
        override: { holds: ["proof"], until: "version", from: wrapUp },
      })
    ).content[0]?.text;
    expect(answer).toContain("Override refused: nothing was recorded.");
    expect(answer).toContain(
      `show your card with task_id ${h.taskId} and validation_request naming its recorded gap requests`,
    );
    expect(answer).toContain(
      `Gap requests a card can ask now: ${GAP_IDS.join(", ")} (version ${FIRST.slice(0, 7)}).`,
    );
    expect(GAP_IDS.map((id) => h.stateOf(id))).toEqual(["requested", "requested", "requested"]);
    expect(h.tasks.get(h.taskId)?.delivery?.override).toBeUndefined();
  });
});

describe("INF-11899 part G: a builder's commit keeps its waiting gap card while the gap stands", () => {
  /** The builder's fix: a commit its next report reads as the task's version. */
  function commitFix(h: Awaited<ReturnType<typeof gapsRecorded>>) {
    vi.mocked(h.workspace.branchHead).mockResolvedValue(FIX);
    h.tasks.delivery.recordChangeEvidence(h.taskId, { validationHead: FIX });
  }

  it("accepts the gap at the fixed version when the commit left the checks unchanged", async () => {
    const h = await gapsRecorded();
    const card = await builderGapCard(h);
    commitFix(h);
    h.supervisor.cardActions.act(card.id, ACCEPT.id, "chrome");
    await tick();
    expect(h.supervisor.cards.shown(card.id)).toBeUndefined();
    expect(h.stateOf(GAP_IDS[0] as string)).toBe("approved");
  });

  it("asks again when the fix also reworded that gap's check", async () => {
    const h = await gapsRecorded();
    const card = await builderGapCard(h);
    commitFix(h);
    await h.plan(
      [
        ...CHECKS.map((check) =>
          check.id === "outgoing-off"
            ? { ...check, signal: "The relay's own session list." }
            : check,
        ),
        PEER_ACCOUNT,
      ],
      1,
    );
    expect(() => h.supervisor.cardActions.act(card.id, ACCEPT.id, "chrome")).toThrow();
    expect(h.stateOf(GAP_IDS[0] as string)).toBe("expired");
    expect(h.supervisor.cards.shown(card.id)?.title).toBe(
      "This validation question needs a new answer",
    );
  });
});

describe("INF-11899 part G: one gap is asked on one card at a time", () => {
  const firstmateCard = (h: Awaited<ReturnType<typeof gapsRecorded>>) =>
    h.supervisor.addFirstmateCard({
      title: "Proceed without the live checks?",
      body: "<p>Tick the checks that may go ahead without live proof.</p>",
      actions: [ACCEPT, HOLD],
      taskId: h.taskId,
      validationDecision: {
        request: GAP_IDS[0] as string,
        action: ACCEPT.id,
        gaps: GAP_IDS.slice(1),
      },
    });

  it("refuses the first mate's card for a gap the builder's card is asking, and that card's click still records it", async () => {
    // INF-10458: the builder's gap card was up when the first mate asked about the same checks.
    const h = await gapsRecorded();
    const card = await builderGapCard(h);
    const before = JSON.stringify(h.permissions());
    expect(() => firstmateCard(h)).toThrow(
      `${GAP_IDS[0]} is already asked on card ${card.id}, which is still up, and the captain answers it there.`,
    );
    expect(() => firstmateCard(h)).not.toThrow("That card is yours");
    expect(() => firstmateCard(h)).toThrow(
      `Gap requests a card can ask now: ${GAP_IDS.slice(1).join(", ")} (version ${FIRST.slice(0, 7)}). Already asked on a card still up, where the captain answers: ${GAP_IDS[0]} on ${card.id}.`,
    );
    expect(JSON.stringify(h.permissions())).toBe(before);
    h.supervisor.cardActions.act(card.id, ACCEPT.id, "chrome");
    await tick();
    expect(h.stateOf(GAP_IDS[0] as string)).toBe("approved");
  });

  it("refuses the builder's card for a gap the first mate's card is asking, and that card's click still records it", async () => {
    const h = await gapsRecorded();
    const cardId = firstmateCard(h);
    const before = JSON.stringify(h.permissions());
    const builderCard = h.specs[0]?.onCard?.({
      title: "Proceed without the outgoing check?",
      body: "<p>You chose no more live trials, so this check has no live run.</p>",
      actions: [ACCEPT, HOLD],
      validationDecision: { request: GAP_IDS[0] as string, action: ACCEPT.id },
    });
    await expect(builderCard).rejects.toThrow(
      `${GAP_IDS[0]} is already asked on card ${cardId}, which is still up, and the captain answers it there.`,
    );
    // The first mate's card is not the builder's to revise or close.
    await expect(builderCard).rejects.not.toThrow("That card is yours");
    // A second card of the first mate's own may be told to revise its first;
    // with every gap asked, the route names where, not a gap to record.
    const second = () =>
      h.supervisor.addFirstmateCard({
        title: "Proceed without the outgoing check?",
        body: "<p>Tick the check that may go ahead.</p>",
        actions: [ACCEPT, HOLD],
        taskId: h.taskId,
        id: "fm-outgoing-gap",
        validationDecision: { request: GAP_IDS[0] as string, action: ACCEPT.id },
      });
    expect(second).toThrow("That card is yours: revise it, or close it and ask the gap here.");
    expect(second).toThrow(
      `Already asked on a card still up, where the captain answers: ${GAP_IDS.map((id) => `${id} on ${cardId}`).join(", ")}.`,
    );
    expect(second).not.toThrow("records an inconclusive run");
    expect(JSON.stringify(h.permissions())).toBe(before);
    h.supervisor.cardActions.act(cardId, ACCEPT.id, "chrome", tickedClick([GAP_IDS[0] as string]));
    await tick();
    expect(h.stateOf(GAP_IDS[0] as string)).toBe("approved");
  });

  it("tells the builder to revise its own gap card when its second card asks the same gap", async () => {
    const h = await gapsRecorded();
    const card = await builderGapCard(h);
    const before = JSON.stringify(h.permissions());
    const second = h.specs[0]?.onCard?.({
      title: "Proceed without the outgoing check, again?",
      body: "<p>This check still has no live run.</p>",
      actions: [ACCEPT, HOLD],
      validationDecision: { request: GAP_IDS[0] as string, action: ACCEPT.id },
    });
    await expect(second).rejects.toThrow(
      `${GAP_IDS[0]} is already asked on card ${card.id}, which is still up, and the captain answers it there. That card is yours: revise it, or close it and ask the gap here.`,
    );
    expect(JSON.stringify(h.permissions())).toBe(before);
  });
});
