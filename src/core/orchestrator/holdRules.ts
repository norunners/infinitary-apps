import { compareSemver } from "@shared/semver";
import { cutText } from "@shared/textCut";
import type { ScheduleRecord, ScheduleSpec } from "../storage/scheduleStore";
import type { AppUpdateWait, TaskRecord } from "../storage/taskRecords";
import { eventStartWait, gateAfterEventWait, waitingStep } from "../tasks/queueWait";
import type { TaskService } from "../tasks/taskService";

/** The event a hold ends sooner on, as a put-off's event names it (`PutOffUntil`). */
export type HoldEvent = { integration: string; event: string; filter?: Record<string, string> };

/**
 * A hold as the first mate gives it: its latest time, its reason, an event
 * that ends it sooner, and an app update that ends it sooner - the version
 * it waits for, or with none named the next newer one.
 */
export type HoldInput = {
  /** Left out only by an unstarted part or a step waiting for its outside event. */
  until?: number;
  reason: string;
  onEvent?: HoldEvent;
  onUpdate?: { version?: string };
};

/**
 * Automation as a hold reaches it (docs/automation.md, "A rule that ends a
 * hold"): make a one-run event rule tied to a task, take one away, list them,
 * and check an event the way a rule's event is checked.
 */
export type HoldRuleScheduler = {
  create(
    spec: ScheduleSpec,
    prompt: string,
    captainRequested: boolean,
    name: string | undefined,
    projectId: string | undefined,
    options: { task: string },
  ): ScheduleRecord;
  cancel(id: string): boolean;
  checkEvent(spec: ScheduleSpec): unknown;
  /** The rules that end a hold: one task's, or every task's. */
  linked(taskId?: string): ScheduleRecord[];
  /** Once the rule's first look answered: whether it holds its place in its event. */
  placed(id: string): Promise<boolean>;
};

type HoldRulesHost = {
  tasks: TaskService;
  /** A gate sweep, so a part whose outside event came starts at once once nothing else holds it. */
  sweep?: () => void;
  /** End the hold whose gate names the rule, with the events that came (`IdleLadder.endHoldOnEvent`). */
  endHold(taskId: string, ruleId: string, events: string): boolean;
  /** End the task's hold on an app update, saying what was installed (`IdleLadder.endHoldOnEvent`). */
  endUpdateHold(taskId: string, installed: string): boolean;
  /** Tell the first mate, once, that nothing watches for an unstarted part's outside event any more. */
  unwatched?(task: TaskRecord, waitsFor: string, watched: HoldEvent | undefined): void;
};

/** The key a computer's version is kept under: its device id, or the home computer's. */
const HOME_COMPUTER = "";

/** A task's hold and the end of its last turn: what a newer move changes, and a pin does not. */
function lastMove(task: TaskRecord | undefined): string {
  return JSON.stringify([task?.gate ?? null, task?.idleSince ?? null]);
}

/**
 * A started task's hold that ends sooner on an event (INF-5145 part 2): the
 * hold is the task's `at-time` gate, and its `ref` names a one-run
 * Automation event rule tied to the task, whose run ends the hold with what
 * arrived, on its own, as a put-off's rule raises its card. The rule lives
 * only as long as the hold it ends: whatever ends that hold first - a lift,
 * any turn, its time, a new hold, the task's close - takes the rule away,
 * read from the task's gate on every change, so no path keeps one of its own.
 */
export class HoldRules {
  private rules: HoldRuleScheduler | undefined;
  /** Rules still taking their place, which no gate names yet. */
  private readonly arming = new Set<string>();
  /** The startup look for parts whose watch is gone runs once Automation is bound and the first mate hears wakes. */
  private wakesHeard = false;
  private lookedAtStart = false;
  /** The app version each computer last said it runs, the home computer's under `HOME_COMPUTER` (`appRan`). */
  private readonly running = new Map<string, string>();

  constructor(private readonly host: HoldRulesHost) {
    host.tasks.onChange((change) => {
      if (!this.rules) return;
      const touched = new Set([...change.taskIds, ...change.removed]);
      if (change.reset || touched.size > 0) this.letGo(change.reset ? undefined : touched);
    });
  }

  /** Automation, bound once both are built: a rule a quit left behind its hold goes now. */
  bindRules(rules: HoldRuleScheduler): void {
    this.rules = rules;
    this.letGo();
    this.lookAtStart();
  }

  /** The first mate's wake path is attached (`CrewSupervisor.setFirstmateHooks`); a wake sent before it is lost. */
  wakePathReady(): void {
    this.wakesHeard = true;
    this.lookAtStart();
  }

