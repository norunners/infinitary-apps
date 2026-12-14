import type { PanelPoint, PanelReads } from "@shared/personal/contracts";
import { splitTaskKey, taskKeyParts, taskKeysIn } from "@shared/taskKeys";
import {
  type CSSProperties,
  type FocusEvent,
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/**
 * How a task key link reads (the design skill's core rule "Task keys"): in
 * words, as a card body's link - accent, underlined; in a dense list (an
 * Activity line, the record's Details, a Usage row), in the list's own dim
 * mono, underlined, turning accent while it is rested on.
 */
export type TaskKeyLook = "prose" | "quiet";

export type TaskKeyProps = {
  children: string;
  look?: TaskKeyLook;
  /**
   * The pointer or the keyboard rests on the key - its element, where the
   * task's summary goes beside it - or lets it go (null): on leaving it, on
   * a press, on Esc, and on losing focus.
   */
  onRest: (key: HTMLElement | null) => void;
  onOpen: (event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) => void;
  /**
   * A rest elsewhere in the window lights this key's task (INF-237): the
   * key takes the look its own rest gives it. The caller reads the window's
   * lit task; this library stays free of the store.
   */
  lit?: boolean;
};

type KeyEvent = MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>;

/**
 * What makes an element a key's link: resting on it or focusing it reports
 * it (`onRest`), and the pointer leaving, a press, Esc or focus leaving lets
 * it go; a click or Enter opens (`onOpen`). `hot` is its own rest.
 */
function useKeyLink(onRest: (key: HTMLElement | null) => void, onOpen: (event: KeyEvent) => void) {
  const [hot, setHot] = useState(false);
  const rested = useRef(false);
  const rest = (key: HTMLElement | null) => {
    rested.current = key !== null;
    onRest(key);
  };
  const handlers = {
    role: "link",
    tabIndex: 0,
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      setHot(true);
      rest(event.currentTarget);
    },
    onPointerLeave: () => {
      setHot(false);
      rest(null);
    },
    onPointerDown: () => rest(null),
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const key = event.currentTarget;
      if (!key.matches(":focus-visible")) return;
      setHot(true);
      // Once the window has brought the key into view, where its summary goes.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (key.ownerDocument.activeElement === key) rest(key);
        }),
      );
    },
    onBlur: () => {
      setHot(false);
      rest(null);
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      rest(null);
      onOpen(event);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === "Escape" && rested.current) {
        event.stopPropagation();
        rest(null);
        return;
      }
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      rest(null);
      onOpen(event);
    },
  } as const;
  return { hot, handlers };
}

const UNDERLINED: CSSProperties = {
  cursor: "pointer",
  textDecoration: "underline",
  textDecorationThickness: 1,
  textUnderlineOffset: 2,
  borderRadius: "var(--radius-s)",
};

/**
 * One task key as a link (FI3-1271): a Tab stop with the focus ring, whose
 * rest opens the task's summary and whose click or Enter opens the task.
 * It moves no words: it is the key, where the words write it.
 */
export function TaskKey({ children, look = "prose", onRest, onOpen, lit = false }: TaskKeyProps) {
  const { hot: resting, handlers } = useKeyLink(onRest, onOpen);
  const hot = resting || lit;
  return (
    <a
      {...handlers}
      data-task-key={children}
      data-look={look}
      data-task-lit={lit ? "" : undefined}
      style={{
        ...UNDERLINED,
        color: look === "prose" || hot ? "var(--accent)" : "inherit",
        background: look === "prose" && hot ? "var(--bg-3)" : undefined,
      }}
    >
      {children}
    </a>
  );
}

/** Which part of a split key: its project's, or its task's number. */
export type TaskKeyPartName = "project" | "number";

export type SplitTaskKeyProps = {
  /** The whole key, `INF-9854`. */
  children: string;
  look?: TaskKeyLook;
  /** A part is rested on - its element, where its summary goes - or let go (null). */
  onRest: (part: TaskKeyPartName, key: HTMLElement | null) => void;
  /** A click or Enter on either part. */
  onOpen: (part: TaskKeyPartName, event: KeyEvent) => void;
  /** A rest elsewhere lights the key's task: its number part takes its rest look. */
  lit?: boolean;
  /** A rest elsewhere lights the key's project: its project part takes its rest look. */
  projectLit?: boolean;
  /** The number part is text: the key is on its own task's record. */
  numberText?: boolean;
};

/**
 * A task key the window draws, as two links in one key (#311; the design
 * skill's core rule "Task keys", "Two parts"): the project part, `INF`,
 * whose rest opens its project's summary, and the number part, `-9854`,
 * whose rest opens the task's. Each is a Tab stop of its own. In a dense
 * list the project part reads at full strength and the number stays dim,
 * so the project reads at a glance; in words both are the body's links.
 * A key that is not one whole key is drawn as one `TaskKey`.
 */
