import type { PullReview } from "@shared/pullReview";
import { describe, expect, it, vi } from "vitest";
import { FakeForge, insertDirectPrTask, setup } from "../../../tests/helpers/prCiHarness";
import {
  type ForgeChange,
  type ForgeCheckState,
  ForgeError,
  type ForgePull,
  type ForgeReadiness,
} from "../forge";
import { createChangeDelivery } from "./changeDelivery";
import type { MergeGuard } from "./changeMerge";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Every order of BOUND events below, each on a fresh task: the slowest Mac
// run of the whole loop took 34 s.
vi.setConfig({ testTimeout: 180_000 });

/**
 * INF-8759 piece 2's rule, as its plan states it: the app marks the crew's
 * draft ready "only on an approved merge for that PR and version, at most
 * once per approval", and "a draft a person returns to after the click is
 * never marked ready again under the same approval".
 *
 * A bounded check: every sequence of up to BOUND events from EVENTS runs on
 * the real ChangeMerge, and after each event the test's own account of the
 * pull request says whether a ready request was due; the forge records each
 * one it got.
 */
const BOUND = 3;
const APPROVED = "feedbeef";

type State = { readiness: ForgeReadiness; head: string; used: Set<string> };
type Event = {
  name: string;
  /** The merge this event asks for, if any, against the pull request as it stands. */
  merge?: (state: State) => MergeGuard | undefined;
  /** What a person does where the project lives. */
  person?: (state: State) => void;
};

const guard = (approval: string | undefined, head: string, prNumber = 23): MergeGuard => ({
  head,
  prNumber,
  unattended: false,
  ...(approval ? { approval } : {}),
  beforeDispatch: () => undefined,
});

const EVENTS: Event[] = [
  { name: "click 1 at the approved version", merge: () => guard("approval-1", APPROVED) },
  { name: "click 2 at the version now", merge: (state) => guard("approval-2", state.head) },
  { name: "merge without an approval", merge: () => undefined },
  {
    name: "click 3 for another pull request",
    merge: (state) => guard("approval-3", state.head, 99),
  },
  {
    name: "a person returns it to a draft",
    person: (state) => {
      state.readiness = "draft";
    },
  },
  {
    name: "a person marks it ready",
    person: (state) => {
      state.readiness = "blocked";
    },
  },
  {
    name: "a push",
    person: (state) => {
      state.head = state.head === APPROVED ? "pushed01" : APPROVED;
    },
  },
];

/** The task's pull request #23 as the crew's draft, its checks skipping drafts. */
class DraftForge extends FakeForge {
  readonly state: State = { readiness: "draft", head: APPROVED, used: new Set() };
  readied: { approval: string | undefined; head: string }[] = [];
  /** The approval of the merge in flight, so each ready request names the click that caused it. */
  current: MergeGuard | undefined;
  override states: ForgeCheckState[] = [];
  async pull(number: number): Promise<ForgePull> {
    const review: PullReview =
      this.state.readiness === "draft"
        ? { state: "none", asks: [{ name: "alice" }] }
        : { state: "required", waitsOn: [{ name: "alice" }] };
    return {
      number,
      state: "open",
      merged: false,
      headSha: this.state.head,
      base: "main",
      branch: "fm/task-ab12cd34",
      headRepo: "x/y",
      title: "fix: ship the meter",
      readiness: this.state.readiness,
      review,
    };
  }
  override async changeFor(branch: string) {
    const change = await super.changeFor(branch);
    return change ? { ...change, number: 23, headSha: this.state.head } : null;
  }
  override async markReady(change: ForgeChange, beforeSend: () => void) {
    beforeSend();
    this.readied.push({ approval: this.current?.approval, head: change.headSha });
    this.state.readiness = "blocked";
    this.states = ["pending"];
    return { ...change, draft: false };
  }
}

function* sequences(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of sequences(length - 1)) for (const event of EVENTS) yield [...rest, event];
}

describe("the crew's draft is marked ready only on an approved merge of it, once per approval (bounded)", () => {
  it(`holds for every sequence of up to ${BOUND} of ${EVENTS.length} events`, async () => {
    let cases = 0;
    for (let length = 1; length <= BOUND; length++) {
      for (const sequence of sequences(length)) {
        cases += 1;
        const forge = new DraftForge();
        const harness = setup({ forge });
        await insertDirectPrTask(harness.tasks, harness.repos);
        harness.tasks.delivery.recordChangeEvidence("ab12cd34", {
          prNumber: 23,
          reviewDraft: { number: 23, draft: true },
        });
        const { state } = forge;
        for (const [step, event] of sequence.entries()) {
          event.person?.(state);
          if (!event.merge) continue;
          const asked = event.merge(state);
          // Worked out from the pull request as it stands, never from the code:
          // a ready request is due only for an approval of this pull request
          // at its version now, on a draft, under an approval never used.
          const due =
            asked?.approval !== undefined &&
            asked.prNumber === 23 &&
            asked.head === state.head &&
            state.readiness === "draft" &&
            !state.used.has(asked.approval);
          const before = forge.readied.length;
          forge.current = asked;
          await harness.service.merges.merge("ab12cd34", asked);
          const where = `${sequence.map((item) => item.name).join(" → ")} (step ${step + 1})`;
          expect(forge.readied.length - before, where).toBe(due ? 1 : 0);
          if (due && asked?.approval) state.used.add(asked.approval);
        }
        const approvals = forge.readied.map((ready) => ready.approval);
        expect(new Set(approvals).size, sequence.map((item) => item.name).join(" → ")).toBe(
          approvals.length,
        );
      }
    }
    expect(cases).toBe(EVENTS.length + EVENTS.length ** 2 + EVENTS.length ** 3);
  });
});

