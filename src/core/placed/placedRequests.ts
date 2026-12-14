import { HERE } from "@shared/deviceNames";
import type { InvokeRequest, InvokeResponse, WorkInvokeChannel } from "@shared/ipc";
import { browserRuleValues, NO_POLICY } from "@shared/managedPolicy";
import type { PlacedEventRecord } from "@shared/work";
import { errorText } from "../personal/errorText";
import type { SecretUsesElsewhere } from "../session/tools";
import { TaskService } from "../tasks/taskService";
import type { PlacedHost } from "./crewMachines";
import { answerCall, type CallbackReach, NotHeldHere, replayReport } from "./placedCallbacks";
import { reportOf } from "./placedLedger";
import { metCutOff, type PlacedSession } from "./placedSession";
import type { PlacedSessionsOptions } from "./placedSessions";
import { type Device, heldSession, type Placed } from "./placedState";
import { NO_PLACED_TASK } from "./placedWork";

/**
 * The work requests a computer that runs work asks about a task it holds
 * for this home, answered for `PlacedSessions` (docs/helper.md, "The home's
 * side", "Work requests"): a browser's fact and pictures, a Secrets use
 * decided here, the numbered events taken once each and in order, and each
 * tool callback done once by the task's open session and kept in its
 * `PlacedLedger` before it is returned.
 */

/** What answering work requests reads of the home's side (`PlacedSessions`). */
export type RequestsReach = {
  /** What answering a callback reads of the home's side (`placedCallbacks.ts`). */
  readonly callbackReach: CallbackReach;
  /** The supervisor, once it exists. */
  host(): PlacedHost | undefined;
  log(line: string): void;
  /** The task's state, kept from the first ask on (`loadPlaced`). */
  load(task: string, deviceId: string): Placed;
  device(deviceId: string): Device;
  nameOf(deviceId: string): string;
  /** Lets each of the computer's caught-up tasks go on (`PlacedSessions.release`). */
  release(deviceId: string): void;
  /** Compares the computer's answer once every event it counted is in (`PlacedSessions.settleSaid`). */
  settleSaid(placed: Placed): Promise<boolean>;
  /** Asks an owed open again at a turn's end (`PlacedSessions.reopenIfOwed`). */
  reopenIfOwed(placed: Placed): void;
};

export class PlacedRequests {
  /**
   * Each task's Secrets uses on the computer that runs it, as its session
   * last named them: a program that ends while its task closes is still
   * heard, and once its conversation there is gone its uses end, so a
   * program that outlives its task records `unknown`.
   */
  private readonly secretUses = new Map<string, SecretUsesElsewhere>();

  constructor(
    private readonly options: Pick<
      PlacedSessionsOptions,
      "tasks" | "devices" | "browsers" | "refreshSignIns" | "beforeKept" | "now"
    >,
    private readonly reach: RequestsReach,
  ) {}

