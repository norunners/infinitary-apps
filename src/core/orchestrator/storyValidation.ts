import type { ChangePresentation } from "@shared/changePresentation";
import { overridePasses } from "@shared/holds";
import { runWithCarried } from "@shared/liveValidation";
import { appTool } from "../axi/appToolWords";
import { verifyKeptValidationEvidenceSync } from "../pi/validationEvidence";
import type { TaskService } from "../tasks/taskService";
import {
  carefulRepairValidation,
  currentCarefulApproval,
  routineRepairReviewDeferred,
} from "./carefulRepair";
import {
  acceptedValidationOf,
  reviewCoversHead,
  storyValidationOf,
  validationSummaryOf,
} from "./reviewCarry";
import { atVersion } from "./storyRevisions";

/**
 * The story as its merge card shows it: each validation row names the kept
 * proof the record holds for it. Each log is named on the card, never read
 * into it: the log reader opens its kept file (the section's evidence partial).
 */
export function withKeptEvidence(
  story: ChangePresentation,
  current: ReturnType<typeof validationSummaryOf>,
): ChangePresentation {
  if (!story.liveValidation) return story;
  return {
    ...story,
    liveValidation: {
      ...story.liveValidation,
      rows: story.liveValidation.rows.map((row) => ({
        ...row,
        evidence: current?.rows.find((item) => item.id === row.id)?.evidence ?? [],
      })),
    },
  };
}

export class StoryValidation {
  constructor(
    private readonly get: TaskService["get"],
    private readonly mediaDir: (taskId: string) => string,
  ) {}

  repairAttestationRequired(taskId: string, head: string): boolean {
    return currentCarefulApproval(this.get(taskId))?.attestationHead === head;
  }

  repairGate(taskId: string, head: string): boolean {
    return (
      this.repairAttestationRequired(taskId, head) || this.repairValidationRequired(taskId, head)
    );
  }

  repairValidationRequired(taskId: string, head: string): boolean {
    const record = this.get(taskId);
    return Boolean(record && routineRepairReviewDeferred(record, head));
  }

  validationAt(taskId: string, head: string) {
    const record = this.get(taskId);
    const factual = validationSummaryOf(record?.delivery, head);
    return factual?.verdict ? factual : (carefulRepairValidation(record, head) ?? factual);
  }

  storyValidation(taskId: string, head: string, rows: ChangePresentation["validationRows"]) {
    const record = this.get(taskId);
    const publicRows = storyValidationOf(record?.delivery, head, rows);
    if (publicRows?.verdict) return publicRows;
    const repair = carefulRepairValidation(record, head);
    if (!repair) return publicRows;
    return {
      ...repair,
      rows: repair.rows.map((row) => {
        const recorded = rows?.find((item) => item.id === row.id);
        if (!recorded) throw new Error("Give each earlier validation scenario a public row.");
        return { ...row, evidence: [], action: recorded.scenario, reason: recorded.evidence };
      }),
      approvals: undefined,
    };
  }

  atRepairVersion(story: ChangePresentation, head: string, applicability: string) {
    const next = atVersion(story, head, applicability);
    return this.repairGate(story.taskId, head)
      ? { ...next, liveValidation: this.storyValidation(story.taskId, head, next.validationRows) }
      : next;
  }

  currentValidation(taskId: string, story: ChangePresentation) {
    const record = this.get(taskId);
    const delivery = record?.delivery;
    const current = this.validationAt(taskId, story.head);
    const repair = carefulRepairValidation(record, story.head);
    const approval = currentCarefulApproval(record);
    if (repair && approval) {
      const state = delivery?.liveValidation;
      const evidence = [
        ...new Set(
          state?.runs
            .filter((run) => run.revision === approval.proofRevision || run.head === story.head)
            .flatMap((run) => runWithCarried(state, run)),
        ),
      ].flatMap((run) => run.evidence);
      verifyKeptValidationEvidenceSync(evidence, this.mediaDir(taskId), taskId);
    }
    if (this.repairValidationRequired(taskId, story.head) && !current?.verdict && !repair)
      throw new Error(
        "The repair needs a verified declaration and completed validation before delivery.",
      );
    if (
      this.repairAttestationRequired(taskId, story.head) &&
      (!current?.verdict || !reviewCoversHead(delivery, story.head))
    )
      throw new Error(
        "The project requires a current-version Careful attestation. Only independent review and accepted proof of this version can supply it.",
      );
    if (!current?.verdict && !this.repairValidationRequired(taskId, story.head)) {
      // INF-3883: the captain's recorded override passes the proof hold at
      // this version, so the card shows the story's table as it reads now.
      if (overridePasses(this.get(taskId)?.delivery, "proof", story.head)) return current;
      // INF-3717 piece 1: the refusal names which part of acceptance is
      // missing and who supplies it; a new story changes none of them.
      const acceptance = acceptedValidationOf(delivery, story.head);
      throw new Error(
        `Live validation is not accepted for this version, so preparing the story again changes nothing yet. Missing: ${acceptance.missing ?? acceptance.reason}`,
      );
    }
    if (
      !current ||
      current.revision !== story.liveValidation?.revision ||
      current.label !== story.liveValidation.label
    )
      throw new Error(
        `${current?.verdict ? `Live validation was accepted (run ${current.revision}, ${current.label}) after this story was prepared${story.liveValidation ? ` from run ${story.liveValidation.revision}, ${story.liveValidation.label}` : ""}.` : "The repair validation record changed after this story was prepared."} Prepare the story again at this version with ${appTool("prepare_change")}, publish it where the branch is pushed, then show its revision.`,
      );
    return current;
  }
}
