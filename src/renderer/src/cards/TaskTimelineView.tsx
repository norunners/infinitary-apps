import { formatDateTime, formatTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { TaskTime } from "@shared/taskTime";
import { type KeyboardEvent, useRef, useState } from "react";
import { laneWords, timeWords } from "./taskTimeWords";
import "./taskTimeline.css";

const DAY_MS = 24 * 60 * 60 * 1000;
const LENGTH_MARK = "\u0000";

const CLOCK: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
const DATED: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", ...CLOCK };

/** A moment on the clock: the time alone when the whole is within a day, the date too past it. */
const momentWords = (at: number, whole: TaskTime) =>
  whole.to - whole.from < DAY_MS ? formatTime(at, CLOCK) : formatDateTime(at, DATED);

/**
 * A task record's Timeline tab (the design skill's TaskRecord, "The Timeline
 * tab"; docs/task-record.md, "Where a task's time went"): every lane on one
 * clock from created to closed or now, each lane's total in mono, and the
 * focused or hovered lane's stretches under the clock.
 */
export function TaskTimelineView({ time }: { time: TaskTime }) {
  const [focused, setFocused] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const [listFocused, setListFocused] = useState(false);
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  const span = Math.max(1, time.to - time.from);
  const whole = timeWords(time.to - time.from);
  // The length sits wherever the language puts it in the sentence, drawn in mono.
  const [wholeBefore, wholeAfter = ""] = (
    time.open
      ? m.taskTimeWholeOpen({ duration: LENGTH_MARK })
      : m.taskTimeWholeClosed({ duration: LENGTH_MARK })
  ).split(LENGTH_MARK);
  const shownLane = hovered ?? (listFocused ? focused : null);
  const detail = shownLane === null ? null : time.lanes[shownLane];

  const move = (event: KeyboardEvent<HTMLUListElement>) => {
    const last = time.lanes.length - 1;
    const next =
      event.key === "ArrowDown"
        ? Math.min(last, focused + 1)
        : event.key === "ArrowUp"
          ? Math.max(0, focused - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    setFocused(next);
    rows.current[next]?.focus();
  };

  return (
    <div className="fm-task-timeline" data-task-timeline="" data-open={time.open || undefined}>
      <p className="whole" data-time-whole="">
        {wholeBefore}
        <span className="whole-length">{whole}</span>
        {wholeAfter}
      </p>
      <div className="clock" aria-hidden="true">
        <span>{momentWords(time.from, time)}</span>
        <span data-time-clock-end="">
          {time.open ? m.taskTimeNow() : momentWords(time.to, time)}
        </span>
      </div>
      {/* One Tab stop for the lanes, arrows between them (docs/keyboard.md, "Lists and Settings"). */}
      <ul
        className="lanes"
        aria-label={m.taskTimeTitle()}
        onKeyDown={move}
        onFocus={() => setListFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setListFocused(false);
        }}
        onMouseLeave={() => setHovered(null)}
      >
        {time.lanes.map((lane, index) => {
          const total = timeWords(lane.totalMs);
          return (
            <li
              key={lane.lane}
              ref={(el) => {
                rows.current[index] = el;
              }}
              className="lane"
              data-time-lane={lane.lane}
              data-total-ms={lane.totalMs}
              tabIndex={index === focused ? 0 : -1}
              aria-label={m.taskTimeLaneRead({ lane: laneWords(lane.lane), duration: total })}
              onFocus={() => setFocused(index)}
              onMouseEnter={() => setHovered(index)}
            >
              <span className="label" aria-hidden="true">
                {laneWords(lane.lane)}
              </span>
              <span className="track" aria-hidden="true">
                {lane.spans.map((stretch) => (
                  <span
                    key={stretch.from}
                    className="bar"
                    data-bar={lane.lane}
                    style={{
                      insetInlineStart: `${((stretch.from - time.from) / span) * 100}%`,
                      width: `${((stretch.to - stretch.from) / span) * 100}%`,
                    }}
                  />
                ))}
              </span>
              <span className="total" data-time-total="" aria-hidden="true">
                {total}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="stretches" data-time-stretches="" aria-live="polite">
        {detail
          ? detail.spans
              .map((stretch) =>
                m.taskTimeSpanRead({
                  from: momentWords(stretch.from, time),
                  to:
                    time.open && stretch.to === time.to
                      ? m.taskTimeNow()
                      : momentWords(stretch.to, time),
                  duration: timeWords(stretch.to - stretch.from),
                }),
              )
              .join(" · ")
          : null}
      </p>
      <p className="overlap">{m.taskTimeOverlap()}</p>
    </div>
  );
}
