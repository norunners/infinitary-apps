import {
  type TaskPriorityLevel,
  taskPriorityLevelWords,
  taskPriorityMarkOf,
} from "@shared/taskPriority";
import { useRestLabel } from "./restLabel";

const CHEVRONS = {
  urgent: ["M4 8.5 8 4.5 12 8.5", "M4 12.5 8 8.5 12 12.5"],
  high: ["M4 10 8 6 12 10"],
  low: ["M4 6 8 10 12 6"],
} as const;

const COLORS = { urgent: "var(--warn)", high: "var(--fg-2)", low: "var(--fg-3)" } as const;

/**
 * A task's priority at a glance (design skill TaskPriorityMark): a 12 px
 * chevron beside the status mark, two up for urgent, one up for high, one
 * down for low; normal and closed work draw nothing. Its word is its
 * accessible name and shows in the app's label when the pointer rests on it.
 * Inside a row, tile or key that is the Tab stop and names the priority in
 * its own label, it takes no focus of its own; where nothing around it is a
 * stop, `focusable` makes it one, so the keyboard's focus shows its word as
 * the pointer's rest does (docs/keyboard.md, "Facts shown on rest").
 */
export function TaskPriorityMark({
  task,
  focusable = false,
}: {
  task: { priority: number; status: string };
  focusable?: boolean;
}) {
  const level = taskPriorityMarkOf(task);
  const words = level ? taskPriorityLevelWords(level) : undefined;
  const { onFocus, onBlur, onKeyDown, ...rest } = useRestLabel(words, { fact: true });
  if (!level) return null;
  return (
    <span
      {...rest}
      {...(focusable ? { onFocus, onBlur, onKeyDown, tabIndex: 0 } : {})}
      role="img"
      aria-label={words}
      data-task-priority={level}
      style={{ display: "inline-flex", flexShrink: 0, color: COLORS[level] }}
    >
      <Chevrons level={level} />
    </span>
  );
}

/**
 * A level's mark drawn beside its own printed word, such as a Tasks group's
 * heading under By priority: the word names it, so the mark is hidden from
 * assistive technology and shows no label on rest.
 */
export function TaskPriorityGlyph({ level }: { level: TaskPriorityLevel }) {
  return (
    <span
      aria-hidden="true"
      data-task-priority={level}
      style={{ display: "inline-flex", flexShrink: 0, color: COLORS[level] }}
    >
      <Chevrons level={level} />
    </span>
  );
}

function Chevrons({ level }: { level: TaskPriorityLevel }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      {CHEVRONS[level].map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
