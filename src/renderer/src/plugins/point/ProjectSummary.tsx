import * as m from "@shared/i18n/messages.generated";
import type { ProjectSummary as Summary } from "@shared/projectFocus";
import { idleMark, waitingMark, workingMark } from "../../app/projectMarks";

/**
 * A project's summary, beside a task key's project part (#311; the design
 * skill's ProjectSummary): the project's name and key, its pill's counts
 * with the Tasks panel's marks, and its repositories, one per line, when it
 * holds more than one. It sits in the crew summary's panel, in the same
 * window-wide layer, so it reads as the task summary's twin.
 */
export function ProjectSummary({ summary }: { summary: Summary }) {
  const counts = [
    { name: "waiting", n: summary.waiting, mark: waitingMark, words: m.projectSummaryWaiting },
    { name: "working", n: summary.working, mark: workingMark, words: m.projectSummaryWorking },
    { name: "idle", n: summary.idle, mark: idleMark, words: m.projectSummaryIdle },
  ].filter((count) => count.n > 0);
  return (
    <div className="fm-crew-summary fm-project-summary" data-project-summary-panel="" role="status">
      <div className="head">
        <span className="name" data-project-summary-name="">
          {summary.name}
        </span>
        <span className="key" data-project-summary-key="">
          {summary.key}
        </span>
      </div>
      <div className="counts" data-project-summary-counts="">
        {counts.length === 0
          ? m.projectSummaryQuiet()
          : counts.map((count) => (
              <span key={count.name} className="count" data-project-summary-count={count.name}>
                {count.mark}
                {count.words({ count: count.n })}
              </span>
            ))}
      </div>
      {summary.repositories.length > 0 && (
        <div className="fm-task-facts">
          {/* Its label takes its own width: REPOSITORIES is wider than the facts' column. */}
          <div
            className="row"
            data-project-summary-repositories=""
            style={{ gridTemplateColumns: "auto minmax(0, 1fr)" }}
          >
            <div className="label" data-task-fact-label="">
              {m.projectSummaryRepositories()}
            </div>
            <div className="repos">
              {summary.repositories.map((name) => (
                <div key={name}>{name}</div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