export function SplitTaskKey({
  children,
  look = "prose",
  onRest,
  onOpen,
  lit = false,
  projectLit = false,
  numberText = false,
}: SplitTaskKeyProps) {
  const split = splitTaskKey(children);
  const project = useKeyLink(
    (key) => onRest("project", key),
    (event) => onOpen("project", event),
  );
  const number = useKeyLink(
    (key) => onRest("number", key),
    (event) => onOpen("number", event),
  );
  if (!split) {
    return (
      <TaskKey
        look={look}
        lit={lit}
        onRest={(key) => onRest("number", key)}
        onOpen={(event) => onOpen("number", event)}
      >
        {children}
      </TaskKey>
    );
  }
  const partStyle = (hot: boolean, rest: CSSProperties): CSSProperties => ({
    ...UNDERLINED,
    ...(look === "prose"
      ? {
          color: "var(--accent)",
          background: hot ? "var(--bg-3)" : undefined,
        }
      : hot
        ? { ...rest, color: "var(--accent)" }
        : rest),
  });
  const projectHot = project.hot || projectLit;
  const numberHot = number.hot || lit;
  return (
    <span
      data-task-key={children}
      data-look={look}
      data-task-lit={lit ? "" : undefined}
      style={{ whiteSpace: "nowrap" }}
    >
      {/* Both parts are named by the whole key, so a screen reader hears "INF-9854" on
          either Tab stop, never "INF" or "-9854". role repeats the handlers' own so the
          linter sees the label on a link. */}
      <a
        {...project.handlers}
        data-task-key-part="project"
        data-task-key-lit={projectLit ? "" : undefined}
        role="link"
        aria-label={children}
        style={partStyle(projectHot, { color: "var(--fg-1)", fontWeight: 500 })}
      >
        {split.project}
      </a>
      {numberText ? (
        <span data-task-key-part="number">{split.number}</span>
      ) : (
        <a
          {...number.handlers}
          data-task-key-part="number"
          data-task-key-lit={lit ? "" : undefined}
          role="link"
          aria-label={children}
          style={partStyle(numberHot, { color: "inherit" })}
        >
          {split.number}
        </a>
      )}
    </span>
  );
}

/**
 * A project's key alone, drawn as a split key's project part in the quiet
 * look (#311): a first mate card's head names the projects of its tasks
 * this way, before "first mate". Its rest opens the project's summary and
 * a click or Enter runs `onOpen`, as a split key's project part does. Its
 * caller names it in words, so a screen reader hears more than `INF`.
 */
export function ProjectKeyPart({
  children,
  label,
  onRest,
  onOpen,
  lit = false,
}: {
  /** The project's key, `INF`. */
  children: string;
  label: string;
  onRest: (key: HTMLElement | null) => void;
  onOpen: (event: KeyEvent) => void;
  /** A rest elsewhere lights this project. */
  lit?: boolean;
}) {
  const { hot, handlers } = useKeyLink(onRest, onOpen);
  return (
    <a
      {...handlers}
      data-project-key-part={children}
      data-task-key-lit={lit ? "" : undefined}
      role="link"
      aria-label={label}
      style={{
        ...UNDERLINED,
        color: hot || lit ? "var(--accent)" : "var(--fg-1)",
        fontWeight: 500,
      }}
    >
      {children}
    </a>
  );
}

/**
 * A task key drawn as text in a split key's dense look (#311): a row that
 * is itself one control, such as a Cards list row, keeps its key as words,
 * yet its project reads at a glance as on the card's own head. Anything
 * that is not one whole key, such as "first mate", stays as written.
 */
export function TaskKeyText({ children }: { children: string }) {
  const split = splitTaskKey(children);
  if (!split) return <>{children}</>;
  return (
    <span data-task-key-text={children}>
      <span data-task-key-part="project" style={{ color: "var(--fg-1)", fontWeight: 500 }}>
        {split.project}
      </span>
      <span data-task-key-part="number">{split.number}</span>
    </span>
  );
}

/**
 * Words with the task keys in them drawn as links: `linkFor` draws a key
 * that names a task, and answers undefined for one that names none, which
 * stays in the words as written.
 */
export function TaskKeyWords({
  text,
  linkFor,
}: {
  text: string;
  linkFor: (key: string) => ReactNode | undefined;
}) {
  const links = new Map<string, ReactNode>();
  const parts = taskKeyParts(text, (key) => {
    const link = links.get(key) ?? linkFor(key);
    if (link === undefined) return false;
    links.set(key, link);
    return true;
  });
  let at = 0;
  return (
    <>
      {parts.map((part) => {
        const from = at;
        if ("key" in part) {
          at += part.key.length;
          return <Fragment key={from}>{links.get(part.key)}</Fragment>;
        }
        at += part.text.length;
        return <Fragment key={from}>{part.text}</Fragment>;
      })}
    </>
  );
}

