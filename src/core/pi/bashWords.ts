import { LOAD_COMMAND } from "@shared/load";

/**
 * The bash tool's answer to a command that ran past the shell's limit
 * (`bashTool.ts`): the job's receipt, not the command's output, which reaches
 * the owner later as the job's exit wake. A plain module, so a scripted
 * stand-in reads the same words (docs/e2e-contracts.md, "Words come from
 * their owner"). With `stoppable`, its shell has the load command, whose
 * cancel stops the job by this id (`JobManager.stopOwned`).
 */
export function backgroundJobReceipt(jobId: string, tail?: string, stoppable?: boolean): string {
  // i18n-exempt: the bash tool's answer, served to the crewmate's model in English
  return `Still running as background job ${jobId}; you will receive the result when it exits.${
    stoppable ? ` To stop it early, run \`${LOAD_COMMAND} cancel ${jobId}\`.` : ""
  }${tail ? ` Output so far:\n${tail}` : ""}`;
}