  /**
   * A rule an older build or a quit took away while its part still waited:
   * no `removed` call told it, so the part's kept plan names the event.
   * Automation and the first mate start in either order, so this waits for both.
   */
  private lookAtStart(): void {
    const rules = this.rules;
    if (!rules || !this.wakesHeard || this.lookedAtStart) return;
    this.lookedAtStart = true;
    const watching = new Set(rules.linked().map((rule) => rule.id));
    for (const task of this.host.tasks.listOpen())
      if (!task.gate?.ref || !watching.has(task.gate.ref))
        this.tellUnwatched(task, this.plannedEvent(task));
  }

  /** The outside event the plan that filed this part or step declared for it. */
  private plannedEvent(task: TaskRecord): HoldEvent | undefined {
    const basis = task.shape?.basis;
    const filed = basis
      ? this.host.tasks.get(basis)?.delivery?.requiredActionOffer?.chain?.filed
      : undefined;
    const partId = Object.entries(filed?.tasks ?? {}).find(([, id]) => id === task.id)?.[0];
    const waits =
      filed?.parts.find((part) => part.id === partId)?.waits_for ??
      task.delivery?.captainAction?.requirements.find((entry) => entry.action.waits_for)?.action
        .waits_for;
    return waits
      ? {
          integration: waits.integration,
          event: waits.event,
          ...(waits.filter ? { filter: waits.filter } : {}),
        }
      : undefined;
  }

  /**
   * A rule was taken away - from Automation, by the first mate, or by this
   * class's own `letGo` - and an unstarted part's start still waits on it:
   * only that rule could lift the part's gate, which has no time, so the
   * first mate hears it once and restores the watch or asks the captain.
   */
  ruleGone(rule: Pick<ScheduleRecord, "id" | "task" | "spec">): void {
    const task = rule.task ? this.host.tasks.get(rule.task) : undefined;
    if (task?.gate?.ref !== rule.id) return;
    const { spec } = rule;
    this.tellUnwatched(
      task,
      spec.kind === "event"
        ? {
            integration: spec.integration,
            event: spec.event,
            ...(spec.filter ? { filter: spec.filter } : {}),
          }
        : undefined,
    );
  }

  private tellUnwatched(task: TaskRecord, watched: HoldEvent | undefined): void {
    const waitsFor = eventStartWait(task);
    if (waitsFor) this.host.unwatched?.(task, waitsFor, watched);
  }

  /**
   * Hold the task, with the rule that ends it sooner when an event is
   * named: the event is checked and the hold's refusals read first, so a
   * refused hold makes no rule; `null` lifts the hold, and its rule goes
   * with it. An event hold is written only once its rule holds its place
   * in the event, so whatever the first mate does next comes after the
   * first event the rule can see; until then the task keeps whatever hold
   * it had, and a rule that cannot take its place refuses the new hold and
   * leaves that one as it was.
   */
  async hold(taskId: string, hold: HoldInput | null): Promise<{ ok: boolean; text: string }> {
    const held = await this.place(taskId, hold);
    return held.ok && hold !== null
      ? { ok: true, text: `${held.text}${this.links(taskId)}` }
      : held;
  }

  /**
   * The tasks a `blocks` link holds the held task on (`TaskGraph.waitingOn`),
   * as a typed fact the first mate reads beside a hold that may repeat one;
   * the host judges nothing about the hold's words.
   */
  private links(taskId: string): string {
    const waits = this.host.tasks.graph.waitingOn(taskId);
    if (waits.length === 0) return "";
    const named = waits.map((task) => `${task.key || task.id} "${cutText(task.title, 60)}"`);
    // i18n-exempt: a tool answer served to the first mate, not shown to a person
    return ` It also waits on ${named.join(", ")} through a link, whose close wakes it.`;
  }

