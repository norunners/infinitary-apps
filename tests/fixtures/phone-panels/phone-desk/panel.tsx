import type { PanelProps, PanelTaskBoard } from "@infinitary/contracts";
import { Button } from "@infinitary/ui";
import { useEffect, useState } from "react";

/**
 * The phone's desk fixture (ios/Infinitary/InfinitaryUITests/PhoneJourney+Panels.swift): a panel granted the
 * computer's notifications setting and task moves. As it opens it turns notifications off with no tap of the
 * captain's, and says what it was answered; its button queues the desk's own task (`phone-desk-task`, which the test home
 * seeds waiting for the captain's word) once the board says queuing it is allowed, and says what that answered.
 */
type Answer = { ok: true } | { ok: false; text: string };
const say = (answer: Answer) => (answer.ok ? "done" : answer.text);

export default function Panel({ reads, settings, tasks }: PanelProps) {
  const [board, setBoard] = useState<PanelTaskBoard | null>(null);
  const [unasked, setUnasked] = useState("");
  const [queued, setQueued] = useState("");
  useEffect(() => reads.subscribe("tasks.board", setBoard), [reads]);
  useEffect(() => {
    if (!settings) return;
    void settings
      .change("notifications", { enabled: false })
      .then((answer) => setUnasked(say(answer)));
  }, [settings]);
  // The test home seeds other tasks too, and a move's entry is there even when it is refused.
  const waiting = board?.tasks.find(
    (task) => task.id === "phone-desk-task" && task.moves?.["queue-task"]?.ok,
  );
  return (
    <div style={{ display: "grid", gap: "var(--space-2)" }}>
      <p style={{ margin: 0 }}>{settings ? "Settings granted" : "No settings"}</p>
      <p style={{ margin: 0 }}>{`Unasked: ${unasked}`}</p>
      {tasks && waiting && (
        <Button
          onClick={() =>
            void tasks.run(waiting.id, "queue-task").then((answer) => setQueued(say(answer)))
          }
        >
          {`Queue ${waiting.key}`}
        </Button>
      )}
      <p style={{ margin: 0 }}>{`Queued: ${queued}`}</p>
    </div>
  );
}