/**
 * The orders a spec check of the same rule found (the spec, ReadySend.tla,
 * with its runs, is kept with this change's evidence): with every order of
 * two approvals, two versions, a lost answer and one restart explored, the
 * rule fails when the approval is read only before the send, and when the
 * send is kept only once its answer comes. Each replays here on the real
 * ChangeMerge.
 */
describe("the orders the spec check found", () => {
  async function drafted() {
    const forge = new DraftForge();
    const harness = setup({ forge });
    await insertDirectPrTask(harness.tasks, harness.repos);
    harness.tasks.delivery.recordChangeEvidence("ab12cd34", {
      prNumber: 23,
      reviewDraft: { number: 23, draft: true },
    });
    const sent = () =>
      harness.tasks
        .timeline("ab12cd34")
        .filter((event) => event.text.startsWith("Sent "))
        .map((event) => event.text);
    return { ...harness, forge, sent };
  }

  /** The host takes the ready request, and its answer never reaches the app. */
  function loseAnswer(forge: DraftForge, taken: boolean) {
    forge.markReady = async function (this: DraftForge, change, beforeSend) {
      beforeSend();
      this.readied.push({ approval: this.current?.approval, head: change.headSha });
      if (taken) this.state.readiness = "blocked";
      throw new ForgeError("transient", "the connection closed before the answer");
    };
  }

  it("sends nothing when the approval ends between the pull request's read and the send", async () => {
    const { service, forge } = await drafted();
    // The captain's newer words land while the forge reads the pull request
    // inside its ready step, after every earlier look: only the last look,
    // right before the ready request goes out, sees them.
    let ended = false;
    const ending: MergeGuard = {
      ...guard("approval-1", APPROVED),
      beforeDispatch: () => (ended ? "the captain wrote after approving" : undefined),
    };
    forge.markReady = async function (this: DraftForge, change, beforeSend) {
      ended = true;
      return DraftForge.prototype.markReady.call(this, change, beforeSend);
    };
    const answer = await service.merges.merge("ab12cd34", ending);
    expect(answer).toMatchObject({ ok: false, stop: "guidance" });
    expect(forge.readied).toEqual([]);
  });

  it("never sends again under the approval whose answer was lost, even after a restart", async () => {
    const { service, forge, tasks, repos, presentations, sent } = await drafted();
    loseAnswer(forge, false);
    forge.current = guard("approval-1", APPROVED);
    const lost = await service.merges.merge("ab12cd34", forge.current);
    expect(lost).toMatchObject({ ok: false });
    expect(forge.readied).toHaveLength(1);
    expect(tasks.get("ab12cd34")?.delivery?.reviewDraft?.sent).toMatchObject({
      approval: "approval-1",
      unanswered: true,
    });

    // The app restarts: a new delivery service over the same task record.
    const restarted = createChangeDelivery({
      tasks,
      repos,
      forgeFor: () => forge,
      presentations,
      validateRange: async () => {},
      proofDir: () => "",
    });
    const again = await restarted.merges.merge("ab12cd34", forge.current);
    expect(again).toMatchObject({
      ok: false,
      stop: "draft",
      plain: "the ready request got no answer, and it still reads as a draft",
    });
    expect(forge.readied).toHaveLength(1);
    expect(sent()).toEqual([]);

    // A new click sends it again.
    forge.markReady = DraftForge.prototype.markReady;
    forge.current = guard("approval-2", APPROVED);
    await restarted.merges.merge("ab12cd34", forge.current);
    expect(forge.readied.map((ready) => ready.approval)).toEqual(["approval-1", "approval-2"]);
  });

  it("says the send went once the host reads ready a draft whose answer was lost", async () => {
    const { service, forge, tasks, sent } = await drafted();
    loseAnswer(forge, true);
    forge.current = guard("approval-1", APPROVED);
    await service.merges.merge("ab12cd34", forge.current);
    await service.merges.merge("ab12cd34", forge.current);
    expect(forge.readied).toHaveLength(1);
    expect(sent()).toEqual(["Sent #23 for review; GitHub asked @alice."]);
    expect(tasks.get("ab12cd34")?.delivery?.reviewDraft?.sent).toMatchObject({
      approval: "approval-1",
      asked: [{ name: "alice" }],
    });
    expect(tasks.get("ab12cd34")?.delivery?.reviewDraft?.sent?.unanswered).toBeUndefined();
  });
});
