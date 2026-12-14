/**
 * A captain's marked line a computer that runs work refused as longer than one frame of its link
 * (`CrewWatch.releaseTooLong`; docs/inbox.md): set aside after its last attempt, it keeps the
 * refusal and holds the kept merge, and the first mate's next message puts it back only once the
 * order that would carry it fits (`CrewFacts.guidanceUnfit`). Each drives a public door of
 * `CrewSteer` and `CrewWatch` over a link framed as the connection frames it, and reads the
 * session's orders, the lane, the wakes and the kept merge's hold.
 */

import { FIRST_SPELLING } from "@shared/codeNames";
import { CONNECTION_MAX_FRAME_BYTES } from "@shared/connection";
import type { SummaryPoint } from "@shared/summaryPoint";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  reboot,
  tick,
  workComputer,
} from "../../../tests/helpers/crewHarness";
import {
  type Frame,
  framedPlaced,
  homeCount,
  linkRoom,
  MINI,
  readFrame,
  running,
  sha256,
  through,
} from "../../../tests/helpers/framedLink";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { CLAUDE_CONTROL_PROFILE } from "../claude/claudeQueryCore";
import { OrderTooLongError } from "../connection/orderFrame";
import { initOverflowDir } from "../overflow";
import { SESSION_COMPACTION, summaryCompaction } from "../session/compaction";
import { FIRSTMATE_RECIPIENT, INBOX_ATTEMPT_MAX, type InboxRow } from "../storage/inboxStore";
import { declareMergeGuidance, keptNote, outstandingGuidance } from "./mergeAuthorization";
import { conversationRestartWake } from "./turnWakes";
import { guidanceMarkOf, guidanceOf, laneTurnText, RESTART_REPLAY_NOTE, renderWake } from "./wakes";

fakeCrewTimersEachTest();
// Each case spies on its own supervisor's approvals, and a spy left in place keeps the object it
// replaced a method on: here the whole case, with every frame-sized order it relayed, for every
// later file its shared worker runs.
afterEach(() => {
  vi.restoreAllMocks();
});

