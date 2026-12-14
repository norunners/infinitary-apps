import * as m from "@shared/i18n/messages.generated";
import { PINNED_MARK_LABEL } from "@shared/taskPin";
import { taskStatusLabel } from "@shared/taskPresentation";
import { PinGlyph } from "../../design/core/PinGlyph";
import { TaskFactRows } from "../../design/core/TaskFacts";
import { TaskStatusMark } from "../../design/core/TaskStatusMark";
import { TaskKey } from "../../design/panel/TaskKey";
import { openTaskFromKey } from "../../plugins/point/openTask";
import { programProgress } from "./constellation";
import { partsCountWords } from "./programWords";
import { type CrewFacts, useBoardTasks, useCrewRecord, useProjectName } from "./useCrewBoard";
import "./summary.css";

/**
 * What a crewmate is and what it is doing (FI3-398, laid out again in
 * FI3-427 and FI3-439): its key and state now, then the shared task facts
 * (FI3-565 piece 2) - its task, and the newest row of its record's Activity
 * with that row's age, each beside its label; under a hairline, one row:
 * its model with the intelligence level it is served on, then its change
 * with its checks as one state and its time (INF-2528, the captain's
 * direction B: "the preview should remain concise and only the most
 * critical information. more details should be shown in the task card").
 * The status keeps its short reason, the Tasks row's, except that a lone
 * wait names where its line stops and that task's hold, with its time
 * (INF-5578; the captain kept it, since the Tasks row shows no reason);
 * Blocked by names keys only, and reasoning, check counts and every
 * wait's recorded times are the task card's. Key, title, state, model, level and change come from the board
 * and paint at once; once the record answers, the whole projection is the
 * record's, the same one its task record shows, and it stays live while
 * the summary is open. Read-only: the record a click opens has the full
 * text of a note cut short here. The status, the task title, the project
 * and the tags wrap in full. How it comes and goes is its holder's
 * (./summaryMotion.ts).
 * A pinned task wears the Tasks row's filled pin beside its key (INF-3634):
 * its crewmate is a fixed star on the stage, and this says why. The tags
 * the task carries sit under its project (INF-6634), and then a crew
 * filing's verdict.
 */
export function CrewSummary({ taskId, facts }: { taskId: string; facts: CrewFacts }) {
  const shown = useCrewRecord(taskId, facts);
  const dependencies = facts.task.waits?.filter((wait) => wait.kind === "dependency");
  const blocked = dependencies
    ? dependencies.flatMap((wait) => wait.taskKeys ?? [])
    : facts.task.blockedBy;
  // Where another computer runs it, after the project, as its Tasks row says it.
  const project = [useProjectName(facts.task.projectId), facts.task.place?.where]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="fm-crew-summary" data-crew-summary={taskId} role="status">
      <div className="head">
        <span className="key" data-crew-summary-key="">
          {shown.key}
        </span>
        {facts.task.pinnedAt !== undefined && (
          <span
            className="pin"
            data-crew-summary-pinned=""
            role="img"
            aria-label={PINNED_MARK_LABEL}
          >
            <PinGlyph pinned size={12} />
          </span>
        )}
        <TaskStatusMark reading={shown.status} nativeTitle={false} />
        <span className="state" data-task-fact="status">
          {taskStatusLabel(shown.status)}
        </span>
      </div>
      {facts.task.reviewOf && <Reviewing builderId={facts.task.reviewOf} />}
      {facts.task.parentId && <PartOf parentId={facts.task.parentId} />}
      {(blocked?.length ?? 0) > 0 && <BlockedBy keys={blocked} />}
      {facts.task.program && <ProgramParts programId={taskId} />}
      <TaskFactRows
        facts={shown}
        withTask
        project={project}
        afterProject={
          <>
            <SummaryTags names={(facts.task.tags ?? []).map((tag) => tag.name)} />
            <FilingVerdict verdict={facts.task.crewFiling?.verdict} />
          </>
        }
        strip="summary"
        // A closed task's plan is the record's to keep; the summary draws none.
        planView={
          shown.status.mark === "done" || shown.status.mark === "dropped" ? undefined : "dots"
        }
      />
    </div>
  );
}

/** The tags a task carries, under its project (docs/task-tags.md); none, no line. */
function SummaryTags({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <div className="row">
      <div className="label" data-task-fact-label="">
        {m.recordFactTags()}
      </div>
      <div className="title" data-task-fact="tags" style={{ fontFamily: "var(--font-mono)" }}>
        {names.join(", ")}
      </div>
    </div>
  );
}

