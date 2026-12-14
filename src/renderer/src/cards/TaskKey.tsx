import type { CardProject } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type { TaskView } from "@shared/tasks";
import { useRef } from "react";
import { useProjectFocus } from "../app/projectFocus";
import { useShellStore } from "../app/store";
import { TaskPriorityMark } from "../design/core/TaskPriorityMark";
import {
  ProjectKeyPart,
  SplitTaskKey,
  type TaskKeyLook,
  TaskKeyWords,
} from "../design/panel/TaskKey";
import { useLitTaskId } from "../plugins/point/litTask";
import { openTaskFromKey } from "../plugins/point/openTask";
import { taskPeek } from "../plugins/point/taskPeek";
import { useTaskLinks } from "./taskLinks";

/**
 * What a key the window draws sits beside when it is rested on: its card on
 * the stage (with its thread, when one is open), or the Settings section it
 * is in; the key itself anywhere else.
 */
const KEY_SURFACE = "[data-card-presentation], [data-settings-section]";

const boxOf = (element: Element) => {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
};

/**
 * Resting on a key the window draws, or focusing it, opens the task's
 * summary beside the surface the key is on; letting go closes it.
 */
export function useKeyRest(taskId: string): (anchor: HTMLElement | null) => void {
  const held = useRef<HTMLElement | null>(null);
  return (anchor) => {
    if (!anchor) {
      taskPeek.release(held.current);
      held.current = null;
      return;
    }
    held.current = anchor;
    taskPeek.set({
      taskId,
      anchor,
      key: boxOf(anchor),
      card: boxOf(anchor.closest(KEY_SURFACE) ?? anchor),
    });
  };
}

/**
 * Resting on a key's project part, or focusing it, opens the project's
 * summary beside the surface the key is on, as the number part's rest opens
 * the task's (#311); letting go closes it.
 */
function useProjectRest(projectId: string): (anchor: HTMLElement | null) => void {
  const held = useRef<HTMLElement | null>(null);
  return (anchor) => {
    if (!anchor) {
      taskPeek.release(held.current);
      held.current = null;
      return;
    }
    held.current = anchor;
    taskPeek.set({
      taskId: null,
      projectId,
      anchor,
      key: boxOf(anchor),
      card: boxOf(anchor.closest(KEY_SURFACE) ?? anchor),
    });
  };
}

/** Whether a rest elsewhere - a project pill, another key's project part - lights this project. */
function useProjectLit(projectId: string): boolean {
  return useProjectFocus().rest === projectId;
}

/**
 * One task key the window draws, in its two parts (#311): the project part
 * rests open the project's summary, the number part the task's; a click or
 * Enter on either - only the captain's own - runs `open`, the captain's
 * answer that both parts open what the whole key opened.
 */
function SplitKeyLink({
  task,
  look,
  open,
  numberText = false,
}: {
  task: Pick<TaskView, "id" | "key" | "projectId">;
  look?: TaskKeyLook | undefined;
  open: (from: HTMLElement) => void;
  numberText?: boolean;
}) {
  const taskRest = useKeyRest(task.id);
  const projectRest = useProjectRest(task.projectId);
  const lit = useLitTaskId() === task.id;
  const projectLit = useProjectLit(task.projectId);
  return (
    <SplitTaskKey
      {...(look ? { look } : {})}
      lit={lit}
      projectLit={projectLit}
      numberText={numberText}
      onRest={(part, anchor) => (part === "project" ? projectRest : taskRest)(anchor)}
      onOpen={(_part, event) => {
        if (!event.nativeEvent.isTrusted) return;
        taskPeek.release(event.currentTarget);
        open(event.currentTarget);
      }}
    >
      {task.key}
    </SplitTaskKey>
  );
}

/**
 * A task key the window itself draws, as a link to that task (FI3-1271; the
 * design skill's core rule "Task keys"), in its two parts (#311): resting on
 * its number or focusing it opens the task's summary beside its card, as a
 * card body's key does, and resting on its project part opens the
 * project's; a click or Enter on either - only the captain's own - opens
 * the task's record, leaving Settings first when the key is there.
 */
export function TaskKeyLink({
  task,
  children,
  look,
}: {
  task: TaskView;
  children: string;
  look?: TaskKeyLook;
}) {
  return (
    <SplitKeyLink
      task={{ ...task, key: children }}
      look={look}
      open={() => void openTaskFromKey(task).catch(() => {})}
    />
  );
}

