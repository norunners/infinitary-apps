import * as m from "@shared/i18n/messages.generated";
import type { ModelSwitchView } from "@shared/modelSwitch";
import { useEffect, useState } from "react";
import { Button } from "../design";

/**
 * A started task's switch to another model on its record (docs/task-record.md,
 * "Switching a started task to another model"): the switch that waits for
 * the crewmate's turn to end, and Keep, which ends it.
 */
export type RecordModelSwitch = {
  view: ModelSwitchView;
  /** Ends the switch still waiting: the task goes on on the model it runs on. */
  keep: () => Promise<{ ok: boolean; text?: string }>;
  /**
   * Stops the running turn as the Crewmate tab's Stop does, so the waiting
   * switch runs at that turn's end now.
   */
  switchNow: () => Promise<{ ok: boolean; text?: string }>;
};

/**
 * The footer's line for a switch to another model, beside a move to another
 * computer's: while it waits, what it switches to and what keeps working
 * until then, with Switch now and Keep <running>, each its own Tab stop;
 * while it runs, only the line. A refusal is said under it.
 */
export function ModelSwitchLine({ change }: { change: RecordModelSwitch }) {
  const [pending, setPending] = useState<"now" | "keep" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { view } = change;
  // A new reading of the switch settles whatever was in flight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the switch's reading is the trigger.
  useEffect(() => {
    setPending(null);
    setError(null);
  }, [view.state, view.to, view.running]);
  const act = (which: "now" | "keep") => {
    setPending(which);
    setError(null);
    (which === "now" ? change.switchNow() : change.keep())
      .then((answer) => {
        if (answer.ok) return;
        setPending(null);
        setError(answer.text ?? null);
      })
      .catch((caught: unknown) => {
        setPending(null);
        setError(caught instanceof Error ? caught.message : String(caught));
      });
  };
  const waiting = view.state === "waiting";
  const to = view.to ?? m.crewmateModelSwitchAnother();
  return (
    <div
      data-record-switch={view.state}
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
        <span
          data-record-switch-line=""
          style={{
            flex: "1 1 0",
            minWidth: 0,
            fontSize: "var(--text-sm)",
            color: "var(--fg-2)",
            whiteSpace: "normal",
          }}
        >
          {waiting
            ? m.recordSwitchWaiting({ to, running: view.running })
            : m.recordSwitchRunning({ to })}
        </span>
        {waiting && (
          <div style={{ display: "flex", flexShrink: 0, gap: "var(--space-2)" }}>
            <Button
              variant="secondary"
              data-record-switch-now=""
              pending={pending === "now"}
              disabled={pending !== null}
              onClick={() => act("now")}
            >
              {m.recordSwitchNow()}
            </Button>
            <Button
              variant="secondary"
              data-record-switch-keep=""
              pending={pending === "keep"}
              disabled={pending !== null}
              onClick={() => act("keep")}
            >
              {m.recordSwitchKeep({ running: view.running })}
            </Button>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" style={{ margin: 0, color: "var(--danger)", fontSize: "var(--text-sm)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