describe("a line its computer's link refused as longer than one frame", () => {
  // A Crewmate tab line carries at most four pictures and 4,000 characters, which always fit one
  // frame; the first mate's message has no such bound. Here it relays the captain's words, so it
  // holds the kept merge, in more words than one frame carries. Each try is refused before it is
  // sent and spends one of its attempts; after the last the lane sets it aside, whole, holding the
  // merge, while the first mate's own message and a later captain's line go. The first mate's next message leaves it set aside while
  // the task still runs on that computer, and its own words go; once the task runs on this Mac,
  // where no frame bounds a prompt, the message after puts it back and it arrives.
  it("keeps a message no frame of a work computer's link can carry set aside, and holding, until the task runs on this Mac", async () => {
    // Its words past a wake's excerpt spill to a file, as the app's own folder keeps them.
    initOverflowDir(scratchDir("infinitary-crew-delivery-overflow-"));
    const h = await running({ folders: () => undefined, takesResponses: () => true });
    h.tasks.placement.setDevice(h.taskId, MINI);
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    // The harness keeps no pull request, whose identity check would end the approval at a turn's
    // end; a real one's preflight answers this wait while the guidance is outstanding.
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    h.supervisor.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => {
        h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
      },
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    h.crewmate.finishPrompt();
    await tick();
    const frames: Frame[] = [];
    const prompt = h.crewmate.prompt;
    through(h.crewmate, framedPlaced(h.taskId, frames));
    const authorization = () => {
      const kept = h.tasks.get(h.taskId)?.delivery?.mergeAuthorization;
      if (!kept) throw new Error("the kept merge approval ended");
      return kept;
    };
    const held = () =>
      h.supervisor.settling.approvals.guardOf(h.taskId, authorization(), true).held?.();

    await h.supervisor.steer.steerCrewmate(
      h.taskId,
      `Big message. ${"a".repeat(CONNECTION_MAX_FRAME_BYTES)}`,
      "firstmate",
      { captainWords: true, response: { mode: "expected" } },
    );
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    await tick();
    expect(frames[0]?.bytes).toBeGreaterThan(CONNECTION_MAX_FRAME_BYTES);
    const big = h.inbox
      .allFor(h.taskId)
      .find((row) => laneTurnText([row]).includes("Big message."));
    if (!big) throw new Error("the big message left the lane");
    expect(guidanceMarkOf(big.facts)).toBeDefined();
    const request = h.inbox.pendingResponses(h.taskId).find((asked) => asked.inboxId === big.id);
    if (!request) throw new Error("the big message asked for no answer");
    // Neither its words nor their excerpt ride a prompt it is not in.
    const without = (frame: Frame | undefined) => {
      expect(frame?.text).not.toContain("Big message.");
      expect(frame?.text).not.toContain(request.id);
    };
    expect(h.tasks.get(h.taskId)?.status).toBe("active");

    // A message of the first mate's own, which holds no merge, goes meanwhile.
    await h.supervisor.steer.steerCrewmate(h.taskId, "Message beside it.", "firstmate");
    await vi.waitFor(() => expect(frames).toHaveLength(2));
    expect(frames[1]?.text).toContain("Message beside it.");
    without(frames[1]);
    h.crewmate.finishPrompt();
    await tick();

    const sweep = async () => {
      for (let hour = 1; hour <= 16; hour += 1) {
        vi.setSystemTime(Date.now() + 3_600_000);
        await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
        await tick();
      }
    };
    await sweep();
    const tries = () => frames.filter((frame) => frame.text.includes("Big message.")).length;
    expect(tries()).toBe(INBOX_ATTEMPT_MAX);
    expect(h.inbox.get(big.id)?.escalatedAt).not.toBeNull();
    expect(guidanceOf(h.inbox.get(big.id)?.facts)?.refused).toEqual({
      bytes: frames.filter((frame) => frame.text.includes("Big message.")).at(-1)?.bytes,
      // Its prompts went at one-digit ids in the own spelling, which add nothing to the weight.
    });
    expect(held()).toContain("longer than one order to a computer that runs work can carry");
    const wakes = h.inbox
      .allFor(FIRSTMATE_RECIPIENT)
      .filter((row) => row.facts?.kind === "guidance-set-aside")
      .map(renderWake);
    expect(wakes).toHaveLength(1);
    // Its line alone passes the frame: the wake says no shorter order makes it fit.
    expect(wakes[0]).toContain("alone, are longer than one order to a computer that runs work");
    expect(wakes[0]).not.toContain("once less rides beside them");
    expect(wakes[0]).not.toContain("a".repeat(100_000));

    // Set aside, it holds no captain's line back, and declaring that line leaves the merge held.
    await h.supervisor.steer.steerFromCrewmateTab(h.taskId, "Line after it.");
    await vi.waitFor(() =>
      expect(frames.some((frame) => frame.text.includes("Line after it."))).toBe(true),
    );
    without(frames.find((frame) => frame.text.includes("Line after it.")));
    h.crewmate.finishPrompt();
    await tick();
    const afterMark = authorization().guidance?.latest;
    if (afterMark === undefined) throw new Error("the captain's line carried no mark");
    expect(afterMark).toBeGreaterThan(guidanceMarkOf(big.facts) ?? Number.POSITIVE_INFINITY);
    expect(
      declareMergeGuidance(
        h.tasks,
        h.taskId,
        { mark: afterMark, impact: "none", evidence: "It asks for nothing new." },
        Date.now(),
      ).read,
    ).toBe(true);
    expect(held()).toContain("set aside");

    // Still on that computer: the first mate's next message goes, the big one stays set aside.
    await h.supervisor.steer.steerCrewmate(h.taskId, "Any news?", "firstmate");
    expect(h.inbox.get(big.id)?.escalatedAt).not.toBeNull();
    await vi.waitFor(() =>
      expect(frames.some((frame) => frame.text.includes("Any news?"))).toBe(true),
    );
    without(frames.find((frame) => frame.text.includes("Any news?")));
    h.crewmate.finishPrompt();
    await sweep();
    expect(tries()).toBe(INBOX_ATTEMPT_MAX);
    expect(h.inbox.get(big.id)?.escalatedAt).not.toBeNull();
    expect(held()).toContain("set aside");

    // Another computer that runs work frames orders alike: the message after leaves it set aside.
    h.tasks.placement.setDevice(h.taskId, "studio-device");
    await h.supervisor.steer.steerCrewmate(h.taskId, "Still there?", "firstmate");
    await vi.waitFor(() =>
      expect(frames.some((frame) => frame.text.includes("Still there?"))).toBe(true),
    );
    without(frames.find((frame) => frame.text.includes("Still there?")));
    expect(h.inbox.get(big.id)?.escalatedAt).not.toBeNull();
    h.crewmate.finishPrompt();
    await tick();

    // On this Mac, the message after puts it back, and the next prompt carries it.
    h.tasks.placement.setDevice(h.taskId, null);
    Object.assign(h.crewmate, { answersPrompts: undefined, promptOverflow: undefined });
    h.crewmate.prompt = prompt;
    const handed = h.crewmate.promptCalls.length;
    await h.supervisor.steer.steerCrewmate(h.taskId, "Over to you.", "firstmate");
    await vi.waitFor(() => expect(h.crewmate.promptCalls.length).toBeGreaterThan(handed));
    const carried = h.crewmate.promptCalls.slice(handed).map(String);
    const back = carried.find((text) => text.includes("Big message."));
    expect(back).toContain(request.id);
    expect(held()).toContain(`mark ${guidanceMarkOf(h.inbox.get(big.id)?.facts)})`);
  });

  // The first mate relays the captain's words in a message that fits one frame on its own and passes
  // it once the prompt lists the pending questions beside it. Its computer's link refuses that
  // prompt, so the lane keeps the refusal on the row with the refused frame's length. The app
  // quits after the third refusal and the sweep at the next launch, with no runtime, sets the row
  // aside: it still holds the kept merge, and the wake and the hold say it waits until it fits.
  // The first mate's next message leaves it set aside, its attempts unspent, while nothing changed.
  // The link refused it by less than the whole pending-requests block, heading and end included,
  // so once the requests beside it are cancelled the message after puts it back on the same computer.
  it("keeps a message its computer refused with the prompt's context set aside across a restart until it fits", async () => {
    initOverflowDir(scratchDir("infinitary-crew-delivery-overflow-"));
    const h = await running({ folders: () => undefined, takesResponses: () => true });
    h.tasks.placement.setDevice(h.taskId, MINI);
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    const question = Array.from(
      { length: 105 },
      (_, at) => `${at + 1}. Did the meter count press ${at + 1}, and which reading showed it?`,
    ).join("\n");
    await h.supervisor.steer.steerCrewmate(h.taskId, question, "firstmate", {
      response: { mode: "expected" },
    });
    await tick();
    const [told, , order] = h.crewmate.steer.mock.calls[0] ?? [];
    h.crewmate.emit({
      type: "input_read",
      textSha256: sha256(String(told)),
      entry: "id:u1",
      order,
    });
    await tick();
    h.crewmate.finishPrompt();
    await tick();
    const frames: Frame[] = [];
    const placed = framedPlaced(h.taskId, frames);
    through(h.crewmate, placed);
    const relay = (words: string) =>
      h.supervisor.steer.steerCrewmate(h.taskId, words, "firstmate", {
        captainWords: true,
        response: { mode: "expected" },
      });
    const rowOf = (words: string) => {
      const row = [...h.inbox.allFor(h.taskId), ...h.inbox.inFlight(h.taskId)].find((each) =>
        laneTurnText([each]).includes(words),
      );
      if (!row) throw new Error(`no lane row carries ${words}`);
      return row;
    };
    const bare = (row: InboxRow) =>
      placed.promptOverflow(laneTurnText([row])) - 4096 + CONNECTION_MAX_FRAME_BYTES;

    // A short relay of the same kind measures what the row and the prompt's context add.
    await relay("Probe.");
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    const probe = rowOf("Probe.");
    const probeBare = bare(probe);
    const context = (frames[0] as Frame).bytes - probeBare;
    expect(context).toBeGreaterThan(4096);
    await readFrame(h, h.taskId, h.crewmate, frames[0], probe.id, "id:u2");
    h.crewmate.finishPrompt();
    await tick();
    const probeMark = guidanceMarkOf(probe.facts) ?? 0;
    declareMergeGuidance(
      h.tasks,
      h.taskId,
      { mark: probeMark, impact: "none", evidence: "It asks for nothing new." },
      Date.now(),
    );

    const fill = CONNECTION_MAX_FRAME_BYTES - 16 - probeBare + "Probe.".length;
    await relay(`Big message. ${"a".repeat(fill - "Big message. ".length)}`);
    await vi.waitFor(() => expect(frames).toHaveLength(2));
    await tick();
    const big = rowOf("Big message.");
    expect(bare(big)).toBeLessThanOrEqual(CONNECTION_MAX_FRAME_BYTES);
    expect(frames[1]?.bytes).toBeGreaterThan(CONNECTION_MAX_FRAME_BYTES);
    const tries = () => frames.filter((frame) => frame.text.includes("Big message.")).length;
    for (let hour = 1; hour <= 16 && tries() < INBOX_ATTEMPT_MAX; hour += 1) {
      vi.setSystemTime(Date.now() + 3_600_000);
      await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
      await tick();
    }
    expect(tries()).toBe(INBOX_ATTEMPT_MAX);
    expect(h.inbox.get(big.id)?.escalatedAt).toBeNull();
    expect(guidanceOf(h.inbox.get(big.id)?.facts)?.refused).toEqual({
      bytes: frames.filter((frame) => frame.text.includes("Big message.")).at(-1)?.bytes,
      // Its prompts went at one-digit ids in the own spelling, which add nothing to the weight.
    });
    await h.supervisor.disposeAll();

    const boot = fakeCrewmate();
    const after: Frame[] = [];
    through(boot, framedPlaced(h.taskId, after));
    const factory = {
      backend: "claude" as const,
      controlProfile: CLAUDE_CONTROL_PROFILE,
      open: async () => boot,
    };
    const fresh = reboot(
      h,
      vi.fn(async () => boot),
      {
        machines: workComputer(MINI, "Studio Mac mini", {
          frameRoom: linkRoom(boot),
          folders: () => ({ work: "/tmp/wt", sessions: "/tmp/sessions" }),
          reportsFolds: () => true,
          factories: () => ({ claude: factory, pi: { ...factory, backend: "pi" as const } }),
          takesResponses: () => true,
        }),
      },
    );
    vi.spyOn(fresh.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    fresh.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => {
        h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
      },
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    vi.setSystemTime(Date.now() + 3_600_000);
    await fresh.watch.sweepTaskLane(h.taskId, Date.now());
    await tick();
    expect(h.inbox.get(big.id)?.escalatedAt).not.toBeNull();
    const wakes = h.inbox
      .allFor(FIRSTMATE_RECIPIENT)
      .filter((row) => row.facts?.kind === "guidance-set-aside")
      .map(renderWake);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toContain(
      "puts back only those the order that would carry them then can take",
    );
    expect(wakes[0]).not.toContain("alone, are longer than one order");
    const authorization = () => {
      const kept = h.tasks.get(h.taskId)?.delivery?.mergeAuthorization;
      if (!kept) throw new Error("the kept merge approval ended");
      return kept;
    };
    const held = () => fresh.settling.approvals.guardOf(h.taskId, authorization(), true).held?.();
    expect(held()).toContain("too long for the order that would carry them now");
    // The first mate's line on the kept merge's wait names the same way on.
    expect(
      keptNote(
        "captain",
        "guidance",
        "a".repeat(40),
        "GitHub",
        undefined,
        undefined,
        undefined,
        fresh.settling.approvals.guidanceHoldOf(h.taskId, authorization()),
      ),
    ).toContain("move_task it to this computer");

    // Unchanged, the next message leaves it set aside, its attempts unspent.
    await fresh.steer.steerCrewmate(h.taskId, "Any news?", "firstmate");
    await vi.waitFor(() =>
      expect(after.some((frame) => frame.text.includes("Any news?"))).toBe(true),
    );
    expect(after.some((frame) => frame.text.includes("Big message."))).toBe(false);
    expect(h.inbox.get(big.id)?.escalatedAt).not.toBeNull();
    expect(h.inbox.get(big.id)?.attempts).toBe(INBOX_ATTEMPT_MAX);
    boot.finishPrompt();
    await tick();

    // Once the requests beside it are cancelled it fits that computer: the next message puts it
    // back there, and its prompt carries it whole, within one frame. With one of them still
    // pending, its block's heading and end alone keep the row past the frame.
    const besideBig = h.inbox
      .pendingResponses(h.taskId)
      .filter((request) => !request.body.includes("Big message."));
    expect(besideBig).toHaveLength(2);
    h.inbox.cancelResponse(besideBig[0]?.id ?? "");
    expect(held()).toContain("too long for the order that would carry them now");
    // The wake queued before stays true read now: it names no move as needed.
    expect(
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .filter((row) => row.facts?.kind === "guidance-set-aside")
        .map(renderWake)[0],
    ).toContain("puts back only those the order that would carry them then can take");
    // The message that cancels the last of them weighs the row without that request's block, so
    // it puts the row back in the same send.
    const sent = after.length;
    await fresh.steer.steerCrewmate(h.taskId, "Over to you.", "firstmate", {
      response: { mode: "guidance-only", cancel: [besideBig[1]?.id ?? ""] },
    });
    await vi.waitFor(() =>
      expect(after.slice(sent).some((frame) => frame.text.includes("Big message."))).toBe(true),
    );
    expect(h.inbox.pendingResponses(h.taskId).map((request) => request.id)).not.toContain(
      besideBig[1]?.id,
    );
    const back = after.slice(sent).find((frame) => frame.text.includes("Big message."));
    expect(back?.bytes).toBeLessThanOrEqual(CONNECTION_MAX_FRAME_BYTES);
    const newMark = guidanceMarkOf(h.inbox.get(big.id)?.facts) ?? 0;
    expect(newMark).toBeGreaterThan(probeMark);
    expect(held()).toContain(`mark ${newMark})`);
    const declare = () =>
      declareMergeGuidance(
        h.tasks,
        h.taskId,
        { mark: newMark, impact: "none", evidence: "It asks for nothing new." },
        Date.now(),
      ).read;
    // Its mark is declared only after the session reads the prompt that carried it back: the
    // record places that read by the entry the read named.
    const reads = () =>
      h.tasks
        .timeline(h.taskId)
        .find((event) => event.kind === "steered" && event.data?.inboxId === big.id)?.data
        ?.prompts as string[] | undefined;
    const readAt = (entry: string) => (reads() ?? []).some((note) => note.endsWith(`@${entry}`));
    expect(readAt("id:u9")).toBe(false);
    boot.emit({
      type: "input_read",
      textSha256: sha256(back?.text ?? ""),
      entry: "id:u9",
      order: back?.orderId,
    });
    await tick();
    expect(readAt("id:u9")).toBe(true);
    expect(declare()).toBe(true);
    expect(outstandingGuidance(authorization())).toBeUndefined();
    await fresh.disposeAll();
  });

  // The summary rule every prompt carries rides the same frame as the relay's words: Automatic
  // names its token ceiling and price step, while "Each model's limit" names nothing. Two relays its
  // computer's link refused under Automatic, with nothing else beside them, go back on that same
  // computer under "Each model's limit" only if the order they would ride then fits one frame as
  // the link frames it, its request id included (`candidateFrameBytes`): one that fits to the byte
  // goes back and the link takes it, one a byte longer under the same id stays set aside. The
  // later one's wake is queued while it would fit and read after the setting turned back, so it
  // names the condition, and the first mate's message then leaves it set aside.
  it("weighs a refused relay by the summary rule its prompt would carry now, to the byte", async () => {
    initOverflowDir(scratchDir("infinitary-crew-delivery-overflow-"));
    let point: SummaryPoint = "automatic";
    const h = await running({ folders: () => undefined }, fakeCrewmate(), {
      summaryPoint: () => point,
    });
    h.tasks.placement.setDevice(h.taskId, MINI);
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    h.supervisor.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => {
        h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
      },
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    h.crewmate.finishPrompt();
    await tick();
    const frames: Frame[] = [];
    through(
      h.crewmate,
      framedPlaced(h.taskId, frames, { compaction: () => summaryCompaction(point) }),
    );
    const relay = (words: string) =>
      h.supervisor.steer.steerCrewmate(h.taskId, words, "firstmate", { captainWords: true });
    const authorization = () => {
      const kept = h.tasks.get(h.taskId)?.delivery?.mergeAuthorization;
      if (!kept) throw new Error("the kept merge approval ended");
      return kept;
    };
    const held = () =>
      h.supervisor.settling.approvals.guardOf(h.taskId, authorization(), true).held?.();
    const tries = (words: string) => frames.filter((frame) => frame.text.includes(words)).length;
    const rowOf = (words: string) => {
      const row = h.inbox.allFor(h.taskId).find((each) => laneTurnText([each]).includes(words));
      if (!row) throw new Error(`no lane row carries ${words}`);
      return row;
    };
    const wakes = () =>
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .filter((row) => row.facts?.kind === "guidance-set-aside")
        .map(renderWake);
    const refuseUntilSpent = async (words: string) => {
      for (let hour = 1; hour <= 16 && tries(words) < INBOX_ATTEMPT_MAX; hour += 1) {
        vi.setSystemTime(Date.now() + 3_600_000);
        await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
        await tick();
      }
      expect(tries(words)).toBe(INBOX_ATTEMPT_MAX);
    };
    const sweepOnce = async () => {
      vi.setSystemTime(Date.now() + 3_600_000);
      await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
      await tick();
    };

    // A short relay of the same kind measures the frame around a relay's words. This link numbers
    // its orders from 1, so each order below, the one put back included, has a one-digit id.
    await relay("Probe.");
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    const probe = (frames[0] as Frame).bytes;
    const probeRow = [...h.inbox.allFor(h.taskId), ...h.inbox.inFlight(h.taskId)].find((each) =>
      laneTurnText([each]).includes("Probe."),
    );
    await readFrame(h, h.taskId, h.crewmate, frames[0], probeRow?.id ?? 0, "id:u2");
    h.crewmate.finishPrompt();
    await tick();
    declareMergeGuidance(
      h.tasks,
      h.taskId,
      {
        mark: guidanceMarkOf(probeRow?.facts) ?? 0,
        impact: "none",
        evidence: "It asks for nothing new.",
      },
      Date.now(),
    );
    // What "Each model's limit" takes off the frame.
    const shrink =
      Buffer.byteLength(JSON.stringify(SESSION_COMPACTION)) -
      Buffer.byteLength(JSON.stringify(summaryCompaction("model")));
    const sized = (opening: string, bytes: number) =>
      `${opening}${"a".repeat(bytes - probe + "Probe.".length - opening.length)}`;
    const fitsTo = CONNECTION_MAX_FRAME_BYTES + shrink;

    // One a byte longer than would fit under "Each model's limit": refused and set aside.
    await relay(sized("Far message. ", fitsTo + 1));
    await vi.waitFor(() => expect(tries("Far message.")).toBe(1));
    expect(frames.find((frame) => frame.text.includes("Far message."))?.bytes).toBe(fitsTo + 1);
    await tick();
    await refuseUntilSpent("Far message.");
    await sweepOnce();
    const far = rowOf("Far message.");
    expect(far.escalatedAt).not.toBeNull();

    // One that would fit to the byte: refused under Automatic, its wake queued once the setting
    // changed and it would fit.
    await relay(sized("Near message. ", fitsTo));
    await vi.waitFor(() => expect(tries("Near message.")).toBe(1));
    expect(frames.find((frame) => frame.text.includes("Near message."))?.bytes).toBe(fitsTo);
    await tick();
    await refuseUntilSpent("Near message.");
    point = "model";
    await sweepOnce();
    const near = rowOf("Near message.");
    expect(near.escalatedAt).not.toBeNull();
    expect(guidanceOf(near.facts)?.refused).toEqual({
      bytes: frames.filter((frame) => frame.text.includes("Near message.")).at(-1)?.bytes,
    });
    expect(wakes()).toHaveLength(2);

    // Read after the setting turned back, the wake promises only what its computer can take then.
    point = "automatic";
    const nearWake = wakes()[1];
    expect(nearWake).toContain("those its computer can take by the time it goes");
    expect(nearWake).toContain(
      "puts back only those the order that would carry them then can take",
    );
    // The one a byte longer still fits alone in a steer, which carries no rule: the wake and the
    // hold name its context, not a move, as the only way on.
    expect(wakes()[0]).toContain(
      "puts back only those the order that would carry them then can take",
    );
    expect(wakes()[0]).not.toContain("alone, are longer than one order");
    expect(held()).toContain("too long for the order that would carry them now");
    const sent = frames.length;
    await h.supervisor.steer.steerCrewmate(h.taskId, "Any news?", "firstmate");
    await vi.waitFor(() =>
      expect(frames.slice(sent).some((frame) => frame.text.includes("Any news?"))).toBe(true),
    );
    expect(frames.slice(sent).some((frame) => frame.text.includes("message. aaa"))).toBe(false);
    expect(h.inbox.get(near.id)?.escalatedAt).not.toBeNull();
    expect(h.inbox.get(near.id)?.attempts).toBe(INBOX_ATTEMPT_MAX);
    h.crewmate.finishPrompt();
    await tick();

    // Under "Each model's limit" the next message puts back the one that fits, whole in one
    // frame, and leaves the one a byte longer set aside.
    point = "model";
    const before = frames.length;
    await h.supervisor.steer.steerCrewmate(h.taskId, "Over to you.", "firstmate");
    await vi.waitFor(() =>
      expect(frames.slice(before).some((frame) => frame.text.includes("Near message."))).toBe(true),
    );
    const back = frames.slice(before).find((frame) => frame.text.includes("Near message."));
    expect(frames.indexOf(back as Frame) + 1).toBeLessThan(10);
    expect(back?.bytes).toBe(CONNECTION_MAX_FRAME_BYTES);
    // The one a byte longer would take the frame and a byte, under an id as short.
    const farLast = frames.filter((frame) => frame.text.includes("Far message.")).at(-1);
    expect((farLast?.bytes ?? 0) - shrink).toBe(CONNECTION_MAX_FRAME_BYTES + 1);
    expect(frames.slice(before).some((frame) => frame.text.includes("Far message."))).toBe(false);
    expect(h.inbox.get(far.id)?.escalatedAt).not.toBeNull();
    expect(authorization().guidance?.stranded?.map((entry) => entry.row)).toEqual([far.id]);
    expect(held()).toContain(`mark ${guidanceMarkOf(h.inbox.get(near.id)?.facts)})`);
  });

  // A connection that has asked ten orders numbers its next with two digits, a byte longer than
  // the shortest id. A relay one byte past the frame at such an id would fit the shortest id to
  // the byte, but `candidateFrameBytes` weighs it as the link frames orders now
  // (`CrewMachines.frameRoom`): the first mate's next message leaves it set aside without trying
  // it again. The count is the home's, so the computer reconnecting in the same spelling leaves
  // the row as far past the frame; reconnecting in the older spelling, a byte shorter, the same
  // row, its context unshortened, goes in a frame exactly at the limit, and its read is declared.
  it("keeps a relay its link refused at a two-digit id set aside until its order fits as the link frames it now", async () => {
    initOverflowDir(scratchDir("infinitary-crew-delivery-overflow-"));
    const point: SummaryPoint = "automatic";
    const h = await running({ folders: () => undefined }, fakeCrewmate(), {
      summaryPoint: () => point,
    });
    h.tasks.placement.setDevice(h.taskId, MINI);
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    h.supervisor.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => {
        h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
      },
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    h.crewmate.finishPrompt();
    await tick();
    const frames: Frame[] = [];
    // This home's connection has asked nine orders for other work.
    const home = homeCount(10);
    through(
      h.crewmate,
      framedPlaced(h.taskId, frames, { compaction: () => summaryCompaction(point), home }),
    );
    const relay = (words: string) =>
      h.supervisor.steer.steerCrewmate(h.taskId, words, "firstmate", { captainWords: true });
    const authorization = () => {
      const kept = h.tasks.get(h.taskId)?.delivery?.mergeAuthorization;
      if (!kept) throw new Error("the kept merge approval ended");
      return kept;
    };
    const held = () =>
      h.supervisor.settling.approvals.guardOf(h.taskId, authorization(), true).held?.();
    const tries = (words: string) => frames.filter((frame) => frame.text.includes(words)).length;
    const rowOf = (words: string) => {
      const row = [...h.inbox.allFor(h.taskId), ...h.inbox.inFlight(h.taskId)].find((each) =>
        laneTurnText([each]).includes(words),
      );
      if (!row) throw new Error(`no lane row carries ${words}`);
      return row;
    };
    const wakes = () =>
      h.inbox.allFor(FIRSTMATE_RECIPIENT).filter((row) => row.facts?.kind === "guidance-set-aside");
    const sweep = async () => {
      vi.setSystemTime(Date.now() + 3_600_000);
      await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
      await tick();
    };

    await relay("Probe.");
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    const probe = rowOf("Probe.");
    await readFrame(h, h.taskId, h.crewmate, frames[0], probe.id, "id:u2");
    h.crewmate.finishPrompt();
    await tick();
    declareMergeGuidance(
      h.tasks,
      h.taskId,
      {
        mark: guidanceMarkOf(probe.facts) ?? 0,
        impact: "none",
        evidence: "It asks for nothing new.",
      },
      Date.now(),
    );
    const opening = "Edge message. ";
    await relay(
      `${opening}${"a".repeat(CONNECTION_MAX_FRAME_BYTES + 1 - (frames[0] as Frame).bytes + "Probe.".length - opening.length)}`,
    );
    await vi.waitFor(() => expect(tries("Edge message.")).toBe(1));
    expect(frames.at(-1)?.bytes).toBe(CONNECTION_MAX_FRAME_BYTES + 1);
    await tick();
    for (let hour = 1; hour <= 16 && tries("Edge message.") < INBOX_ATTEMPT_MAX; hour += 1)
      await sweep();
    await sweep();
    const edge = rowOf("Edge message.");
    expect(edge.escalatedAt).not.toBeNull();
    expect(wakes()).toHaveLength(1);

    // The link refused it two digits into its count, which added one byte to its frame: weighed as
    // that link frames it now, the order that would carry it is no shorter, so the next message
    // goes alone and leaves it set aside, untried and holding.
    expect(guidanceOf(edge.facts)?.refused).toEqual({ bytes: CONNECTION_MAX_FRAME_BYTES + 1 });
    await h.supervisor.steer.steerCrewmate(h.taskId, "Any news?", "firstmate");
    await vi.waitFor(() =>
      expect(frames.some((frame) => frame.text.includes("Any news?"))).toBe(true),
    );
    h.crewmate.finishPrompt();
    await tick();
    await sweep();
    expect(tries("Edge message.")).toBe(INBOX_ATTEMPT_MAX);
    expect(h.inbox.get(edge.id)?.escalatedAt).not.toBeNull();
    expect(authorization().guidance?.stranded?.map((entry) => entry.row)).toEqual([edge.id]);
    const hold = () => h.supervisor.settling.approvals.guidanceHoldOf(h.taskId, authorization());
    expect(hold()).toMatchObject({
      setAside: guidanceMarkOf(h.inbox.get(edge.id)?.facts),
      unfit: "context",
    });
    expect(
      keptNote(
        "captain",
        "guidance",
        "a".repeat(40),
        "GitHub",
        undefined,
        undefined,
        undefined,
        hold(),
      ),
    ).toContain("too long for the order that would carry them now");
    expect(wakes()).toHaveLength(1);

    // The computer reconnects in the same spelling: the home's count goes on, so the row is
    // still past the frame and the next message leaves it set aside, untried.
    through(
      h.crewmate,
      framedPlaced(h.taskId, frames, { compaction: () => summaryCompaction(point), home }),
    );
    expect(held()).toContain("too long for the order that would carry them now");
    await h.supervisor.steer.steerCrewmate(h.taskId, "Still there?", "firstmate");
    await vi.waitFor(() =>
      expect(frames.some((frame) => frame.text.includes("Still there?"))).toBe(true),
    );
    h.crewmate.finishPrompt();
    await tick();
    await sweep();
    expect(tries("Edge message.")).toBe(INBOX_ATTEMPT_MAX);
    expect(h.inbox.get(edge.id)?.escalatedAt).not.toBeNull();
    expect(home.next).toBeGreaterThan(10);

    // It reconnects in the older spelling, a byte shorter: the same row, with the same summary
    // rule beside it, now fits that link to the byte under the home's two-digit count.
    through(
      h.crewmate,
      framedPlaced(h.taskId, frames, {
        compaction: () => summaryCompaction(point),
        home,
        spelling: FIRST_SPELLING,
      }),
    );
    expect(held()).not.toContain("too long for the order that would carry them now");
    const before = frames.length;
    await h.supervisor.steer.steerCrewmate(h.taskId, "Over to you.", "firstmate");
    await vi.waitFor(() =>
      expect(frames.slice(before).some((frame) => frame.text.includes("Edge message."))).toBe(true),
    );
    const back = frames.slice(before).find((frame) => frame.text.includes("Edge message."));
    expect(back?.channel).toBe("inf:session:prompt");
    expect(back?.bytes).toBe(CONNECTION_MAX_FRAME_BYTES);
    expect(tries("Edge message.")).toBe(INBOX_ATTEMPT_MAX + 1);
    const mark = guidanceMarkOf(h.inbox.get(edge.id)?.facts) ?? 0;
    expect(held()).toContain(`mark ${mark})`);
    await readFrame(h, h.taskId, h.crewmate, back, edge.id, "id:u9");
    expect(
      declareMergeGuidance(
        h.tasks,
        h.taskId,
        { mark, impact: "none", evidence: "It asks for nothing new." },
        Date.now(),
      ).read,
    ).toBe(true);
  });

  // A quit cut the turn two of the captain's marked lines were in, so each attempt after opens with
  // the replay note, which carries them past one frame: their computer's link refuses them and the
  // lane sets them aside, holding. A row put back loses its cut (`InboxStore.putBack`), so the first
  // mate's next message weighs it without the note: the one that fits to the byte then goes back,
  // whole and without the note, and the one a byte longer stays set aside.
  it("weighs a cut line as it goes back, without the replay note its cut added", async () => {
    initOverflowDir(scratchDir("infinitary-crew-delivery-overflow-"));
    let reachable = true;
    const h = await running({ folders: () => undefined, ready: () => reachable });
    h.tasks.placement.setDevice(h.taskId, MINI);
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    h.supervisor.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => {
        h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
      },
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    h.crewmate.finishPrompt();
    await tick();
    const frames: Frame[] = [];
    through(h.crewmate, framedPlaced(h.taskId, frames));
    const authorization = () => {
      const kept = h.tasks.get(h.taskId)?.delivery?.mergeAuthorization;
      if (!kept) throw new Error("the kept merge approval ended");
      return kept;
    };
    const relay = (words: string) =>
      h.supervisor.steer.steerCrewmate(h.taskId, words, "firstmate", { captainWords: true });
    const rowOf = (words: string) => {
      const row = [...h.inbox.allFor(h.taskId), ...h.inbox.inFlight(h.taskId)].find((each) =>
        laneTurnText([each]).includes(words),
      );
      if (!row) throw new Error(`no lane row carries ${words}`);
      return row.id;
    };
    const sweep = async () => {
      vi.setSystemTime(Date.now() + 3_600_000);
      await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
      await tick();
    };
    const tries = (words: string) => frames.filter((frame) => frame.text.includes(words)).length;
    const refuseUntilSpent = async (words: string) => {
      for (let hour = 1; hour <= 16 && tries(words) < INBOX_ATTEMPT_MAX; hour += 1) await sweep();
      expect(tries(words)).toBe(INBOX_ATTEMPT_MAX);
    };

    // A short relay of the same kind measures the frame around a relay's words; this link's ids
    // here have one digit.
    await relay("Probe.");
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    const probe = rowOf("Probe.");
    const probeMark = guidanceMarkOf(h.inbox.get(probe)?.facts) ?? 0;
    const probeBytes = (frames[0] as Frame).bytes;
    await readFrame(h, h.taskId, h.crewmate, frames[0], probe, "id:u2");
    h.crewmate.finishPrompt();
    await tick();
    declareMergeGuidance(
      h.tasks,
      h.taskId,
      { mark: probeMark, impact: "none", evidence: "It asks for nothing new." },
      Date.now(),
    );
    const sized = (opening: string, bytes: number) =>
      `${opening}${"a".repeat(bytes - probeBytes + "Probe.".length - opening.length)}`;
    // Kept on the lane while the computer is out of reach, both are in the turn a quit cuts once it
    // is back, and the next launch gives their attempts back.
    reachable = false;
    await relay(sized("Cut message. ", CONNECTION_MAX_FRAME_BYTES));
    await relay(sized("Long message. ", CONNECTION_MAX_FRAME_BYTES + 1));
    const cut = rowOf("Cut message.");
    const long = rowOf("Long message.");
    expect(frames).toHaveLength(1);
    h.inbox.markDelivered([cut, long]);
    h.inbox.resetInFlight();
    reachable = true;
    expect(h.inbox.get(cut)?.cuts).toBe(1);
    expect(h.inbox.get(long)?.cuts).toBe(1);

    await refuseUntilSpent("Cut message.");
    await refuseUntilSpent("Long message.");
    await sweep();
    const refused = frames.filter((frame) => frame.text.includes("message. aaa"));
    expect(refused).toHaveLength(2 * INBOX_ATTEMPT_MAX);
    for (const frame of refused) {
      expect(frame.text.startsWith(RESTART_REPLAY_NOTE)).toBe(true);
      expect(frame.bytes).toBeGreaterThan(CONNECTION_MAX_FRAME_BYTES);
    }
    expect(h.inbox.get(cut)?.escalatedAt).not.toBeNull();
    expect(h.inbox.get(long)?.escalatedAt).not.toBeNull();

    const before = frames.length;
    await h.supervisor.steer.steerCrewmate(h.taskId, "Over to you.", "firstmate");
    await vi.waitFor(() =>
      expect(frames.slice(before).some((frame) => frame.text.includes("Cut message."))).toBe(true),
    );
    const back = frames.slice(before).find((frame) => frame.text.includes("Cut message."));
    expect(frames.indexOf(back as Frame) + 1).toBeLessThan(10);
    expect(back?.text).not.toContain(RESTART_REPLAY_NOTE);
    expect(back?.bytes).toBe(CONNECTION_MAX_FRAME_BYTES);
    expect(h.inbox.get(cut)?.cuts).toBe(0);
    expect(frames.slice(before).some((frame) => frame.text.includes("Long message."))).toBe(false);
    expect(h.inbox.get(long)?.escalatedAt).not.toBeNull();
    expect(authorization().guidance?.stranded?.map((entry) => entry.row)).toEqual([long]);
  });

  // The first mate relays the captain's words that pass one frame only with the summary rule every
  // prompt carries; a steer carries no rule. The link refuses the prompts and the lane sets the
  // relay aside, holding. While the task idles, its next message would ride a prompt, so the relay
  // stays set aside. Sent while a turn runs there, the first mate's message goes into that turn as
  // a native steer, so it puts the relay back ahead of it, and the steer carries it within one
  // frame; its mark is declared only after the session reads that steer.
  it("puts a relay back as a native steer into a running turn when only a prompt's rule kept it out", async () => {
    initOverflowDir(scratchDir("infinitary-crew-delivery-overflow-"));
    const h = await running({ folders: () => undefined });
    h.tasks.placement.setDevice(h.taskId, MINI);
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    h.supervisor.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => {
        h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
      },
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    h.crewmate.finishPrompt();
    await tick();
    const frames: Frame[] = [];
    through(h.crewmate, framedPlaced(h.taskId, frames));
    const relay = (words: string) =>
      h.supervisor.steer.steerCrewmate(h.taskId, words, "firstmate", { captainWords: true });
    const authorization = () => {
      const kept = h.tasks.get(h.taskId)?.delivery?.mergeAuthorization;
      if (!kept) throw new Error("the kept merge approval ended");
      return kept;
    };
    const held = () =>
      h.supervisor.settling.approvals.guardOf(h.taskId, authorization(), true).held?.();
    const rowOf = (words: string) => {
      const row = [...h.inbox.allFor(h.taskId), ...h.inbox.inFlight(h.taskId)].find((each) =>
        laneTurnText([each]).includes(words),
      );
      if (!row) throw new Error(`no lane row carries ${words}`);
      return row;
    };
    const tries = (words: string) => frames.filter((frame) => frame.text.includes(words)).length;
    const sweep = async () => {
      vi.setSystemTime(Date.now() + 3_600_000);
      await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
      await tick();
    };

    await relay("Probe.");
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    const probe = rowOf("Probe.");
    await readFrame(h, h.taskId, h.crewmate, frames[0], probe.id, "id:u2");
    h.crewmate.finishPrompt();
    await tick();
    declareMergeGuidance(
      h.tasks,
      h.taskId,
      {
        mark: guidanceMarkOf(probe.facts) ?? 0,
        impact: "none",
        evidence: "It asks for nothing new.",
      },
      Date.now(),
    );
    const opening = "Steer message. ";
    await relay(
      `${opening}${"a".repeat(CONNECTION_MAX_FRAME_BYTES + 1 - (frames[0] as Frame).bytes + "Probe.".length - opening.length)}`,
    );
    await vi.waitFor(() => expect(tries("Steer message.")).toBe(1));
    expect(frames.at(-1)?.bytes).toBe(CONNECTION_MAX_FRAME_BYTES + 1);
    await tick();
    for (let hour = 1; hour <= 16 && tries("Steer message.") < INBOX_ATTEMPT_MAX; hour += 1)
      await sweep();
    await sweep();
    const relayed = rowOf("Steer message.");
    expect(relayed.escalatedAt).not.toBeNull();

    // While it idles, the wait, the hold and the wake name the steer a running turn takes as one
    // way back, with no shorter prompt context and no move needed for it.
    const steerWay = "as a steer into a turn running there";
    expect(held()).toContain(steerWay);
    expect(
      keptNote(
        "captain",
        "guidance",
        "a".repeat(40),
        "GitHub",
        undefined,
        undefined,
        undefined,
        h.supervisor.settling.approvals.guidanceHoldOf(h.taskId, authorization()),
      ),
    ).toContain(`${steerWay} carries the words alone`);
    const wake = h.inbox
      .allFor(FIRSTMATE_RECIPIENT)
      .filter((row) => row.facts?.kind === "guidance-set-aside")
      .map(renderWake);
    expect(wake).toHaveLength(1);
    expect(wake[0]).toContain(`${steerWay} carries the words alone`);
    // Idle, the next message rides a prompt with its rule, so the relay stays set aside.
    await h.supervisor.steer.steerCrewmate(h.taskId, "Any news?", "firstmate");
    await vi.waitFor(() =>
      expect(frames.some((frame) => frame.text.includes("Any news?"))).toBe(true),
    );
    expect(tries("Steer message.")).toBe(INBOX_ATTEMPT_MAX);
    expect(h.inbox.get(relayed.id)?.escalatedAt).not.toBeNull();

    // That prompt's turn runs there: the next message goes into it as a steer, ahead of which the
    // relay goes back, carried whole by a steer within one frame.
    const before = frames.length;
    await h.supervisor.steer.steerCrewmate(h.taskId, "Over to you.", "firstmate");
    await vi.waitFor(() =>
      expect(frames.slice(before).some((frame) => frame.text.includes("Steer message."))).toBe(
        true,
      ),
    );
    const back = frames.slice(before).find((frame) => frame.text.includes("Steer message."));
    expect(back?.channel).toBe("inf:session:steer");
    expect(back?.bytes).toBeLessThanOrEqual(CONNECTION_MAX_FRAME_BYTES);
    const mark = guidanceMarkOf(h.inbox.get(relayed.id)?.facts) ?? 0;
    expect(held()).toContain(`mark ${mark})`);
    await readFrame(h, h.taskId, h.crewmate, back, relayed.id, "id:u7");
    expect(
      declareMergeGuidance(
        h.tasks,
        h.taskId,
        { mark, impact: "none", evidence: "It asks for nothing new." },
        Date.now(),
      ).read,
    ).toBe(true);
    expect(outstandingGuidance(authorization())).toBeUndefined();
  });

  // A relay its link refused only as a prompt, with the prompt's summary rule, goes back on the
  // first mate's next relay as a steer into a running turn. That steer fails for another reason
  // and the turn ends, so the next prompt carries it and the link refuses it again: it is set
  // aside after those two attempts, still holding, and the relay that put it back waits behind it.
  // Only the marks they carry now hold the merge. A later message into a running turn puts it
  // back as a steer of the same weight, which the same computer takes, since the link refused the
  // prompt, never that steer; the waiting relay takes a new mark after it, retiring its old one.
  it("keeps a relay's prompt refusal apart from the steer that later carries it", async () => {
    initOverflowDir(scratchDir("infinitary-crew-delivery-overflow-"));
    const h = await running({ folders: () => undefined });
    h.tasks.placement.setDevice(h.taskId, MINI);
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    h.supervisor.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => {
        h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
      },
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    h.crewmate.finishPrompt();
    await tick();
    const frames: Frame[] = [];
    // Its first steer is refused as a turn that did not take it; every order before it is a prompt.
    through(h.crewmate, framedPlaced(h.taskId, frames, { refuseSteers: 1 }));
    const relay = (words: string) =>
      h.supervisor.steer.steerCrewmate(h.taskId, words, "firstmate", { captainWords: true });
    const authorization = () => {
      const kept = h.tasks.get(h.taskId)?.delivery?.mergeAuthorization;
      if (!kept) throw new Error("the kept merge approval ended");
      return kept;
    };
    const held = () =>
      h.supervisor.settling.approvals.guardOf(h.taskId, authorization(), true).held?.();
    const rowOf = (words: string) => {
      const row = [...h.inbox.allFor(h.taskId), ...h.inbox.inFlight(h.taskId)].find((each) =>
        laneTurnText([each]).includes(words),
      );
      if (!row) throw new Error(`no lane row carries ${words}`);
      return row;
    };
    const tries = (words: string) => frames.filter((frame) => frame.text.includes(words)).length;
    const wakes = () =>
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .filter((row) => row.facts?.kind === "guidance-set-aside")
        .map(renderWake);
    const notes = () =>
      h.events.flatMap((event) => (event.type === "firstmate_note" ? [event.text] : []));
    const sweep = async () => {
      vi.setSystemTime(Date.now() + 3_600_000);
      await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
      await tick();
    };

    await relay("Probe.");
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    const probe = rowOf("Probe.");
    await readFrame(h, h.taskId, h.crewmate, frames[0], probe.id, "id:u2");
    h.crewmate.finishPrompt();
    await tick();
    declareMergeGuidance(
      h.tasks,
      h.taskId,
      {
        mark: guidanceMarkOf(probe.facts) ?? 0,
        impact: "none",
        evidence: "It asks for nothing new.",
      },
      Date.now(),
    );
    const opening = "Route message. ";
    await relay(
      `${opening}${"a".repeat(CONNECTION_MAX_FRAME_BYTES + 1 - (frames[0] as Frame).bytes + "Probe.".length - opening.length)}`,
    );
    await vi.waitFor(() => expect(tries("Route message.")).toBe(1));
    await tick();
    for (let hour = 1; hour <= 16 && tries("Route message.") < INBOX_ATTEMPT_MAX; hour += 1)
      await sweep();
    await sweep();
    const routed = rowOf("Route message.");
    const firstMark = guidanceMarkOf(routed.facts) ?? 0;
    expect(routed.escalatedAt).not.toBeNull();
    expect(wakes()).toHaveLength(1);
    expect(wakes()[0]).toContain(`after ${INBOX_ATTEMPT_MAX} attempts and was set aside`);

    // Idle, the next message rides a prompt, which leaves the relay set aside; its turn runs.
    await h.supervisor.steer.steerCrewmate(h.taskId, "Any news?", "firstmate");
    await vi.waitFor(() =>
      expect(frames.some((frame) => frame.text.includes("Any news?"))).toBe(true),
    );
    expect(tries("Route message.")).toBe(INBOX_ATTEMPT_MAX);

    // Into that turn the next message, a relay of the captain's words too, puts the relay back as
    // a steer, which the turn does not take.
    await relay("Over to you.");
    await vi.waitFor(() => expect(tries("Route message.")).toBe(INBOX_ATTEMPT_MAX + 1));
    const steered = frames.filter((frame) => frame.text.includes("Route message.")).at(-1);
    expect(steered?.channel).toBe("inf:session:steer");
    expect(steered?.bytes).toBeLessThanOrEqual(CONNECTION_MAX_FRAME_BYTES);
    const secondMark = guidanceMarkOf(h.inbox.get(routed.id)?.facts) ?? 0;
    expect(secondMark).toBeGreaterThan(firstMark);
    const over = rowOf("Over to you.");
    const overMark = guidanceMarkOf(over.facts) ?? 0;
    expect(overMark).toBeGreaterThan(secondMark);

    // The turn ends; the next prompt carries the relay with its rule, and the link refuses it.
    h.crewmate.finishPrompt();
    await tick();
    await sweep();
    await vi.waitFor(() => expect(tries("Route message.")).toBe(INBOX_ATTEMPT_MAX + 2));
    const prompted = frames.filter((frame) => frame.text.includes("Route message.")).at(-1);
    expect(prompted?.channel).toBe("inf:session:prompt");
    expect(prompted?.bytes).toBeGreaterThan(CONNECTION_MAX_FRAME_BYTES);
    await tick();
    await sweep();
    expect(tries("Route message.")).toBe(INBOX_ATTEMPT_MAX + 2);
    expect(h.inbox.get(routed.id)?.escalatedAt).not.toBeNull();
    expect(authorization().guidance?.stranded).toEqual([{ row: routed.id, mark: secondMark }]);
    expect(wakes()).toHaveLength(2);
    // Put back, it went twice - the steer the turn did not take, then the refused prompt - and the
    // wake tells those two, not the ladder it spent at once.
    expect(wakes()[1]).toContain("after 2 attempts and was set aside");
    expect(wakes()[1]).toContain("too long for one order to the computer the task runs on with");
    expect(notes().filter((note) => note.includes("could not be delivered"))).toEqual([
      `Guidance for "Count presses" could not be delivered after ${INBOX_ATTEMPT_MAX} attempts.`,
      'Guidance for "Count presses" could not be delivered after 2 attempts.',
    ]);
    // Only the mark the relay now carries holds the merge; the one it carried before names no
    // words, so nothing asks for it and its declaration is refused.
    // The relay that put it back waits behind it, unread, under its own mark.
    expect(outstandingGuidance(authorization())).toBe(overMark);
    expect(h.supervisor.settling.approvals.guidanceHoldOf(h.taskId, authorization())).toMatchObject(
      { setAside: secondMark },
    );
    expect(held()).not.toContain(`mark ${firstMark})`);
    const vacated = declareMergeGuidance(
      h.tasks,
      h.taskId,
      { mark: firstMark, impact: "changed-work", evidence: "It changes the work." },
      Date.now(),
    );
    expect(vacated.read).toBe(false);
    expect(vacated.text).toContain(`mark ${firstMark} named now go under a newer mark`);
    expect(h.tasks.get(h.taskId)?.delivery?.mergeAuthorization?.status).toBe("standing");

    // Idle again, a prompt still cannot carry it; a message into the turn that prompt opens puts
    // it back as a steer of the same weight, and the same computer takes it.
    await h.supervisor.steer.steerCrewmate(h.taskId, "Hello.", "firstmate");
    await vi.waitFor(() =>
      expect(frames.some((frame) => frame.text.includes("Hello."))).toBe(true),
    );
    expect(tries("Route message.")).toBe(INBOX_ATTEMPT_MAX + 2);
    const before = frames.length;
    await h.supervisor.steer.steerCrewmate(h.taskId, "Final.", "firstmate");
    await vi.waitFor(() =>
      expect(frames.slice(before).some((frame) => frame.text.includes("Route message."))).toBe(
        true,
      ),
    );
    const back = frames.slice(before).find((frame) => frame.text.includes("Route message."));
    expect(back?.channel).toBe("inf:session:steer");
    expect(back?.bytes).toBe(steered?.bytes);
    const mark = guidanceMarkOf(h.inbox.get(routed.id)?.facts) ?? 0;
    // The waiting relay took a new mark after the one put back, in the same write that retired its
    // old mark: that old mark holds nothing, and declaring it ends nothing.
    const overNow = guidanceMarkOf(h.inbox.get(over.id)?.facts) ?? 0;
    expect(overNow).toBeGreaterThan(mark);
    expect(held()).toContain("waits for its crewmate to declare");
    expect(held()).not.toContain(`mark ${overMark})`);
    expect(authorization().guidance?.vacated).toEqual(
      expect.arrayContaining([firstMark, overMark]),
    );
    const vacatedRelay = declareMergeGuidance(
      h.tasks,
      h.taskId,
      { mark: overMark, impact: "changed-work", evidence: "It changes the work." },
      Date.now(),
    );
    expect(vacatedRelay.read).toBe(false);
    expect(vacatedRelay.text).toContain(`mark ${overMark} named now go under a newer mark`);
    expect(h.tasks.get(h.taskId)?.delivery?.mergeAuthorization?.status).toBe("standing");
    await readFrame(h, h.taskId, h.crewmate, back, routed.id, "id:u8");
    expect(
      declareMergeGuidance(
        h.tasks,
        h.taskId,
        { mark, impact: "none", evidence: "It asks for nothing new." },
        Date.now(),
      ).read,
    ).toBe(true);
    expect(outstandingGuidance(authorization())).toBe(overNow);
    // The waiting relay goes after it under its new mark, which the crewmate reads and declares.
    h.crewmate.finishPrompt();
    await tick();
    await sweep();
    await vi.waitFor(() => expect(tries("Over to you.")).toBeGreaterThan(0));
    const overFrame = frames.filter((frame) => frame.text.includes("Over to you.")).at(-1);
    await readFrame(h, h.taskId, h.crewmate, overFrame, over.id, "id:u9");
    expect(
      declareMergeGuidance(
        h.tasks,
        h.taskId,
        { mark: overNow, impact: "none", evidence: "It asks for nothing new." },
        Date.now(),
      ).read,
    ).toBe(true);
    expect(outstandingGuidance(authorization())).toBeUndefined();
    // Past that read and declaration, no mark the relays carried before ends the approval.
    for (const old of [firstMark, secondMark, overMark]) {
      const late = declareMergeGuidance(
        h.tasks,
        h.taskId,
        { mark: old, impact: "changed-work", evidence: "It changes the work." },
        Date.now(),
      );
      expect(late.read).toBe(false);
      expect(late.text).toContain(`mark ${old} named now go under a newer mark`);
    }
    expect(h.tasks.get(h.taskId)?.delivery?.mergeAuthorization?.status).toBe("standing");
  });

  // A relay whose line alone passes one frame rides its last attempt behind a renewed
  // conversation's reason. The link's refusal of that order stays on the relay, since the reason
  // leads the prompt and is no row beside it, so the sweep at the next launch, with no runtime,
  // sets it aside holding, and the first mate's next message leaves it set aside on that computer.
  it("keeps a relay's refusal when a renewed conversation's reason rode with it", async () => {
    initOverflowDir(scratchDir("infinitary-crew-delivery-overflow-"));
    const h = await running({ folders: () => undefined });
    h.tasks.placement.setDevice(h.taskId, MINI);
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    h.crewmate.finishPrompt();
    await tick();
    const frames: Frame[] = [];
    through(h.crewmate, framedPlaced(h.taskId, frames));
    await h.supervisor.steer.steerCrewmate(
      h.taskId,
      `Big message. ${"a".repeat(CONNECTION_MAX_FRAME_BYTES)}`,
      "firstmate",
      { captainWords: true },
    );
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    await tick();
    const tries = () => frames.filter((frame) => frame.text.includes("Big message.")).length;
    const sweep = async () => {
      vi.setSystemTime(Date.now() + 3_600_000);
      await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
      await tick();
    };
    for (let hour = 1; hour <= 16 && tries() < INBOX_ATTEMPT_MAX - 1; hour += 1) await sweep();
    expect(tries()).toBe(INBOX_ATTEMPT_MAX - 1);
    h.inbox.enqueueWake(
      h.taskId,
      conversationRestartWake({
        restart: { from: "earlier-conversation", changed: "unopenable" },
        taskKey: "INF-1",
      }),
      "agent",
      h.taskId,
    );
    await sweep();
    expect(tries()).toBe(INBOX_ATTEMPT_MAX);
    const last = frames.at(-1);
    expect(last?.text).toContain("Big message.");
    expect(last?.text).toContain(
      laneTurnText(
        h.inbox.allFor(h.taskId).filter((row) => row.facts?.kind === "conversation-restart"),
      ),
    );
    const big = h.inbox
      .allFor(h.taskId)
      .find((row) => laneTurnText([row]).includes("Big message."));
    if (!big) throw new Error("the big message left the lane");
    expect(guidanceOf(big.facts)?.refused).toEqual({ bytes: last?.bytes });
    await h.supervisor.disposeAll();

    const boot = fakeCrewmate();
    const after: Frame[] = [];
    through(boot, framedPlaced(h.taskId, after));
    const factory = {
      backend: "claude" as const,
      controlProfile: CLAUDE_CONTROL_PROFILE,
      open: async () => boot,
    };
    const fresh = reboot(
      h,
      vi.fn(async () => boot),
      {
        machines: workComputer(MINI, "Studio Mac mini", {
          frameRoom: linkRoom(boot),
          folders: () => ({ work: "/tmp/wt", sessions: "/tmp/sessions" }),
          reportsFolds: () => true,
          factories: () => ({ claude: factory, pi: { ...factory, backend: "pi" as const } }),
        }),
      },
    );
    vi.spyOn(fresh.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    fresh.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => {
        h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
      },
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    vi.setSystemTime(Date.now() + 3_600_000);
    await fresh.watch.sweepTaskLane(h.taskId, Date.now());
    await tick();
    expect(h.inbox.get(big.id)?.escalatedAt).not.toBeNull();
    const wakes = h.inbox
      .allFor(FIRSTMATE_RECIPIENT)
      .filter((row) => row.facts?.kind === "guidance-set-aside")
      .map(renderWake);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toContain("alone, are longer than one order");
    const authorization = () => {
      const kept = h.tasks.get(h.taskId)?.delivery?.mergeAuthorization;
      if (!kept) throw new Error("the kept merge approval ended");
      return kept;
    };
    expect(fresh.settling.approvals.guardOf(h.taskId, authorization(), true).held?.()).toContain(
      "longer than one order to a computer that runs work can carry",
    );

    await fresh.steer.steerCrewmate(h.taskId, "Any news?", "firstmate");
    await vi.waitFor(() =>
      expect(after.some((frame) => frame.text.includes("Any news?"))).toBe(true),
    );
    expect(after.some((frame) => frame.text.includes("Big message."))).toBe(false);
    expect(h.inbox.get(big.id)?.escalatedAt).not.toBeNull();
    expect(h.inbox.get(big.id)?.attempts).toBe(INBOX_ATTEMPT_MAX);
    await fresh.disposeAll();
  });

  // Two attempts fail for other reasons and the last is the link's refusal of the row alone as
  // longer than one frame. A stop between putting the row back and keeping the refusal commits
  // neither, so the next launch gives the attempt back rather than finding a spent row without its
  // refusal.
  it("keeps a message's last attempt and its link's refusal together, or neither", async () => {
    const h = await running({ folders: () => undefined, takesResponses: () => true });
    h.tasks.placement.setDevice(h.taskId, MINI);
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    h.crewmate.steer
      .mockRejectedValueOnce(new Error("The turn did not take the steer."))
      .mockRejectedValueOnce(new Error("The turn did not take the steer."));
    await h.supervisor.steer.steerCrewmate(h.taskId, "Keep the old meter too.", "firstmate", {
      captainWords: true,
      response: { mode: "expected" },
    });
    await tick();
    const row = h.inbox.allFor(h.taskId).find((each) => guidanceMarkOf(each.facts) !== undefined);
    if (!row) throw new Error("no marked message on the lane");
    const sweep = async () => {
      vi.setSystemTime(Date.now() + 3_600_000);
      await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
      await tick();
    };
    await sweep();
    expect(h.inbox.get(row.id)?.attempts).toBe(2);
    const refusal = new OrderTooLongError(CONNECTION_MAX_FRAME_BYTES + 900);
    h.crewmate.steer.mockRejectedValueOnce(refusal);
    const stop = vi.spyOn(h.inbox, "revise").mockImplementationOnce(() => {
      throw new Error("The app stopped.");
    });
    await sweep().catch(() => undefined);
    stop.mockRestore();
    // Neither committed: the row is still out, as the stop left it, with no refusal on it.
    expect(h.inbox.inFlight(h.taskId).map((each) => each.id)).toContain(row.id);
    expect(guidanceOf(h.inbox.get(row.id)?.facts)?.refused).toBeUndefined();
    // The next launch gives back the attempt of a delivery it never heard the end of.
    h.inbox.resetInFlight();
    expect(h.inbox.get(row.id)?.attempts).toBe(2);
    expect(h.inbox.get(row.id)?.escalatedAt).toBeNull();
  });

  // The first mate relays the captain's words with an answer tracked, and the lane sets them aside
  // unread. A new approval replaces the one they held, so they hold nothing of it. Their request
  // still rides only with their own row: the next prompt lists the question the crewmate read,
  // never the unread relay or its words.
  it("lists no unread relay's request beside a prompt once a new approval replaces the one it held", async () => {
    const h = await running({ folders: () => undefined, takesResponses: () => true });
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    await h.supervisor.steer.steerCrewmate(h.taskId, "Which reading showed it?", "firstmate", {
      response: { mode: "expected" },
    });
    await tick();
    const [told, , order] = h.crewmate.steer.mock.calls[0] ?? [];
    h.crewmate.emit({
      type: "input_read",
      textSha256: sha256(String(told)),
      entry: "id:u1",
      order,
    });
    await tick();
    const question = h.inbox
      .pendingResponses(h.taskId)
      .find((request) => request.body.includes("Which reading showed it?"));
    if (!question) throw new Error("the question asked for no answer");

    h.crewmate.steer.mockRejectedValue(new Error("The turn did not take the steer."));
    await h.supervisor.steer.steerCrewmate(h.taskId, "Keep the old meter too.", "firstmate", {
      captainWords: true,
      response: { mode: "expected" },
    });
    await tick();
    const relay = h.inbox
      .allFor(h.taskId)
      .find((row) => laneTurnText([row]).includes("Keep the old meter too."));
    if (!relay) throw new Error("the relay left the lane");
    const request = h.inbox.pendingResponses(h.taskId).find((asked) => asked.inboxId === relay.id);
    if (!request) throw new Error("the relay asked for no answer");
    for (let hour = 1; hour <= 16; hour += 1)
      await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now() + hour * 3_600_000);
    expect(h.inbox.get(relay.id)?.escalatedAt).not.toBeNull();
    expect(h.tasks.get(h.taskId)?.delivery?.mergeAuthorization?.guidance?.stranded).toEqual([
      { row: relay.id, mark: guidanceMarkOf(relay.facts) },
    ]);

    seedDelivery(h.tasks, h.taskId, {
      mergeAuthorization: standingApproval({ id: "approval-2" }),
    });
    h.crewmate.finishPrompt();
    await tick();
    const handed = h.crewmate.promptCalls.length;
    vi.setSystemTime(Date.now() + 3_600_000);
    await h.supervisor.steer.steerFromCrewmateTab(h.taskId, "Any news?");
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(handed + 1));
    const next = String(h.crewmate.promptCalls.at(-1));
    expect(next).toContain("Any news?");
    expect(next).toContain(question.id);
    expect(next).not.toContain(request.id);
    expect(next).not.toContain("Keep the old meter too.");
    expect(h.tasks.get(h.taskId)?.delivery?.mergeAuthorization).toMatchObject({
      id: "approval-2",
      status: "standing",
    });
    expect(h.tasks.get(h.taskId)?.delivery?.mergeAuthorization?.guidance?.stranded).toBeUndefined();
  });

  // The first mate's wake tells how many attempts the set-aside words made: three for an ordinary
  // ladder, the sends since a put-back for a row its link refused again, which spent the rest of
  // its ladder unsent, and no count when the rows set aside together made different numbers. The
  // task's computer is out of reach, so this drives each attempt through the lane's own calls: a
  // delivery begins (`markDelivered`), then fails (`release`) or its link refuses its order
  // (`CrewWatch.releaseTooLong`).
  it("tells the attempts set-aside words made, and none when rows set aside together made different numbers", async () => {
    const h = await running({ folders: () => undefined, ready: () => false });
    h.tasks.placement.setDevice(h.taskId, MINI);
    seedDelivery(h.tasks, h.taskId, { mergeAuthorization: standingApproval() });
    vi.spyOn(h.supervisor.settling.approvals, "preflight").mockReturnValue({ wait: "guidance" });
    h.supervisor.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => {
        h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
      },
      notifyCaptainChoice: vi.fn(),
      retryConverse: vi.fn(),
    });
    h.crewmate.finishPrompt();
    await tick();
    const rowOf = (words: string) => {
      const row = [...h.inbox.allFor(h.taskId), ...h.inbox.inFlight(h.taskId)].find((each) =>
        laneTurnText([each]).includes(words),
      );
      if (!row) throw new Error(`no lane row carries ${words}`);
      return row.id;
    };
    const fail = (id: number) => {
      h.inbox.markDelivered([id]);
      h.inbox.release([id]);
    };
    const refuse = (id: number) => {
      h.inbox.markDelivered([id]);
      h.supervisor.watch.releaseTooLong(
        [id],
        new OrderTooLongError(CONNECTION_MAX_FRAME_BYTES + 1),
      );
    };
    const sweep = () => h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
    const wakes = () =>
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .filter((row) => row.facts?.kind === "guidance-set-aside")
        .map(renderWake);
    const notes = () =>
      h.events.flatMap((event) =>
        event.type === "firstmate_note" && event.text.includes("could not be delivered")
          ? [event.text]
          : [],
      );

    // An ordinary ladder: two failed sends, then its link refuses the third.
    await h.supervisor.steer.steerCrewmate(h.taskId, "Keep the old meter.", "firstmate", {
      captainWords: true,
    });
    const meter = rowOf("Keep the old meter.");
    fail(meter);
    fail(meter);
    refuse(meter);
    await sweep();
    expect(wakes()).toHaveLength(1);
    expect(wakes()[0]).toContain(`after ${INBOX_ATTEMPT_MAX} attempts and was set aside`);

    // Put back, its link refuses its first send again: one attempt.
    await h.supervisor.steer.steerCrewmate(h.taskId, "Back to it.", "firstmate");
    expect(h.inbox.get(meter)?.escalatedAt).toBeNull();
    refuse(meter);
    await sweep();
    expect(wakes()).toHaveLength(2);
    expect(wakes()[1]).toContain("after 1 attempt and was set aside");

    // Put back again beside another relay whose own ladder ran out: one made a single attempt and
    // the other three, so the wake names no count.
    await h.supervisor.steer.steerCrewmate(h.taskId, "Try once more.", "firstmate");
    await h.supervisor.steer.steerCrewmate(h.taskId, "Use the short name.", "firstmate", {
      captainWords: true,
    });
    const name = rowOf("Use the short name.");
    refuse(meter);
    fail(name);
    fail(name);
    fail(name);
    await sweep();
    expect(h.inbox.get(meter)?.escalatedAt).not.toBeNull();
    expect(h.inbox.get(name)?.escalatedAt).not.toBeNull();
    expect(wakes()).toHaveLength(3);
    expect(wakes()[2]).toContain("could not be delivered and was set aside");
    expect(wakes()[2]).not.toMatch(/after \d+ attempt/);
    expect(notes()).toEqual([
      `Guidance for "Count presses" could not be delivered after ${INBOX_ATTEMPT_MAX} attempts.`,
      'Guidance for "Count presses" could not be delivered after 1 attempt.',
      'Guidance for "Count presses" could not be delivered.',
    ]);
  });
});