/** Each key's task, by the id the panel's reads gave it. */
export type PanelTaskKeys = (key: string) => string | undefined;

/**
 * Which of the keys `texts` write name tasks, for a panel that reads
 * `tasks.board` and `tasks.search` (FI3-1271): the board's own rows, and
 * for a key the board does not list, one exact search of earlier work.
 * Nothing is guessed: a key-shaped word that names no task stays text.
 */
export function usePanelTaskKeys(reads: PanelReads, texts: readonly string[]): PanelTaskKeys {
  const wanted = useMemo(
    () => [...new Set(texts.flatMap((text) => taskKeysIn(text)))].join(" "),
    [texts],
  );
  const [board, setBoard] = useState<ReadonlyMap<string, string> | null>(null);
  const [found, setFound] = useState<ReadonlyMap<string, string>>(new Map());
  const searches = useRef(new Map<string, (() => void) | null>());
  // The board without its closed rows, until a key names neither a row it
  // lists nor earlier work: it may be work closed this week.
  const lesser = useRef(false);
  const [wantsClosed, setWantsClosed] = useState(false);
  useEffect(
    () =>
      reads.subscribe("tasks.board", wantsClosed ? {} : { closed: false }, (value) => {
        lesser.current = value.closedLeftOut !== undefined;
        setBoard(new Map(value.tasks.map((task) => [task.key, task.id])));
      }),
    [reads, wantsClosed],
  );
  useEffect(() => {
    if (!board || !wanted) return;
    for (const key of wanted.split(" ")) {
      if (board.has(key) || searches.current.has(key)) continue;
      searches.current.set(key, null);
      let answered = false;
      const stop = reads.subscribe("tasks.search", { query: key }, (rows) => {
        answered = true;
        searches.current.get(key)?.();
        searches.current.set(key, null);
        const task = rows.find((row) => row.key === key);
        if (task) setFound((current) => new Map(current).set(key, task.id));
        else if (lesser.current) {
          searches.current.delete(key);
          setWantsClosed(true);
        }
      });
      if (answered) stop();
      else searches.current.set(key, stop);
    }
  }, [reads, board, wanted]);
  useEffect(() => {
    const open = searches.current;
    return () => {
      for (const stop of open.values()) stop?.();
      open.clear();
    };
  }, []);
  // Only a change to which keys name which tasks draws the words again: a
  // board push that moves none of them keeps every line as it is.
  const named = useMemo(
    () =>
      (wanted ? wanted.split(" ") : []).flatMap((key) => {
        const id = board?.get(key) ?? found.get(key);
        return id ? [JSON.stringify([key, id])] : [];
      }),
    [wanted, board, found],
  ).join("\n");
  return useMemo(() => {
    const ids = new Map(
      named ? named.split("\n").map((pair) => JSON.parse(pair) as [string, string]) : [],
    );
    return (key: string) => ids.get(key);
  }, [named]);
}

/**
 * `litTaskId` when one of the keys `texts` write names that task, else null:
 * a memoized row hands this to `PanelTaskKeyText`, so a rest elsewhere
 * draws again only the rows that write the lit task's key (INF-237).
 */
export function litTaskIn(
  texts: readonly string[],
  taskOf: PanelTaskKeys,
  litTaskId: string | null,
): string | null {
  if (litTaskId === null) return null;
  return texts.some((text) => taskKeysIn(text).some((key) => taskOf(key) === litTaskId))
    ? litTaskId
    : null;
}

/** A key's box in its page, for `point.peekTask`. */
function boxOf(key: HTMLElement) {
  const { top, right, bottom, left } = key.getBoundingClientRect();
  return { top, right, bottom, left };
}

/**
 * A panel's words with the task keys in them linked (FI3-1271), each in its
 * two parts (#311): resting on the number part opens the task's summary
 * beside the panel (`point.peekTask`), resting on the project part the
 * summary of the project the app reads for that task (`part: "project"`),
 * and a click or Enter on either opens the task’s record (`point.openRecord`).
 */
export function PanelTaskKeyText({
  text,
  taskOf,
  point,
  look,
  litTaskId = null,
}: {
  text: string;
  taskOf: PanelTaskKeys;
  point: Pick<PanelPoint, "peekTask" | "openRecord">;
  look?: TaskKeyLook;
  /** The panel's `view.litTaskId`: a key of that task takes its rest look (INF-237). */
  litTaskId?: string | null;
}) {
  return (
    <TaskKeyWords
      text={text}
      linkFor={(key) => {
        const taskId = taskOf(key);
        if (taskId === undefined) return undefined;
        return (
          <SplitTaskKey
            {...(look ? { look } : {})}
            lit={litTaskId === taskId}
            onRest={(part, at) => point.peekTask(at ? { taskId, box: boxOf(at), part } : null)}
            onOpen={() => void point.openRecord(taskId).catch(() => {})}
          >
            {key}
          </SplitTaskKey>
        );
      }}
    />
  );
}