  async answer<C extends WorkInvokeChannel>(
    deviceId: string,
    channel: C,
    request: InvokeRequest<C>[0],
  ): Promise<InvokeResponse<C>> {
    const asked = request as { task: string; callId?: string };
    const record = this.options.tasks.get(asked.task);
    if (record?.deviceId !== deviceId) throw new Error(NO_PLACED_TASK);
    // A browser that stops as its task closes copies a saved sign-in back
    // after the close (docs/task-browser.md, "On another computer").
    const copyBack =
      channel === "inf:work:browser-event" &&
      (request as InvokeRequest<"inf:work:browser-event">[0]).event.kind === "sign-in";
    // A Secrets program started there tells how it ended after the close too.
    const secretEnded =
      channel === "inf:work:secret-use" &&
      (request as InvokeRequest<"inf:work:secret-use">[0]).input.op === "ended";
    if (TaskService.isClosed(record) && !copyBack && !secretEnded)
      throw new Error(`That task is closed on ${HERE.this}.`);
    // A browser's fact and pictures are said once, and the next says it whole.
    if (channel === "inf:work:browser") {
      const { fact, unstarted } = request as InvokeRequest<"inf:work:browser">[0];
      this.options.browsers?.()?.heardFact(deviceId, asked.task, fact, unstarted);
      return { ok: true } as InvokeResponse<C>;
    }
    if (channel === "inf:work:browser-frame") {
      const { frame } = request as InvokeRequest<"inf:work:browser-frame">[0];
      this.options.browsers?.()?.heardFrame(asked.task, frame);
      return { ok: true } as InvokeResponse<C>;
    }
    // An audit event is never kept in the call ledger: each one would cost
    // two synced appends and a lasting line. A repeat reaches the collector
    // again under the same `infinitary.audit.id`, by which a collector can
    // drop it (docs/audit-stream.md).
    if (channel === "inf:work:browser-event") {
      const { event } = request as InvokeRequest<"inf:work:browser-event">[0];
      const browsers = this.options.browsers?.();
      if (event.kind === "audit" && browsers) {
        browsers.heardEvent(deviceId, asked.task, event);
        return { ok: true } as InvokeResponse<C>;
      }
    }
    if (channel === "inf:work:browser-sign-in") {
      const { site } = request as InvokeRequest<"inf:work:browser-sign-in">[0];
      return {
        signIn: this.options.browsers?.()?.automaticSignIn?.(asked.task, site),
      } as InvokeResponse<C>;
    }
    // A Secrets use there is decided here; its values go once and are never kept
    // in the call ledger (docs/secrets.md, "On a computer that runs work").
    if (channel === "inf:work:secret-use" || channel === "inf:work:secret-take") {
      const uses = TaskService.isClosed(record)
        ? this.secretUses.get(asked.task)
        : (await this.live(this.reach.load(asked.task, deviceId))).callbacks?.secretUses;
      if (!uses) throw new Error("That tool is not this task's.");
      this.secretUses.set(asked.task, uses);
      const computer = { id: deviceId, label: this.reach.nameOf(deviceId) };
      if (channel === "inf:work:secret-take") {
        const { request: use } = request as InvokeRequest<"inf:work:secret-take">[0];
        return (await uses.take(computer, use, asked.callId ?? "")) as InvokeResponse<C>;
      }
      const { input } = request as InvokeRequest<"inf:work:secret-use">[0];
      return (await uses.use(computer, input)) as InvokeResponse<C>;
    }
    // An ask to keep a secret there is raised on this Mac's own card; it carries no value.
    if (channel === "inf:work:secret-ask") {
      const uses = (await this.live(this.reach.load(asked.task, deviceId))).callbacks?.secretUses;
      if (!uses?.ask) throw new Error("That tool is not this task's.");
      this.secretUses.set(asked.task, uses);
      const { input } = request as InvokeRequest<"inf:work:secret-ask">[0];
      return (await uses.ask(
        { id: deviceId, label: this.reach.nameOf(deviceId) },
        input,
      )) as InvokeResponse<C>;
    }
    // A bring there is raised on this Mac's own card; its delivery carries
    // values, so it is never kept in the call ledger.
    if (channel === "inf:work:secret-bring") {
      const uses = (await this.live(this.reach.load(asked.task, deviceId))).callbacks?.secretUses;
      if (!uses?.bring) throw new Error("That tool is not this task's.");
      // Kept so a restart or close there withdraws a waiting bring (`secretUsesGone`).
      this.secretUses.set(asked.task, uses);
      const { input } = request as InvokeRequest<"inf:work:secret-bring">[0];
      return (await uses.bring(
        { id: deviceId, label: this.reach.nameOf(deviceId) },
        input,
        asked.callId ?? "",
      )) as InvokeResponse<C>;
    }
    if (channel === "inf:work:browser-policy") {
      const browsers = this.options.browsers?.();
      return {
        installedOnly: browsers?.installedOnly?.() === true,
        rules: browsers?.browserRules?.() ?? browserRuleValues(NO_POLICY),
      } as InvokeResponse<C>;
    }
    if (channel === "inf:work:private-sites") {
      return {
        sites: this.options.browsers?.()?.privateSiteList?.(asked.task) ?? [],
      } as InvokeResponse<C>;
    }
    const placed = this.reach.load(asked.task, deviceId);
    if (channel === "inf:work:events") {
      const { events } = request as InvokeRequest<"inf:work:events">[0];
      const run = placed.chain.then(() => this.events(placed, events));
      placed.chain = run.catch(() => undefined);
      return run as Promise<InvokeResponse<C>>;
    }
    const callId = asked.callId as string;
    const kept = placed.ledger.answered(callId);
    if (kept) {
      if (kept.error !== undefined) throw new Error(kept.error);
      return kept.answer as InvokeResponse<C>;
    }
    // Asked again while the first is still being done: one effect, one answer.
    const running = placed.calling.get(callId);
    if (running) return running as Promise<InvokeResponse<C>>;
    const work = answerCall(
      this.reach.callbackReach,
      {
        task: placed.task,
        deviceId: placed.deviceId,
        ledger: placed.ledger,
        live: () => this.live(placed),
      },
      channel,
      request as Record<string, unknown>,
    );
    placed.calling.set(callId, work);
    try {
      const answer = await work;
      placed.ledger.keep({
        callId,
        channel,
        after: placed.through,
        answer,
        ...reportOf(channel, request),
      });
      return answer as InvokeResponse<C>;
    } catch (caught) {
      // Not held here yet is asked again; every other refusal is the callback's answer.
      if (!(caught instanceof NotHeldHere))
        placed.ledger.keep({
          callId,
          channel,
          after: placed.through,
          error: caught instanceof Error ? caught.message : String(caught),
        });
      throw caught;
    } finally {
      placed.calling.delete(callId);
    }
  }

