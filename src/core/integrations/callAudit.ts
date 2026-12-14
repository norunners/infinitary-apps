import type { IntegrationApprovalChoice } from "@shared/integrations";
import type { IntegrationActionSpec, IntegrationAnswer } from "./binding";
import type { IntegrationRow } from "./connectionNames";
import type { IntegrationCallAudit } from "./serviceTypes";

export type CallApproval = IntegrationCallAudit["approval"];
export type CallOutcome = IntegrationCallAudit["outcome"];
/** Where a call ran: the connection it names, or the one an inside job placed it on. */
export type CallAt = { row: IntegrationRow; view: { name: string }; spec: IntegrationActionSpec };

/** One call as the audit stream records it (docs/audit-stream.md). */
export function callAudit(
  caller: { kind: IntegrationCallAudit["caller"] },
  at: CallAt,
  input: unknown,
  approval: CallApproval,
  outcome: CallOutcome,
): IntegrationCallAudit {
  return {
    name: "integration.call",
    kind: at.row.binding.kind,
    connection: at.view.name,
    action: at.spec.name,
    effect: at.spec.effect,
    caller: caller.kind,
    approval,
    outcome,
    input,
  };
}

/** How a call that ran ended: a place's own question asks rather than runs. */
export function callOutcome(answer: IntegrationAnswer, unknown: true | undefined): CallOutcome {
  if (answer.confirm) return "asked";
  if (unknown) return "unknown";
  return answer.refused ? "refused" : "ran";
}

/** The captain's pick on an ask's card as the yes that let its call run. */
export function takenApproval(choice: IntegrationApprovalChoice): CallApproval {
  return choice === "always"
    ? "captain-always"
    : choice === "task"
      ? "captain-task"
      : "captain-once";
}
