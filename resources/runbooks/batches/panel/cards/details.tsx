import type { PanelBatchRepo, PanelBatchTask, PanelProps, PanelTaskRow } from "@infinitary/contracts";
import { Button, focusWithRing, StatusDot, useMinute } from "@infinitary/ui";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import * as m from "../messages.generated";
import styles from "../panel.css";
import {
  batchFocusOf,
  batchTitle,
  clock,
  fixRunLine,
  fixRunOf,
  holdOf,
  holdSentence,
  leftOutWhy,
  nextOf,
  nextSentence,
  showsAny,
  stateFull,
  taskName,
  toneOf,
  took,
  waitFull,
} from "../words";

/**
 * The Batches panel's details card (docs/forge.md, "The Batches panel"): the
 * panel's groups in full words - the open batch with its state, checks, every
 * failed check by its whole name, its fix and the fix its checks run with
 * before approval, and every member, each change waiting and why, each change
 * left out with its next step and why -
 * and a table of the batches that ended in the last day. Like the panel it
 * only points: a task opens its task, Open in Settings opens the held
 * batch in Settings → Projects, which it offers for every hold, even while a
 * repair has it. The tasks and the last day's batches are one Tab stop with
 * the arrows inside, and Enter on a task opens it. Put up from a batch's row
 * in the panel, the card opens on that batch: in view, marked and its roving
 * stop. A card's page takes the window's focus only from the person's own key
 * or click, so the batch holds focus once the keyboard comes into the card.
 */