  /** The task's conversation, open on this Mac: opened by the supervisor when nothing holds it. */
  async live(placed: Placed): Promise<PlacedSession> {
    const held = heldSession(placed);
    if (held) return held;
    const host = this.reach.host();
    if (!host) throw new NotHeldHere(`${HERE.This} is still starting.`);
    // Asked before its roster was read: where its folders are comes first.
    const device = this.reach.device(placed.deviceId);
    while (!device.roster) {
      if (!this.options.devices.inReach(device.id))
        throw new NotHeldHere("That computer is out of reach.");
      await device.rostered;
    }
    if (!placed.adopting) {
      placed.adoptingSince = this.options.now();
      placed.adopting = host.adopt(placed.task).finally(() => {
        placed.adopting = undefined;
        placed.adoptingSince = undefined;
      });
    }
    try {
      await placed.adopting.then(() => host.settled(placed.task));
    } catch (caught) {
      this.reach.log(`could not open ${placed.task}'s conversation here: ${errorText(caught)}`);
      throw new NotHeldHere(
        `Could not open the conversation on ${HERE.this}: ${errorText(caught)}`,
      );
    }
    const session = heldSession(placed);
    if (!session) throw new NotHeldHere(`That task's conversation is not open on ${HERE.this}.`);
    return session;
  }

  private async events(
    placed: Placed,
    records: readonly PlacedEventRecord[],
  ): Promise<{ through: number; kept: number }> {
    if (!records.some((record) => record.seq > placed.through))
      return { through: placed.through, kept: placed.kept };
    const session = await this.live(placed);
    await placed.replaying;
    const keptBefore = placed.kept;
    for (const record of records) {
      if (record.seq <= placed.through) continue;
      // A gap: the computer sends on from the number after `through`.
      if (record.seq !== placed.through + 1) break;
      // A cut-off the turn met there is that computer's own to record, and it
      // says so with its sign-ins: heard first, so the turn ends here held.
      if (metCutOff(record.event))
        await this.options.refreshSignIns?.(placed.deviceId).catch(() => undefined);
      const event = record.event;
      const type = event.type;
      if (type === "tool_start") placed.openCalls.add(event.callId);
      else if (type === "tool_end") {
        placed.openCalls.delete(event.callId);
        placed.endedCalls.add(event.callId);
      } else if (
        type === "turn_end" ||
        type === "turn_ended" ||
        type === "turn_failed" ||
        type === "continuation_ended"
      ) {
        placed.openCalls.clear();
        placed.endedCalls.clear();
        // A continuation still needs its final tail, even when its client exited.
        if (type !== "continuation_ended") placed.record.cancelLive();
      }
      await session.take(event);
      placed.through = record.seq;
      await this.reach.settleSaid(placed);
      if (type === "turn_ended" || type === "continuation_ended") this.reach.reopenIfOwed(placed);
      if (
        type === "request_started" ||
        type === "tool_start" ||
        type === "tool_end" ||
        type === "turn_end" ||
        type === "continuation_ended"
      )
        placed.record.duringTurn();
      if (type === "turn_end" || type === "turn_ended") {
        placed.kept = placed.through;
        if (type === "turn_ended") {
          placed.ended = placed.through;
          placed.replays = [];
        }
        this.writeKept(placed);
      }
      for (const line of placed.replays.filter((replay) => replay.after === placed.through))
        await replayReport(session, line);
    }
    if (!placed.released) this.reach.release(placed.deviceId);
    // What the computer forgets once told it was kept is in every copy in reach first.
    if (placed.kept > keptBefore) await this.options.beforeKept?.();
    return { through: placed.through, kept: placed.kept };
  }

  /**
   * The task's conversation there closed for good or restarted: its taken
   * Secrets uses end unknown. Its uses stay named, so a report that arrives
   * later still finds them and changes nothing.
   */
  secretUsesGone(taskId: string, deviceId: string): void {
    this.secretUses.get(taskId)?.gone({ id: deviceId, label: this.reach.nameOf(deviceId) });
  }

  private writeKept(placed: Placed): void {
    try {
      placed.ledger.keepPlace(placed.kept, placed.ended);
    } catch (caught) {
      this.reach.log(`could not keep ${placed.task}'s place: ${errorText(caught)}`);
    }
  }
}
