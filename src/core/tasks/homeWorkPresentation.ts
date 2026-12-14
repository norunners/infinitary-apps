import type { FmEvent } from "@shared/events";
import type { EventSeam } from "../eventSeam";
import type { PassSteps, StepRunner } from "../freeze/passSteps";
import { TICK_PERIOD_MS, type Ticker } from "../orchestrator/ticker";
import type { InboxStore } from "../storage/inboxStore";
import type { TaskProtocol } from "./taskProtocol";
import type { TaskService } from "./taskService";
import { WorkPresentation } from "./workPresentation";

/**
 * The board's work-presentation refresh, sweep holds and minute-tick
 * reconciliation wired to the event seam, inbox and host clock.
 */
export function startHomeWorkPresentation({
  tasks,
  taskProtocol,
  broadcastEvent,
  measurePass,
  step,
  passSteps,
  eventSeam,
  inbox,
  ticker,
}: {
  tasks: TaskService;
  taskProtocol: TaskProtocol;
  broadcastEvent: (event: FmEvent) => void;
  measurePass: (name: string, durationMs: number) => void;
  step: StepRunner;
  passSteps: Pick<PassSteps, "current">;
  eventSeam: Pick<EventSeam, "attachPresentation">;
  inbox: Pick<InboxStore, "onChange">;
  ticker: Pick<Ticker, "register">;
}) {
  const workPresentation = new WorkPresentation({
    tasks,
    protocol: taskProtocol,
    broadcastEvent: (event) => broadcastEvent(event),
    measured: (durationMs) => measurePass("presentation-refresh", durationMs),
    step,
    currentStep: () => passSteps.current(),
  });
  const holdUpdates = () => {
    const presentation = workPresentation.hold();
    const board = taskProtocol.holdPushes();
    return () => {
      // The board's push carries the sweep's written rows as their writes
      // read them; the refresh after it publishes again only a row that push
      // and the row's last change lack, so the sweep sends one push unless a
      // row moved without a write.
      presentation();
      board();
    };
  };
  eventSeam.attachPresentation((event) => workPresentation.heard(event));
  const scheduleWorkPresentation = (trigger?: string) => workPresentation.schedule(trigger);
  const crewCountsPass = () => workPresentation.crewChanged();
  inbox.onChange(() => scheduleWorkPresentation("inbox"));
  // Holds may change without a task write. Reconcile on the existing host clock too.
  ticker.register("work-presentation", TICK_PERIOD_MS, () => scheduleWorkPresentation("tick"));
  scheduleWorkPresentation("boot");
  return { workPresentation, holdUpdates, scheduleWorkPresentation, crewCountsPass };
}