/**
 * The first mate's verdict on a crew filing it left for the captain's Start
 * (docs/task-graph.md, "The quiet ledger"), whole, under its project: the
 * Tasks row stays one line and the status says only that it waits for Start.
 */
function FilingVerdict({ verdict }: { verdict: string | undefined }) {
  if (!verdict) return null;
  return (
    <div className="row">
      <div className="label" data-task-fact-label="">
        {m.crewSummaryFirstmate()}
      </div>
      <div className="title" data-task-fact="filing-verdict">
        {verdict}
      </div>
    </div>
  );
}

/** The task a reviewer is reading, named whether or not the stage can draw its circle. */
function Reviewing({ builderId }: { builderId: string }) {
  const builder = useBoardTasks().find((row) => row.id === builderId);
  return (
    <div className="blocked" data-crew-reviewing="">
      <span className="label">{m.crewSummaryReviewing()}</span>
      {builder ? (
        <TaskKey look="quiet" onRest={() => {}} onOpen={() => void openTaskFromKey(builder)}>
          {builder.key}
        </TaskKey>
      ) : (
        <span className="key" data-crew-reviewing-key="">
          {m.crewSummaryAnotherTask()}
        </span>
      )}
    </div>
  );
}

/**
 * The program a part belongs to, so a part seated in a constellation is
 * named as the part it is (INF-999). Only a program the host runs draws one.
 */
function PartOf({ parentId }: { parentId: string }) {
  const program = useBoardTasks().find((row) => row.id === parentId && row.program);
  if (!program) return null;
  return (
    <div className="blocked" data-crew-part-of="">
      <span className="label">{m.crewSummaryPartOf()}</span>
      <TaskKey look="quiet" onRest={() => {}} onOpen={() => void openTaskFromKey(program)}>
        {program.key}
      </TaskKey>
    </div>
  );
}

/**
 * How far a program has got, on its ring's summary (INF-1037): the stage
 * draws only its running parts, so the ring counts every part by state,
 * shows the share of each on one bar, and names each running part by its
 * key with the computer it runs on, as a Tasks row says it.
 */
function ProgramParts({ programId }: { programId: string }) {
  const { finished, running, waiting } = programProgress(useBoardTasks(), programId);
  const total = finished + running.length + waiting;
  if (total === 0) return null;
  const counts = partsCountWords(finished, running.length, waiting);
  return (
    <div className="fm-task-facts parts" data-crew-program-parts="">
      <div className="row">
        <div className="label" data-task-fact-label="">
          {m.crewSummaryParts()}
        </div>
        <div data-crew-parts-count="">{counts}</div>
      </div>
      <div className="parts-bar" aria-hidden="true">
        {finished > 0 && <i data-part="finished" style={{ flexGrow: finished }} />}
        {running.length > 0 && <i data-part="running" style={{ flexGrow: running.length }} />}
        {waiting > 0 && <i data-part="waiting" style={{ flexGrow: waiting }} />}
      </div>
      {running.length > 0 && (
        <div className="row">
          <div className="label" data-task-fact-label="">
            {m.crewSummaryRunning()}
          </div>
          <div className="running" data-crew-program-running="">
            {running.map((part) => (
              <span key={part.id} className="part">
                <TaskKey look="quiet" onRest={() => {}} onOpen={() => void openTaskFromKey(part)}>
                  {part.key}
                </TaskKey>
                {part.place?.where && <span className="where"> {part.place.where}</span>}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Named record links for a wait an edge cannot draw, and the complete list:
 * each task's key only (INF-2528). When each wait was recorded is the task
 * card's.
 */
function BlockedBy({ keys }: { keys: readonly string[] }) {
  const tasks = useBoardTasks();
  return (
    <div className="blocked" data-crew-blocked="">
      <span className="label">{m.crewSummaryBlockedBy()}</span>
      {keys.map((key) => {
        const task = tasks.find((row) => row.key === key);
        return (
          <span key={key} className="wait" data-crew-blocked-wait={key}>
            {task ? (
              <TaskKey look="quiet" onRest={() => {}} onOpen={() => void openTaskFromKey(task)}>
                {key}
              </TaskKey>
            ) : (
              <span className="key" data-crew-blocked-key="">
                {key}
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}