  private async place(
    taskId: string,
    hold: HoldInput | null,
  ): Promise<{ ok: boolean; text: string }> {
    const turns = this.host.tasks.turns;
    if (hold === null) return turns.hold(taskId, null);
    // An unstarted part waiting for its outside event watches for the event named, with no time.
    const part = this.host.tasks.get(taskId);
    if (hold.onEvent && part && eventStartWait(part)) {
      const refusal = this.eventRefusal(hold.onEvent);
      return refusal
        ? { ok: false, text: refusal }
        : this.watchStart(taskId, hold.onEvent, hold.reason);
    }
    // A step for the captain takes the same wait, which holds its card
    // instead of a start (docs/required-actions.md, "A step's waits").
    if (hold.onEvent && part && waitingStep(part)) {
      const refusal = this.eventRefusal(hold.onEvent) ?? stepHoldRefusal(hold.reason);
      if (refusal) return { ok: false, text: refusal };
      this.awaitEvent(part, hold.reason);
      return this.watchStart(taskId, hold.onEvent, hold.reason);
    }
    const until = hold.until;
    if (until === undefined)
      return {
        ok: false,
        text: "hold.until takes an ISO time, such as 2026-11-20T09:00:00-08:00; only an unstarted part or a step for the captain waiting for its outside event holds on on_event alone.",
      };
    const waited = hold.onUpdate ? this.updateWait(taskId, hold.onUpdate.version) : undefined;
    if (waited && "refusal" in waited) return { ok: false, text: waited.refusal };
    const update = waited ? { update: waited.update } : {};
    if (!hold.onEvent) {
      const held = turns.hold(taskId, { until, reason: hold.reason, ...update });
      return held.ok && waited ? { ok: true, text: `${held.text} ${waited.ends}` } : held;
    }
    const rules = this.rules;
    if (!rules)
      return { ok: false, text: "Automation is not running, so no event can end a hold." };
    const refusal = turns.holdRefusal(taskId, { until, reason: hold.reason });
    if (refusal) return { ok: false, text: refusal };
    const spec = eventSpec(hold.onEvent);
    try {
      rules.checkEvent(spec);
    } catch (caught) {
      return { ok: false, text: caught instanceof Error ? caught.message : String(caught) };
    }
    const task = this.host.tasks.get(taskId);
    const name = task?.key || taskId;
    // The move this hold answers: the task's hold and its last turn now.
    const asked = lastMove(task);
    const rule = rules.create(
      spec,
      `End the hold on ${name} "${cutText(task?.title ?? "", 60)}" when this comes: ${cutText(hold.reason.trim(), 120)}`,
      false,
      undefined,
      undefined,
      { task: taskId },
    );
    // No gate names the rule while it takes its place, so the task's changes
    // meanwhile leave it alone (`letGo`).
    this.arming.add(rule.id);
    let placed: boolean;
    try {
      placed = await rules.placed(rule.id);
    } finally {
      this.arming.delete(rule.id);
    }
    const ran = rules.linked(taskId).find((entry) => entry.id === rule.id)?.state === "completed";
    // The task may have closed, moved to the backlog or turned while the rule
    // looked; and a newer hold, a lift or a finished turn owns its next move,
    // which this older hold never overwrites. Other changes, such as a pin, do not count.
    const moved =
      lastMove(this.host.tasks.get(taskId)) === asked
        ? undefined
        : `${name} moved on while the event's watch started - a newer hold, a lift or a turn - so this hold was not written; what that move left stands.`;
    const now = turns.holdRefusal(taskId, { until, reason: hold.reason }) ?? moved;
    const held =
      placed && !now
        ? turns.hold(taskId, { until, reason: hold.reason, ref: rule.id, ...update })
        : undefined;
    if (held?.ok)
      return {
        ok: true,
        text: `${held.text} The event ${spec.event} from ${spec.integration} ends it sooner, once, with what arrived.${waited ? ` ${waited.ends}` : ""}`,
      };
    rules.cancel(rule.id);
    if (held) return held;
    if (now) return { ok: false, text: now };
    return {
      ok: false,
      text: ran
        ? `${spec.event} from ${spec.integration} came while its watch started, so ${name} is not held for it; any hold it had stands.`
        : `${spec.integration} could not start watching for ${spec.event}, so nothing would end the hold sooner; ${name} is not held for it, and any hold it had stands. Hold it again, or without on_event.`,
    };
  }

