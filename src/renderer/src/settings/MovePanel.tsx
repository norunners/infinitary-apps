import {
  type HomeMoveProgress,
  type HomeMoveStep,
  type HomeMoveSteps,
  moveShare,
} from "@shared/homeMove";
import { formatNumber, formatTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { PlanItemState } from "@shared/taskPlan";
import { type ReactNode, useEffect, useState } from "react";
import { PlanMark } from "../design/core/TaskFacts";
import "./movePanel.css";

/** A size as the move writes it: gigabytes of 1024 cubed bytes to one place, megabytes below one. */
export function sizeWords(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1)
    return m.devicesMoveSizeGb({
      size: formatNumber(gb, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    });
  return m.devicesMoveSizeMb({ size: formatNumber(Math.max(1, Math.round(bytes / 1024 ** 2))) });
}

/** A span of time as the panel's mono columns write it: seconds under a minute, then minutes, then hours and minutes. */
export function spanWords(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return m.devicesMoveSpanSeconds({ seconds: formatNumber(seconds) });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return m.devicesMoveSpanMinutes({ minutes: formatNumber(minutes) });
  return m.devicesMoveSpanHours({
    hours: formatNumber(Math.floor(minutes / 60)),
    minutes: formatNumber(minutes % 60),
  });
}

/** A time of day, as the computer writes it, to the minute. */
function clock(at: number): string {
  return formatTime(at, { hour: "numeric", minute: "2-digit" });
}

function stepName(id: HomeMoveStep["id"], computer: string): string {
  switch (id) {
    case "tasks":
      return m.devicesMoveStepTasks();
    case "projects":
      return m.devicesMoveStepProjects();
    case "list":
      return m.devicesMoveStepList();
    case "copy":
      return m.devicesMoveStepCopy();
    case "last":
      return m.devicesMoveStepLast();
    case "start":
      return m.devicesMoveStepStart({ computer });
  }
}

const n = (count: number | undefined) => formatNumber(count ?? 0);

/** What a step counts, in mono: its measured size before it starts, its count while it runs, what it did once done. */
function stepDetail(step: HomeMoveStep, rate: number | undefined): string {
  const waiting = step.state === "waiting" ? ` · ${m.devicesMoveStepWaiting()}` : "";
  const running = step.state !== "next" && step.state !== "done";
  switch (step.id) {
    case "tasks":
      return step.total ? m.devicesMoveStepMoved({ done: n(step.done), total: n(step.total) }) : "";
    case "projects": {
      const size = step.ofBytes ? ` · ${sizeWords(step.ofBytes)}` : "";
      if (running)
        return `${m.devicesMoveStepSent({ done: n(step.done), total: n(step.total) })}${waiting}`;
      if (step.state === "done" && step.total)
        return `${m.devicesMoveStepSent({ done: n(step.total), total: n(step.total) })}${size}`;
      return step.total ? `${m.devicesMoveStepProjectCount({ count: step.total })}${size}` : "";
    }
    case "list":
      if (step.state === "done")
        return step.done !== undefined ? m.devicesMoveStepFiles({ count: step.done }) : "";
      if (running)
        return step.total
          ? m.devicesMoveStepListed({ done: n(step.done), total: n(step.total) })
          : m.devicesMoveStepFiles({ count: step.done ?? 0 });
      return step.total ? m.devicesMoveStepAboutFiles({ count: step.total }) : "";
    case "copy": {
      if (!running) return step.ofBytes ? sizeWords(step.ofBytes) : "";
      const copied = m.devicesMoveStepCopied({
        done: sizeWords(step.bytes ?? 0),
        total: sizeWords(step.ofBytes ?? 0),
      });
      const pace = rate && !waiting ? ` · ${m.devicesMoveStepRate({ size: sizeWords(rate) })}` : "";
      return `${copied}${pace}${waiting}`;
    }
    case "last":
      if (step.state === "next") return m.devicesMoveStepLastNext();
      if (step.state === "done") return step.ofBytes ? sizeWords(step.ofBytes) : "";
      if (step.ofBytes !== undefined)
        return m.devicesMoveStepCopied({
          done: sizeWords(step.bytes ?? 0),
          total: sizeWords(step.ofBytes),
        });
      return m.devicesMoveStepListed({ done: n(step.done), total: n(step.total) });
    case "start":
      if (step.state === "done") return m.devicesMoveStepRunning();
      return running ? `${startDetail(step)}${waiting}` : "";
  }
}

/** The start's count, as the destination's arrive last said where it stands. */
function startDetail(step: HomeMoveStep): string {
  const counted = { done: n(step.done), total: n(step.total) };
  switch (step.phase) {
    case "check":
      return m.devicesMoveStepChecked(counted);
    case "place":
      return m.devicesMoveStepPlaced(counted);
    case "clone":
      return m.devicesMoveStepCloning(counted);
    case "starting":
      return m.devicesMoveStepLaunching();
    case undefined:
      return m.devicesMoveStepStarting();
  }
}

/** A finished step's end time, a running step's time so far, nothing for one not started. */
function stepTime(step: HomeMoveStep, now: number): string {
  if (step.state === "done") return step.endedAt ? clock(step.endedAt) : "";
  if (step.state === "next" || step.startedAt === undefined) return "";
  return spanWords(now - step.startedAt);
}

function mark(step: HomeMoveStep): { state: PlanItemState; tone?: "warn" } {
  if (step.state === "done") return { state: "done" };
  if (step.state === "next") return { state: "next" };
  return step.state === "now" ? { state: "current" } : { state: "current", tone: "warn" };
}

/** Under the bar: when the move began, and the time left until the first mate pauses, or how long it has paused. */
function subLine(
  move: HomeMoveSteps,
  stage: HomeMoveProgress["stage"],
  computer: string,
  now: number,
) {
  const started = move.startedAt !== undefined ? clock(move.startedAt) : null;
  // Once moved, spans end where the start ended, not at the window's clock.
  const end = (stage === "moved" ? move.steps.at(-1)?.endedAt : undefined) ?? now;
  const since =
    stage === "moved" && move.startedAt !== undefined
      ? m.devicesMovePanelTook({ duration: spanWords(end - move.startedAt) })
      : started && move.pausedAt !== undefined
        ? m.devicesMovePanelPausedAt({ time: started, paused: clock(move.pausedAt) })
        : started
          ? m.devicesMovePanelStarted({ time: started })
          : "";
  const ended = stage === "failed" || stage === "cancelled";
  const current = move.steps.find((step) => step.state !== "done" && step.state !== "next");
  let left: { text: string; tone?: "warn" } | null = null;
  if (ended) left = null;
  else if (current?.state === "waiting")
    left = { text: m.devicesMovePanelWaitingFor({ computer }), tone: "warn" };
  else if (move.pausedAt !== undefined) {
    const span = spanWords(end - move.pausedAt);
    left = {
      text:
        stage === "moved"
          ? m.devicesMovePanelPausedFor({ duration: span })
          : m.devicesMovePanelPausedSoFar({ duration: span }),
    };
  } else {
    const copy = move.steps.find((step) => step.id === "copy");
    // A move a relaunch took up again copied before this launch: no time left to say.
    if (copy?.state === "done") left = null;
    else if (copy && move.rate && copy.ofBytes !== undefined) {
      const minutes = Math.max(
        1,
        Math.ceil(Math.max(0, copy.ofBytes - (copy.bytes ?? 0)) / move.rate),
      );
      left = { text: m.devicesMovePanelLeft({ duration: spanWords(minutes * 60_000) }) };
    } else left = { text: m.devicesMovePanelLeftLater() };
  }
  return { since, left };
}

/**
 * The move panel under the destination's row once a move starts (design
 * skill `components/devices/DevicesTab`, "Moving your first mate"): the
 * whole move's share over one bar of six segments, one per step, when it
 * began and the time left, one row per step with its count and time, and a
 * foot with what happens next and the actions `HomeMoveQuestion` gives it.
 */
export function MovePanel({
  progress,
  move,
  computer,
  say,
  foot,
  actions,
}: {
  progress: HomeMoveProgress;
  move: HomeMoveSteps;
  /** The destination as its row names it. */
  computer: string;
  /** The move's own words where they say more than the rows: a wait, a failure, a cancel. */
  say?: ReactNode;
  foot?: string;
  actions: ReactNode;
}) {
  const { stage } = progress;
  const ended = stage === "moved" || stage === "failed" || stage === "cancelled";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (ended) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [ended]);
  const shown = Math.floor(moveShare(move.steps) * 100 + 1e-9);
  const stopped = stage === "failed" || stage === "cancelled";
  const warn = stage === "failed";
  const current = move.steps.find((step) => step.state !== "done" && step.state !== "next");
  const { since, left } = subLine(move, stage, computer, now);
  const title =
    stage === "moved"
      ? progress.text
      : stopped
        ? m.devicesMovePanelStopped({ computer })
        : m.devicesMovePanelTitle({ computer });
  const stepWords = current ? stepName(current.id, computer) : title;
  return (
    <section
      className="fm-move-panel"
      data-home-move-panel=""
      data-tone={warn ? "warn" : undefined}
      data-end={ended ? stage : undefined}
      aria-label={title}
    >
      <div className="fm-move-panel-head">
        <span className="fm-move-panel-title">{title}</span>
        {!stopped && <span className="fm-move-panel-pct">{shown}%</span>}
      </div>
      <div
        className="fm-move-panel-bar"
        role="progressbar"
        aria-label={m.devicesMovePanelBarLabel({ computer })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shown}
        aria-valuetext={
          left
            ? m.devicesMovePanelBarTextLeft({
                percent: formatNumber(shown),
                step: stepWords,
                left: left.text,
              })
            : m.devicesMovePanelBarText({ percent: formatNumber(shown), step: stepWords })
        }
      >
        {move.steps.map((step) => {
          // A start the destination says nothing of counts nothing: it shows a moving stripe.
          const busy =
            step.id === "start" &&
            step.phase === undefined &&
            (step.state === "now" || step.state === "waiting");
          return (
            <span
              key={step.id}
              className="fm-move-panel-segment"
              data-step={step.id}
              data-tone={step.state === "waiting" || step.state === "failed" ? "warn" : undefined}
              data-busy={busy ? "" : undefined}
              style={{ flexGrow: step.share }}
            >
              <i style={{ width: `${busy ? 100 : step.fill * 100}%` }} />
            </span>
          );
        })}
      </div>
      <div className="fm-move-panel-sub">
        <span>{since}</span>
        {left && (
          <span data-move-left="" data-tone={left.tone}>
            {left.text}
          </span>
        )}
      </div>
      <ol className="fm-move-panel-steps">
        {move.steps.map((step) => {
          const { state, tone } = mark(step);
          return (
            <li
              key={step.id}
              data-step={step.id}
              data-state={step.state}
              data-phase={step.phase}
              data-tone={tone}
            >
              <PlanMark state={state} {...(tone ? { tone } : {})} />
              <span className="fm-move-panel-step-name">{stepName(step.id, computer)}</span>
              <span className="fm-move-panel-step-detail">{stepDetail(step, move.rate)}</span>
              <span className="fm-move-panel-step-time">{stepTime(step, now)}</span>
            </li>
          );
        })}
      </ol>
      {say}
      <div className="fm-move-panel-foot">
        {foot ? <p>{foot}</p> : <span />}
        <div className="fm-move-panel-actions">{actions}</div>
      </div>
    </section>
  );
}
