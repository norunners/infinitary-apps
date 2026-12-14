import { englishOf, said } from "@shared/i18n/said";
import { capWithOverflow } from "../overflow";
import { LOCAL_MACHINE_ID } from "../session/session";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import { crashHeldWake, stuckWake } from "./outageWakes";
import { ModelWaitError, NotAcceptedError, OpenedNothingError } from "./taskMoves";

/**
 * The message a conversation that replaced one the context limit failed
 * opens on, when the failed turn carried nothing but the brief.
 */
const CONTEXT_CONTINUE_TEXT = "Carry on with your task from where its record shows it stands.";
/** The task's timeline line when a new conversation replaces one over the model's context limit. */
const CONTEXT_RENEWED_NOTE =
  "its conversation reached the model's context limit, so it continues in a new one; the earlier one is kept";

/**
 * A crewmate's conversation let go for a fresh one (docs/inbox.md, "Stuck at
 * its provider"; docs/firstmate-runaway-hardening.md, "Conversation length"):
 * the first mate told once of a task stuck at its provider, its `unstick`
 * answer, and a conversation over the model's context limit renewed so the
 * task carries on. The fresh conversation's turn runs through `CrewTurns`;
 * shares the crew's state through `CrewCore`.
 */
export class CrewRenewals {
  constructor(private readonly core: CrewCore) {}

  /**
   * A task stuck at its provider (docs/inbox.md, "Stuck at its provider"):
   * the first mate hears it once, with the refusal, how many times and
   * since when, and only the ways that can work - another model is named
   * only when the app has one to move it to.
   */
  async tellStuck(
    task: TaskRuntime,
    error: string,
    since: number,
    refusals: number,
  ): Promise<void> {
    let moveTo: string | undefined;
    let provider: string | undefined;
    try {
      const plan = await this.core.moves.planMove(task.id);
      if (!("refused" in plan) && plan.from) {
        moveTo = this.core.turns.modelName(plan.choice);
        provider = this.core.moves.providerLabel(plan.from);
      }
    } catch (caught) {
      console.warn("[crew] another model could not be evaluated:", caught);
    }
    const record = this.core.options.tasks.get(task.id);
    if (!record || TaskService.isClosed(record) || !this.core.options.inbox.stuck(task.id)) return;
    this.core.routeCrewEvent(
      task.id,
      stuckWake(
        { id: task.id, title: task.title, key: record.key || task.id, crewmate: task.crewmate },
        {
          error,
          since,
          refusals,
          ...(moveTo ? { moveTo } : {}),
          ...(provider ? { provider } : {}),
        },
      ),
      "agent",
    );
  }

  /**
   * A task lane held after the app, or the computer that runs work it ran
   * on, stopped unexpectedly under its turn twice in a row (docs/inbox.md, "A
   * turn the app stops under twice"): the first mate hears it once per hold,
   * with only the ways that can work, as `tellStuck`'s. At boot no runtime
   * holds the task, so the wake names it by its key.
   */
  async tellCrashHeld(taskId: string): Promise<void> {
    let moveTo: string | undefined;
    let provider: string | undefined;
    try {
      const plan = await this.core.moves.planMove(taskId);
      if (!("refused" in plan) && plan.from) {
        moveTo = this.core.turns.modelName(plan.choice);
        provider = this.core.moves.providerLabel(plan.from);
      }
    } catch (caught) {
      console.warn("[crew] another model could not be evaluated:", caught);
    }
    const record = this.core.options.tasks.get(taskId);
    const held = this.core.options.inbox.stuck(taskId);
    if (!record || TaskService.isClosed(record) || held?.crashes === undefined) return;
    // The record's Now line says it is held, in place of the carry-on the
    // launch before wrote; written once per hold, since every boot asks again.
    const noted = this.core.options.tasks.restartObservation(taskId);
    if (!noted || noted.at < held.since) {
      const fact = said("taskRecordCrashHeldNote");
      this.core.options.tasks.note(taskId, englishOf(fact), {
        news: true,
        feed: false,
        data: {
          journal: true,
          restartOutcome: { reopenedAt: held.since, outcome: "waiting", reason: "crash-held" },
          said: fact,
        },
      });
    }
    const machine = this.core.facts.machineOf(taskId);
    this.core.routeCrewEvent(
      taskId,
      crashHeldWake(
        {
          id: taskId,
          title: record.title,
          key: record.key || taskId,
          crewmate: this.core.tasks.get(taskId)?.crewmate,
        },
        {
          since: held.since,
          crashes: held.crashes,
          ...(machine !== LOCAL_MACHINE_ID
            ? { computer: this.core.moves.computerName(machine) }
            : {}),
          ...(moveTo ? { moveTo } : {}),
          ...(provider ? { provider } : {}),
        },
      ),
      "agent",
    );
  }

  /** Every crash hold the boot found, told once each (`tellCrashHeld`). */
  tellCrashHolds(): void {
    for (const { recipient } of this.core.options.inbox.crashHolds())
      void this.tellCrashHeld(recipient);
  }