  /**
   * The app update a hold waits for (INF-5578 finding 4), on the computer
   * the task runs on: the version named, or with none the next one newer
   * than the version that computer runs now. Refused when nothing could
   * tell that update: no version named and none heard from that computer,
   * a version that is not one, or one that computer already runs.
   */
  private updateWait(
    taskId: string,
    version: string | undefined,
  ): { update: AppUpdateWait; ends: string } | { refusal: string } {
    const device = this.host.tasks.get(taskId)?.deviceId ?? null;
    const from = this.running.get(device ?? HOME_COMPUTER);
    const named = version?.trim() || undefined;
    // i18n-exempt: a tool answer served to the first mate, not shown to a person
    const where = device ? "the computer it runs on" : "this computer";
    if (named !== undefined && compareSemver(named, named) === null)
      return {
        // i18n-exempt: a tool answer served to the first mate, not shown to a person
        refusal: `on_update.version takes an app version, such as 0.8.5-alpha.7; "${named}" is not one.`,
      };
    if (named !== undefined && from !== undefined && (compareSemver(from, named) ?? -1) >= 0)
      return {
        // i18n-exempt: a tool answer served to the first mate, not shown to a person
        refusal: `The app on ${where} already runs ${from}, at or past ${named}, so that update is installed; nothing changed.`,
      };
    if (named === undefined && from === undefined)
      return {
        // i18n-exempt: a tool answer served to the first mate, not shown to a person
        refusal: `The app version on ${where} is not known now, so nothing would tell its update; name the version it waits for in on_update.version, or hold without on_update. Nothing changed.`,
      };
    return {
      update: {
        device,
        ...(from !== undefined ? { from } : {}),
        ...(named ? { version: named } : {}),
      },
      // i18n-exempt: a tool answer served to the first mate, not shown to a person
      ends: `It ends sooner, with one steer, once the app on ${where} runs ${named ?? `a version newer than ${from}`}.`,
    };
  }

  /**
   * A computer said which app version it runs: the home computer's own at each
   * start (`device` null), and each computer that runs work at each
   * welcome. Each started task held for an update there that this version
   * meets is woken, its hold ended (INF-5578 finding 4).
   */
  appRan(device: string | null, version: string): void {
    this.running.set(device ?? HOME_COMPUTER, version);
    for (const record of this.host.tasks.listActive()) {
      const update = record.gate?.update;
      if (record.gate?.kind !== "at-time" || !update || update.device !== device) continue;
      if (!updateInstalled(update, version)) continue;
      this.host.endUpdateHold(
        record.id,
        // i18n-exempt: a steer served to the crewmate, not shown to a person
        `Infinitary ${version} is installed on ${device ? "the computer this task runs on" : "this computer"}`,
      );
    }
  }

  /**
   * Why Automation cannot watch for an event, checked as a rule's event is,
   * or undefined: a plan card's part that waits for it is refused with this.
   */
  eventRefusal(event: HoldEvent): string | undefined {
    // i18n-exempt: a card refusal served to the planner, not shown to a person
    if (!this.rules) return "Automation is not running, so nothing could watch for it.";
    try {
      this.rules.checkEvent(eventSpec(event));
      return undefined;
    } catch (caught) {
      return caught instanceof Error ? caught.message : String(caught);
    }
  }

  /**
   * An unstarted part's start that waits for an outside event
   * (docs/task-graph.md, "A part that waits for an outside event"): start_plan
   * filed it with an `at-time` gate and no time, and this makes the one-run
   * event rule tied to it and names that rule in the gate's ref. The rule's
   * run lifts the gate (`ran`), and the part starts once nothing else holds
   * it. A rule that cannot be made lifts the gate at once, so the part waits
   * only on its needs, and the answer says why. The rule's first look is
   * async, so the gate names it before any event can reach it. A watch the
   * first mate restores (`place`) may name what it waits for anew, which
   * the part's row then reads after Waiting for.
   */
  watchStart(taskId: string, event: HoldEvent, anew?: string): { ok: boolean; text: string } {
    const task = this.host.tasks.get(taskId);
    const name = task?.key || taskId;
    const reason = anew?.trim() ? cutText(anew.trim(), 120) : (task?.gate?.reason ?? "");
    const step = Boolean(task?.delivery?.captainAction);
    if (task?.status !== "open" || task.gate?.kind !== "at-time" || task.gate.until !== undefined)
      // i18n-exempt: a tool answer served to the first mate, not shown to a person
      return {
        ok: false,
        text: `${name} is not waiting ${step ? "to show its card" : "to start"}, so nothing watches for it.`,
      };
    const lift = (why: string) => {
      this.host.tasks.placement.setGate(
        taskId,
        gateAfterEventWait(task),
        // i18n-exempt: an English timeline note, as a hold's own lines are
        `Its ${step ? "card" : "start"} no longer waits for ${reason}: ${why}`,
      );
      return {
        ok: false,
        // i18n-exempt: a tool answer served to the first mate, not shown to a person
        text: `${name} does not wait for ${reason}, because ${why}; ${step ? "its card shows" : "it starts"} once its other waits clear.`,
      };
    };
    const rules = this.rules;
    // i18n-exempt: joins lift's English answer and timeline note
    if (!rules) return lift("Automation is not running");
    let ruleId: string;
    try {
      ruleId = rules.create(
        eventSpec(event),
        // i18n-exempt: the rule's prompt, served to the first mate as a hold's rule prompt is
        `${step ? `Show ${name}'s card` : `Let ${name}`} "${cutText(task.title, 60)}"${step ? "" : " start"} when this comes: ${cutText(reason, 120)}`,
        false,
        undefined,
        undefined,
        { task: taskId },
      ).id;
    } catch (caught) {
      return lift(caught instanceof Error ? caught.message : String(caught));
    }
    this.host.tasks.placement.setGate(taskId, { ...task.gate, reason, ref: ruleId });
    return {
      ok: true,
      // i18n-exempt: a tool answer served to the first mate, not shown to a person
      text: `${step ? `${name}'s card shows` : `${name} starts`} once ${event.event} from ${event.integration} comes (${reason}) and its other waits clear.`,
    };
  }

