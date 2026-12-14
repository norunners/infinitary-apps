import type { CrewApproval } from "@shared/approvalMode";
import type { startHomeCrewRecords } from "../tasks/homeCrewRecords";
import type { TaskService } from "../tasks/taskService";
import { ActionGate, type ActionGateOptions } from "./actionGateService";
import { trustedPlaces } from "./trustedPlaces";

/**
 * The home's action gate over its task record, every crewmate call outside
 * its first-step pass under a mode other than Full access (docs/action-gate.md).
 */
export function actionGateAtHome(
  tasks: TaskService,
  approval: (machineId: string) => CrewApproval,
  crewRecords: ReturnType<typeof startHomeCrewRecords>,
  models: ActionGateOptions["models"],
): ActionGate {
  return new ActionGate({
    task: (taskId) => tasks.get(taskId),
    approval,
    grant: (taskId, key) => tasks.gateAllowances.find(taskId, key),
    spendGrant: (taskId, card, key) => tasks.gateAllowances.spend(taskId, card, key),
    transcript: (record) =>
      crewRecords.crewTranscripts.of(record, tasks.timeline(record.id), false).lines,
    trusted: (record) => trustedPlaces(record.repoDir),
    models,
    record: (taskId, verdict, text) => tasks.noteActionVerdict(taskId, verdict, text),
  });
}