  /**
   * The first mate's answer to a task stuck at its provider (update_task
   * unstick): `restart` lets the conversation go and opens a fresh one told
   * why, which serves its brief and the kept guidance; `move` moves it to
   * the app's pick off the provider that refused it. A task whose
   * conversation is over the model's context limit (`contextSpent`) takes
   * `restart` too. Any other task is refused as text and nothing changes.
   */
  async unstick(taskId: string, how: "restart" | "move"): Promise<{ ok: boolean; text: string }> {
    const record = this.core.options.tasks.get(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    const full = how === "restart" && this.core.tasks.get(taskId)?.contextSpent === true;
    if (!full && !this.core.options.inbox.stuck(taskId))
      return { ok: false, text: `${handle} is not stuck at its provider, so nothing changed.` };
    if (how === "move") {
      const moved = await this.core.moves.requestMove(taskId, { by: "firstmate" });
      return moved;
    }
    const task = this.core.tasks.get(taskId);
    if (task?.turn.busy)
      return { ok: false, text: `${handle} is in a turn now, so nothing changed.` };
    const from = record.sessionFile;
    if (!from)
      return {
        ok: false,
        text: `${handle} has no earlier conversation on its record to restart from.`,
      };
    const crashed = !full && this.core.options.inbox.stuck(taskId)?.crashes !== undefined;
    this.core.options.inbox.unstick(taskId);
    this.core.options.tasks.note(
      taskId,
      full
        ? CONTEXT_RENEWED_NOTE
        : crashed
          ? // i18n-exempt: a restart reason's note stays English (docs/i18n.md)
            "the first mate restarted it in a new conversation, because the app stopped unexpectedly twice in a row while its turn ran; the earlier one is kept"
          : "the first mate restarted it in a new conversation, because the provider kept refusing its requests the same way; the earlier one is kept",
      { news: false },
    );
    if (task) {
      this.core.sessions.releaseSession(task);
      this.core.tasks.delete(taskId);
    }
    try {
      const resumed = await this.core.sessions.resumeTask(taskId, undefined, {
        from,
        changed: full ? "context" : crashed ? "crashed" : "refused",
      });
      // The full conversation's last words were acknowledged as it failed,
      // so with nothing waiting the new one still takes its turn, on the
      // restart's words, as `recoverContext`'s does.
      if (full && this.core.facts.deliverableRows(taskId, this.core.now()).length === 0) {
        if (!resumed.turn.busy && !resumed.turn.closing)
          void this.core.turns.runTurn(resumed, CONTEXT_CONTINUE_TEXT);
      } else this.core.turns.deliverPendingToTask(resumed);
      return {
        ok: true,
        text: `${handle} continues in a new conversation with its brief and kept guidance.`,
      };
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      // The restart stays on its lane and opens once a model can take it.
      if (caught instanceof ModelWaitError)
        return {
          ok: true,
          // i18n-exempt: a tool answer served to the agent, not shown to a person
          text: `${handle} opens its new conversation once a model can take it: ${message}`,
        };
      // One that opened but was not accepted stays on the lane, and the
      // lane's next pass opens it fresh again.
      if (caught instanceof NotAcceptedError && !(caught instanceof OpenedNothingError))
        return {
          ok: true,
          // i18n-exempt: a tool answer served to the agent, not shown to a person
          text: `${handle} opens its new conversation on its next try: ${message}`,
        };
      this.core.options.tasks.note(taskId, `its new conversation could not open: ${message}`, {
        news: true,
      });
      return { ok: false, text: `${handle}'s new conversation could not open: ${message}` };
    }
  }

  servedBrief(taskId: string): string | undefined {
    const briefed = this.core.options.tasks
      .timeline(taskId)
      .filter((event) => event.kind === "briefed")
      .at(-1);
    return briefed ? this.core.options.tasks.servedBrief(briefed) : undefined;
  }

  /**
   * A conversation over the model's context limit is let go, and the
   * crewmate opens a fresh one through the restart path, which tells it why
   * and serves its brief and where the earlier transcript is kept. It runs
   * for two callers: a turn the limit failed in a conversation that is not
   * already the recovery, whose held rows go again as the fresh
   * conversation's first turn; and a wake of a conversation marked full
   * (`contextSpent`, from `deliverPendingToTask`), whose waking rows go
   * there instead. The earlier conversation's file stays. A reopen that fails is a note on the task, and the first mate
   * hears it as the failed turn it is.
   */
  async recoverContext(task: TaskRuntime): Promise<void> {
    if (this.core.tasks.get(task.id) !== task) return;
    const from = this.core.options.tasks.get(task.id)?.sessionFile;
    this.core.options.tasks.note(task.id, CONTEXT_RENEWED_NOTE, { news: false });
    this.core.sessions.releaseSession(task);
    this.core.tasks.delete(task.id);
    try {
      if (!from) throw new Error("its earlier conversation is not on its record");
      const resumed = await this.core.sessions.resumeTask(task.id, undefined, {
        from,
        changed: "context",
      });
      resumed.contextRecovered = true;
      // The failed turn held only the brief, which the restart serves: the
      // new conversation still takes its turn, on the restart's words.
      if (this.core.facts.deliverableRows(task.id, this.core.now()).length > 0)
        this.core.turns.deliverPendingToTask(resumed);
      else if (!resumed.turn.busy && !resumed.turn.closing)
        void this.core.turns.runTurn(resumed, CONTEXT_CONTINUE_TEXT);
    } catch (caught) {
      // The restart stays on its lane, said once, and opens fresh once a
      // model can take it, or on the lane's next pass when the one that
      // opened was not accepted (`CrewSessions.waitingRestart`).
      if (
        caught instanceof ModelWaitError ||
        (caught instanceof NotAcceptedError && !(caught instanceof OpenedNothingError))
      )
        return;
      const message = caught instanceof Error ? caught.message : String(caught);
      this.core.options.tasks.note(task.id, `its new conversation could not open: ${message}`, {
        news: true,
      });
      this.core.routeCrewEvent(
        task.id,
        {
          facts: {
            kind: "turn-failed",
            task: { id: task.id, title: task.title },
            crewmate: task.crewmate,
            error: capWithOverflow(
              `its conversation reached the model's context limit, and a new one could not open: ${message}`,
              "turn-error",
            ),
          },
        },
        "agent",
      );
    }
  }
}