export default function BatchesDetails({ reads, point, view, card }: PanelProps) {
  // The revision it answered and the batch it marked ride `card.keep`, so a
  // page born again when the person pages back neither moves focus again nor
  // loses the mark, and a marked Last day row stays its roving stop.
  const kept = keptOf(card?.kept);
  const [repos, setRepos] = useState<PanelBatchRepo[] | null>(null);
  const [stop, setStop] = useState<string | null>(
    kept.marked?.startsWith("done:") ? kept.marked : null,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  useMinute();
  const answered = useRef(kept.answered);
  const [marked, setMarked] = useState<string | null>(kept.marked);
  const [reveal, setReveal] = useState<{ mark: string; stop: string | null } | null>(null);

  const [rows, setRows] = useState<PanelTaskRow[] | null>(null);

  useEffect(() => reads.subscribe("batches.list", (value) => setRepos(value.repos)), [reads]);
  useEffect(
    () => reads.subscribe("tasks.board", { closed: false }, (value) => setRows(value.tasks)),
    [reads],
  );

  const focused = view.focusedProjectId;
  const shown = (repos ?? []).filter(
    (repo) => showsAny(repo) && (focused === null || repo.projectId === focused),
  );

  const stops: string[] = [];
  for (const repo of shown) {
    for (const member of repo.open?.members ?? []) stops.push(`member:${member.taskId}`);
    for (const change of repo.line) stops.push(`line:${change.taskId}`);
    for (const entry of repo.leftOut) stops.push(`left:${entry.taskId}`);
    for (const batch of repo.finished) stops.push(`done:${repo.repoId}:${batch.number}`);
  }
  const current = stops.includes(stop ?? "") ? stop : (stops[0] ?? null);

  const revision = card?.revision ?? 0;
  const data = card?.data ?? null;
  const keep = card?.keep;
  useEffect(() => {
    if (repos === null || revision <= answered.current) return;
    answered.current = revision;
    const focus = batchFocusOf(data);
    const repo = focus ? repos.find((each) => each.repoId === focus.repoId) : undefined;
    let mark: string | null = null;
    let to: string | null = null;
    if (focus && repo?.open && (focus.batch === "open" || focus.batch === repo.open.number)) {
      mark = `open:${repo.repoId}`;
      const first = repo.open.members[0];
      to = first ? `member:${first.taskId}` : null;
    } else if (focus && repo?.finished.some((batch) => batch.number === focus.batch)) {
      mark = `done:${repo.repoId}:${focus.batch}`;
      to = mark;
    }
    setMarked(mark);
    if (to) setStop(to);
    if (mark) setReveal({ mark, stop: to });
    void keep?.({ answered: revision, marked: mark }).catch(() => undefined);
  }, [repos, revision, data, keep]);
  useEffect(() => {
    const root = rootRef.current;
    const page = root?.ownerDocument.defaultView;
    if (!reveal || !root || !page) return;
    const show = () => {
      // The open batch leads the card, which opens at its top.
      if (reveal.mark.startsWith("done:"))
        scrollWhenSized(root.querySelector<HTMLElement>('[aria-current="true"]'));
      const target = reveal.stop
        ? root.querySelector<HTMLElement>(`[data-batches-stop="${CSS.escape(reveal.stop)}"]`)
        : null;
      if (target && target.ownerDocument.activeElement !== target)
        focusWithRing(target, { preventScroll: true });
    };
    // The host sizes the card's frame to its page only after the first draw: each
    // resize shows the batch again until the person's own pointer, key or wheel
    // takes over.
    const done = () => {
      page.removeEventListener("resize", show);
      for (const type of ["pointerdown", "keydown", "wheel"])
        page.removeEventListener(type, done, true);
    };
    show();
    page.addEventListener("resize", show);
    for (const type of ["pointerdown", "keydown", "wheel"]) page.addEventListener(type, done, true);
    return done;
  }, [reveal]);
  // F6 gives the card's page the keyboard with nothing focused in it: the roving
  // stop takes it, the marked batch when the card opened on one. A press's focus
  // stays where the press put it.
  const currentRef = useRef(current);
  currentRef.current = current;
  useEffect(() => {
    let pressing = false;
    const down = () => {
      pressing = true;
    };
    const up = () => {
      pressing = false;
    };
    const land = () => {
      if (pressing) return;
      if (document.activeElement !== document.body && document.activeElement !== null) return;
      const id = currentRef.current;
      const target = id
        ? rootRef.current?.querySelector<HTMLElement>(`[data-batches-stop="${CSS.escape(id)}"]`)
        : null;
      // The stage focuses a card's page as it arrives, while the card still
      // grows: a scroll then would leave the card's body scrolled past its top.
      if (target) focusWithRing(target, { preventScroll: true });
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("focus", land);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("focus", land);
    };
  }, []);
  function onKey(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const at = stops.indexOf(current ?? "");
    const next =
      event.key === "ArrowDown" || event.key === "ArrowRight"
        ? Math.min(stops.length - 1, at + 1)
        : event.key === "ArrowUp" || event.key === "ArrowLeft"
          ? Math.max(0, at - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? stops.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    const id = stops[next];
    if (!id) return;
    setStop(id);
    const target = rootRef.current?.querySelector<HTMLElement>(
      `[data-batches-stop="${CSS.escape(id)}"]`,
    );
    if (target) focusWithRing(target);
  }
  const taskButton = (id: string, task: PanelBatchTask) => (
    <button
      type="button"
      className="fm-batches-panel-chip"
      data-batches-stop={id}
      title={task.title}
      tabIndex={id === current ? 0 : -1}
      onFocus={() => setStop(id)}
      onKeyDown={onKey}
      onClick={() => void point.openTask(task.taskId).catch(() => false)}
    >
      {taskName(task)}
    </button>
  );

  if (repos !== null && shown.length === 0)
    return (
      <div className="fm-batches-details">
        <style>{styles}</style>
        <p className="fm-batches-details-said">{m.batchesPanelEmpty()}</p>
      </div>
    );

  return (
    <div ref={rootRef} className="fm-batches-details" data-batches-details="">
      <style>{styles}</style>
      {shown.map((repo) => (
        <section key={repo.repoId} className="fm-batches-details-repo" aria-label={repo.name}>
          {shown.length > 1 && <h2 className="fm-batches-details-repo-name">{repo.name}</h2>}
          {repo.open && (() => {
            const open = repo.open;
            const hold = holdOf(open, rows);
            const repairRow = open.repair
              ? rows?.find((task) => task.id === open.repair?.taskId)
              : undefined;
            const repairCardId =
              hold === "approve" || hold === "card" ? (repairRow?.waitingCardId ?? null) : null;
            return (
            <div
              className="fm-batches-details-group"
              data-batches-details-open=""
              aria-current={marked === `open:${repo.repoId}` ? "true" : undefined}
            >
              <h3>
                <StatusDot tone={toneOf(open, hold)} label={stateFull(open)} />{" "}
                {batchTitle(open.number, open.members.length)}
              </h3>
              <p>{stateFull(open)}</p>
              {hold && <p data-batches-details-who={hold}>{holdSentence(open, hold)}</p>}
              {open.checks && (
                <p className="fm-batches-details-mono">
                  {m.batchesPanelChecksFull({
                    passed: String(open.checks.passed),
                    failed: String(open.checks.failed),
                    running: String(open.checks.running),
                    time: clock(open.checks.at),
                  })}
                </p>
              )}
              {open.hold && open.hold.checks.length > 0 && (
                <p>
                  {hold === "passed"
                    ? m.batchesPanelPassedOnRerun({ names: open.hold.checks.join(", ") })
                    : m.batchesPanelFailedNames({ names: open.hold.checks.join(", ") })}
                </p>
              )}
              {open.fixKeys.length > 0 && (
                <p>{m.batchesPanelFix({ keys: open.fixKeys.join(", ") })}</p>
              )}
              {fixRunLine(open) && (
                <p
                  data-batches-details-trial=""
                  data-batches-details-trial-phase={fixRunOf(open)?.phase}
                >
                  {fixRunLine(open)}
                </p>
              )}
              {(repairCardId || open.hold) && (
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  {repairCardId && (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void point.showCard(repairCardId).catch(() => false)}
                    >
                      {hold === "approve" ? m.batchesPanelReviewFix() : m.batchesPanelOpenCard()}
                    </Button>
                  )}
                  {open.hold && (
                    <Button
                      size="sm"
                      onClick={() =>
                        void point.openSettings("projects", `batch:${repo.repoId}`).catch(() => false)
                      }
                    >
                      {m.batchesPanelOpenSettings()}
                    </Button>
                  )}
                </div>
              )}
              <ul className="fm-batches-details-tasks" aria-label={m.batchesPanelMembersLabel()}>
                {open.members.map((member) => (
                  <li key={member.taskId}>
                    {taskButton(`member:${member.taskId}`, member)}
                    <span>{member.title}</span>
                  </li>
                ))}
              </ul>
            </div>
            );
          })()}
          {repo.paused != null && (
            <div className="fm-batches-details-group" data-batches-details-paused="">
              <h3>
                <StatusDot tone="captain" label={m.batchesPanelPausedHeading()} />{" "}
                {m.batchesPanelPausedHeading()}
              </h3>
              <p>{m.batchesPanelPausedLine({ time: clock(repo.paused) })}</p>
            </div>
          )}
          {repo.line.length > 0 && (
            <div className="fm-batches-details-group" data-batches-details-line="">
              <h3>{m.batchesPanelWaiting({ count: repo.line.length })}</h3>
              {repo.practiceOnTrial && repo.open?.number != null && (
                <p className="fm-batches-details-said" data-batches-details-trial-practice="">
                  {m.batchesPanelPracticeTrialNote({ number: String(repo.open.number) })}
                </p>
              )}
              {!repo.practiceOnTrial && repo.practiceOnHeld && repo.open?.number != null && (
                <p className="fm-batches-details-said" data-batches-details-held-practice="">
                  {m.batchesPanelPracticeHeldNote({ number: String(repo.open.number) })}
                </p>
              )}
              <ul className="fm-batches-details-tasks">
                {repo.line.map((change) => (
                  <li key={change.taskId}>
                    {taskButton(`line:${change.taskId}`, change)}
                    <span>{change.title}</span>
                    <span className="fm-batches-details-why">{waitFull(repo, change)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {repo.leftOut.length > 0 && (
            <div className="fm-batches-details-group" data-batches-details-left-out="">
              <h3>{m.batchesPanelLeftOutCount({ count: repo.leftOut.length })}</h3>
              <ul className="fm-batches-details-tasks">
                {repo.leftOut.map((entry) => (
                  <li key={entry.taskId}>
                    {taskButton(`left:${entry.taskId}`, entry)}
                    <span>{entry.title}</span>
                    <span className="fm-batches-details-why">
                      <span data-batches-details-next={entry.taskId}>
                        {nextSentence(entry, nextOf(entry, rows))}
                      </span>{" "}
                      <span data-batches-details-why={entry.taskId}>{leftOutWhy(entry)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {repo.finished.length > 0 && (
            <div className="fm-batches-details-group" data-batches-details-last-day="">
              <h3>{m.batchesPanelLastDay()}</h3>
              <table className="fm-batches-details-table">
                <thead>
                  <tr>
                    <th scope="col">{m.batchesPanelColumnBatch()}</th>
                    <th scope="col">{m.batchesPanelColumnChanges()}</th>
                    <th scope="col">{m.batchesPanelColumnFormed()}</th>
                    <th scope="col">{m.batchesPanelColumnEnded()}</th>
                    <th scope="col">{m.batchesPanelColumnTook()}</th>
                    <th scope="col">{m.batchesPanelColumnHeld()}</th>
                  </tr>
                </thead>
                <tbody>
                  {repo.finished.map((batch) => {
                    const id = `done:${repo.repoId}:${batch.number}`;
                    return (
                    <tr
                      key={batch.number}
                      data-batches-finished-row={batch.number}
                      data-batches-stop={id}
                      aria-current={marked === id ? "true" : undefined}
                      tabIndex={id === current ? 0 : -1}
                      onFocus={() => setStop(id)}
                      onKeyDown={onKey}
                    >
                      <td>
                        {batch.outcome === "merged"
                          ? m.batchesPanelMergedNumber({ number: String(batch.number) })
                          : batch.stopped
                            ? m.batchesPanelStoppedNumber({ number: String(batch.number) })
                            : m.batchesPanelClosedNumber({ number: String(batch.number) })}
                      </td>
                      <td>{batch.members.map(taskName).join(", ")}</td>
                      <td>{clock(batch.formed)}</td>
                      <td>{clock(batch.ended)}</td>
                      <td>{took(batch.ended - batch.formed)}</td>
                      <td>{batch.holds}</td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

/** What `card.keep` holds: the revision the card answered and the batch it marked. */
function keptOf(value: unknown): { answered: number; marked: string | null } {
  const kept = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  return {
    answered: typeof kept.answered === "number" ? kept.answered : 0,
    marked: typeof kept.marked === "string" ? kept.marked : null,
  };
}

/**
 * Brings `element` into the card's view. The card's frame grows to its page,
 * so the scroll goes to the card around it; from a page the host has not yet
 * sized to its height it would scroll the window's own stage instead, so it
 * waits for that size, and every focus here takes `preventScroll`.
 */
function scrollWhenSized(element: HTMLElement | null): void {
  if (!element) return;
  const doc = element.ownerDocument;
  const page = doc.defaultView;
  if (!page || page.innerHeight < doc.documentElement.scrollHeight - 1) return;
  element.scrollIntoView({ block: "nearest" });
}