/**
 * The key in a card's head: the card's own task's key as its door to the
 * task's record (INF-358; the design skill's core rule "Task keys", "The
 * card's own key"), in its two parts (#311), the project part at full
 * strength so the card's project reads at a glance. Resting on either part
 * opens its summary as any key's does; a click or Enter on either - only
 * the captain's own - opens the record in front of the card, never the
 * task's waiting decision, which is this card, and Hide or Esc on the
 * record returns to the card (`openRecord` with `from`). The task's priority
 * mark leads it while the task is open or active.
 */
export function CardTaskKey({
  task,
  cardId,
}: {
  task: Pick<TaskView, "id" | "key" | "projectId" | "priority" | "status">;
  cardId: string;
}) {
  return (
    <span data-card-task-key="" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      <TaskPriorityMark task={task} />
      <SplitKeyLink
        task={task}
        look="quiet"
        open={() => useShellStore.getState().openRecord(task.id, { cardId })}
      />
    </span>
  );
}

/** How many of a first mate card's projects its head names before `+N` (#311). */
export const HEAD_PROJECTS_SHOWN = 2;

/** One project part in a first mate card's head. */
function CardProjectPart({ project, cardId }: { project: CardProject; cardId: string }) {
  const rest = useProjectRest(project.projectId);
  const lit = useProjectLit(project.projectId);
  return (
    <ProjectKeyPart
      label={m.cardHeadProject({ key: project.key })}
      lit={lit}
      onRest={rest}
      onOpen={(event) => {
        if (!event.nativeEvent.isTrusted) return;
        taskPeek.release(event.currentTarget);
        useShellStore.getState().openRecord(project.taskId, { cardId });
      }}
    >
      {project.key}
    </ProjectKeyPart>
  );
}

/**
 * The projects in a first mate card's head (#311), before "first mate": the
 * projects of the tasks its buttons act on or it names (`Card.projects`),
 * the first two as project parts and the rest as `+N`. The card still names
 * no task (INF-2714). Each part rests open its project's summary, as a key's
 * project part does, and a click or Enter - only the captain's own - opens
 * the record of the task that brought the project in, in front of the card,
 * as the head's key does on a card about a task.
 */
export function CardProjectParts({
  projects,
  cardId,
}: {
  projects: readonly CardProject[];
  cardId: string;
}) {
  const shown = projects.slice(0, HEAD_PROJECTS_SHOWN);
  const more = projects.length - shown.length;
  return (
    <span
      data-card-projects=""
      style={{ display: "inline-flex", gap: "1ch", whiteSpace: "nowrap" }}
    >
      {shown.map((project, index) => (
        <span key={project.projectId} style={{ display: "contents" }}>
          {index > 0 && <span aria-hidden="true">·</span>}
          <CardProjectPart project={project} cardId={cardId} />
        </span>
      ))}
      {more > 0 && (
        <>
          <span aria-hidden="true">·</span>
          <span
            data-card-projects-more=""
            role="img"
            aria-label={m.cardHeadMoreProjectsLabel({ count: more })}
          >
            {m.cardHeadMoreProjects({ count: String(more) })}
          </span>
        </>
      )}
    </span>
  );
}

/**
 * The key in a task's own record's head (#311): its number stays text, since
 * opening it would only bring the same record forward, and its project part
 * links as any key's does - resting opens the project's summary. A click
 * or Enter, which on every key opens the task's record, leaves this one as
 * it is: it is already in front, and opening it again would reset its tab.
 */
export function RecordTaskKey({ task }: { task: Pick<TaskView, "id" | "key" | "projectId"> }) {
  return <SplitKeyLink task={task} look="quiet" numberText open={() => {}} />;
}

/**
 * Words the window draws with every recorded task's key in them linked
 * (`TaskKeyLink`): a key that names no task stays text, and so does `own`'s,
 * the task whose record the words are on, since opening it would only bring
 * that record forward. A card passes no `own`: every key on a card links,
 * its own task's included, as the captain asked, so the same key never
 * reads as a link in one place and as text in another.
 */
export function KeyedText({
  text,
  own,
  look,
}: {
  text: string;
  /** The id of the task whose record this is; a card passes none. */
  own?: string | undefined;
  look?: TaskKeyLook;
}) {
  const links = useTaskLinks(text, own);
  return (
    <TaskKeyWords
      text={text}
      linkFor={(key) => {
        const task = links.task(key);
        return task ? (
          <TaskKeyLink task={task} {...(look ? { look } : {})}>
            {key}
          </TaskKeyLink>
        ) : undefined;
      }}
    />
  );
}