  /**
   * The outside event a plan declared for a part's start or a step's card
   * (docs/required-actions.md, "A step's waits"): start_plan filed the part
   * already waiting, and a step's card is held here first.
   */
  watchPlanned(taskId: string, event: HoldEvent & { why: string }): { ok: boolean; text: string } {
    const task = this.host.tasks.get(taskId);
    if (task && waitingStep(task) && !eventStartWait(task)) this.awaitEvent(task, event.why);
    return this.watchStart(taskId, event);
  }

  /**
   * Hold a step's card on an outside event, as a plan part's start waits for
   * one (`watchStart` then names the rule): its gate waits with no time, and
   * a step put off with Not now waits too, so the sweep shows its card again
   * once the event lifts the gate.
   */
  awaitEvent(step: TaskRecord, reason: string): void {
    const why = cutText(reason.trim(), 120);
    const tasks = this.host.tasks;
    tasks.atomic(
      () => {
        tasks.placement.setGate(
          step.id,
          { kind: "at-time", reason: why },
          // i18n-exempt: an English timeline note, as a hold's own lines are
          `Its card waits for ${why}`,
        );
        tasks.delivery.deferCaptainAction(step.id, { state: "blocked" });
      },
      () => {},
    );
  }

  /**
   * A rule ran: end the started task's hold it names, or lift the unstarted
   * part's start wait it names, if either still stands. A part's lift keeps
   * none of what arrived: its brief already names what it waited for, and
   * outside words reach a crewmate only fenced, through a hold's steer.
   */
  ran(taskId: string, ruleId: string, events: string): void {
    const task = this.host.tasks.get(taskId);
    if (task?.status === "open") {
      if (task.gate?.kind !== "at-time" || task.gate.ref !== ruleId) return;
      this.host.tasks.placement.setGate(
        taskId,
        gateAfterEventWait(task),
        // i18n-exempt: an English timeline note, as a hold's own lines are
        `What its ${task.delivery?.captainAction ? "card" : "start"} waited for came: ${task.gate.reason ?? "its outside event"}`,
      );
      this.host.sweep?.();
      return;
    }
    this.host.endHold(taskId, ruleId, events);
  }

  /**
   * Take away each waiting rule whose hold no longer stands: its task is
   * gone, not started, or its gate no longer names it. A rule that already
   * ran is left to the scheduler, which retires it once completed, as a put-off's.
   */
  private letGo(taskIds?: ReadonlySet<string>): void {
    const rules = this.rules;
    if (!rules) return;
    const linked = taskIds ? [...taskIds].flatMap((id) => rules.linked(id)) : rules.linked();
    for (const rule of linked) {
      if (!rule.task || rule.state === "completed" || this.arming.has(rule.id)) continue;
      const task = this.host.tasks.get(rule.task);
      // A started task's hold, or an unstarted part's start wait (`watchStart`).
      const stands =
        (task?.status === "active" || task?.status === "open") &&
        task.gate?.kind === "at-time" &&
        task.gate.ref === rule.id;
      if (!stands) rules.cancel(rule.id);
    }
  }
}

function stepHoldRefusal(reason: string): string | undefined {
  // i18n-exempt: a tool answer served to the first mate, not shown to a person
  return reason.trim() ? undefined : "Give the hold's reason: what the step waits for.";
}

function eventSpec(event: HoldEvent): Extract<ScheduleSpec, { kind: "event" }> {
  return {
    kind: "event",
    integration: event.integration.trim(),
    event: event.event.trim(),
    ...(event.filter ? { filter: event.filter } : {}),
  };
}

/** Whether the version a computer now runs is the update a hold waits for. */
export function updateInstalled(update: AppUpdateWait, version: string): boolean {
  if (update.version !== undefined) return (compareSemver(version, update.version) ?? -1) >= 0;
  return update.from !== undefined && (compareSemver(version, update.from) ?? -1) > 0;
}
